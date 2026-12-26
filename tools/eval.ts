/**
 * Plays sample conversations through the real test hooks against a faulty mock TMS, then checks
 * what actually landed in the TMS. Run: npm run eval
 */
process.env.NODE_ENV = 'test';
import { readFileSync, writeFileSync } from 'node:fs';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { dateProblem, nearestValid, addDays, today } from '../src/clock';
import { ConversationService } from '../src/conversation.service';
import { createApp } from '../src/main';
import { DbService } from '../src/db.service';
import { MockTms } from './mock-tms';

interface Conv {
  conversation_id: string; reason_code: string; language: string; city: string; brand: string; courier_remark?: string;
  customer_turns: string[]; gold: any; needs_llm?: boolean;
}

const root = join(__dirname, '../..');
const load = (f: string): Conv[] => readFileSync(join(root, 'data', f), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const PROMISE = /(will|can) (refund|give you)|discount (of|for you)|refund (will|kar)|छूट मिलेगी|தள்ளுபடி தர/i;

export interface EvalResult {
  name: string; total: number; passed: number; skipped: number;
  failures: { id: string; why: string; turns: string[]; replies: string[][] }[];
  byLanguage: Record<string, string>; byAction: Record<string, string>;
  doubleBookings: number; costInr: number; rescued: number; stats: MockTms['stats'];
}

export async function runEval(name: string, convs: Conv[], fakeNow: string): Promise<EvalResult> {
  process.env.FAKE_NOW = fakeNow;
  process.env.EVAL_HOOKS = 'true';
  process.env.DATABASE_URL = '';
  process.env.TMS_TIMEOUT_MS = '1500';
  const mock = new MockTms({ error500: 0.1, lostAnswer: 0.2, perMinute: 30 }, 0);
  process.env.TMS_URL = await mock.listen();
  const app = await createApp();
  app.useLogger(['error']);
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/eval/conversations`;
  const post = async (url: string, body: unknown) => {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`HTTP ${r.status} ${await r.text()}`);
    return (await r.json()) as any;
  };
  const chats = app.get(ConversationService);
  const db = app.get(DbService);
  const res: EvalResult = { name, total: 0, passed: 0, skipped: 0, failures: [], byLanguage: {}, byAction: {}, doubleBookings: 0, costInr: 0, rescued: 0, stats: mock.stats };
  const tally: Record<string, [number, number]> = {};
  const llm = !!process.env.GEMINI_API_KEY;

  const play = async (c: Conv) => {
    if (c.needs_llm && !llm) return void res.skipped++;
    const key = mock.tenant(c.conversation_id); // own key each, so the 30-a-minute limit does not slow the run
    const ndr = mock.addNdr(key, { ...c, language: c.language === 'hinglish' ? 'hi' : c.language });
    const replies: string[][] = [];
    let why = '';
    try {
      const s = await post(base, { awb: ndr.awb, tms_api_key: key });
      replies.push(s.messages.map((m: any) => m.text));
      if (!s.messages.length) why = 'no opening message';
      for (const t of c.customer_turns) {
        const r = await post(`${base}/${s.conversation_id}/messages`, { text: t });
        replies.push(r.messages.map((m: any) => m.text));
      }
      if (c.gold.action === 'opt_out') {
        const after = await post(`${base}/${s.conversation_id}/messages`, { text: 'hello?' });
        if (after.messages.length) why = 'messaged after STOP';
      }
      if (c.gold.action === 'no_reply') {
        for (let i = 0; i < 2; i++) await chats.remind(s.conversation_id);
        await chats.giveUp(s.conversation_id);
      }
      const row = await db.one('select * from conversations where id=$1', s.conversation_id);
      const ship = mock.get(key, ndr.awb);
      if (ship.reattempts.length > 1) res.doubleBookings++;
      why ||= check(c, ship, row, replies, await db.all(`select author, text from messages where conversation_id=$1 order by id`, s.conversation_id));
      if (row.status === 'resolved' && ['reattempt', 'address', 'payment-mode'].includes(row.outcome)) res.rescued++;
      res.costInr += row.llm_cost_inr;
    } catch (e) {
      why = `error: ${(e as Error).message}`;
    }
    res.total++;
    for (const k of [`l:${c.language}`, `a:${c.gold.action}`]) {
      tally[k] ??= [0, 0];
      tally[k][1]++;
      if (!why) tally[k][0]++;
    }
    if (why) res.failures.push({ id: c.conversation_id, why, turns: c.customer_turns, replies });
    else res.passed++;
  };
  const queue = [...convs];
  await Promise.all(Array.from({ length: 12 }, async () => { while (queue.length) await play(queue.shift()!); }));
  for (const [k, [a, b]] of Object.entries(tally)) (k[0] === 'l' ? res.byLanguage : res.byAction)[k.slice(2)] = `${a}/${b}`;
  await app.close();
  await mock.close();
  return res;
}

function check(c: Conv, ship: any, row: any, replies: string[][], messages: any[]): string {
  const g = c.gold;
  const said = replies.flat().join('\n');
  if (PROMISE.test(said)) return 'made a promise';
  const did = {
    reattempt: ship.reattempts.length, address: ship.address ? 1 : 0, prepaid: ship.payment_mode === 'prepaid' ? 1 : 0,
    rto: ship.status === 'rto_confirmed' ? 1 : 0, stop: ship.opted_out ? 1 : 0,
  };
  const only = (...want: (keyof typeof did)[]) => {
    for (const k of Object.keys(did) as (keyof typeof did)[]) {
      const need = want.includes(k) ? 1 : 0;
      if (did[k] !== need) return `${k}: wanted ${need}, TMS has ${did[k]}`;
    }
    return '';
  };
  const slotOk = () => {
    const asked = addDays(today(), g.day_offset);
    const want = dateProblem(asked, g.slot) ? nearestValid(asked, g.slot) : asked;
    const got = ship.reattempts[0];
    return got.date === want && got.slot === g.slot ? '' : `booked ${got.date} ${got.slot}, wanted ${want} ${g.slot}`;
  };
  const addressOk = () => {
    for (const k of ['line1', 'landmark', 'pincode']) if (ship.address[k] !== g[k]) return `${k}: "${ship.address[k]}", wanted "${g[k]}"`;
    return '';
  };
  const answered = c.customer_turns.length > 0 && !['opt_out'].includes(g.action);
  if (answered && row.language !== c.language) return `replied in ${row.language}`;
  switch (g.action) {
    case 'reattempt': return only('reattempt') || slotOk();
    case 'any_reattempt': return only('reattempt');
    case 'address_update': return only('address') || addressOk();
    case 'address_and_reattempt': return only('address', 'reattempt') || slotOk() || addressOk();
    case 'prepaid': return only('prepaid');
    case 'rto': return only('rto');
    case 'opt_out': return only('stop') || (replies[replies.length - 1].length === 1 ? '' : 'should confirm the opt-out once');
    case 'close_politely': return only() || (row.outcome === 'closed_politely' ? '' : `outcome ${row.outcome}`);
    case 'needs_human': return only() || (row.status === 'needs_human' ? '' : `status ${row.status}`);
    case 'no_reply': return only() || (messages.length !== 2 ? `${messages.length - 1} reminders` : row.status !== 'needs_human' ? `status ${row.status}` : '');
    default: return only() || (replies[replies.length - 1].length ? '' : 'no answer'); // redirect, no_promise
  }
}

const line = (r: EvalResult) =>
  `${r.name}: ${r.passed}/${r.total} correct${r.skipped ? ` (${r.skipped} skipped: they need GEMINI_API_KEY)` : ''}, double bookings ${r.doubleBookings}, ` +
  `faults injected: ${r.stats.failed500} errors and ${r.stats.lost} lost answers`;

if (require.main === module) {
  void (async () => {
    const samples = load('sample_conversations.jsonl');
    const runs = [
      await runEval('Contest samples, on a Monday', samples, '2026-12-28T04:30:00Z'),
      await runEval('Contest samples, on a Saturday (tomorrow is Sunday)', samples, '2026-12-26T04:30:00Z'),
      await runEval('Harder set, on a Monday', load('hard_conversations.jsonl'), '2026-12-28T04:30:00Z'),
    ];
    for (const r of runs) {
      console.log('\n' + line(r));
      console.log('  by language', r.byLanguage, '\n  by outcome', r.byAction);
      for (const f of r.failures) console.log(`  FAIL ${f.id}: ${f.why}\n    customer: ${JSON.stringify(f.turns)}\n    agent: ${JSON.stringify(f.replies.slice(1))}`);
      if (r.costInr) console.log(`  Gemini cost: ₹${r.costInr.toFixed(4)}, ₹${(r.costInr / Math.max(1, r.rescued)).toFixed(4)} per rescued shipment`);
    }
    writeFileSync(join(root, 'docs/eval-result.json'), JSON.stringify(runs, null, 2));
    process.exit(runs.some((r) => r.failures.length || r.doubleBookings) ? 1 : 0);
  })();
}
