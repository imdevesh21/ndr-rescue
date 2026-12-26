/**
 * Prepares every setting for the live site: npm run vercel:env
 * Writes .env.vercel (never committed). Copy all of it into Vercel's environment variables form.
 * Safe to run again: values made before are kept.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { config } from '../src/config';

const FILE = '.env.vercel';
const parse = (path: string): Record<string, string> =>
  !existsSync(path) ? {} : Object.fromEntries(
    readFileSync(path, 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
  );

/** The live site gets its own TMS key, so your laptop does not eat into its 30 calls a minute. */
async function newTmsKey(): Promise<string> {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`${config.tmsUrl}/v1/sandbox/tenants`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'ndr-rescue-live' }),
    }).catch(() => null);
    const key = r?.ok && /"[^"]*(?:key|token)[^"]*"\s*:\s*"([^"]+)"/i.exec(await r.text())?.[1];
    if (key) return key;
    await new Promise((x) => setTimeout(x, 1000));
  }
  return '';
}

async function main() {
  const local = parse('.env');
  const old = parse(FILE);
  const random = (bytes: number) => randomBytes(bytes).toString('hex');
  const strong = (local.OPS_PASSWORD || '').length >= 10 ? local.OPS_PASSWORD : '';
  const env: Record<string, string> = {
    // Not taken from .env: the laptop must never share the live database.
    DATABASE_URL: old.DATABASE_URL || '',
    TMS_API_KEY: old.TMS_API_KEY || (await newTmsKey()) || local.TMS_API_KEY || '',
    GEMINI_API_KEY: local.GEMINI_API_KEY || old.GEMINI_API_KEY || '',
    GEMINI_MODEL: local.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    OPS_PASSWORD: old.OPS_PASSWORD || strong || random(6),
    APP_SECRET: old.APP_SECRET || random(32),
    CRON_SECRET: old.CRON_SECRET || random(24),
    WEBHOOK_SECRET: old.WEBHOOK_SECRET || random(24),
    EVAL_HOOKS: 'true',
    POLL_MINUTES: '15',
  };
  writeFileSync(FILE, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  const missing = Object.entries(env).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    console.log(`${FILE} is made. Still empty: ${missing.join(', ')}. Open ${FILE} and fill in ${missing.length > 1 ? 'those lines' : 'that line'}, then copy everything into Vercel.`);
  } else {
    console.log(`Ready. Open ${FILE} and copy everything into Vercel. Your live console password is OPS_PASSWORD in that file.`);
  }
}
void main();
