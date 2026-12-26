import { Injectable } from '@nestjs/common';
import { DbService } from '../db.service';

/**
 * Rescued = the customer agreed to a new slot, address or online payment, and the TMS accepted it.
 * It does not mean delivered: that needs the courier's result, which arrives later.
 */
const RESCUED = `(status='resolved' and outcome in ('reattempt','address','payment-mode'))`;

const SUMS = `
  count(*)::int as contacted,
  (count(*) filter (where replied))::int as replied,
  (count(*) filter (where status in ('resolved','closed','opted_out')))::int as resolved,
  (count(*) filter (where ${RESCUED}))::int as rescued,
  (count(*) filter (where outcome='rto'))::int as returned,
  (count(*) filter (where status='needs_human'))::int as needs_human,
  (count(*) filter (where status='opted_out'))::int as opted_out,
  (count(*) filter (where outcome='reattempt'))::int as booked,
  (count(*) filter (where corrected))::int as corrected,
  coalesce(sum(llm_cost_inr),0)::float as cost_inr,
  (percentile_cont(0.5) within group (order by extract(epoch from resolved_at - started_at)) filter (where resolved_at is not null))::float as median_seconds`;

@Injectable()
export class MetricsService {
  constructor(private readonly db: DbService) {}

  async get(source?: string) {
    const live = ['live', 'eval', 'demo'].includes(source || '') ? source! : null;
    const filter = live ? 'where source=$1' : '';
    const params = live ? [live] : [];
    const total = await this.db.one(`select ${SUMS} from conversations ${filter}`, ...params);
    const group = (col: string) => this.db.all(`select ${col} as name, ${SUMS} from conversations ${filter} group by ${col} order by 2 desc`, ...params);
    return { total: withRates(total), byReason: (await group('reason_code')).map(withRates), byLanguage: (await group('language')).map(withRates) };
  }
}

const pct = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 10 : null);

function withRates(r: any) {
  return {
    ...r,
    rescued_pct: pct(r.rescued, r.contacted),
    reply_pct: pct(r.replied, r.contacted),
    wrong_reschedule_pct: pct(r.corrected, r.booked),
    cost_per_rescue_inr: r.rescued ? r.cost_inr / r.rescued : null,
  };
}
