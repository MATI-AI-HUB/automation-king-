export interface SemanticEntityRule {
  entity_key: string;
  canonical_bn: string;
  phonetic_bn: string;
  category: string;
}

export const DEFAULT_SEMANTIC_ENTITIES: SemanticEntityRule[] = [
  { entity_key: 'UN', canonical_bn: 'জাতিসংঘ', phonetic_bn: 'জাতিসংঘ', category: 'Organization' },
  { entity_key: 'ইউএন', canonical_bn: 'জাতিসংঘ', phonetic_bn: 'জাতিসংঘ', category: 'Organization' },
  { entity_key: 'ডিএমপি', canonical_bn: 'ঢাকা মেট্রোপলিটন পুলিশ', phonetic_bn: 'ঢাকা মেট্রোপলিটন পুলিশ', category: 'Law Enforcement' },
  { entity_key: 'DMP', canonical_bn: 'ঢাকা মেট্রোপলিটন পুলিশ', phonetic_bn: 'ঢাকা মেট্রোপলিটন পুলিশ', category: 'Law Enforcement' },
  { entity_key: 'IMF', canonical_bn: 'আন্তর্জাতিক মুদ্রা তহবিল', phonetic_bn: 'আন্তর্জাতিক মুদ্রা তহবিল', category: 'Finance' },
  { entity_key: 'আইএমএফ', canonical_bn: 'আন্তর্জাতিক মুদ্রা তহবিল', phonetic_bn: 'আন্তর্জাতিক মুদ্রা তহবিল', category: 'Finance' },
  { entity_key: 'WHO', canonical_bn: 'বিশ্ব স্বাস্থ্য সংস্থা', phonetic_bn: 'বিশ্ব স্বাস্থ্য সংস্থা', category: 'Health' },
  { entity_key: 'ডব্লিউএইচও', canonical_bn: 'বিশ্ব স্বাস্থ্য সংস্থা', phonetic_bn: 'বিশ্ব স্বাস্থ্য সংস্থা', category: 'Health' },
  { entity_key: 'BTRC', canonical_bn: 'বাংলাদেশ টেলিযোগাযোগ নিয়ন্ত্রণ কমিশন', phonetic_bn: 'বাংলাদেশ টেলিযোগাযোগ নিয়ন্ত্রণ কমিশন', category: 'Telecom' },
  { entity_key: 'বিটিআরসি', canonical_bn: 'বাংলাদেশ টেলিযোগাযোগ নিয়ন্ত্রণ কমিশন', phonetic_bn: 'বাংলাদেশ টেলিযোগাযোগ নিয়ন্ত্রণ কমিশন', category: 'Telecom' },
  { entity_key: 'BGB', canonical_bn: 'বর্ডার গার্ড বাংলাদেশ', phonetic_bn: 'বর্ডার গার্ড বাংলাদেশ', category: 'Security' },
  { entity_key: 'বিজিবি', canonical_bn: 'বর্ডার গার্ড বাংলাদেশ', phonetic_bn: 'বর্ডার গার্ড বাংলাদেশ', category: 'Security' },
  { entity_key: 'ADB', canonical_bn: 'এশীয় উন্নয়ন ব্যাংক', phonetic_bn: 'এশীয় উন্নয়ন ব্যাংক', category: 'Finance' },
  { entity_key: 'এডিবি', canonical_bn: 'এশীয় উন্নয়ন ব্যাংক', phonetic_bn: 'এশীয় উন্নয়ন ব্যাংক', category: 'Finance' },
  { entity_key: 'WTO', canonical_bn: 'বিশ্ব বাণিজ্য সংস্থা', phonetic_bn: 'বিশ্ব বাণিজ্য সংস্থা', category: 'Trade' },
  { entity_key: 'ডব্লিউটিও', canonical_bn: 'বিশ্ব বাণিজ্য সংস্থা', phonetic_bn: 'বিশ্ব বাণিজ্য সংস্থা', category: 'Trade' },
  { entity_key: 'UNESCO', canonical_bn: 'ইউনেস্কো', phonetic_bn: 'ইউনেস্কো', category: 'Organization' },
  { entity_key: 'UNICEF', canonical_bn: 'ইউনিসেফ', phonetic_bn: 'ইউনিসেফ', category: 'Organization' },
  { entity_key: 'NATO', canonical_bn: 'ন্যাটো', phonetic_bn: 'ন্যাটো', category: 'Defense' },
  { entity_key: 'BRICS', canonical_bn: 'ব্রিকস', phonetic_bn: 'ব্রিকস', category: 'Geopolitics' },
  { entity_key: 'SAARC', canonical_bn: 'সার্ক', phonetic_bn: 'সার্ক', category: 'Geopolitics' },
  { entity_key: 'BIMSTEC', canonical_bn: 'বিমসটেক', phonetic_bn: 'বিমসটেক', category: 'Geopolitics' },
  { entity_key: 'EU', canonical_bn: 'ইউরোপীয় ইউনিয়ন', phonetic_bn: 'ইউরোপীয় ইউনিয়ন', category: 'Geopolitics' },
  { entity_key: 'ইইউ', canonical_bn: 'ইউরোপীয় ইউনিয়ন', phonetic_bn: 'ইউরোপীয় ইউনিয়ন', category: 'Geopolitics' },
  { entity_key: 'NBR', canonical_bn: 'জাতীয় রাজস্ব বোর্ড', phonetic_bn: 'জাতীয় রাজস্ব বোর্ড', category: 'Finance' },
  { entity_key: 'এনবিআর', canonical_bn: 'জাতীয় রাজস্ব বোর্ড', phonetic_bn: 'জাতীয় রাজস্ব বোর্ড', category: 'Finance' },
  { entity_key: 'ACC', canonical_bn: 'দুর্নীতি দমন কমিশন', phonetic_bn: 'দুর্নীতি দমন কমিশন', category: 'Governance' },
  { entity_key: 'দুদক', canonical_bn: 'দুর্নীতি দমন কমিশন', phonetic_bn: 'দুর্নীতি দমন কমিশন', category: 'Governance' },
  { entity_key: 'বিবিএস', canonical_bn: 'বাংলাদেশ পরিসংখ্যান ব্যুরো', phonetic_bn: 'বাংলাদেশ পরিসংখ্যান ব্যুরো', category: 'Governance' },
  { entity_key: 'BBS', canonical_bn: 'বাংলাদেশ পরিসংখ্যান ব্যুরো', phonetic_bn: 'বাংলাদেশ পরিসংখ্যান ব্যুরো', category: 'Governance' },
  { entity_key: 'ডিএসই', canonical_bn: 'ঢাকা স্টক এক্সচেঞ্জ', phonetic_bn: 'ঢাকা স্টক এক্সচেঞ্জ', category: 'Finance' },
  { entity_key: 'DSE', canonical_bn: 'ঢাকা স্টক এক্সচেঞ্জ', phonetic_bn: 'ঢাকা স্টক এক্সচেঞ্জ', category: 'Finance' },
  { entity_key: 'বিআরটিএ', canonical_bn: 'বাংলাদেশ সড়ক পরিবহন কর্তৃপক্ষ', phonetic_bn: 'বাংলাদেশ সড়ক পরিবহন কর্তৃপক্ষ', category: 'Transport' },
  { entity_key: 'BRTA', canonical_bn: 'বাংলাদেশ সড়ক পরিবহন কর্তৃপক্ষ', phonetic_bn: 'বাংলাদেশ সড়ক পরিবহন কর্তৃপক্ষ', category: 'Transport' },
  { entity_key: 'AI', canonical_bn: 'কৃত্রিম বুদ্ধিমত্তা', phonetic_bn: 'এআই', category: 'Technology' },
  { entity_key: 'GDP', canonical_bn: 'মোট দেশজ উৎপাদন', phonetic_bn: 'জিডিপি', category: 'Economy' },
  { entity_key: 'জিডিপি', canonical_bn: 'মোট দেশজ উৎপাদন', phonetic_bn: 'জিডিপি', category: 'Economy' },
  { entity_key: 'VAT', canonical_bn: 'মূল্য সংযোজন কর', phonetic_bn: 'ভ্যাট', category: 'Economy' },
  { entity_key: 'CEO', canonical_bn: 'প্রধান নির্বাহী কর্মকর্তা', phonetic_bn: 'সিইও', category: 'Corporate' },
];

const BN_DIGIT_MAP: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

const BN_WORDS_0_TO_99: string[] = [
  'শূন্য', 'এক', 'দুই', 'তিন', 'চার', 'পাঁচ', 'ছয়', 'সাত', 'আট', 'নয়',
  'দশ', 'এগারো', 'বারো', 'তেরো', 'চৌদ্দ', 'পনেরো', 'ষোলো', 'সতেরো', 'আঠারো', 'উনিশ',
  'বিশ', 'একুশ', 'বাইশ', 'তেইশ', 'চব্বিশ', 'পঁচিশ', 'ছাব্বিশ', 'সাতাশ', 'আটাশ', 'উনত্রিশ',
  'ত্রিশ', 'একত্রিশ', 'বত্রিশ', 'তেত্রিশ', 'চৌত্রিশ', 'পঁয়ত্রিশ', 'ছত্রিশ', 'সাঁইত্রিশ', 'আটত্রিশ', 'উনচল্লিশ',
  'চল্লিশ', 'একচল্লিশ', 'বিয়াল্লিশ', 'তেতাল্লিশ', 'চুয়াল্লিশ', 'পঁয়তাল্লিশ', 'ছেচল্লিশ', 'সাতচল্লিশ', 'আটচল্লিশ', 'উনপঞ্চাশ',
  'পঞ্চাশ', 'একান্ন', 'বাহান্ন', 'তিপ্পান্ন', 'চুয়ান্ন', 'পঞ্চান্ন', 'ছাপ্পান্ন', 'সাতান্ন', 'আটান্ন', 'উনষাট',
  'ষাট', 'একষট্টি', 'বাষট্টি', 'তেষট্টি', 'চৌষট্টি', 'পঁয়ষট্টি', 'ছেষট্টি', 'সাতষট্টি', 'আটষট্টি', 'উনসত্তর',
  'সত্তর', 'একাত্তর', 'বাহাত্তর', 'তিয়াত্তর', 'চুয়াত্তর', 'পঁচাত্তর', 'ছিয়াত্তর', 'সাতাত্তর', 'আটাত্তর', 'উনআশি',
  'আশি', 'একাশি', 'বিরাশি', 'তিরাশি', 'চুরাশি', 'পঁচাশি', 'ছিয়াশি', 'সাতাশি', 'আটাশি', 'উননব্বই',
  'নব্বই', 'একানব্বই', 'বিরানব্বই', 'তিরানব্বই', 'চুরানব্বই', 'পঁচানব্বই', 'ছিয়ানব্বই', 'সাতানব্বই', 'আটানব্বই', 'নিরানব্বই',
];

const BN_MONTHS: Record<number, string> = {
  1: 'জানুয়ারি',
  2: 'ফেব্রুয়ারি',
  3: 'মার্চ',
  4: 'এপ্রিল',
  5: 'মে',
  6: 'জুন',
  7: 'জুলাই',
  8: 'আগস্ট',
  9: 'সেপ্টেম্বর',
  10: 'অক্টোবর',
  11: 'নভেম্বর',
  12: 'ডিসেম্বর',
};

const LATIN_LETTER_PHONETIC_BN: Record<string, string> = {
  A: 'এ', B: 'বি', C: 'সি', D: 'ডি', E: 'ই', F: 'এফ', G: 'জি', H: 'এইচ',
  I: 'আই', J: 'জে', K: 'কে', L: 'এল', M: 'এম', N: 'এন', O: 'ও', P: 'পি',
  Q: 'কিউ', R: 'আর', S: 'এস', T: 'টি', U: 'ইউ', V: 'ভি', W: 'ডব্লিউ',
  X: 'এক্স', Y: 'ওয়াই', Z: 'জেড',
};

export function toAsciiDigits(input: string): string {
  return input.replace(/[০-৯]/g, (ch) => BN_DIGIT_MAP[ch] ?? ch);
}

function twoDigitToBangla(n: number): string {
  if (n >= 0 && n <= 99) return BN_WORDS_0_TO_99[n];
  return String(n);
}

function upTo999ToBangla(n: number): string {
  if (n === 0) return '';
  if (n < 100) return twoDigitToBangla(n);
  const hundreds = Math.floor(n / 100);
  const rem = n % 100;
  const hundredWord = `${twoDigitToBangla(hundreds)}শ`;
  return rem > 0 ? `${hundredWord} ${twoDigitToBangla(rem)}` : hundredWord;
}

export function integerToBanglaWords(rawNum: number): string {
  if (!Number.isFinite(rawNum)) return '';
  const n = Math.floor(Math.abs(rawNum));
  if (n === 0) return BN_WORDS_0_TO_99[0];

  const isLargePause = String(n).length > 6;
  const parts: string[] = [];

  const crore = Math.floor(n / 10000000);
  const remAfterCrore = n % 10000000;
  const lakh = Math.floor(remAfterCrore / 100000);
  const remAfterLakh = remAfterCrore % 100000;
  const thousand = Math.floor(remAfterLakh / 1000);
  const rest = remAfterLakh % 1000;

  if (crore > 0) {
    parts.push(`${crore > 999 ? integerToBanglaWords(crore) : upTo999ToBangla(crore)} কোটি`);
  }
  if (lakh > 0) {
    parts.push(`${twoDigitToBangla(lakh)} লক্ষ`);
  }
  if (thousand > 0) {
    parts.push(`${twoDigitToBangla(thousand)} হাজার`);
  }
  if (rest > 0) {
    parts.push(upTo999ToBangla(rest));
  }

  return parts.join(isLargePause ? ', ' : ' ');
}

export function decimalToBanglaWords(raw: string): string {
  const clean = toAsciiDigits(raw).replace(/,/g, '');
  if (!clean.includes('.')) {
    const intVal = Number.parseInt(clean, 10);
    return Number.isNaN(intVal) ? raw : integerToBanglaWords(intVal);
  }
  const [intPart, decPart] = clean.split('.');
  const intWords = integerToBanglaWords(Number.parseInt(intPart || '0', 10));
  const decWords = decPart
    .split('')
    .map((d) => BN_WORDS_0_TO_99[Number.parseInt(d, 10)] ?? d)
    .join(' ');
  return `${intWords} দশমিক ${decWords}`;
}

function yearToBanglaWords(year: number): string {
  if (year >= 2000 && year < 2100) {
    const rem = year % 100;
    return rem > 0 ? `দুই হাজার ${twoDigitToBangla(rem)}` : 'দুই হাজার';
  }
  if (year >= 1900 && year < 2000) {
    const rem = year % 100;
    return rem > 0 ? `উনিশশ ${twoDigitToBangla(rem)}` : 'উনিশশ';
  }
  return integerToBanglaWords(year);
}

function formatDateWords(day: number, month: number, year: number): string | null {
  const monthName = BN_MONTHS[month];
  if (!monthName || day < 1 || day > 31 || year < 1000 || year > 2999) return null;
  return `${twoDigitToBangla(day)} ${monthName} ${yearToBanglaWords(year)}`;
}

export function normalizeBanglaBroadcastScriptWithEntities(
  rawText: string,
  entities: SemanticEntityRule[] = DEFAULT_SEMANTIC_ENTITIES,
): {
  normalizedText: string;
  wordCount: number;
  appliedTransformations: string[];
} {
  const appliedTransformations: string[] = [];
  let text = rawText
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[*_`~#]/g, '')
    .replace(/[—–;]/g, ',')
    .replace(/[“”"'‘’]/g, '')
    .replace(/[?!]/g, '।')
    .replace(/\s+/g, ' ')
    .trim();

  // 1. Expand Semantic Entities & Standard Abbreviations (handles optional Bengali hyphen/suffixes)
  const sortedEntities = [...entities].sort(
    (a, b) => b.entity_key.length - a.entity_key.length,
  );
  for (const entity of sortedEntities) {
    const escaped = entity.entity_key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(
      `(^|[\\s,(।])${escaped}(?:-(এর|র|তে|কে|য়|ও))?(?=[\\s,.)।:]|$)`,
      'g',
    );
    if (regex.test(text)) {
      text = text.replace(regex, (_full, lead: string, suffix?: string) => {
        if (!suffix) return `${lead}${entity.phonetic_bn}`;
        return `${lead}${entity.phonetic_bn}${suffix === 'এর' ? 'ের' : suffix}`;
      });
      appliedTransformations.push(`${entity.entity_key} -> ${entity.phonetic_bn}`);
    }
  }

  // 2. Normalize ISO YYYY-MM-DD dates first
  text = text.replace(
    /([0-9০-৯]{4})[-/.]([0-9০-৯]{1,2})[-/.]([0-9০-৯]{1,2})/g,
    (m, yRaw: string, mRaw: string, dRaw: string) => {
      const formatted = formatDateWords(
        Number.parseInt(toAsciiDigits(dRaw), 10),
        Number.parseInt(toAsciiDigits(mRaw), 10),
        Number.parseInt(toAsciiDigits(yRaw), 10),
      );
      if (!formatted) return m;
      appliedTransformations.push(`Date normalized -> ${formatted}`);
      return formatted;
    },
  );

  // 3. Normalize DD/MM/YYYY, DD-MM-YYYY, or DD.MM.YYYY dates into full spoken Bengali
  text = text.replace(
    /([0-9০-৯]{1,2})[./-]([0-9০-৯]{1,2})[./-]([0-9০-৯]{4})/g,
    (m, dRaw: string, mRaw: string, yRaw: string) => {
      const formatted = formatDateWords(
        Number.parseInt(toAsciiDigits(dRaw), 10),
        Number.parseInt(toAsciiDigits(mRaw), 10),
        Number.parseInt(toAsciiDigits(yRaw), 10),
      );
      if (!formatted) return m;
      appliedTransformations.push(`Date normalized -> ${formatted}`);
      return formatted;
    },
  );

  // 4. Normalize clock times (HH:MM -> দশটা ত্রিশ মিনিট)
  text = text.replace(
    /([0-9০-৯]{1,2}):([0-9০-৯]{2})/g,
    (m, hRaw: string, minRaw: string) => {
      const hour = Number.parseInt(toAsciiDigits(hRaw), 10);
      const min = Number.parseInt(toAsciiDigits(minRaw), 10);
      if (hour > 24 || min > 59) return m;
      const spoken =
        min === 0
          ? `${twoDigitToBangla(hour)}টা`
          : `${twoDigitToBangla(hour)}টা ${twoDigitToBangla(min)} মিনিট`;
      appliedTransformations.push(`Time normalized -> ${spoken}`);
      return spoken;
    },
  );

  // 5. Normalize numeric ranges (৪০-৪৫ or 10-15 -> চল্লিশ থেকে পঁয়তাল্লিশ)
  text = text.replace(
    /([0-9০-৯]+(?:\.[0-9০-৯]+)?)\s*-\s*([0-9০-৯]+(?:\.[0-9০-৯]+)?)/g,
    (_m, aRaw: string, bRaw: string) => {
      const spoken = `${decimalToBanglaWords(aRaw)} থেকে ${decimalToBanglaWords(bRaw)}`;
      appliedTransformations.push(`Range normalized -> ${spoken}`);
      return spoken;
    },
  );

  // 6. Normalize percentages (১০% or 10.5%)
  text = text.replace(/([0-9০-৯]+(?:[.,][0-9০-৯]+)?)\s*%/g, (_m, numRaw: string) => {
    const spoken = decimalToBanglaWords(numRaw);
    appliedTransformations.push(`Percent normalized -> ${spoken} শতাংশ`);
    return `${spoken} শতাংশ`;
  });

  // 7. Normalize currencies ($120, ৳1299)
  text = text.replace(/\$\s*([0-9০-৯,]+(?:\.[0-9০-৯]+)?)/g, (_m, numRaw: string) => {
    const spoken = decimalToBanglaWords(numRaw);
    appliedTransformations.push(`USD normalized -> ${spoken} মার্কিন ডলার`);
    return `${spoken} মার্কিন ডলার`;
  });

  text = text.replace(/৳\s*([0-9০-৯,]+(?:\.[0-9০-৯]+)?)/g, (_m, numRaw: string) => {
    const spoken = decimalToBanglaWords(numRaw);
    appliedTransformations.push(`BDT normalized -> ${spoken} টাকা`);
    return `${spoken} টাকা`;
  });

  // 8. Normalize remaining standalone numbers (1299 -> এক হাজার দুইশ নিরানব্বই)
  text = text.replace(/([0-9০-৯]+(?:,[0-9০-৯]+)*(?:\.[0-9০-৯]+)?)/g, (_m, numRaw: string) => {
    const spoken = decimalToBanglaWords(numRaw);
    if (spoken !== numRaw) {
      appliedTransformations.push(`Number normalized -> ${spoken}`);
    }
    return spoken;
  });

  // 9. Expand any leftover uppercase Latin acronyms (2-5 chars) to Bengali letter phonetics
  text = text.replace(/\b([A-Z]{2,5})\b/g, (_m, acr: string) => {
    const spoken = acr
      .split('')
      .map((ch) => LATIN_LETTER_PHONETIC_BN[ch] ?? ch)
      .join('');
    appliedTransformations.push(`Acronym phoneticized -> ${acr} (${spoken})`);
    return spoken;
  });

  // 10. Clean punctuation for serious broadcast anchor cadence
  text = text
    .replace(/:/g, ',')
    .replace(/\s+([,।])/g, '$1')
    .replace(/,+/g, ',')
    .replace(/([।]){2,}/g, '।')
    .replace(/\s+/g, ' ')
    .trim();

  if (text && !text.endsWith('।')) {
    text = `${text}।`;
  }

  const wordCount = text ? text.split(/\s+/).filter(Boolean).length : 0;

  return {
    normalizedText: text,
    wordCount,
    appliedTransformations,
  };
}

export function computeWordBudget(targetSeconds: number): {
  targetWords: number;
  minWords: number;
  maxWords: number;
} {
  const clampedSec = Math.min(45, Math.max(40, targetSeconds));
  const raw = Math.round((clampedSec * 149) / 60) - 2;
  if (clampedSec <= 41) {
    return { targetWords: raw, minWords: 95, maxWords: 100 };
  }
  if (clampedSec >= 44) {
    return { targetWords: raw, minWords: 108, maxWords: 112 };
  }
  return { targetWords: raw, minWords: Math.max(95, raw - 3), maxWords: Math.min(112, raw + 3) };
}

export const PORTAL_CATEGORIES = [
  'বাংলাদেশ',
  'অর্থনীতি',
  'বাণিজ্য',
  'বিশ্ব',
  'প্রযুক্তি',
  'জলবায়ু',
  'রাজনীতি',
  'খেলাধুলা',
] as const;

export type PortalCategory = (typeof PORTAL_CATEGORIES)[number];

/**
 * Classifies or normalizes an editorial category into the 8 canonical Bangla portal sections.
 */
export function normalizeEditorialCategory(
  rawCategory?: string,
  topicHint = '',
): PortalCategory {
  const direct = (rawCategory ?? '').trim();
  if ((PORTAL_CATEGORIES as readonly string[]).includes(direct)) {
    return direct as PortalCategory;
  }

  const combined = `${direct} ${topicHint}`.toLowerCase();
  if (/(economy|remittance|gdp|inflation|imf|bank|reserve|অর্থনীতি|ব্যাংক|মুদ্রা|রেমিট্যান্স)/.test(combined)) {
    return 'অর্থনীতি';
  }
  if (/(trade|export|import|port|customs|garment|market|বাণিজ্য|বন্দর|রপ্তানি|আমদানি)/.test(combined)) {
    return 'বাণিজ্য';
  }
  if (/(tech|ai|semiconductor|software|cyber|digital|cloud|প্রযুক্তি|কৃত্রিম বুদ্ধিমত্তা|ডিজিটাল)/.test(combined)) {
    return 'প্রযুক্তি';
  }
  if (/(climate|solar|renewable|flood|cyclone|river|environment|জলবায়ু|সৌর|পরিবেশ|বন্যা)/.test(combined)) {
    return 'জলবায়ু';
  }
  if (/(cricket|football|sports|tournament|খেলা|ক্রিকেট|ফুটবল)/.test(combined)) {
    return 'খেলাধুলা';
  }
  if (/(election|parliament|cabinet|policy|minister|রাজনীতি|সংসদ|নির্বাচন)/.test(combined)) {
    return 'রাজনীতি';
  }
  if (/(global|geneva|un\b|summit|diplomacy|world|international|south asia|বিশ্ব|আন্তর্জাতিক|সম্মেলন)/.test(combined)) {
    return 'বিশ্ব';
  }
  return 'বাংলাদেশ';
}

/**
 * Builds an SEO-safe URL slug from the normalized English topic + short suffix from packageId.
 */
export function buildCleanArticleSlug(topicNormalizedEn: string, packageId: string): string {
  const base = topicNormalizedEn
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 56)
    .replace(/-$/g, '');

  const suffixMatch = packageId.match(/([a-f0-9]{6})$/i);
  const suffix = suffixMatch ? suffixMatch[1].toLowerCase() : packageId.slice(-6).replace(/[^a-z0-9]/gi, 'x');
  return base ? `${base}-${suffix}` : packageId;
}

