/**
 * Reads an address out of a chat message in our own code, so addresses never reach the LLM.
 *   "Address galat hai. Flat 302, Shanti Apartments, SBI ATM ke paas, pincode 41102"
 *   -> line1 "Flat 302, Shanti Apartments", landmark "SBI ATM", badPincode "41102"
 */
import { normaliseDigits } from './mask';
import { Address } from './types';

const PIN_WORD = '(?:pin\\s*-?code|pin|zip(?:\\s*code)?|पिन\\s*कोड|पिनकोड|पिन|பின்\\s*கோடு|பின்கோடு|பின்)';
const LINK = '(?:\\s*(?:is|hai|no\\.?|number|है|:|-|=))*\\s*';
const LABELLED_PIN = new RegExp(`${PIN_WORD}${LINK}(\\d[\\d\\s]{1,8}\\d)(?!\\d)`, 'iu');
const BARE_PIN = /(?<![\d-])([1-9]\d{2}\s?\d{3})(?!\d)/;
/** A stray 4, 5, 7 or 8 digit number at the end is almost always a mistyped pincode. */
const TRAILING_BAD = /(?<![\d-])(\d{4,5}|\d{7,8})(?!\d)\s*(?:hai|है)?\W*$/iu;

const LANDMARKS = [
  /(?:land\s?mark|लैंडमार्क|லேண்ட்மார்க்)(?:\s*(?:is|hai|है|:|-))*\s*([^,.;।\n]+)/iu,
  /(?<!\p{L})(?:near(?:by| to)?|opposite|opp\.?|behind|beside|next to|in front of|close to)\s+([^,;।\n]+?)(?=\s*(?:[,;।\n.]|$))/iu,
  /([^,;।\n.]+?)\s+ke?\s+(?:paas|pass|pas|samne|saamne|peeche|piche|bagal)(?:\s+(?:me|mein))?(?!\p{L})/iu,
  /([^,;।\n.]+?)\s*के\s*(?:पास|सामने|पीछे|बगल)(?:\s*में)?/u,
  /([^,;।\n.]+?)\s*(?:அருகில்|பக்கத்தில்|எதிரில்)/u,
];

/** Openers such as "Full address:", "It is", "Sahi pata", stripped from the start until none is left. */
const LEAD =
  /^\s*(?:(?:hi|hello|sorry|yes|haan|ok|please|actually|no|nahi|माफ़ कीजिए|हाँ|மன்னிக்கவும்|ஆம்)(?!\p{L}|\s*\.?\s*\d)[\s,.!-]*|(?:the|my|full|new|correct|right|complete|sahi|poora|pura|naya|mera|update|change|to|deliver|सही|पूरा|नया|मेरा|சரியான|முழு|புதிய|என்)\s+(?=.*(?:address|pata|पता|முகவரி|to|the|it))|(?:address|addr|pata|पता|முகவரி)(?!\p{L})|(?:it is|it's|its|is|to|hai|है|yeh hai|ye hai|यह है|यह)(?!\p{L})|[:\-,.।\s]+)/iu;

const DELIVERY_CHATTER =
  /(?<!\p{L})(am|pm|baje|after|before|deliver|delivery|tomorrow|today|morning|evening|afternoon|kal|parso|aaj|subah|shaam|sham|dopahar|bhej|bhejo|please|pls|thanks|thank you|rest is|baaki|sorry|कल|परसों|भेज|शाम|सुबह|दोपहर|நாளை|மாலை|காலை|அனுப்பு\p{M}*)(?!\p{L})/iu;

const tidy = (s: string) => s.replace(/\s+/g, ' ').replace(/^[\s,.;:।-]+|[\s,.;:।-]+$/g, '').trim();

export function hasHouseNumber(line1 = ''): boolean {
  return /\d/.test(line1);
}

export interface ParsedAddress extends Address {
  badPincode?: string;
}

export function parseAddress(raw: string, city = ''): ParsedAddress | null {
  let t = normaliseDigits(raw).replace(/[\u200b-\u200d]/g, (c) => (c === '\u200d' ? c : ''));
  const out: ParsedAddress = {};

  // 1. Phone numbers are not part of an address, and would confuse the pincode search.
  t = t.replace(/(?:\+?91[\s-]?)?(?<!\d)[6-9]\d{9}(?!\d)/g, ' ');

  // 2. Pincode, good or bad.
  const labelled = LABELLED_PIN.exec(t);
  const found = labelled || BARE_PIN.exec(t);
  if (found) {
    const digits = found[1].replace(/\s/g, '');
    if (/^[1-9]\d{5}$/.test(digits)) out.pincode = digits;
    else out.badPincode = digits;
    t = t.replace(found[0], ' , ');
  } else {
    const bad = TRAILING_BAD.exec(t);
    if (bad) {
      out.badPincode = bad[1];
      t = t.slice(0, bad.index);
    }
  }

  // 3. Landmark.
  for (const re of LANDMARKS) {
    const m = re.exec(t);
    if (m) {
      const value = tidy(m[1].replace(LEAD, ''));
      if (value && value.length < 60 && !/^(my|the|mera|mere)$/i.test(value)) {
        out.landmark = value.replace(/^the\s+/i, '');
        t = t.replace(m[0], ' , ');
        break;
      }
    }
  }

  // 4. What is left, minus openers and chatter, is line1.
  const sentences = t.split(/(?<=[^\s.]{3,})\.\s+|।|[:\n]/u).filter((s) => s && /\d|,/.test(s));
  const segments = sentences
    .join(', ')
    .split(/[,;]/)
    .map((s) => {
      let prev: string;
      do {
        prev = s;
        s = s.replace(LEAD, '').replace(/^[^\d,]{1,40}?\s(?:is|hai)\s+(?=\S*\d)/i, '');
      } while (s !== prev);
      return tidy(s.replace(/\s*(?:hai|है)\s*$/iu, ''));
    })
    .filter((s) => s && !DELIVERY_CHATTER.test(s) && s.toLowerCase() !== city.toLowerCase())
    .filter((s) => !/^(address|pata|house no|galat|wrong|and|aur|पता|landmark)$/i.test(s));
  const line1 = segments.join(', ');
  if (hasHouseNumber(line1) && line1.length <= 200) out.line1 = line1;

  return Object.keys(out).length ? out : null;
}

/** "House 14" sent on its own means: same street, this house number. */
export function mergeLine1(incoming: string, existing = ''): string {
  if (incoming.includes(',') || incoming.split(' ').length > 3 || !existing) return incoming;
  const street = existing.replace(/^[^,]*\d[^,]*,\s*/, '');
  return `${incoming}, ${street}`;
}
