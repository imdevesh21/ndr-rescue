import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from './config';

function secret(): string {
  if (config.appSecret) return config.appSecret;
  if (process.env.NODE_ENV === 'production') throw new Error('Set APP_SECRET');
  return 'local-development-only';
}
const aesKey = () => createHash('sha256').update(secret()).digest();

/** TMS keys are stored encrypted, so queued writes survive a restart without a plain key in the database. */
export function encrypt(text: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', aesKey(), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

export function decrypt(data: string): string {
  const b = Buffer.from(data, 'base64');
  const d = createDecipheriv('aes-256-gcm', aesKey(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

export const hashPerson = (phone: string) => createHmac('sha256', secret()).update(phone.replace(/\D/g, '').slice(-10)).digest('hex');

export function sameSecret(a: string, b: string): boolean {
  const h = (s: string) => createHash('sha256').update(s).digest();
  return !!b && timingSafeEqual(h(a), h(b));
}
