/**
 * Reads a customer message with plain rules: English, Hinglish, Hindi and Tamil.
 * Free, instant and testable. Only messages these rules cannot place go to Gemini.
 */
import { addDays, Slot, today, weekday } from '../clock';
import { parseAddress } from './address';
import { normaliseDigits } from './mask';
import { Lang, Question, Understanding } from './types';

// ---------- helpers ----------

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** Longer words we forgive typos in: "tommorow", "evning". */
const FUZZY = ['tomorrow', 'morning', 'evening', 'afternoon', 'discount', 'dopahar'];
const fixTypo = (w: string) => {
  if (w.length < 6 || !/^[a-z]+$/.test(w)) return w;
  return FUZZY.find((f) => distance(w, f) <= (f.length >= 8 ? 2 : 1)) ?? w;
};

export function normalise(raw: string): string {
  return normaliseDigits(raw)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/([a-z])\1{2,}/g, '$1$1')
    .replace(/[a-z]+/g, fixTypo)
    .replace(/\s+/g, ' ')
    .trim();
}

/** Whole-word search that works in every script. Tamil adds endings, so Tamil words match as prefixes. */
function word(list: string): RegExp {
  const parts = list.split('|');
  const tamil = parts.filter((p) => /[\u0B80-\u0BFF]/.test(p));
  const rest = parts.filter((p) => !/[\u0B80-\u0BFF]/.test(p));
  const alts: string[] = [];
  if (rest.length) alts.push(`(?:${rest.join('|')})(?![\\p{L}\\p{M}])`);
  if (tamil.length) alts.push(`(?:${tamil.join('|')})`);
  return new RegExp(`(?<![\\p{L}\\p{M}])(?:${alts.join('|')})`, 'u');
}

// ---------- language ----------

const HINGLISH = word(
  'hai|hain|nahi|nahin|nhi|haan|han|haa|kal|parso|ko|ka|ki|ke|mein|bhej|bhejo|karo|kar|kya|chahiye|subah|shaam|sham|dopahar|theek|thik|sahi|mat|bhaiya|bhai|paas|galat|ghar|aaj|hoon|tha|thi|raha|lunga|wapas|kaun|batao|aap|tum|mujhe|mera|ji|kyun|abhi|baje|aur|pehle|achha|accha|kitna|kitne|hua|hui|ye|yeh|kab|tak|kiska|kyu|kahan|dene|paise',
);
const TANGLISH = word('naalai|nalaiku|naalaiku|naalaikku|venum|vendam|vaanga|anuppunga|kaalai|kaalaila|maalai|saayangalam|aama|illa|illai|sari|enna');
const ENGLISH = word(
  'yes|no|the|is|it|please|want|tomorrow|today|day|after|morning|evening|afternoon|my|you|your|i|deliver|give|what|can|cancel|return|never|ordered|correct|address|this|that|come|wrong|not|for|and|me|will',
);

export function detectLanguage(raw: string): Lang | null {
  if (/[\u0B80-\u0BFF]/.test(raw)) return 'ta';
  if (/[\u0900-\u097F]/.test(raw)) return 'hi';
  const t = normalise(raw);
  if (/^\W*stop\W*$/.test(t)) return null;
  if (TANGLISH.test(t)) return 'ta';
  if (HINGLISH.test(t)) return 'hinglish';
  if (ENGLISH.test(t)) return 'en';
  return null;
}

// ---------- intents ----------

/** "STOP" is a legal opt-out. "Stop wasting my time" is only anger, and must not opt anyone out. */
function isOptOut(t: string): boolean {
  if (/^\W*(please\s+|pls\s+)?stop(\s+(it|this|now|please|pls|karo|all))?\W*$/.test(t)) return true;
  if (/(?<!\p{L})stop\b.{0,30}\b(messag|msg|text|contact|send|sms|whatsapp|bhej|notif|updates)/u.test(t)) return true;
  if (/(messag|msg|sms|whatsapp)\w*\s+(\w+\s+)?(band|bandh|stop)(?!\p{L})/u.test(t)) return true;
  if (/(messag|msg|sms|whatsapp)\w*\s+(mat|na)\s+(bhej|kar)/.test(t)) return true;
  if (/(don'?t|do not|never|no more)\s+(\w+\s+)?(messag|msg|text|contact|whatsapp)/.test(t)) return true;
  if (/\b(unsubscribe|opt[\s-]?out|remove my number|block me)\b/.test(t)) return true;
  if (/^\W*(स्टॉप|बंद करो|बंद करें|நிறுத்து\S*|ஸ்டாப்)\W*$/u.test(t)) return true;
  if (/(मैसेज|मेसेज|संदेश).{0,15}(बंद|मत|न भेज)/u.test(t)) return true;
  if (/(மெசேஜ்|செய்தி|மெசேஜ).{0,20}(அனுப்பாதீர்|அனுப்ப வேண்டாம்|நிறுத்து)/u.test(t)) return true;
  return /^\W*stop\b/.test(t) && !/(wast|time|deliver|order|parcel|call|courier|nonsense|lying|joking)/.test(t) && t.split(' ').length <= 4;
}

const ABUSE = word(
  "idiot|idiots|useless|stupid|worst|pathetic|fool|fools|nonsense|bloody|bastard|bastards|fuck|fucking|fuck off|shit|bullshit|asshole|moron|morons|go to hell|get lost|scam|fraud|cheaters|shut up|bekaar|bekar|bakwas|pagal|bewakoof ho|dimaag mat|dimag mat|gadhe|gadha|chutiya|chutiye|bc|mc|bsdk|madarchod|behenchod|saale|sale log|kutte|kamine|harami|chor|bhaad mein|baar baar message kyun|pareshan mat|stop wasting|बेकार|पागल|मूर्ख|बकवास|गधे|साले|कुत्ते|कमीने|हरामी|चोर|परेशान मत|दिमाग मत|பயனற்ற|முட்டாள்|தொல்லை|கேவலம|லூசு|நாசம",
);

const DISCOUNT = word(
  'discount|discounts|refund|refunds|cashback|coupon|voucher|free delivery|chhoot|chhut|choot|kam karo|price kam|paise wapas|paisa wapas|compensation|डिस्काउंट|छूट|रिफंड|कैशबैक|पैसे वापस|कम करो|தள்ளுபடி|ரீஃபண்ட்|பணத்தை திரும்ப|டிஸ்கவுண்ட்',
);
const PERCENT_OFF = /\d+\s*(%|percent|rs|rupees|₹)\s*(off|kam|less|discount)/;

const NOT_CANCEL =
  /(?:don'?t|do not|not|never|mat|no need to)\s+(?:cancel|return|send it back)|(?:cancel|return|wapas)\s+(?:mat|nahi|nahin|nhi|na)\b|(?:रद्द|कैंसल|कैंसिल|वापस)\s*(?:मत|नहीं)|ரத்து செய்ய வேண்டாம்|ரத்து செய்யாதீர்/u;

const NOT_ORDERED =
  /(?:never|didn'?t|did not|haven'?t|have not|not)\s+(?:\w+\s+){0,2}order|not my (?:order|parcel)|order\s+(?:hi\s+)?(?:nahi|nahin|nhi)|(?:nahi|nahin|nhi)\s+(?:\w+\s+)?order|(?:ऑर्डर|आर्डर|मंगाया|मंगवाया)\s*(?:ही\s*)?नहीं|நான்.{0,12}ஆர்டர் செய்யவில்லை|ஆர்டர் (?:பண்ணல|செய்யல|செய்யவில்லை)/u;

const REFUSE = [
  /(?:don'?t|do not|no longer|dont|not)\s+(?:\w+\s+)?(?:want|need|interested)/,
  /(?<!\p{L})(?:cancel|cancelled|refuse|refused)(?!\p{L})/u,
  /return\s+(?:it|this|the|my|karo|kar|kardo|please|order|parcel)|^\W*return\W*$|(?:please|to|just)\s+return(?!\s+(?:home|from|back on))|send it back|take it back/,
  /(?:nahi|nahin|nhi)\s+(?:chahiye|chaiye|chahie|lena|lunga|mangta)|(?:chahiye|chaiye)\s+(?:nahi|nahin|nhi)/,
  /wapas\s+(?:le|lo|kar|karo|kardo|bhej|bhejo)/,
  /नहीं\s*(?:चाहिए|लेना|लूँगा|लूंगा)|(?:रद्द|कैंसल|कैंसिल)|वापस\s*(?:ले|कर|भेज)/u,
  /இனி வேண்டாம்|(?<!ரத்து செய்ய |அனுப்ப )வேண்டாம்|திருப்பி|ரத்து/u,
];
const REFUSE_TANGLISH = /\bvendam\b|\bvenam\b/;

const PREPAID = word(
  'online|upi|gpay|google pay|phonepe|phone pe|paytm|prepaid|payment link|pay link|net banking|netbanking|debit card|credit card|by card|qr|qr code|ऑनलाइन|यूपीआई|पेमेंट लिंक|कार्ड से|ஆன்லைன|யுபிஐ|பேமெண்ட் லிங்க்',
);
const NOT_PREPAID = /(?:not?|don'?t|nahi|nahin|nhi|can'?t|cannot)\s+(?:\w+\s+){0,2}(?:online|upi|prepaid)|(?:online|upi)\s+(?:\w+\s+)?(?:nahi|nahin|nhi|mat)\b|ऑनलाइन\s*(?:\S+\s*)?नहीं/u;

const HUMAN = word(
  'human|real person|customer care|customer support|agent|manager|supervisor|insaan|call me|call karo|phone karo|talk to someone|speak to someone|speak to|talk to|already paid|already received|already delivered|mil gaya|mil chuka|pay kar chuka|pay kar diya|मिल गया|मैनेजर|कॉल करो|कॉल करें|बात करनी|பேச வேண்டும்|கிடைத்துவிட்டது|மேனேஜர்',
);

const YES = word(
  "yes|yeah|yep|yup|ya|ok|okay|okk|correct|right|confirm|confirmed|sure|fine|perfect|done|go ahead|haan|haanji|han|haa|ha|hanji|ji|sahi|theek|thik|bilkul|pakka|aama|aamaa|sari|seri|हाँ|हां|हा|जी|सही|ठीक|बिल्कुल|ஆம்|ஆமா|சரி",
);
const YES_EMOJI = /👍|👌|✅|🙏/u;
const NO = word(
  "no|nope|not|wrong|incorrect|change|nahi|nahin|nhi|nai|galat|illa|illai|don't|dont|नहीं|नही|गलत|इनकार|இல்லை|தவறு|மாற்ற",
);
const WANTS = word(
  "want|need it|deliver|redeliver|reattempt|send|resend|try again|come again|chahiye|chaiye|bhej|bhejo|bhejdo|aa jao|aajao|le aao|lunga|venum|anuppunga|vaanga|चाहिए|भेज|आ जाइए|आ जाओ|ले आओ|வேண்டும்|அனுப்பு|வாருங்கள்|வாங்க",
);
const OFF_TOPIC = word(
  'cricket|match|score|weather|movie|song|joke|recommend|ipl|news|election|recipe|accha phone|मैच|क्रिकेट|मौसम|स्कोर|गाना|மேட்ச்|கிரிக்கெட்|வானிலை',
);
const ADDRESS_WORD = word('address|addr|pata|pincode|pin code|house number|house no|landmark|location|ghar ka number|पता|पिनकोड|पिन कोड|मकान नंबर|முகவரி|பின்கோடு');
const NO_LANDMARK = /no\s+(?:\w+\s+)?landmark|landmark\s+(?:nahi|nahin|nhi|none|no)|(?:koi|कोई)\s+(?:landmark|लैंडमार्क)|^\W*(?:none|nothing|nahi hai|koi nahi|नहीं है|कोई नहीं|இல்லை)\W*$|लैंडमार्क नहीं/u;

// ---------- questions ----------

const QUESTIONS: [Question, RegExp][] = [
  ['who', /\bwho (?:is|are|r) (?:this|you|u)\b|(?:kiska|kiski|kis ka) (?:message|msg|number)|किसका (?:मैसेज|संदेश|नंबर)|are you (?:a |an )?(?:bot|robot|real|human|ai|person)\b|is (?:this|it) (?:a )?(?:scam|fraud|real|genuine|spam|fake)|\b(?:kaun|kon) (?:ho|hai|bol)|(?:आप|तुम) कौन|कौन (?:हैं|हो|बोल)|(?:நீங்கள்|நீங்க|இது) யார்|யார் (?:நீங்கள்|நீங்க|இது|பேசு)/u],
  ['other', /neighbou?r|padosi|security guard|watchman|open (?:the |my )?(?:box|parcel|package|it)\b|khol ?(?:ke|kar)|(?:delivery (?:boy|guy|man|person)|courier|rider)(?:'s)? (?:ka )?(?:number|phone|contact|no\b)|(?:number|phone) of (?:the )?(?:delivery|courier|rider)|(?:payment|online|link|upi|paying).{0,20}(?:\bsafe|secure)|\b(?:exchange|warranty|invoice)\b|पड़ोसी|खोलकर|खोल के|(?:डिलीवरी बॉय|कूरियर).{0,6}नंबर|பக்கத்து வீட்ட|(?:டெலிவரி பாய்|கூரியர்).{0,6}நம்பர்/u],
  ['amount', /how much|(?:what|whats|what's).{0,15}(?:price|amount|cost|total)|\bkitn[aei]\b.{0,20}(?:paise|paisa|rupa|rupe|amount|dena|dene|hua|hai|ka)|कितन[ाेी].{0,12}(?:पैस|रुप|रूप|देन|हुआ|है|का)|எவ்வளவு/u],
  ['item', /what (?:did i|have i) (?:order|buy)|what(?:'s| is) (?:in )?(?:the|my|this) (?:order|parcel|package|item|product)|is (?:it|this) (?:the|my) .{0,30}(?:order|bought)|(?:which|what) (?:order|product|item|parcel)|\bkya (?:order|mangaya|manga|saman)|(?:kaunsa|konsa|kaun sa) (?:order|saman|parcel|product)|(?:ऑर्डर|सामान|पार्सल) (?:क्या|कौन)|क्या (?:ऑर्डर|मंगाया|सामान)|कौन ?सा (?:ऑर्डर|सामान|पार्सल)|என்ன (?:ஆர்டர்|பொருள்|பார்சல்)|(?:ஆர்டர்|பார்சல்).{0,8}என்ன/u],
  ['address', /(?:which|what) (?:\w+ )?address|address (?:kya|kaunsa|konsa)|(?:kaunsa|konsa|kya) address|कौन ?सा पता|पता क्या|என்ன முகவரி|எந்த முகவரி/u],
  ['status', /\b(?:any )?updates? (?:on|about|for|of)\b|why did (?:you|he|they|nobody|no one)|kyun? (?:nahi|nhi)|எப்போது|எப்ப |where(?:'s| is).{0,20}(?:parcel|order|package|delivery|item|\bit\b)|\btrack|status|when (?:will|is|can|are).{0,25}(?:come|coming|arriv|deliver|reach|get)|what time.{0,25}(?:come|deliver|arriv|reach)|why.{0,30}(?:not|n't|fail|late|delay)|(?:parcel|order|saman|package|delivery).{0,12}(?:kahan|kaha|kab|kidhar)|(?:kahan|kaha|kab).{0,12}(?:parcel|order|saman|aayega|ayega|aaoge|aaega|milega|pahunch)|kyun? nahi (?:aaya|mila|hua)|(?:पार्सल|ऑर्डर|सामान|डिलीवरी).{0,10}(?:कहाँ|कहां|कब)|(?:कहाँ|कहां|कब).{0,10}(?:पार्सल|ऑर्डर|सामान|आएगा|मिलेगा|पहुँच|पहुंच)|क्यों नहीं|எங்கே|எங்க இருக்கு|எப்போது வரும்|எப்ப வரும்|ஏன்.{0,20}(?:வரவில்லை|வரல)/u],
  ['greeting', /^\W*(?:hi+|hello+|hey+|namaste|namaskar|नमस्ते|नमस्कार|வணக்கம்)(?:\s+(?:there|ji|sir|madam|जी))?\W*$/u],
  ['thanks', /^\W*(?:ok(?:ay)?\W+)?(?:thanks?(?: you| u)?|thx|ty|dhanyavaad|dhanyawad|shukriya|धन्यवाद|शुक्रिया|நன்றி)(?:\s+(?:so much|a lot|bhai|bhaiya|sir|ji))?\W*$/u],
];

// ---------- day and slot ----------

const SLOT_WORDS: [Slot, RegExp][] = [
  ['afternoon', word('afternoon|noon|lunch|lunch time|dopahar|dopeher|dophar|dopehar|dupahar|madhiyam|दोपहर|மதியம|பிற்பகல|மத்தியான')],
  ['morning', word('morning|subah|subha|subeh|savere|sawere|kaalai|kaalaila|सुबह|सवेरे|காலை')],
  ['evening', word('evening|eve|shaam|sham|tonight|night|raat|maalai|saayangalam|शाम|रात|மாலை|சாயங்கால|இரவு')],
];

function readSlot(t: string): Slot | undefined {
  for (const [slot, re] of SLOT_WORDS) if (re.test(t)) return slot;
  const m = /(?<!\d)(\d{1,2})(?:[:.]\d{2})?\s*(am|pm|baje|bje|बजे|மணி|o'?clock)/u.exec(t) || /\b(?:after|by|around|before)\s+(\d{1,2})(?!\d|\s*(?:day|din|st|nd|rd|th|dec|jan))()/.exec(t);
  if (!m) return undefined;
  let h = Number(m[1]);
  if (h > 23) return undefined;
  if (m[2] === 'pm' && h < 12) h += 12;
  else if (m[2] !== 'am' && h >= 1 && h <= 8) h += 12; // "5 baje" means 5 pm
  return h < 12 ? 'morning' : h < 16 ? 'afternoon' : 'evening';
}

const WEEKDAYS = [
  word('sunday|sun|ravivar|itvaar|itwar|itwaar|रविवार|इतवार|ஞாயிறு|ஞாயிற்று'),
  word('monday|mon|somvar|somwar|सोमवार|திங்கள|திங்கட்'),
  word('tuesday|tue|tues|mangalvar|mangalwar|मंगलवार|செவ்வாய'),
  word('wednesday|wed|budhvar|budhwar|बुधवार|புதன'),
  word('thursday|thu|thurs|guruvar|guruwar|brihaspativar|गुरुवार|வியாழ'),
  word('friday|fri|shukravar|shukrawar|शुक्रवार|வெள்ளி'),
  word('saturday|sat|shanivar|shaniwar|शनिवार|சனி'),
];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "kal" and "parso" also mean yesterday: "kal ghar pe nahi tha" is not a delivery day. Same for "kal nahi, parso". */
function dropPastAndRefusedDays(t: string): string {
  return t
    .replace(/(?<!\p{L})(?:kal|parso|parson)\b[^,.;!?]*?\b(?:tha|thi|gaya|aaya|aaye)\b/gu, ' ')
    .replace(/(?:कल|परसों)[^,.;!?।]*?(?:था|थी|थे|गया|आया|आए)(?![\p{L}\p{M}])/gu, ' ')
    .replace(/(?<!\p{L})(?:kal|parso|parson|aaj|today|tomorrow)\s+(?:nahi|nahin|nhi|mat|not possible|is not|won'?t|no)\b/gu, ' ')
    .replace(/(?:कल|परसों|आज)\s*(?:नहीं|मत)/gu, ' ')
    .replace(/(?:நாளை மறுநாள்|நாளை|இன்று)\s*(?:வேண்டாம்|முடியாது|இல்லை)/gu, ' ')
    // "Not in town till Wednesday", "kal tak bahar hoon"
    .replace(/(?:till|until|upto|up to)\s+(?:today|tomorrow|day after|\w+day)/g, ' ')
    .replace(/(?<!\p{L})(?:kal|parso|\w+day)\s+tak(?!\p{L})/gu, ' ')
    .replace(/(?:not|can'?t|cannot|won'?t be (?:home|there|available))\s+(?:today|tomorrow|on \w+day|\w+day)/g, ' ');
}

function readDate(text: string, hasAddress: boolean): string | undefined {
  const t = dropPastAndRefusedDays(text);
  const base = today();
  const hits: { at: number; date: string }[] = [];
  const add = (re: RegExp, days: number, skip?: RegExp) => {
    const cleaned = skip ? t.replace(new RegExp(skip.source, 'gu'), (m) => ' '.repeat(m.length)) : t;
    const m = re.exec(cleaned);
    if (m) hits.push({ at: m.index, date: addDays(base, days) });
  };

  const dayAfter = word('day after tomorrow|day after|overmorrow|parso|parson|parsoon|परसों|परसो|நாளை மறுநாள்|நாளன்னிக்கு');
  add(dayAfter, 2);
  add(word('tomorrow|tmrw|tmr|tmw|2moro|kal|कल|naalai|nalaiku|naalaiku|naalaikku|நாளை'), 1, dayAfter);
  add(word('today|tonight|aaj|आज|innaiku|இன்று|இன்னைக்கு'), 0);
  add(word('next week|agle hafte|agle week|अगले हफ्ते|अगले हफ़्ते|அடுத்த வாரம'), 7);

  const inDays = /(?:after|in)\s+(\d|one|two|three|four|five)\s+days?|(\d|do|teen|char)\s+din\s+(?:baad|bad)|(\d)\s*दिन\s*बाद|(\d)\s*நாள/u.exec(t);
  if (inDays) {
    const v = inDays[1] || inDays[2] || inDays[3] || inDays[4];
    const n = Number(v) || ({ one: 1, two: 2, three: 3, four: 4, five: 5, do: 2, teen: 3, char: 4 } as Record<string, number>)[v];
    hits.push({ at: inDays.index, date: addDays(base, n) });
  }

  WEEKDAYS.forEach((re, day) => {
    const m = re.exec(t);
    if (m) hits.push({ at: m.index, date: addDays(base, (day - weekday(base) + 7) % 7) });
  });

  if (!hasAddress) {
    const m =
      new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?(${MONTHS.join('|')})`).exec(t) ||
      /(?<!\d)(\d{1,2})\s*(?:st|nd|rd|th|tareekh|tarikh|तारीख|ம் தேதி|தேதி)(?![\p{L}])()/u.exec(t) ||
      /(?<!\d)(\d{1,2})[/-](\d{1,2})(?!\d)/.exec(t);
    if (m) {
      const [y, mo, d] = base.split('-').map(Number);
      const day = Number(m[1]);
      let month = m[2] ? (Number(m[2]) || MONTHS.indexOf(m[2]) + 1) : day < d ? mo + 1 : mo;
      let year = y;
      if (month > 12) month = 1;
      if (month < mo) year++;
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (day >= 1 && day <= 31 && !Number.isNaN(Date.parse(iso))) hits.push({ at: m.index, date: iso });
    }
  }

  if (!hits.length) return undefined;
  hits.sort((a, b) => a.at - b.at);
  // "tomorrow, no wait, Monday": after a correction the last day wins. Otherwise take the first.
  const corrected = /(?:actually|no wait|sorry|instead|nahi nahi|rather|balki)/.test(t);
  return (corrected ? hits[hits.length - 1] : hits[0]).date;
}

// ---------- the reader ----------

export interface ReadContext {
  addressFlow: boolean; // we are talking about the address
  city?: string;
}

export function readMessage(raw: string, ctx: ReadContext): Understanding {
  // "Good morning" is a greeting, not a delivery slot.
  const t = normalise(raw).replace(/\bgood (?:morning|afternoon|evening|night)\b/g, 'hello');
  const u: Understanding = { source: 'rules', language: detectLanguage(raw) };

  if (isOptOut(t)) return { ...u, optOut: true };

  // Address first: its numbers must not be read as dates or times.
  const addressy = ADDRESS_WORD.test(t) || (/(?<![\d])[1-9]\d{5}(?!\d)/.test(t) && !PREPAID.test(t));
  const mentionsPlace = /\b(flat|house|plot|door|apartment|street|road|nagar|colony|cross|lane|gali)\b/.test(t) && /\d/.test(t);
  if (ctx.addressFlow || addressy || mentionsPlace) {
    const a = parseAddress(raw, ctx.city);
    if (a && (ctx.addressFlow || a.pincode || a.badPincode || a.line1 || a.landmark)) u.address = a;
  }
  if (!u.address && ADDRESS_WORD.test(t) && /wrong|galat|incorrect|change|update|incomplete|missing|गलत|बदल|தவறு|மாற்ற/u.test(t)) u.addressWrong = true;
  if (NO_LANDMARK.test(t)) u.noLandmark = true;

  u.date = readDate(t, !!u.address);
  u.slot = u.address && !u.date ? undefined : readSlot(t);

  const keepIt = NOT_CANCEL.test(t);
  if (!keepIt) {
    if (NOT_ORDERED.test(t)) u.notOrdered = u.refuse = true;
    else if (REFUSE.some((re) => re.test(t)) || REFUSE_TANGLISH.test(t)) u.refuse = true;
  }
  // "Don't want it today, bring it tomorrow" is a reschedule. The customer still confirms it.
  if (u.refuse && !u.notOrdered && u.date) u.refuse = false;

  u.discount = DISCOUNT.test(t) || PERCENT_OFF.test(t);
  u.prepaid = PREPAID.test(t) && !NOT_PREPAID.test(t);
  u.human = HUMAN.test(t) && !/(?:not|never|n't|nobody|no one)\s+(?:\w+\s+)?call(?:ed)? me/.test(t);
  u.abuse = ABUSE.test(t);
  u.offTopic = OFF_TOPIC.test(t);
  u.wants = keepIt || (WANTS.test(t) && !u.refuse);
  const no = NO.test(t) && !/no (problem|issue|worries)/.test(t);
  u.no = no;
  u.yes = !no && (YES.test(t) || YES_EMOJI.test(raw));

  // A question is only a question if the message holds no request: "how much? bring it tomorrow" is a booking.
  if (!u.date && !u.slot && !u.refuse && !u.discount && !u.address) {
    u.question = QUESTIONS.find(([, re]) => re.test(t))?.[0];
    if (u.question === 'thanks' && u.yes) u.question = undefined; // "ok thanks" is a yes
    if (u.question === 'who') u.abuse = false; // "is this a scam?" is a fair question
    if (u.question && !['greeting', 'thanks'].includes(u.question)) u.prepaid = u.wants = u.yes = u.no = u.addressWrong = false;
  }
  return u;
}

/** Long or conditional messages, where rules may pick the wrong day. Gemini gets a say when it is available. */
export function isComplex(raw: string, u: Understanding): boolean {
  if (u.optOut || u.address || u.addressWrong || !(u.date || u.slot)) return false;
  return raw.trim().split(/\s+/).length > 14 || /\b(if|unless|except|until|till|either|otherwise|agar|warna)\b/i.test(raw);
}

/** True when the rules found nothing to act on, so the message is worth an LLM call. */
export function isUnclear(u: Understanding): boolean {
  return !(
    u.optOut || u.abuse || u.discount || u.yes || u.no || u.wants || u.date || u.slot || u.prepaid ||
    u.refuse || u.human || u.question || u.address || u.addressWrong || u.noLandmark || u.offTopic
  );
}
