import brandRules from '../config/brands.json';

const num = (k: string, d: number) => (process.env[k] ? Number(process.env[k]) : d);

/** Read lazily (getters) so tests can change env vars before boot. */
export const config = {
  get port() { return num('PORT', 3000); },
  get databaseUrl() { return process.env.DATABASE_URL || ''; },
  get tmsUrl() { return (process.env.TMS_URL || 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/, ''); },
  get tmsKey() { return process.env.TMS_API_KEY || ''; },
  /** The TMS allows 30 a minute. We stay under it because the clocks never match exactly. */
  get tmsPerMinute() { return num('TMS_PER_MINUTE', 28); },
  get tmsTimeoutMs() { return num('TMS_TIMEOUT_MS', 8000); },
  get geminiKey() { return process.env.GEMINI_API_KEY || ''; },
  get geminiModel() { return process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'; },
  /** USD per million tokens, used only for the cost metric. */
  get priceIn() { return num('GEMINI_PRICE_IN', 0.3); },
  get priceOut() { return num('GEMINI_PRICE_OUT', 2.5); },
  get usdInr() { return num('USD_INR', 90); },
  get evalHooks() { return process.env.EVAL_HOOKS === 'true'; },
  get opsPassword() { return process.env.OPS_PASSWORD || ''; },
  get appSecret() { return process.env.APP_SECRET || ''; },
  get publicUrl() {
    const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL; // set by Vercel itself
    return (process.env.PUBLIC_URL || (vercel ? `https://${vercel}` : '')).replace(/\/$/, '');
  },
  /** On Vercel there is no always-on process, so background work runs in short bursts. */
  get serverless() { return !!process.env.VERCEL; },
  get cronSecret() { return process.env.CRON_SECRET || ''; },
  get webhookSecret() { return process.env.WEBHOOK_SECRET || ''; },
  get pollMinutes() { return num('POLL_MINUTES', 5); },
  get reminderMinutes() { return num('REMINDER_MINUTES', 30); },
  get handoffMinutes() { return num('HANDOFF_MINUTES', 30); },
};

export interface BrandConfig {
  tone: 'friendly' | 'formal';
  actions: ('reattempt' | 'address' | 'prepaid' | 'rto')[];
  languages: ('en' | 'hinglish' | 'hi' | 'ta')[];
}

const brands = brandRules as Record<string, Partial<BrandConfig>>;

/** Per-brand rules from config/brands.json. "default" fills any gaps. */
export function brandConfig(brand: string): BrandConfig {
  return { ...(brands.default as BrandConfig), ...(brands[brand] || {}) };
}
