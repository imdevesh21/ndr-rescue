/**
 * Legal rule: no customer phone numbers or addresses in third-party AI prompts, or in our logs.
 * Everything that leaves for Gemini, a log line or the timeline goes through mask().
 */
export interface KnownPii {
  name?: string;
  phone?: string;
  line1?: string;
  city?: string;
}

const HOUSE = /\b(flat|house|h\.?\s?no|plot|door|room|shop|block|sector|lane|gali|floor|tower|wing)\b\.?\s*(no\.?|number)?\s*[-#:]?\s*[a-z]?-?\d+[a-z]?/gi;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function normaliseDigits(s: string): string {
  return s
    .replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/[\u0BE6-\u0BEF]/g, (d) => String(d.charCodeAt(0) - 0x0be6));
}

export function mask(text: string, known: KnownPii = {}): string {
  let t = normaliseDigits(text);
  t = t.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)*/g, '[EMAIL]'); // also catches UPI ids
  t = t.replace(/(?:\+?91[\s-]?)?(?<!\d)[6-9](?:[\s-]?\d){9}(?!\d)/g, '[PHONE]');
  for (const [value, tag] of [
    [known.line1, '[ADDRESS]'],
    [known.city, '[CITY]'],
  ] as const) {
    if (value) t = t.replace(new RegExp(escape(value), 'gi'), tag);
  }
  for (const part of (known.name || '').split(/\s+/).filter((p) => p.length > 2)) {
    t = t.replace(new RegExp(`(?<![\\p{L}])${escape(part)}(?![\\p{L}])`, 'giu'), '[NAME]');
  }
  t = t.replace(HOUSE, '[ADDRESS]');
  t = t.replace(/(?<!\d)\d{3}\s?\d{3}(?!\d)/g, '[PINCODE]');
  t = t.replace(/(?<!\d)20\d\d-\d\d-\d\d(?!\d)|\d{4,}/g, (m) => (m.includes('-') ? m : '[NUMBER]')); // dates may stay
  return t;
}
