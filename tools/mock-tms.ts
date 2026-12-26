/**
 * A local stand-in for the Dellivery TMS, with its bad habits: random 500s, a rate limit, pages,
 * and answers that get lost AFTER the write succeeded. Used by the tests and `npm run eval`.
 * Response shapes are copied from the real sandbox (`npm run tms:check`).
 */
import { readFileSync } from 'node:fs';
import { createServer, IncomingMessage, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { dateProblem, SLOTS } from '../src/clock';

export interface Faults {
  error500: number; // chance of a 500 with nothing done
  lostAnswer: number; // chance that a write succeeds and its answer never arrives
  perMinute: number;
}

interface Shipment {
  ndr: any;
  status: string;
  timeline: any[];
  reattempts: any[]; // more than one = the courier got it twice
  address?: any;
  payment_mode: string;
  opted_out: boolean;
}

const UNSERVED = new Set(['999999', '799999', '110099']);

export class MockTms {
  private server!: Server;
  private readonly tenants = new Map<string, Map<string, Shipment>>();
  private readonly answers = new Map<string, any>();
  private readonly calls = new Map<string, number[]>();
  private counter = 0;
  readonly stats = { requests: 0, writes: 0, deduped: 0, failed500: 0, lost: 0, limited: 0 };

  constructor(public faults: Faults = { error500: 0, lostAnswer: 0, perMinute: 30 }, private readonly seedCount = 2000) {}

  async listen(port = 0): Promise<string> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((r) => this.server.listen(port, '127.0.0.1', r));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  close() {
    this.server.closeAllConnections();
    return new Promise((r) => this.server.close(r));
  }

  tenant(name: string): string {
    const key = `mock_${name}_${++this.counter}`;
    const map = new Map<string, Shipment>();
    if (this.seedCount) {
      const lines = readFileSync(join(__dirname, '../../data/ndr_events.jsonl'), 'utf8').trim().split('\n').slice(0, this.seedCount);
      for (const l of lines) {
        const n = JSON.parse(l);
        n.awb = n.awb.replace('SAMPLE', `T${this.counter}X`);
        n.ndr_id = n.ndr_id.replace('SAMPLE', `T${this.counter}X`);
        map.set(n.awb, this.shipment(n));
      }
    }
    this.tenants.set(key, map);
    return key;
  }

  private shipment(ndr: any): Shipment {
    return { ndr, status: 'ndr_open', timeline: [{ event: 'attempt_failed', at: ndr.attempted_at }], reattempts: [], payment_mode: 'COD', opted_out: false };
  }

  addNdr(key: string, over: any): any {
    const id = String(++this.counter).padStart(6, '0');
    const n = {
      ndr_id: `NDRTEST${id}`, awb: `DLVTEST${id}`, brand: over.brand || 'Snitch', reason_code: over.reason_code || 'CUSTOMER_NOT_REACHABLE',
      courier_remark: over.courier_remark || 'Test', attempt_no: 1, attempted_at: new Date().toISOString(), payment_mode: 'COD', cod_amount: 499,
      customer: { name: over.customer_name || 'Test Customer', phone: over.phone || '9' + String(100000000 + this.counter), preferred_language: over.language ?? null },
      address: { line1: '12, Old Street', city: over.city || 'Mumbai', pincode: over.pincode || '400001' }, items: [{ sku: 'S1', name: 'Kurta', qty: 1 }],
    };
    this.tenants.get(key)!.set(n.awb, this.shipment(n));
    return n;
  }

  get(key: string, awb: string) {
    return this.tenants.get(key)!.get(awb)!;
  }

  private async handle(req: IncomingMessage, res: any) {
    const send = (status: number, body: any, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };
    let raw = '';
    for await (const c of req) raw += c;
    const url = new URL(req.url!, 'http://x');
    const p = url.pathname.split('/').filter(Boolean);
    const body = raw ? JSON.parse(raw) : {};
    this.stats.requests++;
    if (req.method === 'POST' && url.pathname === '/v1/sandbox/tenants') return send(201, { api_key: this.tenant(body.name || 'x') });

    const key = String(req.headers.authorization || '').replace('Bearer ', '');
    const mine = this.tenants.get(key);
    if (!mine) return send(401, { error: 'bad key' });

    const t = Date.now();
    const recent = (this.calls.get(key) || []).filter((x) => t - x < 60_000);
    if (recent.length >= this.faults.perMinute) {
      this.stats.limited++;
      return send(429, { error: 'rate limited' }, { 'retry-after': Math.ceil((recent[0] + 60_000 - t) / 1000) });
    }
    this.calls.set(key, [...recent, t]);
    if (Math.random() < this.faults.error500) {
      this.stats.failed500++;
      return send(500, { error: 'internal error' });
    }

    if (req.method === 'GET') {
      if (p[1] === 'ndr') {
        const awb = url.searchParams.get('awb');
        if (awb) return send(200, { data: mine.has(awb) ? [mine.get(awb)!.ndr] : [], next_page: null });
        const page = Number(url.searchParams.get('page') || 1);
        const size = Number(url.searchParams.get('per_page') || 50);
        const open = [...mine.values()].filter((s) => s.status === 'ndr_open').map((s) => s.ndr);
        return send(200, { data: open.slice((page - 1) * size, page * size), next_page: page * size < open.length ? page + 1 : null });
      }
      if (p[1] === 'pincodes') return send(200, { pincode: p[2], serviceable: /^[1-9]\d{5}$/.test(p[2]) && !UNSERVED.has(p[2]) });
      if (p[1] === 'shipments') return mine.has(p[2]) ? send(200, this.view(mine.get(p[2])!)) : send(404, { error: 'not found' });
    }
    if (p[1] === 'sandbox') return send(201, this.addNdr(key, body));
    if (p[1] === 'webhooks') return send(201, { ok: true });

    // Writes
    const s = mine.get(p[2]);
    if (!s) return send(404, { error: 'not found' });
    const idem = req.headers['idempotency-key'] && `${key}|${req.headers['idempotency-key']}`;
    if (idem && this.answers.has(idem)) {
      this.stats.deduped++;
      return send(200, this.answers.get(idem));
    }
    const bad = this.apply(s, p[3], body);
    if (bad) return send(422, { error: bad });
    this.stats.writes++;
    const answer = { ok: true, awb: p[2], status: s.status };
    if (idem) this.answers.set(idem, answer);
    if (Math.random() < this.faults.lostAnswer) {
      this.stats.lost++;
      return res.destroy(); // done, but nobody will hear about it
    }
    send(200, answer);
  }

  /** Same fields as the real sandbox. */
  private view(s: Shipment) {
    return {
      awb: s.ndr.awb, brand: s.ndr.brand, status: s.status === 'ndr_open' ? 'NDR' : s.status.toUpperCase(), payment_mode: s.payment_mode.toUpperCase(),
      cod_amount: s.ndr.cod_amount, address: s.address ?? s.ndr.address, next_attempt: s.reattempts.at(-1) ?? null, opted_out: s.opted_out, timeline: s.timeline,
    };
  }

  private apply(s: Shipment, action: string, b: any): string | null {
    const log = (event: string, extra = {}) => s.timeline.push({ event, at: new Date().toISOString(), ...extra });
    if (action === 'reattempt') {
      if (!SLOTS.includes(b.slot)) return 'bad slot';
      const p = dateProblem(b.date, b.slot);
      if (p && p !== 'slot_passed') return `bad date: ${p}`;
      s.reattempts.push({ date: b.date, slot: b.slot });
      s.status = 'reattempt_scheduled';
      log('reattempt_scheduled', { date: b.date, slot: b.slot });
    } else if (action === 'address') {
      if (!/^[1-9]\d{5}$/.test(b.pincode) || UNSERVED.has(b.pincode)) return 'pincode not serviceable';
      s.address = b;
      log('address_updated', b);
    } else if (action === 'payment-mode') {
      s.payment_mode = b.mode;
      log('payment_mode_changed', { mode: b.mode });
    } else if (action === 'rto') {
      s.status = 'rto_confirmed';
      log('rto_confirmed');
    } else if (action === 'opt-out') {
      s.opted_out = true;
      log('opted_out');
    } else return 'unknown action';
    return null;
  }
}

if (require.main === module) {
  const mock = new MockTms({ error500: 0.1, lostAnswer: 0.15, perMinute: 30 });
  void mock.listen(4000).then((url) => console.log(`Mock TMS on ${url}\nTMS_API_KEY=${mock.tenant('local')}`));
}
