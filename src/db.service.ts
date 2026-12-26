/** Postgres (Neon) when DATABASE_URL is set. Otherwise PGlite, a real Postgres in-process, for local runs and tests. */
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Pool } from 'pg';
import { config } from './config';

const SCHEMA = `
create table if not exists ndrs (
  tenant text not null,
  awb text not null,
  ndr_id text not null,
  brand text not null,
  reason_code text not null,
  data jsonb not null,
  created_at timestamptz not null default now(),
  primary key (tenant, awb)
);

create table if not exists conversations (
  id uuid primary key,
  tenant text not null,
  awb text not null,
  ndr_id text not null,
  source text not null,                     -- live | eval | demo
  key_enc text not null,                    -- the TMS key, encrypted
  chat_token text not null unique,          -- secret in the customer's chat link
  brand text not null,
  reason_code text not null,
  language text not null,
  state jsonb not null,
  status text not null default 'waiting',   -- waiting | active | saving | resolved | needs_human | closed | opted_out
  outcome text,                             -- reattempt | address | payment-mode | rto | opted_out | closed_politely
  attention text,                           -- why a person is needed
  human boolean not null default false,     -- an ops agent has taken over
  corrected boolean not null default false, -- ops replaced a booking the agent made
  replied boolean not null default false,
  llm_cost_inr double precision not null default 0,
  started_at timestamptz not null,
  last_out_at timestamptz,
  last_in_at timestamptz,
  reminded_at timestamptz,
  resolved_at timestamptz
);
-- One live conversation per NDR, even if the webhook and the poll arrive together.
create unique index if not exists one_live_conversation on conversations (tenant, ndr_id) where source = 'live';
create index if not exists conversations_status on conversations (status, started_at desc);

create table if not exists messages (
  id bigserial primary key,
  conversation_id uuid not null references conversations(id),
  author text not null,                     -- customer | agent | ops
  text text not null,
  at timestamptz not null
);
create index if not exists messages_conversation on messages (conversation_id, id);

create table if not exists tms_actions (
  idempotency_key text primary key,
  conversation_id uuid not null references conversations(id),
  tenant text not null,
  awb text not null,
  ndr_id text not null,
  action text not null,
  payload jsonb not null,
  payload_hash text not null,
  status text not null default 'pending',   -- pending | succeeded | rejected
  superseded boolean not null default false,
  tries int not null default 0,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
-- The database itself refuses a second active re-attempt for the same failed delivery.
create unique index if not exists no_double_reattempt on tms_actions (tenant, awb, ndr_id)
  where action = 'reattempt' and status <> 'rejected' and not superseded;

create table if not exists timeline (
  id bigserial primary key,
  tenant text not null,
  awb text not null,
  conversation_id uuid,
  actor text not null,                      -- customer | agent | ops | tms | system
  kind text not null,
  summary text not null,
  at timestamptz not null
);
create index if not exists timeline_awb on timeline (tenant, awb, id);

-- Chat lock: one message at a time per chat, even with several servers.
alter table conversations add column if not exists locked_until timestamptz;

-- Shared rate limit: every TMS call made in the last minute, by all servers.
create table if not exists tms_calls (
  tenant text not null,
  at timestamptz not null default now()
);
create index if not exists tms_calls_recent on tms_calls (tenant, at);

-- Background jobs: who is running one, until when, and where the last run stopped.
create table if not exists jobs (
  name text primary key,
  until timestamptz not null default now(),
  data jsonb not null default '{}'
);

create table if not exists opt_outs (
  tenant text not null,
  person text not null,                     -- hashed phone, never the number
  at timestamptz not null default now(),
  primary key (tenant, person)
);
`;

/** Raise this when SCHEMA changes. It lets a cold start skip the setup. */
const SCHEMA_VERSION = '2';

type Query = (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>;

@Injectable()
export class DbService implements OnModuleInit, OnModuleDestroy {
  private run!: Query;
  private stop: () => Promise<unknown> = async () => undefined;

  async onModuleInit() {
    if (config.databaseUrl) {
      const pool = new Pool({ connectionString: config.databaseUrl, max: 8, idleTimeoutMillis: 10_000 });
      pool.on('error', () => undefined); // Neon closes idle connections; the pool reconnects by itself
      this.run = (sql, params) => pool.query(sql, params as any[]);
      this.stop = () => pool.end();
      await this.setUp((sql) => pool.query(sql));
    } else if (config.serverless) {
      throw new Error('Set DATABASE_URL: this server has no disk of its own');
    } else {
      const { PGlite } = await import('@electric-sql/pglite');
      const lite = new PGlite(process.env.NODE_ENV === 'test' ? undefined : './.data');
      this.run = (sql, params) => lite.query(sql, params as any[]);
      this.stop = () => lite.close();
      await lite.exec(SCHEMA);
    }
  }

  /** Several servers can start together and trip over each other's "create table", so try a few times. */
  private async setUp(run: (sql: string) => Promise<unknown>) {
    for (let i = 0; ; i++) {
      try {
        const have = await this.one(`select to_regclass('jobs') as t`);
        const v = have?.t && (await this.one(`select data->>'v' as v from jobs where name='schema'`));
        if (v?.v === SCHEMA_VERSION) return;
        await run(SCHEMA);
        await this.all(`insert into jobs (name, data) values ('schema', $1) on conflict (name) do update set data=$1`, JSON.stringify({ v: SCHEMA_VERSION }));
        return;
      } catch (e) {
        if (i === 4) throw e;
        await new Promise((r) => setTimeout(r, 300 * (i + 1)));
      }
    }
  }

  onModuleDestroy() {
    return this.stop();
  }

  async all<T = any>(sql: string, ...params: unknown[]): Promise<T[]> {
    return (await this.run(sql, params)).rows;
  }

  async one<T = any>(sql: string, ...params: unknown[]): Promise<T | null> {
    return (await this.all<T>(sql, ...params))[0] ?? null;
  }
}
