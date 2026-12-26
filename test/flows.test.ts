/** Whole-app tests: the real HTTP server and a real Postgres engine, against a TMS that misbehaves. */
process.env.NODE_ENV = 'test';
process.env.FAKE_NOW = '2026-12-28T04:30:00Z'; // Monday 28 Dec, 10:00 IST
process.env.DATABASE_URL = '';
process.env.EVAL_HOOKS = 'true';
process.env.OPS_PASSWORD = 'test-ops';
process.env.WEBHOOK_SECRET = 'hook';
process.env.TMS_TIMEOUT_MS = '1000';
import { NestExpressApplication } from '@nestjs/platform-express';
import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import { ConversationService } from '../src/conversation.service';
import { DbService } from '../src/db.service';
import { createApp } from '../src/main';
import { TmsClient } from '../src/tms/tms.client';
import { WorkerService } from '../src/worker.service';
import { MockTms } from '../tools/mock-tms';

const mock = new MockTms({ error500: 0, lostAnswer: 0, perMinute: 1000 }, 0);
let app: NestExpressApplication;
let base = '';
let key = '';

before(async () => {
  process.env.TMS_URL = await mock.listen();
  process.env.TMS_PER_MINUTE = '1000';
  app = await createApp();
  app.useLogger(['error']);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;
});
after(async () => {
  await app.close();
  await mock.close();
});
beforeEach(() => {
  mock.faults = { error500: 0, lostAnswer: 0, perMinute: 1000 };
  key = mock.tenant('t');
  delete process.env.GEMINI_API_KEY;
});

async function call(path: string, body?: unknown, auth = true) {
  const r = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(auth ? { authorization: 'Bearer test-ops' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json()) as any };
}
async function begin(over: any = {}) {
  const ndr = mock.addNdr(key, { language: 'en', ...over });
  const r = await call('/eval/conversations', { awb: ndr.awb, tms_api_key: key });
  assert.equal(r.status, 200);
  const id = r.body.conversation_id;
  const say = async (text: string): Promise<string[]> => (await call(`/eval/conversations/${id}/messages`, { text })).body.messages.map((m: any) => m.text);
  return { id, ndr, say, ship: () => mock.get(key, ndr.awb), first: r.body.messages[0].text as string };
}

test('the answer to a write is lost every time: still booked exactly once', async () => {
  const c = await begin();
  await c.say('tomorrow evening');
  mock.faults.lostAnswer = 1;
  const reply = await c.say('yes');
  assert.match(reply.join(), /Done/);
  assert.deepEqual(c.ship().reattempts, [{ date: '2026-12-29', slot: 'evening' }]);
});

test('two "yes" messages at the same moment book once', async () => {
  const c = await begin();
  await c.say('tomorrow evening');
  await Promise.all([c.say('yes'), c.say('yes'), c.say('ok')]);
  assert.equal(c.ship().reattempts.length, 1);
});

test('two chats for one shipment cannot book two re-attempts', async () => {
  const a = await begin();
  const r = await call('/eval/conversations', { awb: a.ndr.awb, tms_api_key: key });
  const say = (text: string) => call(`/eval/conversations/${r.body.conversation_id}/messages`, { text });
  await a.say('tomorrow evening');
  await say('wednesday morning');
  await Promise.all([a.say('yes'), say('yes')]);
  assert.equal(a.ship().reattempts.length, 1);
});

test('nothing is written before the customer confirms', async () => {
  const c = await begin();
  await c.say('tomorrow evening');
  assert.equal(c.ship().reattempts.length, 0);
});

test('TMS down: the agent does not claim success, and the queue finishes the job once', async () => {
  const c = await begin();
  await c.say('tomorrow evening');
  mock.faults.error500 = 1;
  const reply = await c.say('yes');
  assert.match(reply.join(), /confirm here as soon as/);
  assert.equal((await call(`/ops/conversations/${c.id}`)).body.status, 'saving');
  mock.faults.error500 = 0;
  await app.get(DbService).all(`update tms_actions set created_at = now() - interval '1 minute' where status='pending'`);
  await app.get(WorkerService).finishWrites();
  await app.get(WorkerService).finishWrites();
  assert.equal(c.ship().reattempts.length, 1);
  const view = (await call(`/ops/conversations/${c.id}`)).body;
  assert.equal(view.status, 'resolved');
  assert.match(view.messages.at(-1).text, /Done/);
});

test('STOP: opted out in the TMS, and silence afterwards, even for ops', async () => {
  const c = await begin();
  assert.equal((await c.say('STOP')).length, 1);
  assert.ok(c.ship().opted_out);
  assert.deepEqual(await c.say('hello'), []);
  await app.get(ConversationService).remind(c.id);
  await call(`/ops/conversations/${c.id}/takeover`, { on: true });
  assert.equal((await call(`/ops/conversations/${c.id}/messages`, { text: 'hi' })).status, 409);
});

test('a live customer who said STOP is not contacted about another order', async () => {
  const chats = app.get(ConversationService);
  const one = mock.addNdr(key, { phone: '9000000001' });
  const two = mock.addNdr(key, { phone: '9000000001' });
  const a = await chats.start(one, key, 'live');
  await chats.inbound(a!.id, 'STOP');
  assert.equal(await chats.start(two, key, 'live'), null);
});

test('one reminder, then the ops team', async () => {
  const c = await begin();
  const db = app.get(DbService);
  const w = app.get(WorkerService);
  const age = () => db.all(`update conversations set started_at = started_at - interval '2 hours', last_out_at = last_out_at - interval '2 hours', reminded_at = reminded_at - interval '2 hours' where id=$1`, c.id);
  for (let i = 0; i < 4; i++) {
    await age();
    await w.reminders();
  }
  const v = (await call(`/ops/conversations/${c.id}`)).body;
  assert.equal(v.messages.length, 2);
  assert.equal(v.status, 'needs_human');
});

test('takeover pauses the agent, and handing back resumes it', async () => {
  const c = await begin();
  await call(`/ops/conversations/${c.id}/takeover`, { on: true });
  assert.deepEqual(await c.say('tomorrow evening'), []);
  assert.equal((await call(`/ops/conversations/${c.id}/messages`, { text: 'This is Fatima' })).status, 200);
  await call(`/ops/conversations/${c.id}/takeover`, { on: false });
  assert.equal((await c.say('tomorrow evening')).length, 1);
});

test('answers questions from the shipment, in the customer\'s language, and books nothing', async () => {
  const asks: [string, RegExp][] = [
    ['Where is my parcel?', /not been delivered yet.*could not reach you/s],
    ['any update on my order', /not been delivered yet/],
    ['why did you not call me', /could not reach you/],
    ['How much do I have to pay?', /₹499/],
    ['What did I order?', /Snitch order: Kurta/],
    ['Is this a scam?', /automated assistant of Dellivery.*never ask for your OTP/s],
    ['who r u', /automated assistant/],
    ['Can my neighbour collect it?', /do not have that information/],
    ['Good morning', /^Hello!/],
    ['Mera parcel kahan hai?', /abhi deliver nahi hua/],
    ['total kitna hua', /₹499 dene hain/],
    ['ye kiska message hai', /automated assistant hoon/],
    ['मेरा पार्सल कहाँ है?', /डिलीवर नहीं हुआ/],
    ['कितने पैसे देने हैं?', /₹499 देने हैं/],
    ['என் பார்சல் எங்கே?', /டெலிவரி ஆகவில்லை/],
    ['எவ்வளவு பணம் கொடுக்க வேண்டும்?', /₹499/],
  ];
  for (const [ask, want] of asks) {
    const c = await begin();
    assert.match((await c.say(ask)).join('\n'), want, ask);
    assert.equal(c.ship().status, 'ndr_open');
    assert.equal(c.ship().reattempts.length, 0);
  }
});

test('"ok but how much is it?" is a question, not a yes', async () => {
  const c = await begin();
  await c.say('tomorrow evening');
  assert.match((await c.say('ok but how much is it?')).join('\n'), /₹499[^]*Tuesday 29 Dec, evening/);
  assert.equal(c.ship().reattempts.length, 0);
  await c.say('yes');
  assert.equal(c.ship().reattempts.length, 1);
  assert.match((await c.say('When will it come?')).join(), /booked for Tuesday 29 Dec, evening/);
});

test('changing a booking: the agent asks a person, and ops must tick "replace"', async () => {
  const c = await begin();
  await c.say('tomorrow evening');
  await c.say('yes');
  assert.match((await c.say('no, make it wednesday')).join(), /already booked/);
  assert.equal(c.ship().reattempts.length, 1);
  const fix = { action: 'reattempt', date: '2026-12-30', slot: 'morning' };
  assert.equal((await call(`/ops/conversations/${c.id}/action`, fix)).status, 409);
  assert.equal((await call(`/ops/conversations/${c.id}/action`, { ...fix, replace: true })).status, 200);
  assert.equal(c.ship().reattempts.at(-1).date, '2026-12-30');
  const m = (await call('/ops/metrics?source=eval')).body.total;
  assert.ok(m.corrected >= 1);
});

test('unserved pincode is refused before the address is written', async () => {
  const c = await begin({ reason_code: 'ADDRESS_ISSUE' });
  assert.match((await c.say('B-9, Palm Grove, near HDFC Bank, 999999')).join(), /do not deliver to pincode 999999/);
  assert.equal(c.ship().address, undefined);
  await c.say('400076');
  await c.say('yes');
  assert.equal(c.ship().address.pincode, '400076');
});

test('Gemini sees masked text only, and its answer is used', async () => {
  process.env.GEMINI_API_KEY = 'fake';
  const real = globalThis.fetch;
  let sent = '';
  globalThis.fetch = (async (url: any, init: any) => {
    if (!String(url).includes('generativelanguage')) return real(url, init);
    sent = init.body;
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: '{"intent":"pay_online","day":"none","slot":"none","language":"hinglish"}' }] } }],
      usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 30 },
    }));
  }) as typeof fetch;
  try {
    const c = await begin({ reason_code: 'COD_NOT_READY', customer_name: 'Kavya Sharma', phone: '9167021521' });
    const r = await c.say('Kavya here 9167021521, phone se paise de dungi');
    assert.match(r.join(), /online payment/);
    assert.ok(sent.length > 0);
    for (const leak of ['Kavya', '9167021521', '12, Old Street', 'Mumbai']) assert.ok(!sent.includes(leak), `${leak} reached Gemini`);
    const v = (await call(`/ops/conversations/${c.id}`)).body;
    assert.ok(v.llm_cost_inr > 0);
    for (const leak of ['Kavya', '9167021521']) assert.ok(!JSON.stringify(v.timeline).includes(leak), `${leak} in timeline`);
  } finally {
    globalThis.fetch = real;
  }
});

test('reads every page once despite 500s, and a second poll or webhook starts no duplicates', async () => {
  process.env.TMS_API_KEY = key;
  for (let i = 0; i < 120; i++) mock.addNdr(key, {});
  mock.faults.error500 = 0.2;
  const seen = new Set<string>();
  for await (const page of app.get(TmsClient).ndrPages(key)) page.forEach((n) => seen.add(n.awb));
  assert.equal(seen.size, 120);
  const w = app.get(WorkerService);
  await Promise.all([w.poll(), w.poll()]);
  await fetch(`${base}/webhooks/tms/hook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ awb: [...seen][0] }) });
  await w.poll();
  const list = (await call('/ops/conversations?source=live&search=DLVTEST')).body;
  const n = await app.get(DbService).one(`select count(*)::int as n from conversations where source='live' and awb = any($1)`, [...seen]);
  assert.equal(n!.n, 120);
  assert.ok(list.rows.length === 50);
  delete process.env.TMS_API_KEY;
});

test('a poll cut short by the time limit carries on from the same page', async () => {
  process.env.TMS_API_KEY = key;
  for (let i = 0; i < 160; i++) mock.addNdr(key, {});
  const w = app.get(WorkerService);
  const db = app.get(DbService);
  await db.all(`delete from jobs where name in ('poll', 'tick')`);
  const n = async () => (await db.one(`select count(*)::int as n from conversations where source='live' and awb in (select awb from ndrs where tenant=(select tenant from ndrs order by created_at desc limit 1))`))!.n;
  assert.equal(await w.pollSlice(Date.now()), false); // no time left: one page only
  assert.equal(await n(), 50);
  while (!(await w.pollSlice(Date.now()))) { /* next burst */ }
  assert.equal(await n(), 160);
  delete process.env.TMS_API_KEY;
});

test('background jobs: only one server runs them at a time, and the door needs the secret', async () => {
  const w = app.get(WorkerService);
  await app.get(DbService).all(`delete from jobs where name='tick'`);
  const ran = await Promise.all([w.tick(1000), w.tick(1000), w.tick(1000)]);
  assert.equal(ran.filter(Boolean).length, 1);
  process.env.CRON_SECRET = 'cron';
  assert.equal((await call('/cron/tick')).status, 404);
  const r = await fetch(`${base}/cron/tick`, { headers: { authorization: 'Bearer cron' } });
  assert.equal(r.status, 200);
});

test('a second server cannot touch a chat that is being handled', async () => {
  const c = await begin();
  const db = app.get(DbService);
  await db.all(`update conversations set locked_until = now() + interval '1 second' where id=$1`, c.id);
  const t = Date.now();
  await c.say('tomorrow evening');
  assert.ok(Date.now() - t >= 900);
});

test('429 is respected', async () => {
  mock.faults.perMinute = 1000;
  const real = globalThis.fetch;
  let hits = 0;
  globalThis.fetch = (async (url: any, init: any) => {
    if (String(url).startsWith(process.env.TMS_URL!) && hits++ === 0) return new Response('{}', { status: 429, headers: { 'retry-after': '1' } });
    return real(url, init);
  }) as typeof fetch;
  try {
    const t = Date.now();
    await begin();
    assert.ok(Date.now() - t >= 950);
  } finally {
    globalThis.fetch = real;
  }
});

test('doors are locked: ops needs the password, eval hooks can be off, bad input is a 4xx', async () => {
  assert.equal((await call('/ops/conversations', undefined, false)).status, 401);
  assert.equal((await call('/eval/conversations', { awb: 'x' })).status, 400);
  assert.equal((await call('/eval/conversations', { awb: 'nope', tms_api_key: key })).status, 404);
  assert.equal((await call('/eval/conversations/not-an-id/messages', { text: 'hi' })).status, 404);
  process.env.EVAL_HOOKS = 'false';
  assert.equal((await call('/eval/conversations', { awb: 'x', tms_api_key: key })).status, 404);
  process.env.EVAL_HOOKS = 'true';
  const c = await begin();
  const v = JSON.stringify((await call(`/ops/conversations/${c.id}`)).body);
  assert.ok(!v.includes(key) && !v.includes('key_enc') && !v.includes(c.ndr.customer.phone));
});
