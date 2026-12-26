/**
 * Talks to the Dellivery TMS: 30 calls a minute, random 500s, and responses that get lost
 * after the write already happened. Response bodies are undocumented, so reads are tolerant.
 */
import { Injectable, Logger, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { config } from '../config';
import { Ndr, Write } from '../agent/types';
import { DbService } from '../db.service';
import { Priority, RateLimiter } from './rate-limiter';

export class TmsRejected extends Error {
  constructor(readonly status: number, readonly detail: string) {
    super(`TMS rejected the request (${status}): ${detail}`);
  }
}
/** We could not confirm the result. The write stays queued under the same Idempotency-Key. */
export class TmsUnavailable extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Tenants are told apart by a hash, so a TMS key never lands in a log or a table column. */
export const tenantOf = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 16);

interface Attempt {
  status: number;
  body: any;
  /** An earlier try may have reached the TMS even though we never saw its answer. */
  uncertain: boolean;
}

@Injectable()
export class TmsClient {
  private readonly log = new Logger('TMS');
  private readonly limiters = new Map<string, RateLimiter>();

  /** The database is optional so command-line tools can use this client alone. */
  constructor(@Optional() private readonly db?: DbService) {}

  /**
   * Waits for a free place in the last minute's calls. The in-memory limiter orders our own calls;
   * the shared table then counts calls from other servers. If two servers slip through together,
   * the margin below 30, and the 429 handling, cover it.
   */
  private async turn(key: string, priority: Priority) {
    await this.limiter(key).take(priority);
    if (!this.db || !config.serverless) return;
    const cap = priority === 'chat' ? config.tmsPerMinute : Math.floor((config.tmsPerMinute * 2) / 3);
    for (let i = 0; i < 300; i++) {
      const ok = await this.db.one(
        `insert into tms_calls (tenant) select $1 where (select count(*) from tms_calls where tenant=$1 and at > now() - interval '60 seconds') < $2 returning at`,
        tenantOf(key), cap,
      );
      if (ok) return;
      await sleep(400);
    }
    throw new TmsUnavailable('rate limited for too long');
  }

  private limiter(key: string): RateLimiter {
    const id = tenantOf(key);
    let l = this.limiters.get(id);
    if (!l) this.limiters.set(id, (l = new RateLimiter(config.tmsPerMinute)));
    return l;
  }

  /** One logical call: waits its turn, retries 429, 5xx, timeouts and dropped connections. */
  private async call(
    key: string, method: string, path: string,
    opts: { body?: unknown; idempotencyKey?: string; priority?: Priority; tries?: number } = {},
  ): Promise<Attempt> {
    const limiter = this.limiter(key);
    const tries = opts.tries ?? 6;
    let uncertain = false;
    let last = '';
    let rateWaits = 0;
    for (let i = 0; i < tries; i++) {
      await this.turn(key, opts.priority ?? 'chat');
      try {
        const res = await fetch(config.tmsUrl + path, {
          method,
          headers: {
            authorization: `Bearer ${key}`,
            accept: 'application/json',
            ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
            ...(opts.idempotencyKey ? { 'idempotency-key': opts.idempotencyKey } : {}),
          },
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          signal: AbortSignal.timeout(config.tmsTimeoutMs),
        });
        const text = await res.text();
        if (res.status === 429) {
          const wait = Number(res.headers.get('retry-after')) || 5;
          limiter.blockFor(Math.min(wait, 60) * 1000);
          last = '429';
          if (++rateWaits > 20) throw new TmsUnavailable('rate limited for too long');
          i--; // waiting for our turn is not a failed try
          continue;
        }
        if (res.status >= 500) {
          uncertain = true;
          last = String(res.status);
        } else {
          let body: any = null;
          try {
            body = text ? JSON.parse(text) : null;
          } catch {
            body = { raw: text.slice(0, 200) };
          }
          return { status: res.status, body, uncertain };
        }
      } catch (e) {
        if (e instanceof TmsUnavailable) throw e;
        uncertain = true; // timeout or dropped connection: the TMS may have done it
        last = (e as Error).name;
      }
      if (i < tries - 1) await sleep(Math.min(250 * 2 ** i, 4000) * (0.5 + Math.random() / 2));
    }
    this.log.warn(`${method} ${path.split('/').slice(0, 3).join('/')} gave up after ${tries} tries (${last})`);
    throw new TmsUnavailable(last);
  }

  private async get(key: string, path: string, priority: Priority = 'chat'): Promise<any> {
    const r = await this.call(key, 'GET', path, { priority });
    if (r.status >= 400) throw new TmsRejected(r.status, detail(r.body));
    return r.body;
  }

  // ---------- reads ----------

  /** Walks every page until next_page is null. */
  async *ndrPages(key: string, status = 'open'): AsyncGenerator<Ndr[]> {
    let page: number | null = 1;
    while (page) {
      const { items, next } = await this.ndrPage(key, page, status);
      yield items;
      page = next;
    }
  }

  async ndrPage(key: string, page: number, status = 'open'): Promise<{ items: Ndr[]; next: number | null }> {
    const body = await this.get(key, `/v1/ndr?status=${status}&page=${page}&per_page=50`, 'background');
    const next = Number(body?.next_page) || null;
    return { items: findList(body), next: next && next > page ? next : null }; // never go round in circles
  }

  async ndrByAwb(key: string, awb: string): Promise<Ndr | null> {
    const body = await this.get(key, `/v1/ndr?awb=${encodeURIComponent(awb)}`);
    const list = findList(body);
    return list.find((n) => n.awb === awb) ?? null;
  }

  shipment(key: string, awb: string): Promise<any> {
    return this.get(key, `/v1/shipments/${encodeURIComponent(awb)}`);
  }

  private readonly pincodes = new Map<string, boolean>();

  async isServiceable(key: string, pin: string): Promise<boolean> {
    const cached = this.pincodes.get(pin);
    if (cached !== undefined) return cached;
    let ok: boolean;
    try {
      const b = await this.get(key, `/v1/pincodes/${pin}`);
      const d = b?.pincode && typeof b.pincode === 'object' ? b.pincode : b?.data ?? b ?? {};
      const flag = d.serviceable ?? d.is_serviceable ?? d.serviced ?? d.deliverable ?? d.active;
      ok = flag === undefined ? true : flag === true || flag === 'true' || flag === 'yes';
    } catch (e) {
      if (!(e instanceof TmsRejected) || ![400, 404, 422].includes(e.status)) throw e;
      ok = false;
    }
    this.pincodes.set(pin, ok);
    return ok;
  }

  // ---------- writes ----------

  /**
   * Safe to call again with the same idempotencyKey. If an answer was lost, we retry with that
   * key (the TMS dedupes), and read the shipment back before trusting an error.
   */
  async write(key: string, awb: string, w: Write, idempotencyKey: string): Promise<{ recovered: boolean }> {
    const path = `/v1/shipments/${encodeURIComponent(awb)}/${w.action}`;
    let r: Attempt;
    try {
      r = await this.call(key, 'POST', path, { body: w.payload, idempotencyKey });
    } catch (e) {
      if (await this.alreadyApplied(key, awb, w)) return { recovered: true };
      throw e;
    }
    if (r.status < 400) return { recovered: r.uncertain };
    if ((r.uncertain || r.status === 409) && (await this.alreadyApplied(key, awb, w))) return { recovered: true };
    throw new TmsRejected(r.status, detail(r.body));
  }

  /** Reads the shipment and looks for our change in it. */
  private async alreadyApplied(key: string, awb: string, w: Write): Promise<boolean> {
    try {
      return showsWrite(await this.shipment(key, awb), w);
    } catch {
      return false; // unknown: the queue will try again with the same key
    }
  }

  // ---------- sandbox and webhook ----------

  async createSandboxNdr(key: string, body: { reason_code: string; language: string; customer_name: string }): Promise<Ndr> {
    const r = await this.call(key, 'POST', '/v1/sandbox/ndr', { body, tries: 4 });
    if (r.status >= 400) throw new TmsRejected(r.status, detail(r.body));
    const list = findList(r.body);
    if (list.length) return list[0];
    const awb = findAwb(r.body);
    const ndr = awb && (await this.ndrByAwb(key, awb));
    if (!ndr) throw new TmsUnavailable('sandbox NDR not found');
    return ndr;
  }

  async registerWebhook(key: string, url: string) {
    await this.call(key, 'POST', '/v1/webhooks', { body: { url }, priority: 'background' });
  }
}

const detail = (b: any): string =>
  String((typeof b?.error === 'object' ? b.error?.message || b.error?.code : b?.error) || b?.message || b?.detail || 'no detail').slice(0, 200);

const isNdr = (x: any): x is Ndr => !!x && typeof x === 'object' && typeof x.awb === 'string' && 'reason_code' in x;

/** NDRs may come as [..], {data:[..]}, {events:[..]}, {ndr:{..}} or a bare object. */
export function findList(body: any): Ndr[] {
  if (Array.isArray(body)) return body.filter(isNdr);
  if (isNdr(body)) return [body];
  for (const v of Object.values(body || {})) {
    if (Array.isArray(v) && v.some(isNdr)) return v.filter(isNdr);
    if (isNdr(v)) return [v];
  }
  return [];
}

function findAwb(b: any): string | null {
  if (!b || typeof b !== 'object') return null;
  if (typeof b.awb === 'string') return b.awb;
  for (const v of Object.values(b)) {
    const a = findAwb(v);
    if (a) return a;
  }
  return null;
}

/** Is our change visible in the shipment? Field names are the real sandbox's (see `npm run tms:check`). */
export function showsWrite(shipment: any, w: Write): boolean {
  const s = shipment?.data ?? shipment?.shipment ?? shipment ?? {};
  const same = (a: unknown, b: unknown) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
  switch (w.action) {
    case 'reattempt': return same(s.next_attempt?.date, w.payload.date) && same(s.next_attempt?.slot, w.payload.slot);
    case 'address':
      return same(s.address?.pincode, w.payload.pincode) && same(s.address?.line1, w.payload.line1) &&
        (!w.payload.landmark || same(s.address?.landmark, w.payload.landmark));
    case 'payment-mode': return same(s.payment_mode, w.payload.mode);
    case 'rto': return /rto|return/i.test(String(s.status ?? ''));
    case 'opt-out': return s.opted_out === true;
  }
}
