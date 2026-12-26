/**
 * Background jobs: poll the NDR feed, finish queued writes, send the one reminder, hand silent chats to ops.
 * We poll even though there is a webhook, because Karan (TMS engineer) says the webhook drops events.
 */
import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Ndr } from './agent/types';
import { now } from './clock';
import { config } from './config';
import { ConversationService } from './conversation.service';
import { DbService } from './db.service';
import { TmsClient, tenantOf } from './tms/tms.client';

export interface Sync { at: string; seen: number; started: number; error?: string }

@Injectable()
export class WorkerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Worker');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: DbService,
    private readonly tms: TmsClient,
    private readonly chats: ConversationService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test' || config.serverless) return; // tests and Vercel call tick() themselves
    const run = () => void this.tick(240_000).catch((e) => this.log.warn(e.message));
    this.timer = setInterval(run, 20_000);
    run();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * One burst of background work, no longer than budgetMs. Safe to call from anywhere, any number of times:
   * a row in the jobs table lets one server in, and frees itself if that server dies.
   */
  async tick(budgetMs: number): Promise<boolean> {
    const deadline = Date.now() + budgetMs;
    if (!(await this.claim('tick', budgetMs / 1000 + 60))) return false;
    const job = async (name: string, work: () => Promise<unknown>) => {
      try {
        await work();
      } catch (e) {
        this.log.warn(`${name}: ${(e as Error).message}`); // one job failing must not stop the others
      }
    };
    try {
      await job('writes', () => this.finishWrites());
      await job('reminders', () => this.reminders());
      await job('tidy', () => this.db.all(`delete from tms_calls where at < now() - interval '5 minutes'`));
      if (config.tmsKey) {
        await job('webhook', () => this.webhook());
        await job('poll', () => this.pollIfDue(deadline));
      }
    } finally {
      await this.db.all(`update jobs set until = now() + interval '15 seconds' where name='tick'`);
    }
    return true;
  }

  private claim(name: string, seconds: number) {
    return this.db.one(
      `insert into jobs (name, until) values ($1, now() + make_interval(secs => $2))
       on conflict (name) do update set until = excluded.until where jobs.until < now() returning name`,
      name, seconds,
    );
  }

  /** Once per address and key, not on every start. */
  private async webhook() {
    if (!config.publicUrl || !config.webhookSecret) return;
    const name = `webhook ${tenantOf(config.tmsKey)} ${config.publicUrl}`;
    if (!(await this.claim(name, 10 * 365 * 86400))) return;
    try {
      await this.tms.registerWebhook(config.tmsKey, `${config.publicUrl}/api/webhooks/tms/${config.webhookSecret}`);
    } catch (e) {
      await this.db.all('delete from jobs where name=$1', name); // try again next time
      throw e;
    }
  }

  private async pollIfDue(deadline: number) {
    const row = await this.db.one(`select until > now() as rest from jobs where name='poll'`);
    if (row?.rest) return;
    if (await this.pollSlice(deadline)) {
      await this.db.all(`update jobs set until = now() + make_interval(secs => $1) where name='poll'`, config.pollMinutes * 60);
    }
  }

  async lastSync(): Promise<Sync | null> {
    return (await this.db.one(`select data->'sync' as s from jobs where name='poll'`))?.s ?? null;
  }

  /**
   * Reads pages of open NDRs and starts a chat for each new one, until the pages or the time run out.
   * The next page is saved after each step, so a short burst carries on where the last one stopped.
   * Returns true when a full pass is done.
   */
  async pollSlice(deadline: number): Promise<boolean> {
    const tenant = tenantOf(config.tmsKey);
    const saved = (await this.db.one(`select data from jobs where name='poll'`))?.data ?? {};
    const same = saved.tenant === tenant && saved.next;
    let page: number | null = same ? saved.next : 1;
    const run = same ? saved.run : { seen: 0, started: 0 };
    const save = (error?: string) => {
      const sync: Sync = { at: now().toISOString(), seen: run.seen, started: run.started, ...(error ? { error } : {}) };
      return this.db.all(
        `insert into jobs (name, until, data) values ('poll', now(), $1) on conflict (name) do update set data=$1`,
        JSON.stringify({ tenant, next: page, run, sync }),
      );
    };
    try {
      do {
        const { items, next }: { items: Ndr[]; next: number | null } = await this.tms.ndrPage(config.tmsKey, page!);
        const known = await this.db.all('select ndr_id from conversations where tenant=$1 and ndr_id = any($2)', tenant, items.map((n) => n.ndr_id));
        const have = new Set(known.map((k) => k.ndr_id));
        const fresh = items.filter((n) => !have.has(n.ndr_id));
        run.seen += items.length;
        for (let i = 0; i < fresh.length; i += 8) {
          const made = await Promise.all(fresh.slice(i, i + 8).map((n) => this.startLive(n)));
          run.started += made.filter(Boolean).length;
        }
        page = next;
        await save();
      } while (page && Date.now() < deadline);
    } catch (e) {
      await save((e as Error).message);
      throw e;
    }
    return !page;
  }

  /** A whole pass in one go. */
  async poll() {
    while (!(await this.pollSlice(Date.now() + 60_000))) { /* carry on */ }
  }

  async startLive(ndr: Ndr) {
    // A test delivery made in the console already has its own chat.
    const has = await this.db.one('select 1 from conversations where tenant=$1 and ndr_id=$2', tenantOf(config.tmsKey), ndr.ndr_id);
    if (has) return null;
    return this.chats.start(ndr, config.tmsKey, 'live');
  }

  async finishWrites() {
    const rows = await this.db.all(
      `select * from tms_actions where status='pending' and not superseded and created_at < now() - interval '15 seconds' order by created_at limit 10`,
    );
    for (const a of rows) await this.chats.finishPending(a);
  }

  async reminders() {
    const ago = (min: number) => new Date(now().getTime() - min * 60_000);
    const quiet = `status in ('waiting','active') and not human and coalesce(last_in_at, started_at) <= last_out_at`;
    const due = await this.db.all(
      `select id from conversations where ${quiet} and reminded_at is null and last_out_at < $1 order by last_out_at limit 50`, ago(config.reminderMinutes),
    );
    for (const c of due) await this.chats.remind(c.id);
    const silent = await this.db.all(
      `select id from conversations where ${quiet} and reminded_at < $1 and last_out_at < $1 order by reminded_at limit 50`, ago(config.handoffMinutes),
    );
    for (const c of silent) await this.chats.giveUp(c.id);
  }
}
