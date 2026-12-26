/**
 * Every TMS write goes through here, once.
 *  1. Save the action with its Idempotency-Key BEFORE calling the TMS.
 *  2. Call. On a lost answer, retry with the same key.
 *  3. If the TMS stays down, the row stays "pending" and the worker finishes it later, same key.
 * A crash between any two steps is safe: the saved key is reused.
 */
import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Write } from '../agent/types';
import { now } from '../clock';
import { DbService } from '../db.service';
import { decrypt } from '../secrets';
import { TimelineService } from '../timeline.service';
import { TmsClient, TmsRejected } from './tms.client';

export type WriteResult =
  | { status: 'succeeded' | 'already_done' | 'pending' }
  | { status: 'rejected'; error: string }
  | { status: 'blocked' }; // a different re-attempt is already booked

export interface WriteTarget {
  id: string;
  tenant: string;
  awb: string;
  ndr_id: string;
  key_enc: string;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function describe(w: Write): string {
  switch (w.action) {
    case 'reattempt': return `re-attempt on ${w.payload.date}, ${w.payload.slot}`;
    case 'address': return 'new address';
    case 'payment-mode': return 'switch to prepaid';
    case 'rto': return `return to origin (${w.payload.reason})`;
    case 'opt-out': return 'opt-out';
  }
}

@Injectable()
export class WritebackService {
  constructor(
    private readonly db: DbService,
    private readonly tms: TmsClient,
    private readonly timeline: TimelineService,
  ) {}

  /** `replace` is only for a person in the ops console who has decided to change a booking. */
  async execute(c: WriteTarget, w: Write, replace = false): Promise<WriteResult> {
    const hash = sha(JSON.stringify(w.payload));
    const earlier = await this.db.all(
      `select * from tms_actions where tenant=$1 and awb=$2 and ndr_id=$3 and action=$4 order by created_at desc`,
      c.tenant, c.awb, c.ndr_id, w.action,
    );
    const active = earlier.find((a) => a.status !== 'rejected' && !a.superseded);
    if (active?.payload_hash === hash) {
      if (active.status === 'succeeded') return { status: 'already_done' };
      return this.perform(c, w, active.idempotency_key);
    }
    if (active && w.action === 'reattempt' && !replace) return { status: 'blocked' };
    if (active) await this.db.all('update tms_actions set superseded=true where idempotency_key=$1', active.idempotency_key);

    // The number of earlier actions is in the key, so A -> B -> A is three writes, but a retry of A is one.
    const key = 'ndr-' + sha([c.tenant, c.awb, c.ndr_id, w.action, hash, earlier.length].join('|')).slice(0, 40);
    const saved = await this.db.one(
      `insert into tms_actions (idempotency_key, conversation_id, tenant, awb, ndr_id, action, payload, payload_hash)
       values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning idempotency_key`,
      key, c.id, c.tenant, c.awb, c.ndr_id, w.action, JSON.stringify(w.payload), hash,
    );
    if (!saved) {
      // Someone else got here first. Same key: carry on with it. Otherwise a rival re-attempt is booked.
      const mine = await this.db.one('select 1 from tms_actions where idempotency_key=$1', key);
      if (!mine) return { status: 'blocked' };
    }
    return this.perform(c, w, key);
  }

  async perform(c: WriteTarget, w: Write, key: string): Promise<WriteResult> {
    await this.db.all('update tms_actions set tries=tries+1 where idempotency_key=$1', key);
    try {
      const { recovered } = await this.tms.write(decrypt(c.key_enc), c.awb, w, key);
      await this.db.all(`update tms_actions set status='succeeded', error=null, finished_at=$2 where idempotency_key=$1`, key, now());
      await this.timeline.add(c, 'tms', 'write_ok', `TMS updated: ${describe(w)}${recovered ? ' (an answer was lost on the way; checked and not repeated)' : ''}`);
      return { status: 'succeeded' };
    } catch (e) {
      const error = (e as Error).message;
      if (e instanceof TmsRejected) {
        await this.db.all(`update tms_actions set status='rejected', error=$2, finished_at=$3 where idempotency_key=$1`, key, error, now());
        await this.timeline.add(c, 'tms', 'write_rejected', `TMS refused the ${describe(w)}: ${e.detail}`);
        return { status: 'rejected', error };
      }
      await this.db.all('update tms_actions set error=$2 where idempotency_key=$1', key, error);
      await this.timeline.add(c, 'tms', 'write_pending', `TMS not answering. The ${describe(w)} is queued and will be retried.`);
      return { status: 'pending' };
    }
  }
}
