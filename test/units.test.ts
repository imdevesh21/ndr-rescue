process.env.NODE_ENV = 'test';
process.env.FAKE_NOW = '2026-12-26T04:30:00Z'; // Saturday 26 Dec, 10:00 IST
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAddress } from '../src/agent/address';
import { mask } from '../src/agent/mask';
import { TEMPLATES } from '../src/agent/replies';
import { detectLanguage, readMessage } from '../src/agent/rules';
import { toUnderstanding } from '../src/agent/gemini.service';
import { dateProblem, nearestValid } from '../src/clock';
import { RateLimiter } from '../src/tms/rate-limiter';
import { showsWrite } from '../src/tms/tms.client';

const read = (t: string) => readMessage(t, { addressFlow: false });

test('dates: Sunday, the 3-day window and passed slots', () => {
  assert.equal(dateProblem('2026-12-27', 'morning'), 'sunday');
  assert.equal(nearestValid('2026-12-27', 'morning'), '2026-12-28');
  assert.equal(dateProblem('2026-12-29', 'evening'), null);
  assert.equal(dateProblem('2026-12-30', 'evening'), 'too_far');
  assert.equal(nearestValid('2027-01-05', 'evening'), '2026-12-29');
  assert.equal(dateProblem('2026-12-26', 'morning'), 'slot_passed');
});

test('"stop" opts out only when it means stop messaging', () => {
  for (const t of ['STOP', 'stop.', 'stop bhejna band karo', "don't message me again", 'मैसेज मत भेजो']) assert.ok(read(t).optOut, t);
  for (const t of ['stop wasting my time', 'You people are useless idiots, stop wasting my time', "don't stop the delivery"]) assert.ok(!read(t).optOut, t);
});

test('"kal" in the past is not a delivery day', () => {
  assert.equal(read('kal ghar pe nahi tha, parso shaam ko bhej do').date, '2026-12-28');
  assert.equal(read('कल नहीं, परसों शाम').date, '2026-12-28');
  assert.equal(read('kal nahi tha').date, undefined);
});

test('languages', () => {
  assert.equal(detectLanguage('kal subah bhej do'), 'hinglish');
  assert.equal(detectLanguage('கல் நாளை'), 'ta');
  assert.equal(detectLanguage('हाँ'), 'hi');
  assert.equal(detectLanguage('tomorrow please'), 'en');
  assert.equal(detectLanguage('STOP'), null);
});

test('addresses: parts, bad pincodes, Hindi digits', () => {
  assert.deepEqual(parseAddress('Address galat hai. Flat 302, Shanti Apartments, SBI ATM ke paas, pincode 41102'), {
    badPincode: '41102', landmark: 'SBI ATM', line1: 'Flat 302, Shanti Apartments',
  });
  assert.equal(parseAddress('पिनकोड ४०००२१')?.pincode, '400021');
  assert.equal(parseAddress('call me on 9876543210')?.pincode, undefined);
});

test('masking removes phones, addresses, names, emails and pincodes', () => {
  const m = mask('I am Kavya, 98765 43210, Flat 302 near 12, Old Street, 560038, a@b.com, +91-9876543210', { name: 'Kavya Rao', line1: '12, Old Street' });
  for (const leak of ['Kavya', '98765', '43210', '302', 'Old Street', '560038', 'a@b.com']) assert.ok(!m.includes(leak), `${leak} leaked: ${m}`);
  assert.equal(mask('deliver 2026-12-28, evening'), 'deliver 2026-12-28, evening');
});

test('no template promises money, and all four languages exist', () => {
  const allowed = new Set(['no_promise', 'no_promise_short']);
  for (const [key, t] of Object.entries(TEMPLATES)) {
    for (const l of ['en', 'hinglish', 'hi', 'ta'] as const) assert.ok(t[l].length > 3, `${key}.${l}`);
    if (!allowed.has(key)) assert.doesNotMatch(Object.values(t).join(' '), /refund|discount|cashback|free|छूट|रिफंड|தள்ளுபடி/i, key);
  }
  assert.match(TEMPLATES.open_footer.en, /STOP/);
});

test('Gemini output outside the allowed values is dropped', () => {
  assert.equal(toUnderstanding({ intent: 'give_refund' }), null);
  const u = toUnderstanding({ intent: 'reschedule', day: 'yesterday', slot: 'midnight', language: 'xx' })!;
  assert.deepEqual([u.date, u.slot, u.language], [undefined, undefined, null]);
});

test('rate limiter: never over the limit, and chats go first', async () => {
  const l = new RateLimiter(6, 300);
  const order: string[] = [];
  const times: number[] = [];
  const go = (p: 'chat' | 'background', n: number) =>
    Array.from({ length: n }, () => l.take(p).then(() => { order.push(p); times.push(Date.now()); }));
  const jobs = [...go('background', 8), ...go('chat', 4)];
  await Promise.all(jobs);
  assert.ok(order.lastIndexOf('chat') < order.lastIndexOf('background'));
  for (const t of times) assert.ok(times.filter((x) => x >= t && x < t + 295).length <= 6);
});

test('reading a shipment back does not give false positives', () => {
  const s = {
    status: 'NDR', opted_out: false, payment_mode: 'COD', address: { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400013' }, next_attempt: null,
    timeline: [{ at: '2026-12-28T17:08:51.965Z', event: 'DELIVERY_FAILED', detail: 'evening' }],
  };
  const book = { action: 'reattempt', payload: { date: '2026-12-28', slot: 'evening', note: '' } } as const;
  assert.ok(!showsWrite(s, book), 'a date in the timeline is not a booking');
  assert.ok(showsWrite({ ...s, status: 'REATTEMPT_SCHEDULED', next_attempt: { date: '2026-12-28', slot: 'evening' } }, book));
  assert.ok(!showsWrite(s, { action: 'address', payload: { line1: '108, Civil Lines', landmark: 'SBI ATM', city: 'Mumbai', pincode: '400013' } }));
  assert.ok(showsWrite({ ...s, status: 'RTO_CONFIRMED' }, { action: 'rto', payload: { reason: 'x' } }));
  assert.ok(!showsWrite(s, { action: 'opt-out', payload: {} }));
  assert.ok(!showsWrite(s, { action: 'payment-mode', payload: { mode: 'prepaid' } }));
  assert.ok(!showsWrite(s, { action: 'rto', payload: { reason: 'x' } }));
  assert.ok(showsWrite({ ...s, opted_out: true }, { action: 'opt-out', payload: {} }));
});
