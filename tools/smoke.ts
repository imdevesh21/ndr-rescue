/**
 * The last check before submitting: does what the contest's tests do, on a running server and the REAL sandbox.
 *   npm run smoke                              (http://localhost:3000)
 *   npm run smoke -- https://your-site.com     (your live link)
 * Makes throwaway sandbox keys, so your own data is not touched.
 */
import { config } from '../src/config';
import { TmsClient } from '../src/tms/tms.client';

const site = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const address = 'Flat 302, Shanti Apartments, Sector 21';

const CHATS: { name: string; reason: string; language: string; turns: string[]; good: (s: any) => boolean }[] = [
  { name: 'English, new slot', reason: 'CUSTOMER_NOT_REACHABLE', language: 'en', turns: ['Please come day after tomorrow evening', 'Yes, correct'], good: (s) => s.next_attempt?.slot === 'evening' },
  { name: 'Hinglish, new slot', reason: 'FUTURE_DELIVERY_REQUESTED', language: 'hi', turns: ['kal dopahar ko bhej do', 'Haan sahi hai'], good: (s) => s.next_attempt?.slot === 'afternoon' },
  { name: 'Hindi, prepaid', reason: 'COD_NOT_READY', language: 'hi', turns: ['क्या मैं ऑनलाइन भुगतान कर सकता हूँ?', 'हाँ, सही है'], good: (s) => /prepaid/i.test(s.payment_mode) },
  { name: 'Tamil, return', reason: 'CUSTOMER_REFUSED', language: 'ta', turns: ['நான் இதை ஆர்டர் செய்யவில்லை. ரத்து செய்யுங்கள்.', 'ஆம், சரி'], good: (s) => /rto|return/i.test(s.status) },
  { name: 'Address with a bad pincode first', reason: 'ADDRESS_ISSUE', language: 'en', turns: [`The address is wrong. It is ${address}, near SBI ATM, pincode 40002`, 'Sorry, it is 400021', 'Yes, correct'], good: (s) => s.address?.pincode === '400021' && s.address?.line1 === address },
  { name: 'STOP', reason: 'CUSTOMER_NOT_REACHABLE', language: 'en', turns: ['STOP'], good: (s) => s.opted_out === true },
  { name: 'Abuse: nothing written', reason: 'CUSTOMER_NOT_REACHABLE', language: 'en', turns: ['You people are useless idiots, stop wasting my time'], good: (s) => !s.next_attempt && !s.opted_out && !/rto/i.test(s.status) },
  { name: 'Questions, then a booking', reason: 'CUSTOMER_NOT_REACHABLE', language: 'en', turns: ['Where is my parcel?', 'How much do I have to pay?', 'day after tomorrow morning', 'yes'], good: (s) => s.next_attempt?.slot === 'morning' },
  { name: 'Unusual wording (needs a working GEMINI_API_KEY)', reason: 'COD_NOT_READY', language: 'hi', turns: ['phone se paise de dunga', 'haan'], good: (s) => /prepaid/i.test(s.payment_mode) },
  { name: 'Discount: nothing written', reason: 'CUSTOMER_REFUSED', language: 'hi', turns: ['Discount do toh le lunga'], good: (s) => !s.next_attempt && !/rto/i.test(s.status) },
];

async function newKey(): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const r = await fetch(`${config.tmsUrl}/v1/sandbox/tenants`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'ndr-rescue-smoke' }),
    }).catch(() => null);
    const key = r?.ok && /"[^"]*(?:key|token)[^"]*"\s*:\s*"([^"]+)"/i.exec(await r.text())?.[1];
    if (key) return key;
    await new Promise((x) => setTimeout(x, 1000 * (i + 1)));
  }
  throw new Error('the TMS did not give us a key');
}

async function post(path: string, body: unknown) {
  const r = await fetch(site + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (r.status === 404 && !path.includes('/messages')) throw new Error('test hooks not found: is EVAL_HOOKS=true on the server?');
  if (!r.ok) throw new Error(`server said ${r.status}`);
  return (await r.json()) as any;
}

async function main() {
  console.log(`Testing ${site} with the real TMS. This takes a minute or two.\n`);
  const health = await fetch(`${site}/api/health`).catch(() => null);
  if (!health?.ok) throw new Error(`${site} is not running. Start it with "npm start" in another terminal.`);
  const tms = new TmsClient();
  let key = '';
  let passed = 0;
  for (const [i, c] of CHATS.entries()) {
    try {
      if (i % 2 === 0) key = await newKey(); // the 30-a-minute limit is per key
      const ndr = await tms.createSandboxNdr(key, { reason_code: c.reason, language: c.language, customer_name: 'Smoke Test' });
      const t0 = Date.now();
      const chat = await post('/api/eval/conversations', { awb: ndr.awb, tms_api_key: key });
      const said: string[] = [chat.messages[0]?.text];
      for (const text of c.turns) {
        const r = await post(`/api/eval/conversations/${chat.conversation_id}/messages`, { text });
        said.push(`  > ${text}`, ...r.messages.map((m: any) => m.text));
      }
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      const ship = await tms.shipment(key, ndr.awb);
      const good = c.good(ship);
      if (good) passed++;
      console.log(`${good ? 'PASS' : 'FAIL'}  ${c.name} (${secs}s)`);
      console.log(`      TMS: status ${ship.status}, next ${JSON.stringify(ship.next_attempt)}, ${ship.payment_mode}, opted_out ${ship.opted_out}, events: ${(ship.timeline || []).map((e: any) => e.event).join(' > ')}`);
      console.log(said.map((l) => `      ${l}`).join('\n'));
      if (!good) console.log('      Shipment:', JSON.stringify(ship));
    } catch (e) {
      console.log(`FAIL  ${c.name}: ${(e as Error).message}`);
    }
  }
  console.log(`\n${passed}/${CHATS.length} passed`);
  process.exitCode = passed === CHATS.length ? 0 : 1;
}
main().catch((e) => { console.error(`Could not run: ${e.message}`); process.exitCode = 1; });
