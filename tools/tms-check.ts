/**
 * Checks our client against the REAL sandbox: npm run tms:check
 * Uses TMS_API_KEY, or creates a sandbox key if there is none and prints it for your .env.
 * Prints response shapes, so differences from our mock are easy to see.
 */
import { addDays, dateProblem, today } from '../src/clock';
import { config } from '../src/config';
import { showsWrite, TmsClient } from '../src/tms/tms.client';

const shape = (v: any): any =>
  Array.isArray(v) ? (v.length ? [shape(v[0])] : []) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : typeof v === 'string' && v.length > 40 ? 'string' : v;
const show = (name: string, v: unknown) => console.log(`\n${name}\n${JSON.stringify(shape(v), null, 2).slice(0, 1800)}`);
const find = (v: any): string | undefined => {
  for (const [k, x] of Object.entries(v || {})) {
    if (typeof x === 'string' && /key|token/i.test(k)) return x;
    if (x && typeof x === 'object') { const f = find(x); if (f) return f; }
  }
};

async function main() {
  let key = config.tmsKey;
  if (!key) {
    const r = await fetch(`${config.tmsUrl}/v1/sandbox/tenants`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'ndr-rescue' }) });
    const body: any = await r.json();
    key = find(body) || '';
    if (!key) return show('Could not find the key in this answer', body);
    console.log(`Add this line to your .env:\nTMS_API_KEY=${key}`);
  }
  const tms = new TmsClient();
  const results: [string, boolean][] = [];
  const ok = (name: string, pass: boolean) => { results.push([name, pass]); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`); };

  const raw = async (path: string) => (await fetch(config.tmsUrl + path, { headers: { authorization: `Bearer ${key}` } })).json().catch(() => 'not JSON');
  show('GET /v1/ndr (raw)', await raw('/v1/ndr?status=open&page=1&per_page=1'));

  const ndr = await tms.createSandboxNdr(key, { reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', customer_name: 'Check Customer' });
  ok('create and read a test NDR', !!ndr.awb && !!ndr.reason_code);
  show('Test NDR', ndr);
  const served: string[] = [];
  const notServed: string[] = [];
  for (const p of ['400021', '110016', '560038', '500032', '411021', '226010', '800012', '600020', '641012']) (await tms.isServiceable(key, p) ? served : notServed).push(p);
  ok(`pincodes from the contest's sample chats are served${notServed.length ? ` (not served: ${notServed.join(', ')})` : ''}`, !notServed.length);
  ok('pincode 999999 is not served', !(await tms.isServiceable(key, '999999')));
  show('GET /v1/pincodes/400021 (raw)', await raw('/v1/pincodes/400021'));
  show('Shipment before', await tms.shipment(key, ndr.awb));

  let date = addDays(today(), 1);
  if (dateProblem(date, 'evening')) date = addDays(date, 1);
  const w = { action: 'reattempt' as const, payload: { date, slot: 'evening' as const, note: 'Sandbox check' } };
  await tms.write(key, ndr.awb, w, `check-${ndr.awb}`);
  await tms.write(key, ndr.awb, w, `check-${ndr.awb}`);
  const after = await tms.shipment(key, ndr.awb);
  show('Shipment after the same re-attempt was sent twice with one Idempotency-Key', after);
  const events = (after?.timeline || []) as { event?: string }[];
  console.log('\nFull timeline of that shipment:\n' + JSON.stringify(events, null, 2));
  const booked = events.filter((e) => /re-?_?attempt/i.test(String(e.event))).length;
  if (booked) ok(`the re-attempt is in the timeline once (found ${booked})`, booked === 1);
  else console.log('NOTE  the timeline does not list re-attempts, so it cannot prove there was only one');
  ok('we can see our write when reading the shipment back', showsWrite(after, w));
  let first = 0;
  for await (const page of tms.ndrPages(key)) { first = page.length; break; }
  ok('the NDR feed gives a page of events', first > 0);
  console.log(`\n${results.filter((r) => r[1]).length}/${results.length} checks passed`);
}
main().catch((e) => { console.error('Check failed:', e.message); process.exit(1); });
