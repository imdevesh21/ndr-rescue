/**
 * The decision maker. Given where the conversation is and what the customer meant, it returns
 * what to say and what to write to the TMS. It does no I/O except the pincode check passed in,
 * so every rule here can be unit-tested.
 *
 * One rule matters most: nothing except an opt-out is written until the customer says yes.
 */
import { addDays, dateProblem, nearestValid, Slot, today } from '../clock';
import { BrandConfig } from '../config';
import { mergeLine1 } from './address';
import { addressLine, itemName, Reply, when, WHY } from './replies';
import { AgentState, Draft, Lang, Ndr, Understanding, Write } from './types';

export type Outcome = 'opted_out' | 'closed_politely' | 'needs_human' | null;

export interface Decision {
  state: AgentState;
  replies: Reply[];
  writes: Write[];
  outcome: Outcome;
  reason?: string; // why a human is needed
}

export interface MachineContext {
  ndr: Ndr;
  lang: Lang;
  brand: BrandConfig;
  checkPincode: (pin: string) => Promise<boolean>;
}

const MAX_MISSES = 3;

export async function decide(prev: AgentState, u: Understanding, ctx: MachineContext): Promise<Decision> {
  const s: AgentState = structuredClone(prev);
  const { ndr, lang, brand } = ctx;
  const out = (replies: Reply[], extra: Partial<Decision> = {}): Decision => ({ state: s, replies, writes: [], outcome: null, ...extra });
  const human = (reason: string, key: Reply['key'] = 'handoff') => {
    s.phase = 'closed';
    s.draft = {};
    return out([{ key }], { outcome: 'needs_human', reason });
  };

  // 1. STOP always wins.
  if (s.phase === 'opted_out') return out([]);
  if (u.optOut) {
    s.phase = 'opted_out';
    s.draft = {};
    return out([{ key: 'opted_out' }], { outcome: 'opted_out', writes: [{ action: 'opt-out', payload: {} }] });
  }

  const wasConfirming = s.phase === 'confirming';
  // Short answers mean different things depending on what we just asked.
  if (u.no && !u.wants && s.landmarkAsked && s.draft.address && s.draft.address.landmark === undefined) u = { ...u, noLandmark: true };
  if (u.no && !u.wants && !u.abuse && s.phase === 'open' && ndr.reason_code === 'CUSTOMER_REFUSED' && !u.date && !u.slot && !u.discount) u = { ...u, refuse: true };
  const usable = !!(u.date || u.slot || u.address || u.prepaid || u.refuse || u.addressWrong || (u.noLandmark && s.landmarkAsked));

  // 2. Anger without a request: apologise once and leave. An angry message with a day in it is still a booking.
  if (u.abuse && !usable && !u.wants && !(wasConfirming && u.yes)) {
    s.phase = 'closed';
    s.draft = {};
    return out(prev.phase === 'closed' ? [] : [{ key: 'abuse' }], { outcome: 'closed_politely' });
  }
  if (u.human && !usable) return human('Customer asked for a person');

  // A question gets an answer, then we return to where we were. It never counts as a yes.
  if (u.question && !usable && !u.human) {
    s.misses = 0;
    return out([...answer(s, u.question, ctx), ...nextStep(s, ctx)]);
  }

  // 3. A clear yes to our question, with nothing new in the message: write it.
  if (wasConfirming && u.yes && !u.discount && sameAsDraft(u, s.draft)) {
    const writes = toWrites(s.draft, ndr);
    s.draft = {};
    s.phase = 'done';
    s.misses = 0;
    return out([], { writes });
  }

  // 4. After a booking, a second booking could send the courier twice. A person decides that.
  if (s.written.includes('rto') && (usable || u.wants)) return human('Customer wants a change after the return was confirmed', 'already_booked');
  if (s.written.includes('reattempt') && (u.date || u.slot || u.refuse)) {
    return human('Customer wants to change a booked re-attempt', 'already_booked');
  }

  const intro: Reply[] = u.discount ? [{ key: 'no_promise_short' }] : [];

  // 5. Fold the new information into the draft.
  if (u.refuse) {
    if (!brand.actions.includes('rto')) return human('Return requested, but this brand does not allow the bot to return');
    s.draft = { rto: u.notOrdered ? 'not_ordered' : 'refused' };
    s.phase = 'confirming';
    s.misses = 0;
    return out([...intro, { key: u.notOrdered ? 'confirm_rto_not_ordered' : 'confirm_rto_refused' }]);
  }

  if (usable || (u.wants && !u.discount)) {
    delete s.draft.rto;
    s.misses = 0;
  }

  if (u.address || u.addressWrong || (u.noLandmark && s.draft.address)) {
    if (!brand.actions.includes('address')) return human('Address change requested, but this brand does not allow it');
    const ask = await foldAddress(s, u, ctx);
    if (ask === 'human') return human('Customer cannot give a pincode we serve');
    if (ask) {
      foldSlot(s, u);
      s.phase = 'open';
      return out([...intro, ask]);
    }
  }

  if (u.prepaid && !u.date && !u.slot) {
    if (s.written.includes('payment-mode')) return out([{ key: 'already_done' }]);
    if (!brand.actions.includes('prepaid')) {
      const r = suggestDefault(s, 'afternoon');
      return out([...intro, { key: 'prepaid_not_allowed' }, { key: 'suggest_reattempt', params: { when: when(r.date, r.slot, lang) } }]);
    }
    s.draft.prepaid = true;
    delete s.draft.reattempt;
  }

  const notes: Reply[] = foldSlot(s, u);

  // 6. Something to confirm: read it all back in one message.
  if (usable && hasDraft(s.draft)) {
    if (s.draft.address && !isComplete(s.draft.address)) return out([...intro, ...notes, nextAddressQuestion(s, ndr)!]);
    s.phase = 'confirming';
    return out([...intro, ...notes, ...readBack(s.draft, ctx, notes.length > 0 || !u.date)]);
  }

  // 7. No new details in the message.
  if (u.discount) {
    s.phase = wasConfirming ? 'confirming' : 'open';
    if (wasConfirming) return out([...intro, ...readBack(s.draft, ctx, true)]);
    return out([{ key: 'no_promise' }]);
  }
  if (wasConfirming && u.no) {
    s.phase = 'open';
    s.draft = {};
    return out([{ key: 'what_to_change' }]);
  }
  if (s.phase === 'done') return out([{ key: 'already_done' }]);

  if (u.wants || (u.yes && !wasConfirming)) {
    if (ndr.reason_code === 'ADDRESS_ISSUE' && !s.written.includes('address')) return out([nextAddressQuestion(s, ndr) || { key: 'ask_address' }]);
    const r = suggestDefault(s, 'morning');
    return out([{ key: 'suggest_reattempt', params: { when: when(r.date, r.slot, lang) } }]);
  }

  // 8. Off-topic or not understood: steer back, and hand over after a few tries.
  s.misses++;
  if (s.misses >= MAX_MISSES) return human('The agent could not understand the customer');
  if (wasConfirming) return out(readBack(s.draft, ctx, true));
  if (ndr.reason_code === 'ADDRESS_ISSUE' && !u.offTopic) return out([nextAddressQuestion(s, ndr) || { key: 'ask_address' }]);
  if (!u.offTopic) return out([{ key: 'not_understood' }, ...nextStep(s, ctx)]);
  return out([{ key: 'redirect', params: { item: itemName(ndr) } }]);
}

// ---------- questions ----------

/** Facts come only from the shipment. If we do not know, we say so. */
function answer(s: AgentState, q: NonNullable<Understanding['question']>, { ndr, lang }: MachineContext): Reply[] {
  const params = { item: itemName(ndr), brand: ndr.brand, awb: ndr.awb, amount: String(ndr.cod_amount ?? ''), pin: ndr.address.pincode || '' };
  switch (q) {
    case 'status':
      if (s.written.includes('rto')) return [{ key: 'answer_returning' }];
      if (s.booked) return [{ key: 'answer_booked', params: { ...params, when: when(s.booked.date, s.booked.slot, lang) } }];
      return [{ key: 'answer_status', params: { ...params, why: WHY[ndr.reason_code]?.[lang] ?? '' } }];
    case 'amount':
      if (!ndr.cod_amount) return [{ key: 'answer_unknown' }];
      return [{ key: s.written.includes('payment-mode') || ndr.payment_mode !== 'COD' ? 'answer_amount_online' : 'answer_amount', params }];
    case 'item': return [{ key: 'answer_item', params }];
    case 'who': return [{ key: 'answer_who', params }];
    case 'address': return [params.pin && !s.written.includes('address') ? { key: 'answer_address', params } : { key: 'answer_unknown' }];
    case 'greeting': return [{ key: 'hello', params }];
    case 'thanks': return [{ key: 'welcome' }];
    case 'other': return [{ key: 'answer_unknown' }];
  }
}

/** After an answer: repeat the open question, or say nothing more if the matter is settled. */
function nextStep(s: AgentState, ctx: MachineContext): Reply[] {
  if (s.phase === 'confirming') return readBack(s.draft, ctx, true);
  if (s.phase !== 'open') return [];
  if (s.draft.address || ctx.ndr.reason_code === 'ADDRESS_ISSUE') return [nextAddressQuestion(s, ctx.ndr) ?? { key: 'ask_address' }];
  return [{ key: ctx.ndr.reason_code === 'COD_NOT_READY' && ctx.brand.actions.includes('prepaid') ? 'ask_cod' : 'ask_day' }];
}

// ---------- draft helpers ----------

const hasDraft = (d: Draft) => !!(d.reattempt || d.address || d.prepaid || d.rto);
const isComplete = (a: NonNullable<Draft['address']>) => !!(a.line1 && a.pincode && a.landmark !== undefined);

/** "Yes" and "Yes, tomorrow evening" (what we just asked) both confirm. "Yes but Monday" does not. */
function sameAsDraft(u: Understanding, d: Draft): boolean {
  if (u.refuse && !d.rto) return false;
  if (u.date && u.date !== d.reattempt?.date) return false;
  if (u.slot && u.slot !== d.reattempt?.slot) return false;
  if (u.prepaid && !d.prepaid) return false;
  if (u.addressWrong) return false;
  const a = u.address;
  if (a && (a.badPincode || (a.pincode && a.pincode !== d.address?.pincode) || (a.line1 && a.line1 !== d.address?.line1))) return false;
  return hasDraft(d);
}

/** Puts the asked day and slot in the draft, moved to the nearest day the TMS accepts. Returns why it moved. */
function foldSlot(s: AgentState, u: Understanding): Reply[] {
  if (!u.date && !u.slot) return [];
  const slot: Slot = u.slot || s.draft.reattempt?.slot || 'morning';
  const wanted = u.date || s.draft.reattempt?.date || firstDay(slot);
  const problem = dateProblem(wanted, slot);
  delete s.draft.prepaid;
  s.draft.reattempt = { date: nearestValid(wanted, slot), slot };
  if (!problem || problem === 'past') return [];
  return [{ key: `why_${problem}` }];
}

/** With no day given we offer tomorrow, not today: the courier's run for today is usually out. */
const firstDay = (slot: Slot) => nearestValid(addDays(today(), 1), slot);

function suggestDefault(s: AgentState, slot: Slot) {
  const r = { date: firstDay(slot), slot };
  s.draft.reattempt = r;
  s.phase = 'confirming';
  return r;
}

type Need = 'line1' | 'landmark' | 'pincode';

/** What the courier's remark says is missing. The rest of the address on file can stay. */
function required(ndr: Ndr): Need[] {
  const r = (ndr.courier_remark || '').toLowerCase();
  if (r.includes('pincode')) return ['pincode'];
  if (r.includes('house')) return ['line1'];
  if (r.includes('landmark')) return ['landmark'];
  return [];
}

async function foldAddress(s: AgentState, u: Understanding, ctx: MachineContext): Promise<Reply | 'human' | null> {
  const a = (s.draft.address ??= {});
  const given = u.address || {};
  if (given.line1) a.line1 = mergeLine1(given.line1, ctx.ndr.address.line1);
  if (given.landmark) a.landmark = given.landmark;
  if (u.noLandmark && s.landmarkAsked && !a.landmark) a.landmark = '';

  if (given.badPincode) {
    delete a.pincode;
    return ++s.pinFails >= MAX_MISSES ? 'human' : { key: 'bad_pincode', params: { pin: given.badPincode } };
  }
  if (given.pincode) {
    if (!(await ctx.checkPincode(given.pincode))) {
      delete a.pincode;
      return ++s.pinFails >= MAX_MISSES ? 'human' : { key: 'unserved_pincode', params: { pin: given.pincode } };
    }
    a.pincode = given.pincode;
  }
  return nextAddressQuestion(s, ctx.ndr);
}

/** Next missing piece, or null when the address is ready to confirm. Fills gaps from the address on file. */
function nextAddressQuestion(s: AgentState, ndr: Ndr): Reply | null {
  const a = (s.draft.address ??= {});
  const need = required(ndr);
  const nothingYet = !a.line1 && !a.pincode && !a.landmark;
  if (nothingYet) return { key: 'ask_address' };

  // A brand new line1 needs its own pincode and landmark: the old ones may belong to the old place.
  const moved = !!a.line1 && a.line1.includes(',') && !a.line1.endsWith((ndr.address.line1 || '\0').replace(/^[^,]*,\s*/, ''));
  if (!a.line1) {
    if (need.includes('line1') || !ndr.address.line1) return { key: 'ask_house' };
    a.line1 = ndr.address.line1;
  }
  if (!a.pincode) {
    if (moved || need.includes('pincode') || s.pinFails || !ndr.address.pincode) return { key: 'ask_pincode' };
    a.pincode = ndr.address.pincode;
  }
  if (a.landmark === undefined) {
    if (!s.landmarkAsked && (moved || need.includes('landmark'))) {
      s.landmarkAsked = true;
      return { key: 'ask_landmark' };
    }
    a.landmark = ndr.address.landmark || '';
  }
  return null;
}

function readBack(d: Draft, ctx: MachineContext, suggest: boolean): Reply[] {
  if (d.rto) return [{ key: d.rto === 'not_ordered' ? 'confirm_rto_not_ordered' : 'confirm_rto_refused' }];
  const r: Reply[] = [];
  if (d.address) r.push({ key: 'confirm_address', params: { address: addressLine(d.address, ctx.ndr.address.city) } });
  if (d.prepaid) r.push({ key: 'confirm_prepaid' });
  if (d.reattempt) {
    const params = { when: when(d.reattempt.date, d.reattempt.slot, ctx.lang) };
    r.push({ key: suggest ? 'suggest_reattempt' : 'confirm_reattempt', params });
  }
  return r;
}

function toWrites(d: Draft, ndr: Ndr): Write[] {
  if (d.rto) return [{ action: 'rto', payload: { reason: d.rto === 'not_ordered' ? 'Customer says they did not order this' : 'Customer refused the order' } }];
  const w: Write[] = [];
  // Address goes first, so the courier never gets a new slot with the old address.
  if (d.address) {
    w.push({
      action: 'address',
      payload: { line1: d.address.line1!, landmark: d.address.landmark || '', city: ndr.address.city || '', pincode: d.address.pincode! },
    });
  }
  if (d.prepaid) w.push({ action: 'payment-mode', payload: { mode: 'prepaid' } });
  if (d.reattempt) w.push({ action: 'reattempt', payload: { ...d.reattempt, note: 'Confirmed by customer on chat' } });
  return w;
}
