/**
 * Transliteration utilities for multilingual search
 * Supports Hebrew, Arabic, and English name matching
 */

// Hebrew to English transliteration map
const hebrewToEnglish: Record<string, string> = {
  'א': 'a',
  'ב': 'b',
  'ג': 'g',
  'ד': 'd',
  'ה': 'h',
  'ו': 'v',
  'ז': 'z',
  'ח': 'ch',
  'ט': 't',
  'י': 'y',
  'כ': 'k',
  'ך': 'k',
  'ל': 'l',
  'מ': 'm',
  'ם': 'm',
  'נ': 'n',
  'ן': 'n',
  'ס': 's',
  'ע': 'a',
  'פ': 'p',
  'ף': 'p',
  'צ': 'ts',
  'ץ': 'ts',
  'ק': 'k',
  'ר': 'r',
  'ש': 'sh',
  'ת': 't',
};

// Arabic to English transliteration map (common patterns)
const arabicToEnglish: Record<string, string> = {
  'ا': 'a',
  'أ': 'a',
  'إ': 'i',
  'آ': 'aa',
  'ب': 'b',
  'ت': 't',
  'ث': 'th',
  'ج': 'j',
  'ح': 'h',
  'خ': 'kh',
  'د': 'd',
  'ذ': 'dh',
  'ر': 'r',
  'ز': 'z',
  'س': 's',
  'ش': 'sh',
  'ص': 's',
  'ض': 'd',
  'ط': 't',
  'ظ': 'z',
  'ع': 'a',
  'غ': 'gh',
  'ف': 'f',
  'ق': 'q',
  'ك': 'k',
  'ل': 'l',
  'م': 'm',
  'ن': 'n',
  'ه': 'h',
  'و': 'w',
  'ي': 'y',
  'ى': 'a',
  'ة': 'a',
};

/**
 * Transliterate Hebrew text to English
 */
export function transliterateHebrew(text: string): string {
  if (!text) return '';
  
  let result = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];
    
    // Handle special cases
    if (char === 'ש' && nextChar === 'ׁ') {
      result += 'sh';
      i++; // Skip the next character
      continue;
    }
    
    if (char === 'ש' && nextChar === 'ׂ') {
      result += 's';
      i++; // Skip the next character
      continue;
    }
    
    // Handle vav with vowel marks
    if (char === 'ו' && (nextChar === 'ֹ' || nextChar === 'ֻ')) {
      result += 'o';
      i++;
      continue;
    }
    
    // Map Hebrew character to English
    if (hebrewToEnglish[char]) {
      result += hebrewToEnglish[char];
    } else if (/[\u0590-\u05FF]/.test(char)) {
      // Hebrew character not in map, skip vowel marks
      if (!['ְ', 'ֱ', 'ֲ', 'ֳ', 'ִ', 'ֵ', 'ֶ', 'ַ', 'ָ', 'ֹ', 'ֺ', 'ֻ', 'ּ', 'ֽ', '־'].includes(char)) {
        result += char; // Keep unknown Hebrew characters
      }
    } else {
      result += char; // Keep non-Hebrew characters
    }
  }
  
  return result.toLowerCase();
}

/**
 * Transliterate Arabic text to English
 */
export function transliterateArabic(text: string): string {
  if (!text) return '';
  
  let result = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    
    if (arabicToEnglish[char]) {
      result += arabicToEnglish[char];
    } else if (/[\u0600-\u06FF]/.test(char)) {
      // Arabic character not in map, try to approximate
      result += char;
    } else {
      result += char; // Keep non-Arabic characters
    }
  }
  
  return result.toLowerCase();
}

/**
 * Check if text contains Hebrew characters
 */
export function containsHebrew(text: string): boolean {
  return /[\u0590-\u05FF]/.test(text);
}

/**
 * Check if text contains Arabic characters
 */
export function containsArabic(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}

// Reverse transliteration: English to Hebrew/Arabic
// Common name mappings for reverse transliteration
const englishToHebrewCommon: Record<string, string[]> = {
  'david': ['דוד', 'דויד'],
  'michael': ['מיכאל', 'מיכל'],
  'michal': ['מיכל'],
  'sarah': ['שרה'],
  'sara': ['שרה'],
  'sarit': ['שרית'],
  'rachel': ['רחל'],
  'joshua': ['יהושע', 'יושע'],
  'daniel': ['דניאל'],
  'benjamin': ['בנימין'],
  'james': ['יעקב'],
  'john': ['יוחנן', 'יונתן'],
  'mary': ['מרים'],
  'elizabeth': ['אליזבת'],
  'josef': ['יוסף'],
  'joseph': ['יוסף'],
  'moshe': ['משה'],
  'moses': ['משה'],
  'yosef': ['יוסף'],
  'yossi': ['יוסי'],
  'yitzhak': ['יצחק'],
  'itzhak': ['יצחק'],
  'isaac': ['יצחק'],
  'avraham': ['אברהם'],
  'abraham': ['אברהם'],
  'avi': ['אבי'],
  'yaakov': ['יעקב'],
  'jacob': ['יעקב'],
  'rebecca': ['רבקה'],
  'rivka': ['רבקה'],
  'hannah': ['חנה'],
  'chana': ['חנה'],
  'esther': ['אסתר'],
  'ruth': ['רות'],
  'ruti': ['רותי'],
  'deborah': ['דבורה'],
  'devorah': ['דבורה'],
  'miriam': ['מרים'],
  'levi': ['לוי'],
  'levy': ['לוי'],
  'aaron': ['אהרן'],
  'aharon': ['אהרן'],
  'samuel': ['שמואל'],
  'shmuel': ['שמואל'],
  'solomon': ['שלמה'],
  'shlomo': ['שלמה'],
  'jonathan': ['יונתן'],
  'yonatan': ['יונתן'],
  'yoni': ['יוני'],
  'adam': ['אדם'],
  'noah': ['נח', 'נועה'],
  'noa': ['נועה'],
  'ezra': ['עזרא'],
  'mordechai': ['מרדכי'],
  'shimon': ['שמעון'],
  'simon': ['שמעון'],
  'yehuda': ['יהודה'],
  'judah': ['יהודה'],
  'shira': ['שירה'],
  'tamar': ['תמר'],
  'yael': ['יעל'],
  'ron': ['רון'],
  'ori': ['אורי'],
  'itay': ['איתי'],
  'itai': ['איתי'],
  'lior': ['ליאור'],
  'maya': ['מאיה', 'מיה'],
  'tal': ['טל'],
  'gal': ['גל'],
  'dana': ['דנה'],
  'omer': ['עומר'],
  'eitan': ['איתן'],
  'ethan': ['איתן'],
  'noam': ['נועם'],
  'tomer': ['תומר'],
  'idan': ['עידן'],
  'amit': ['עמית'],
  'noga': ['נגה'],
  'hadar': ['הדר'],
  'eden': ['עדן'],
  'yuval': ['יובל'],
  'asaf': ['אסף'],
  'assaf': ['אסף'],
  'elad': ['אלעד'],
  'eliran': ['אלירן'],
  'nir': ['ניר'],
  'gil': ['גיל'],
  'adi': ['עדי'],
  'mor': ['מור'],
  'chen': ['חן'],
  'hen': ['חן'],
  'naama': ['נעמה'],
  'anat': ['ענת'],
  'gila': ['גילה'],
  'rina': ['רינה'],
  'dalia': ['דליה'],
  'haim': ['חיים'],
  'chaim': ['חיים'],
  'hayim': ['חיים'],
  'aviv': ['אביב'],
  'sharon': ['שרון'],
  'cohen': ['כהן'],
  'kohen': ['כהן'],
  'kohn': ['כהן'],
  'cohn': ['כהן'],
  'mizrahi': ['מזרחי'],
  'mizrachi': ['מזרחי'],
  'peretz': ['פרץ'],
  'perez': ['פרץ'],
  'biton': ['ביטון'],
  'azoulay': ['אזולאי'],
  'azulay': ['אזולאי'],
  'dahan': ['דהן'],
  'friedman': ['פרידמן'],
  'goldberg': ['גולדברג'],
  'weiss': ['וייס'],
  'klein': ['קליין'],
  'shapiro': ['שפירא'],
  'katz': ['כץ'],
  'rosen': ['רוזן'],
  'rosenberg': ['רוזנברג'],
  'adler': ['אדלר'],
  'baruch': ['ברוך'],
  'dayan': ['דיין'],
  'gabay': ['גבאי'],
  'gabai': ['גבאי'],
  'hadad': ['חדד'],
  'haddad': ['חדד'],
  'ohana': ['אוחנה'],
  'sabag': ['סבג'],
  'amar': ['עמר'],
  'elbaz': ['אלבז'],
  'gray': ['גריי', 'גרי'],
  'levy-gray': ['לוי גריי'],
  'nadav': ['נדב'],
  'nadaav': ['נדב'],
  'zilberstein': ['זילברשטיין'],
  'zilbersteins': ['זילברשטיין'],
  'silberstein': ['זילברשטיין'],
  'silbersteins': ['זילברשטיין'],
};

// English to Arabic common names
const englishToArabicCommon: Record<string, string[]> = {
  'david': ['داود', 'داوود'],
  'michael': ['ميخائيل', 'ميشيل'],
  'sarah': ['سارة', 'سارا'],
  'mary': ['مريم', 'ماري'],
  'joseph': ['يوسف', 'جوزيف'],
  'john': ['يحيى', 'جون'],
  'james': ['يعقوب', 'جيمس'],
  'mohammed': ['محمد'],
  'muhammad': ['محمد'],
  'ahmed': ['أحمد', 'احمد'],
  'ali': ['علي'],
  'hassan': ['حسن', 'حسان'],
  'ibrahim': ['إبراهيم', 'ابراهيم'],
  'abraham': ['إبراهيم', 'ابراهيم'],
  'isaac': ['إسحاق'],
  'jacob': ['يعقوب'],
  'adam': ['آدم'],
  'noah': ['نوح'],
  'solomon': ['سليمان'],
  'suleiman': ['سليمان'],
  'daniyal': ['دانيال'],
  'daniel': ['دانيال'],
  'samuel': ['صموئيل'],
  'aaron': ['هارون'],
  'moses': ['موسى'],
  'joshua': ['يشوع'],
  'jonathan': ['يوناثان'],
  'hannah': ['حنة'],
  'esther': ['أستير'],
  'ruth': ['راعوث'],
  'rebecca': ['رفقة'],
  'miriam': ['مريم'],
  'elizabeth': ['إليزابيث'],
  'fatima': ['فاطمة'],
  'aisha': ['عائشة'],
  'khadija': ['خديجة'],
  'omar': ['عمر'],
  'osman': ['عثمان'],
  'yusuf': ['يوسف'],
  'yousef': ['يوسف'],
  'khalil': ['خليل'],
  'nasser': ['ناصر'],
  'saleh': ['صالح'],
  'tariq': ['طارق'],
};

// Reverse transliteration map: English letters/sounds to Hebrew characters
const englishToHebrewSounds: Record<string, string[]> = {
  'a': ['א', 'ע', 'ה'],
  'b': ['ב'],
  'v': ['ב', 'ו'],
  'g': ['ג'],
  'd': ['ד'],
  'h': ['ה', 'ח'],
  'w': ['ו'],
  'z': ['ז'],
  'ch': ['ח', 'כ'],
  't': ['ט', 'ת'],
  'y': ['י'],
  'i': ['י', 'א'],
  'k': ['כ', 'ק'],
  'c': ['כ', 'ק', 'ס'],
  'l': ['ל'],
  'm': ['מ', 'ם'],
  'n': ['נ', 'ן'],
  's': ['ס', 'ש', 'צ'],
  'o': ['ו', 'א'],
  'p': ['פ', 'ף'],
  'f': ['פ', 'ף'],
  'ts': ['צ', 'ץ'],
  'tz': ['צ', 'ץ'],
  'q': ['ק'],
  'r': ['ר'],
  'sh': ['ש'],
  'th': ['ת', 'ט'],
  'e': ['א', 'ע'],
  'u': ['ו', 'א'],
};

const HEBREW_FINAL_FORMS: Record<string, string> = {
  כ: 'ך',
  מ: 'ם',
  נ: 'ן',
  פ: 'ף',
  צ: 'ץ',
};

function withHebrewFinalLetter(hebrew: string): string {
  if (!hebrew) return hebrew;
  const last = hebrew[hebrew.length - 1];
  const finalForm = HEBREW_FINAL_FORMS[last];
  return finalForm ? hebrew.slice(0, -1) + finalForm : hebrew;
}

function phoneticHebrew(lower: string, skipInnerVowels: boolean): string {
  let i = 0;
  let out = '';
  while (i < lower.length) {
    const char = lower[i];
    if (char === ' ' || char === '-' || char === "'") {
      if (out && out[out.length - 1] !== ' ') out += ' ';
      i += 1;
      continue;
    }
    const twoChar = lower.slice(i, i + 2);
    if (twoChar.length === 2 && englishToHebrewSounds[twoChar]) {
      out += englishToHebrewSounds[twoChar][0];
      i += 2;
      continue;
    }
    const isVowel = 'aeiou'.includes(char);
    if (skipInnerVowels && isVowel && out.length > 0) {
      i += 1;
      continue;
    }
    if (skipInnerVowels && char === 'y' && out.length > 0 && i < lower.length - 1) {
      i += 1;
      continue;
    }
    if (char === 'v') {
      out += 'ו';
    } else if (englishToHebrewSounds[char]) {
      out += englishToHebrewSounds[char][0];
    }
    i += 1;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Reverse transliterate English to Hebrew (dictionary + phonetic approximation).
 */
function reverseTransliterateToHebrew(english: string): string[] {
  const lower = english.toLowerCase().replace(/['’`]/g, '');
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (value: string) => {
    const next = String(value || '').trim();
    if (next.length < 2 || seen.has(next)) return;
    seen.add(next);
    out.push(next);
  };

  for (const known of englishToHebrewCommon[lower] || []) push(known);

  const skeleton = phoneticHebrew(lower, true);
  const withVowels = phoneticHebrew(lower, false);
  for (const pattern of [skeleton, withVowels]) {
    if (!pattern || pattern.length < 2) continue;
    push(pattern);
    push(withHebrewFinalLetter(pattern));
    if (pattern.includes('ו')) {
      push(pattern.replace(/ו/g, 'ב'));
      push(withHebrewFinalLetter(pattern.replace(/ו/g, 'ב')));
    }
  }

  return out.slice(0, 8);
}

// Reverse transliteration map: English letters/sounds to Arabic characters
const englishToArabicSounds: Record<string, string[]> = {
  'a': ['ا', 'أ', 'إ', 'آ'],
  'b': ['ب'],
  't': ['ت', 'ط'],
  'th': ['ث', 'ذ'],
  'j': ['ج'],
  'h': ['ه', 'ح'],
  'kh': ['خ'],
  'd': ['د', 'ض'],
  'dh': ['ذ', 'ظ'],
  'r': ['ر'],
  'z': ['ز', 'ظ'],
  's': ['س', 'ص'],
  'sh': ['ش'],
  's': ['ص'],
  'd': ['ض'],
  't': ['ط'],
  'z': ['ظ'],
  'a': ['ع'],
  'gh': ['غ'],
  'f': ['ف'],
  'q': ['ق'],
  'k': ['ك'],
  'l': ['ل'],
  'm': ['م'],
  'n': ['ن'],
  'h': ['ه'],
  'w': ['و'],
  'y': ['ي', 'ى'],
  'i': ['ي', 'إ'],
  'e': ['ي', 'ا'],
  'o': ['و'],
  'u': ['و'],
  'c': ['ك', 'س'],
  'g': ['ج'],
  'p': ['ب'], // Arabic doesn't have 'p', use 'b'
};

/**
 * Reverse transliterate English to Arabic (phonetic approximation)
 */
function reverseTransliterateToArabic(english: string): string[] {
  const lower = english.toLowerCase();
  
  // Check common names first
  if (englishToArabicCommon[lower]) {
    return englishToArabicCommon[lower];
  }
  
  // Phonetic approximation: convert English sounds to Arabic characters
  const patterns: string[] = [];
  let arabicPattern = '';
  let i = 0;
  
  while (i < lower.length) {
    // Check for two-character sounds first (th, kh, sh, gh, dh)
    const twoChar = lower.substring(i, i + 2);
    if (twoChar.length === 2 && englishToArabicSounds[twoChar]) {
      const options = englishToArabicSounds[twoChar];
      arabicPattern += options[0];
      i += 2;
    } else {
      // Single character
      const char = lower[i];
      if (englishToArabicSounds[char]) {
        const options = englishToArabicSounds[char];
        arabicPattern += options[0]; // Use first option
      }
      i++;
    }
  }
  
  if (arabicPattern) {
    patterns.push(arabicPattern);
  }
  
  return patterns;
}

/**
 * Generate search variants for multilingual search.
 * Fast path only: original + transliteration (no edit-distance explosion).
 */
export function generateSearchVariants(query: string): string[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  
  const lower = trimmed.toLowerCase();
  const variants: string[] = [lower];
  const isEnglish = !containsHebrew(trimmed) && !containsArabic(trimmed);
  
  if (containsHebrew(trimmed)) {
    const transliterated = transliterateHebrew(trimmed);
    if (transliterated && transliterated !== lower) {
      variants.push(transliterated);
    }
  }
  
  if (containsArabic(trimmed)) {
    const transliterated = transliterateArabic(trimmed);
    if (transliterated && transliterated !== lower) {
      variants.push(transliterated);
    }
  }
  
  if (isEnglish && trimmed.length >= 2) {
    const tokens = lower.split(/[\s,]+/).filter((token) => token.length >= 2);
    const targets = tokens.length ? tokens.slice(0, 3) : [lower];
    for (const token of targets) {
      const stemmed =
        token.length >= 5 && token.endsWith('s') && !token.endsWith('ss') ? token.slice(0, -1) : '';
      const tokenForms = stemmed && stemmed !== token ? [token, stemmed] : [token];
      for (const form of tokenForms) {
        reverseTransliterateToHebrew(form).slice(0, 4).forEach((hebrew) => {
          if (hebrew && !variants.includes(hebrew)) variants.push(hebrew);
        });
      }
    }
    reverseTransliterateToArabic(lower).slice(0, 1).forEach((arabic) => {
      if (arabic && !variants.includes(arabic)) variants.push(arabic);
    });
  }
  
  return [...new Set(variants)].slice(0, 12);
}

function latinConsonantKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/sh/g, 's')
    .replace(/ch/g, 'h')
    .replace(/ph/g, 'f')
    .replace(/[^a-z]/g, '')
    .replace(/[aeiouy]/g, '')
    .replace(/[wv]/g, 'b')
    .replace(/[cq]/g, 'k');
}

function storedNameLatinKey(part: string): string {
  if (containsHebrew(part)) return latinConsonantKey(transliterateHebrew(part));
  if (containsArabic(part)) return latinConsonantKey(transliterateArabic(part));
  return latinConsonantKey(part);
}

function tokenMatchesStoredName(name: string, token: string): boolean {
  const stored = String(name || '').trim().toLowerCase();
  const query = String(token || '').trim().toLowerCase();
  if (!stored || !query) return false;
  if (stored.includes(query)) return true;
  const parts = stored.split(/[\s,./@+-]+/).filter(Boolean);
  if (parts.some((part) => part.startsWith(query))) return true;

  for (const variant of generateSearchVariants(query)) {
    const value = variant.toLowerCase();
    if (!value || value === query) continue;
    if (stored.includes(value) || parts.some((part) => part.startsWith(value))) return true;
  }

  const queryKey = storedNameLatinKey(query);
  if (queryKey.length < 2) return false;
  return parts.some((part) => {
    const partKey = storedNameLatinKey(part);
    return (
      partKey === queryKey ||
      (partKey.length >= 2 && (partKey.startsWith(queryKey) || queryKey.startsWith(partKey)))
    );
  });
}

/** English query tokens match Hebrew/Arabic stored names, and the reverse. */
export function nameMatchesCrossLanguage(name: string, query: string): boolean {
  const stored = String(name || '').trim();
  const raw = String(query || '').trim();
  if (!stored || !raw) return false;
  const tokens = raw
    .toLowerCase()
    .split(/[\s,]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && !token.includes('@'));
  const check = tokens.length ? tokens : [raw.toLowerCase()];
  return check.every((token) => tokenMatchesStoredName(stored, token));
}

/** Common Hebrew lookalike / mistype pairs. */
const HEBREW_CONFUSABLES: Array<[string, string]> = [
  ['ב', 'ו'],
  ['כ', 'ח'],
  ['כ', 'ק'],
  ['ח', 'ה'],
  ['ה', 'א'],
  ['ע', 'א'],
  ['י', 'ו'],
  ['ש', 'ס'],
  ['ת', 'ט'],
  ['ם', 'ן'],
  ['ך', 'ח'],
];

/**
 * Lightweight fuzzy variants for misspelled names.
 * Used only as a second-pass enrich when the fast search returns nothing.
 */
export function generateFuzzyNameVariants(query: string): string[] {
  const term = query.trim().toLowerCase();
  if (term.length < 4 || term.length > 18) return [];

  const out = new Set<string>();
  const hebrew = containsHebrew(term);
  const latin = !hebrew && !containsArabic(term);

  if (latin) {
    // Only a few high-value spelling swaps (not every regex)
    const swaps: Array<[RegExp, string]> = [
      [/ph/g, 'f'],
      [/ck/g, 'k'],
      [/(.)\1+/g, '$1'],
    ];
    for (const [pattern, replacement] of swaps) {
      pattern.lastIndex = 0;
      const swapped = term.replace(pattern, replacement);
      pattern.lastIndex = 0;
      if (swapped !== term && swapped.length >= 3) out.add(swapped);
    }
  }

  if (hebrew) {
    // Cap Hebrew confusable swaps to 3
    for (const [a, b] of HEBREW_CONFUSABLES.slice(0, 4)) {
      if (term.includes(a)) out.add(term.split(a).join(b));
      if (term.includes(b)) out.add(term.split(b).join(a));
      if (out.size >= 3) break;
    }
  }

  out.delete(term);
  return Array.from(out).slice(0, 3);
}

/**
 * Build OR conditions for multilingual search
 * Searches both original text and transliterated versions
 */
export function buildMultilingualSearchConditions(field: string, query: string): string[] {
  const variants = generateSearchVariants(query);
  const conditions: string[] = [];
  
  variants.forEach(variant => {
    conditions.push(`${field}.ilike.%${variant}%`);
  });
  
  return conditions;
}

