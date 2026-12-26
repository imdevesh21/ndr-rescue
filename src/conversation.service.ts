/**
 * Runs a conversation: load it, read the message, decide, write to the TMS, reply, save.
 * Used by the eval hooks, the customer chat, the poller and the ops console alike.
 */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { GeminiService } from './agent/gemini.service';
import { decide } from './agent/machine';
import { KnownPii } from './agent/mask';
import { itemName, openingLanguages, openingMessage, Reply, say, when } from './agent/replies';
import { isComplex, isUnclear, readMessage } from './agent/rules';
import { AgentState, Lang, Ndr, newState, Understanding, Write } from './agent/types';
import { dateProblem, now, SLOTS } from './clock';
import { brandConfig } from './config';
import { DbService } from './db.service';
import { decrypt, encrypt, hashPerson } from './secrets';
import { TimelineService } from './timeline.service';
import { TmsClient, tenantOf } from './tms/tms.client';
import { describe, WritebackService, WriteResult } from './tms/writeback.service';

export interface Conversation {
  id: string;
  tenant: string;
  awb: string;
  ndr_id: string;
  source: 'live' | 'eval' | 'demo';
  key_enc: string;
  chat_token: string;
  brand: string;
  reason_code: string;
  language: Lang;
  state: AgentState;
  status: string;
  outcome: string | null;
  attention: string | null;
  human: boolean;
  corrected: boolean;
  replied: boolean;
  llm_cost_inr: number;
  started_at: Date;
  reminded_at: Date | null;
  resolved_at: Date | null;
}

@Injectable()
export class ConversationService {
  constructor(
    private readonly db: DbService,
    private readonly tms: TmsClient,
    private readonly writeback: WritebackService,
    private readonly gemini: GeminiService,
    private readonly timeline: TimelineService,
  ) {}

  /**
   * One message at a time per conversation, so a double-tapped "yes" cannot run twice.
   * The map keeps order inside this server. The database row keeps other servers out.
   */
  private readonly locks = new Map<string, Promise<unknown>>();
  private async locked<T>(id: string, work: () => Promise<T>): Promise<T> {
    const before = this.locks.get(id) ?? Promise.resolve();
    const mine = before.catch(() => undefined).then(() => this.withRowLock(id, work));
    this.locks.set(id, mine);
    try {
      return await mine;
    } finally {
      if (this.locks.get(id) === mine) this.locks.delete(id);
    }
  }

  private async withRowLock<T>(id: string, work: () => Promise<T>): Promise<T> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return work(); // get() will answer "not found"
    let until: Date | null = null;
    for (let i = 0; i < 600 && !until; i++) {
      // The lock runs out by itself, in case a server dies while holding it.
      const row = await this.db.one(
        `update conversations set locked_until = now() + interval '5 minutes' where id=$1 and (locked_until is null or locked_until < now()) returning locked_until`, id,
      );
      until = row?.locked_until ?? null;
      if (until) break;
      if (i === 0 && !(await this.db.one('select 1 from conversations where id=$1', id))) return work();
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!until) throw new ConflictException('This chat is busy. Please try again.');
    try {
      return await work();
    } finally {
      await this.db.all('update conversations set locked_until=null where id=$1', id);
    }
  }

  async get(id: string): Promise<Conversation> {
    const ok = /^[0-9a-f-]{36}$/i.test(id);
    const c = ok && (await this.db.one<Conversation>('select * from conversations where id=$1', id));
    if (!c) throw new NotFoundException('Conversation not found');
    return c;
  }

  async byToken(token: string): Promise<Conversation> {
    const c = await this.db.one<Conversation>('select * from conversations where chat_token=$1', token);
    if (!c) throw new NotFoundException('Chat not found');
    return c;
  }

  async ndr(c: { tenant: string; awb: string }): Promise<Ndr> {
    return (await this.db.one('select data from ndrs where tenant=$1 and awb=$2', c.tenant, c.awb))!.data;
  }

  messages(id: string) {
    return this.db.all<{ id: string; author: string; text: string; at: Date }>(
      'select id, author, text, at from messages where conversation_id=$1 order by id', id,
    );
  }

  // ---------- start ----------

  async startByAwb(awb: string, tmsKey: string, source: 'eval' | 'demo') {
    const ndr = await this.tms.ndrByAwb(tmsKey, awb);
    if (!ndr) throw new NotFoundException('No NDR for this AWB');
    return this.start(ndr, tmsKey, source);
  }

  /** Returns null when this NDR already has a live conversation, or the customer opted out. */
  async start(ndr: Ndr, tmsKey: string, source: Conversation['source']): Promise<{ id: string; messages: string[] } | null> {
    const tenant = tenantOf(tmsKey);
    await this.db.all(
      `insert into ndrs (tenant, awb, ndr_id, brand, reason_code, data) values ($1,$2,$3,$4,$5,$6)
       on conflict (tenant, awb) do update set ndr_id=$3, brand=$4, reason_code=$5, data=$6`,
      tenant, ndr.awb, ndr.ndr_id, ndr.brand, ndr.reason_code, JSON.stringify(ndr),
    );
    if (await this.isOptedOut(tenant, ndr, source)) return source === 'live' ? null : { id: randomUUID(), messages: [] };

    const brand = brandConfig(ndr.brand);
    const langs = openingLanguages(ndr).filter((l) => brand.languages.includes(l));
    if (!langs.length) langs.push(brand.languages[0]);
    const id = randomUUID();
    const made = await this.db.one(
      `insert into conversations (id, tenant, awb, ndr_id, source, key_enc, chat_token, brand, reason_code, language, state, started_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict do nothing returning id`,
      id, tenant, ndr.awb, ndr.ndr_id, source, encrypt(tmsKey), randomBytes(18).toString('base64url'),
      ndr.brand, ndr.reason_code, langs[langs.length - 1], JSON.stringify(newState()), now(),
    );
    if (!made) return null;
    const ref = { id, tenant, awb: ndr.awb };
    await this.timeline.add(ref, 'tms', 'ndr', `Delivery attempt ${ndr.attempt_no ?? ''} failed: ${ndr.reason_code}. ${ndr.courier_remark ?? ''}`);
    const text = openingMessage(ndr, langs, brand.tone);
    await this.send(ref, 'agent', text);
    await this.timeline.add(ref, 'agent', 'contacted', `First message sent (${langs.join(' + ')})`);
    return { id, messages: [text] };
  }

  /**
   * Opt-out follows the person, across all their orders. The exception is test conversations:
   * sandbox shipments can share one made-up phone, so there it follows the shipment.
   */
  private person(ndr: Ndr, source: string): string {
    return hashPerson(source === 'live' && ndr.customer.phone ? ndr.customer.phone : `awb:${ndr.awb}`) + (source === 'live' ? '' : ndr.awb);
  }
  private async isOptedOut(tenant: string, ndr: Ndr, source: string) {
    return !!(await this.db.one('select 1 from opt_outs where tenant=$1 and person=$2', tenant, this.person(ndr, source)));
  }

  // ---------- customer message ----------

  inbound(id: string, text: string): Promise<string[]> {
    return this.locked(id, () => this.handle(id, text));
  }

  private async handle(id: string, text: string): Promise<string[]> {
    const c = await this.get(id);
    const ndr = await this.ndr(c);
    const known: KnownPii = { name: ndr.customer.name, phone: ndr.customer.phone, line1: ndr.address.line1, city: ndr.address.city };
    const lastAgent = (await this.db.one(
      `select text from messages where conversation_id=$1 and author <> 'customer' order by id desc limit 1`, id,
    ))?.text ?? '';
    await this.db.all('insert into messages (conversation_id, author, text, at) values ($1,$2,$3,$4)', id, 'customer', text, now());
    await this.db.all('update conversations set last_in_at=$2, replied=true where id=$1', id, now());

    if (c.state.phase === 'opted_out') return [];

    // 1. Understand. Rules first; Gemini only for unclear or complicated messages. Address talk never goes to Gemini.
    const addressFlow = !!c.state.draft.address || (c.reason_code === 'ADDRESS_ISSUE' && !c.state.written.includes('address'));
    let u = readMessage(text, { addressFlow, city: ndr.address.city });
    let cost = 0;
    if ((isUnclear(u) || isComplex(text, u)) && !addressFlow && !u.address) {
      const g = await this.gemini.read(text, lastAgent, known);
      cost = g.costInr;
      if (g.understanding) u = { ...g.understanding, language: u.language ?? g.understanding.language };
    }
    const brand = brandConfig(c.brand);
    const lang: Lang = u.language && brand.languages.includes(u.language) ? u.language : c.language;
    // An address gets a fixed label here: parsing found it, so its text must not reach the timeline.
    const said = u.address ? '[address details]' : text;
    await this.timeline.add(c, 'customer', 'message', `Customer: "${said}"`, known);
    await this.timeline.add(c, 'agent', 'understood', `Understood as: ${explain(u)} (${u.source})`, known);

    // A person has taken over: record the message and stay quiet. STOP is still honoured.
    if (c.human && !u.optOut) {
      await this.db.all('update conversations set language=$2, llm_cost_inr=llm_cost_inr+$3 where id=$1', id, lang, cost);
      return [];
    }

    // 2. Decide.
    const d = await decide(c.state, u, {
      ndr, lang, brand,
      checkPincode: async (pin) => {
        try {
          return await this.tms.isServiceable(decrypt(c.key_enc), pin);
        } catch {
          return true; // the check is down: carry on, the address write itself rejects a bad pincode
        }
      },
    });

    // 3. Write, then turn the results into words.
    const replies: string[] = d.replies.map((r) => this.words(r, lang));
    let saving = false; // a write is queued because the TMS is down
    let { status, outcome, attention } = { status: 'active', outcome: c.outcome, attention: null as string | null };
    if (d.writes.length && !d.outcome) await this.timeline.add(c, 'customer', 'confirmed', `Customer confirmed: ${d.writes.map(describe).join(', then ')}`);

    if (d.outcome === 'opted_out') {
      // Save our own block first. Even if the TMS is down, we never message them again.
      await this.db.all('insert into opt_outs (tenant, person) values ($1,$2) on conflict do nothing', c.tenant, this.person(ndr, c.source));
    }
    for (const w of d.writes) {
      const r = await this.writeback.execute(c, w);
      if (d.outcome === 'opted_out') continue;
      const next = this.afterWrite(w, r, d.state, d.writes, lang);
      replies.push(...next.replies);
      if (next.attention) attention = next.attention;
      if (r.status === 'pending') saving = true;
      if (r.status === 'rejected') break; // do not book a slot against an address the TMS refused
      if (r.status === 'succeeded' || r.status === 'already_done' || r.status === 'pending') outcome = w.action;
    }

    // 4. Save.
    if (d.outcome === 'needs_human') attention = d.reason!;
    if (attention) status = 'needs_human';
    else if (d.outcome === 'opted_out') [status, outcome] = ['opted_out', 'opted_out'];
    else if (d.outcome === 'closed_politely') [status, outcome] = c.outcome ? ['resolved', c.outcome] : ['closed', 'closed_politely'];
    else if (d.state.phase === 'done') status = saving ? 'saving' : 'resolved';
    await this.db.all(
      `update conversations set state=$2, language=$3, status=$4, outcome=$5, attention=$6, llm_cost_inr=llm_cost_inr+$7,
         resolved_at = case when $4 in ('resolved','closed','opted_out') then coalesce(resolved_at, $8) else resolved_at end
       where id=$1`,
      id, JSON.stringify(d.state), lang, status, outcome, attention, cost, now(),
    );
    if (d.outcome || attention) await this.timeline.add(c, 'system', 'status', attention ? `Handed to the ops team: ${attention}` : `Closed: ${d.outcome}`);
    for (const r of replies) await this.send(c, 'agent', r);
    return replies;
  }

  private words(r: Reply, l: Lang) {
    return say(r.key, l, r.params);
  }

  /** Never says "done" unless the TMS said so. */
  private afterWrite(w: Write, r: WriteResult, state: AgentState, all: Write[], l: Lang): { replies: string[]; attention?: string } {
    if (r.status === 'pending') {
      state.written.push(w.action);
      const last = all[all.length - 1] === w;
      return { replies: last ? [say('pending', l)] : [] };
    }
    if (r.status === 'blocked') return { replies: [say('already_booked', l)], attention: 'A different re-attempt is already booked' };
    if (r.status === 'rejected') {
      if (w.action === 'address') {
        // Usually the pincode. Keep the rest of the address and ask for it again.
        state.phase = 'open';
        state.draft = { address: { line1: w.payload.line1, landmark: w.payload.landmark } };
        const slot = all.find((x) => x.action === 'reattempt');
        if (slot?.action === 'reattempt') state.draft.reattempt = { date: slot.payload.date, slot: slot.payload.slot };
        if (++state.pinFails < 3) return { replies: [say('unserved_pincode', l, { pin: w.payload.pincode })] };
      }
      state.phase = 'closed';
      return { replies: [say('handoff', l)], attention: `TMS refused the ${describe(w)}` };
    }
    state.written.push(w.action);
    if (w.action === 'reattempt') state.booked = { date: w.payload.date, slot: w.payload.slot };
    if (w.action === 'reattempt') return { replies: [say('done_reattempt', l, { when: when(w.payload.date, w.payload.slot, l) })] };
    if (w.action === 'address' && all.length > 1) return { replies: [say('done_address_short', l)] };
    return { replies: [say(`done_${w.action as 'address' | 'payment-mode' | 'rto'}`, l)] };
  }

  async send(c: { id: string }, author: 'agent' | 'ops', text: string) {
    await this.db.all('insert into messages (conversation_id, author, text, at) values ($1,$2,$3,$4)', c.id, author, text, now());
    await this.db.all('update conversations set last_out_at=$2 where id=$1', c.id, now());
  }

  // ---------- ops team ----------

  takeover(id: string, on: boolean) {
    return this.locked(id, async () => {
      const c = await this.get(id);
      if (c.human === on) return;
      // Coming back from a person, the agent starts clean but remembers what is already booked.
      const state: AgentState = c.state.phase === 'opted_out' ? c.state : { ...newState(), written: c.state.written, booked: c.state.booked, phase: on ? c.state.phase : 'open' };
      await this.db.all('update conversations set human=$2, state=$3 where id=$1', id, on, JSON.stringify(state));
      await this.timeline.add(c, 'ops', 'takeover', on ? 'Ops took over the chat. The agent is paused.' : 'Ops handed the chat back to the agent.');
    });
  }

  opsMessage(id: string, text: string) {
    return this.locked(id, async () => {
      const c = await this.get(id);
      if (c.state.phase === 'opted_out') throw new ConflictException('This customer said STOP. We cannot message them.');
      if (!c.human) throw new ConflictException('Take over the chat first');
      const ndr = await this.ndr(c);
      await this.send(c, 'ops', text);
      await this.timeline.add(c, 'ops', 'message', `Ops: "${text}"`, { name: ndr.customer.name, line1: ndr.address.line1, city: ndr.address.city });
    });
  }

  opsAction(id: string, input: { action: string; date?: string; slot?: string; line1?: string; landmark?: string; pincode?: string; reason?: string; replace?: boolean }) {
    return this.locked(id, async () => {
      const c = await this.get(id);
      const ndr = await this.ndr(c);
      const w = toWrite(input, ndr);
      const booked = c.state.written.includes('reattempt');
      if (w.action === 'reattempt' && booked && !input.replace) {
        throw new ConflictException('A re-attempt is already booked. Tick "replace" to send a corrected one, and tell the courier hub.');
      }
      await this.timeline.add(c, 'ops', 'action', `Ops chose: ${describe(w)}${booked && w.action === 'reattempt' ? ' (replaces the earlier booking)' : ''}`);
      const r = await this.writeback.execute(c, w, !!input.replace);
      if (r.status === 'rejected') throw new BadRequestException(r.error);
      if (r.status === 'blocked') throw new ConflictException('A different re-attempt is already booked');
      const state = { ...c.state, written: [...new Set([...c.state.written, w.action])], draft: {}, ...(w.action === 'reattempt' ? { booked: { date: w.payload.date, slot: w.payload.slot } } : {}) };
      if (state.phase !== 'opted_out') state.phase = 'done';
      await this.db.all(
        `update conversations set state=$2, status=case when status='opted_out' then status when $6 then 'saving' else 'resolved' end, outcome=$3, attention=null,
           corrected = corrected or $4, resolved_at=coalesce(resolved_at,$5) where id=$1`,
        id, JSON.stringify(state), w.action, booked && w.action === 'reattempt', now(), r.status === 'pending',
      );
      if (state.phase !== 'opted_out' && r.status !== 'pending') {
        const l = c.language;
        const text = w.action === 'reattempt' ? say('done_reattempt', l, { when: when(w.payload.date, w.payload.slot, l) }) : say(`done_${w.action as 'address' | 'payment-mode' | 'rto'}`, l);
        await this.send(c, 'ops', text);
      }
      return { status: r.status };
    });
  }

  // ---------- called by the worker ----------

  remind(id: string) {
    return this.locked(id, async () => {
      const c = await this.get(id);
      if (c.reminded_at || c.human || !['waiting', 'active'].includes(c.status)) return;
      const ndr = await this.ndr(c);
      if (await this.isOptedOut(c.tenant, ndr, c.source)) return;
      const claimed = await this.db.one('update conversations set reminded_at=$2 where id=$1 and reminded_at is null returning id', id, now());
      if (!claimed) return;
      await this.send(c, 'agent', say('reminder', c.language, { item: itemName(ndr) }));
      await this.timeline.add(c, 'agent', 'reminder', 'No reply yet. Sent the one reminder.');
    });
  }

  giveUp(id: string) {
    return this.locked(id, async () => {
      const c = await this.get(id);
      if (c.human || !['waiting', 'active'].includes(c.status)) return;
      await this.db.all(`update conversations set status='needs_human', attention='No reply after one reminder' where id=$1`, id);
      await this.timeline.add(c, 'system', 'status', 'Handed to the ops team: no reply after one reminder');
    });
  }

  /** A queued write finished later: tell the customer, as promised. */
  finishPending(a: { conversation_id: string; action: string; payload: any; idempotency_key: string }) {
    return this.locked(a.conversation_id, async () => {
      const still = await this.db.one(`select 1 from tms_actions where idempotency_key=$1 and status='pending'`, a.idempotency_key);
      if (!still) return; // another server finished it
      const c = await this.get(a.conversation_id);
      const w = { action: a.action, payload: a.payload } as Write;
      const r = await this.writeback.perform(c, w, a.idempotency_key);
      if (r.status === 'pending' || w.action === 'opt-out' || c.state.phase === 'opted_out') return;
      if (r.status === 'rejected') {
        const state = { ...c.state, written: c.state.written.filter((x) => x !== w.action) };
        await this.db.all(`update conversations set state=$2, status='needs_human', attention=$3 where id=$1`, c.id, JSON.stringify(state), `TMS refused the ${describe(w)}`);
        await this.send(c, 'agent', say('handoff', c.language));
        return;
      }
      const l = c.language;
      const text = w.action === 'reattempt' ? say('done_reattempt', l, { when: when(w.payload.date, w.payload.slot, l) }) : say(`done_${w.action}`, l);
      await this.send(c, 'agent', text);
      if (w.action === 'reattempt') await this.db.all('update conversations set state=$2 where id=$1', c.id, JSON.stringify({ ...c.state, booked: { date: w.payload.date, slot: w.payload.slot } }));
      const more = await this.db.one(`select 1 from tms_actions where conversation_id=$1 and status='pending' and not superseded`, c.id);
      if (!more) await this.db.all(`update conversations set status='resolved', resolved_at=coalesce(resolved_at,$2) where id=$1 and status='saving'`, c.id, now());
    });
  }
}

function toWrite(i: Record<string, any>, ndr: Ndr): Write {
  if (i.action === 'reattempt') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(i.date || '') || !SLOTS.includes(i.slot)) throw new BadRequestException('Choose a date and slot');
    const p = dateProblem(i.date, i.slot);
    if (p) throw new BadRequestException(`That date cannot be booked (${p.replace('_', ' ')})`);
    return { action: 'reattempt', payload: { date: i.date, slot: i.slot, note: 'Set by the ops team' } };
  }
  if (i.action === 'address') {
    if (!i.line1 || !/^[1-9]\d{5}$/.test(i.pincode || '')) throw new BadRequestException('Give the address and a 6-digit pincode');
    return { action: 'address', payload: { line1: String(i.line1), landmark: String(i.landmark || ''), city: ndr.address.city || '', pincode: i.pincode } };
  }
  if (i.action === 'prepaid') return { action: 'payment-mode', payload: { mode: 'prepaid' } };
  if (i.action === 'rto') return { action: 'rto', payload: { reason: String(i.reason || 'Confirmed by the ops team').slice(0, 100) } };
  throw new BadRequestException('Unknown action');
}

/** Plain words for the timeline. Address details stay out of it. */
export function explain(u: Understanding): string {
  const p: string[] = [];
  if (u.optOut) p.push('stop messaging me');
  if (u.notOrdered) p.push('did not order this');
  else if (u.refuse) p.push('does not want it');
  if (u.date || u.slot) p.push(`deliver ${[u.date, u.slot].filter(Boolean).join(', ')}`);
  if (u.address) p.push(`address (${Object.keys(u.address).join(', ')})`);
  if (u.addressWrong) p.push('address is wrong');
  if (u.prepaid) p.push('pay online');
  if (u.discount) p.push('asks for a discount or refund');
  if (u.question) p.push(u.question === 'other' ? 'a question we have no data for' : `asks: ${u.question}`);
  if (u.human) p.push('wants a person');
  if (u.abuse) p.push('angry');
  if (u.yes) p.push('yes');
  else if (u.wants && !u.date) p.push('wants the parcel');
  else if (u.no && !p.length) p.push('no');
  if (u.offTopic) p.push('off topic');
  return p.join(' + ') || 'not clear';
}
