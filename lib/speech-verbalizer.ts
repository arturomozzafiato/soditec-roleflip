/**
 * Bilingual Vietnamese + English Special-Token & Mathematical Expression Verbalizer
 * for F5-TTS (`hynt/F5-TTS-Vietnamese-ViVoice` + Unified Maono v3).
 *
 * Key rules enforced before sending text to the GPU TTS engine:
 * 1. Vietnamese Mathematical Expressions use authentic Vietnamese math letter names (`MATH_LETTER_VI`):
 *    - `ax + b`        -> `a ích cộng bê` (NEVER "ây ích xì cộng bi"!)
 *    - `Ax = b`        -> `a ích bằng bê`
 *    - `ax^2 + bx + c = 0` -> `a ích bình phương cộng bê ích cộng xê bằng không`
 *    - `3x_1 + 2x_2 - 5 = 0` -> `ba ích một cộng hai ích hai trừ năm bằng không`
 *    - `det(A) != 0`   -> `định thức của a khác không`
 *    - `x ∈ A ∪ B`     -> `ích thuộc a hợp bê`
 *    - `m × n`         -> `mờ nhân nờ`
 * 2. University Course Codes & IT Acronyms use standard STEM letter spelling (`CODE_LETTER_VI`):
 *    - `MI1144E` -> `em ai một một bốn bốn i`
 *    - `MI1111`  -> `em ai một một một một`
 *    - `IT3011`  -> `ai ti ba không một một`
 *    - `GPU`     -> `gi pi iu`, `API` -> `ây pi ai`, `AI` -> `ây ai`
 * 3. Cardinal numbers, thousands, decimals, percentages, ranges, fractions, and units expand to exact spoken words
 *    so F5-TTS Flow-Matching DiT allocates 100% accurate syllable duration (`0` residual digits).
 */

import spec from './shared-math-speech-spec.json';
import { expandLatexMathAst } from './latex-math-ast';

const EDGE = '(?:(?<![\\p{L}\\p{N}_])(?=[\\p{L}\\p{N}_])|(?<=[\\p{L}\\p{N}_])(?![\\p{L}\\p{N}_]))';
const wordPatterns = new Map<string, RegExp>();

/**
 * `\b` in JavaScript only knows ASCII letters, so it sees a word end inside "số" and reads "2 số" as
 * "hai giây ố". This returns the same pattern with word edges that know Vietnamese letters.
 */
function word(pattern: RegExp): RegExp {
  const key = `${pattern.flags}/${pattern.source}`;
  let known = wordPatterns.get(key);
  if (!known) {
    const source = pattern.source.replace(/\\[\s\S]/g, (escape) => (escape === '\\b' ? EDGE : escape));
    known = new RegExp(source, pattern.flags.includes('u') ? pattern.flags : pattern.flags + 'u');
    wordPatterns.set(key, known);
  }
  known.lastIndex = 0;
  return known;
}

const VI_DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'] as const;

const EN_ONES = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
] as const;

const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'] as const;

/** Authentic Vietnamese mathematical letter names (loaded from single canonical spec `shared-math-speech-spec.json`). */
const MATH_LETTER_VI: Record<string, string> = spec.mathLetterVi;

/** STEM English-style letter spelling strictly for course codes (`MI1144E`, `IT3011`) and IT acronyms (`GPU`, `API`). */
const CODE_LETTER_VI: Record<string, string> = spec.codeLetterVi;

const LETTER_SPOKEN_EN: Record<string, string> = {
  a: 'a',
  b: 'bee',
  c: 'see',
  d: 'dee',
  e: 'ee',
  f: 'ef',
  g: 'jee',
  h: 'aitch',
  i: 'eye',
  j: 'jay',
  k: 'kay',
  l: 'el',
  m: 'em',
  n: 'en',
  o: 'oh',
  p: 'pee',
  q: 'cue',
  r: 'ar',
  s: 'ess',
  t: 'tee',
  u: 'you',
  v: 'vee',
  w: 'double you',
  x: 'ex',
  y: 'why',
  z: 'zee',
};

const VI_DIACRITIC_RE =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

const VI_FUNCTION_WORD_RE =
  /\b(của|và|là|trong|cho|với|các|những|không|khi|để|từ|theo|câu|bài|học|phần|môn|chương|sinh|viên|cộng|trừ|nhân|bằng)\b/i;

const EN_STOPWORD_RE =
  /\b(the|is|are|was|were|of|in|on|at|by|to|for|and|or|with|from|over|under|into|that|this|these|those|we|you|they|our|your|have|has|can|will|let|consider|between|course|students)\b/i;

/** Detect whether a text span is predominantly Vietnamese/Code-switching (`true`) vs pure English (`false`). */
export function isVietnameseOrCodeSwitchContext(text: string): boolean {
  if (VI_DIACRITIC_RE.test(text)) return true;
  if (VI_FUNCTION_WORD_RE.test(text)) return true;
  if (EN_STOPWORD_RE.test(text)) return false;
  return true;
}

function readTwoDigitsVi(n: number): string {
  if (n < 10) return VI_DIGITS[n];
  if (n === 10) return 'mười';
  if (n < 20) {
    const u = n % 10;
    return u === 5 ? 'mười lăm' : `mười ${VI_DIGITS[u]}`;
  }
  const t = Math.floor(n / 10);
  const u = n % 10;
  if (u === 0) return `${VI_DIGITS[t]} mươi`;
  if (u === 1) return `${VI_DIGITS[t]} mươi mốt`;
  if (u === 4) return `${VI_DIGITS[t]} mươi tư`;
  if (u === 5) return `${VI_DIGITS[t]} mươi lăm`;
  return `${VI_DIGITS[t]} mươi ${VI_DIGITS[u]}`;
}

function readThreeDigitsVi(n: number, fullLeadingZero: boolean): string {
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (!fullLeadingZero && h === 0) {
    return readTwoDigitsVi(rem);
  }
  const head = `${VI_DIGITS[h]} trăm`;
  if (rem === 0) return head;
  if (rem < 10) return `${head} linh ${VI_DIGITS[rem]}`;
  return `${head} ${readTwoDigitsVi(rem)}`;
}

export function spellDigitsVi(digits: string): string {
  return digits
    .split('')
    .map((ch) => VI_DIGITS[Number(ch)] ?? ch)
    .join(' ');
}

export function spellDigitsEn(digits: string): string {
  return digits
    .split('')
    .map((ch) => EN_ONES[Number(ch)] ?? ch)
    .join(' ');
}

export function spellCodeLetters(letters: string, viMode: boolean): string {
  const table = viMode ? CODE_LETTER_VI : LETTER_SPOKEN_EN;
  return letters
    .toLowerCase()
    .split('')
    .map((ch) => table[ch] || ch)
    .join(' ');
}

export function spellMathLettersVi(letters: string): string {
  return letters
    .toLowerCase()
    .split('')
    .map((ch) => MATH_LETTER_VI[ch] || ch)
    .join(' ');
}

export function integerToVietnameseWords(rawDigits: string): string {
  const clean = rawDigits.trim();
  if (!/^\d+$/.test(clean)) return rawDigits;
  if (clean.length > 1 && clean.startsWith('0')) {
    return spellDigitsVi(clean);
  }
  if (clean.length >= 7 && !/000$/.test(clean)) {
    return spellDigitsVi(clean);
  }
  if (clean.length > 12) {
    return spellDigitsVi(clean);
  }

  const num = Number(clean);
  if (!Number.isSafeInteger(num) || num < 0) return spellDigitsVi(clean);
  if (num < 100) return readTwoDigitsVi(num);
  if (num < 1000) return readThreeDigitsVi(num, false);

  const billions = Math.floor(num / 1_000_000_000);
  const millions = Math.floor((num % 1_000_000_000) / 1_000_000);
  const thousands = Math.floor((num % 1_000_000) / 1_000);
  const units = num % 1_000;

  const parts: string[] = [];
  let started = false;

  if (billions > 0) {
    parts.push(`${readThreeDigitsVi(billions, false)} tỷ`);
    started = true;
  }
  if (millions > 0) {
    parts.push(`${readThreeDigitsVi(millions, started)} triệu`);
    started = true;
  }
  if (thousands > 0) {
    parts.push(`${readThreeDigitsVi(thousands, started)} nghìn`);
    started = true;
  }
  if (units > 0) {
    parts.push(readThreeDigitsVi(units, started));
  }

  return parts.join(' ');
}

function readThreeDigitsEn(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (h > 0) parts.push(`${EN_ONES[h]} hundred`);
  if (rem > 0) {
    if (rem < 20) {
      parts.push(EN_ONES[rem]);
    } else {
      const t = Math.floor(rem / 10);
      const u = rem % 10;
      parts.push(u > 0 ? `${EN_TENS[t]} ${EN_ONES[u]}` : EN_TENS[t]);
    }
  }
  return parts.join(' ');
}

export function integerToEnglishWords(rawDigits: string): string {
  const clean = rawDigits.trim();
  if (!/^\d+$/.test(clean)) return rawDigits;
  if (clean.length > 1 && clean.startsWith('0')) {
    return spellDigitsEn(clean);
  }
  if (clean.length > 12) {
    return spellDigitsEn(clean);
  }
  const num = Number(clean);
  if (!Number.isSafeInteger(num) || num < 0) return spellDigitsEn(clean);
  if (num === 0) return 'zero';

  const billions = Math.floor(num / 1_000_000_000);
  const millions = Math.floor((num % 1_000_000_000) / 1_000_000);
  const thousands = Math.floor((num % 1_000_000) / 1_000);
  const units = num % 1_000;

  const parts: string[] = [];
  if (billions > 0) parts.push(`${readThreeDigitsEn(billions)} billion`);
  if (millions > 0) parts.push(`${readThreeDigitsEn(millions)} million`);
  if (thousands > 0) parts.push(`${readThreeDigitsEn(thousands)} thousand`);
  if (units > 0) parts.push(readThreeDigitsEn(units));
  return parts.join(' ');
}

function readDecimalPart(fracDigits: string, viMode: boolean): string {
  if (!fracDigits) return '';
  if (fracDigits.startsWith('0') || fracDigits.length >= 3) {
    return viMode ? spellDigitsVi(fracDigits) : spellDigitsEn(fracDigits);
  }
  return viMode ? integerToVietnameseWords(fracDigits) : integerToEnglishWords(fracDigits);
}

const UPPERCASE_ACRONYMS_VI: Record<string, string> = {
  CLB: 'câu lạc bộ',
  ĐHBK: 'đại học bách khoa',
  BKHN: 'bách khoa hà nội',
  CNTT: 'công nghệ thông tin',
  KHMT: 'khoa học máy tính',
  CTDL: 'cấu trúc dữ liệu',
  GT: 'giải thuật',
  ĐSTT: 'đại số tuyến tính',
  XSTK: 'xác suất thống kê',
  MSSV: 'mã số sinh viên',
  THPT: 'trung học phổ thông',
  AI: 'ây ai',
  API: 'ây pi ai',
  GPU: 'gi pi iu',
  GPUs: 'gi pi iu',
  CPU: 'xi pi iu',
  CPUs: 'xi pi iu',
  TPU: 'ti pi iu',
  NPU: 'en pi iu',
  VRAM: 'vi ram',
  SDK: 'ét đi cây',
  CLI: 'xi eo ai',
  GUI: 'gi iu ai',
  UI: 'iu ai',
  UX: 'iu ích',
  SQL: 'ét kiu eo',
  NoSQL: 'nâu ét kiu eo',
  URL: 'iu a eo',
  HTTP: 'ếch ti ti pi',
  HTTPS: 'ếch ti ti pi ét',
  HTML: 'ếch ti em eo',
  CSS: 'xi ét ét',
  PDF: 'pi đi ép',
  CSV: 'xi ét vi',
  XML: 'ích em eo',
  JWT: 'giây đắp bồ iu ti',
  PKCE: 'pi cây xi i',
  SSO: 'ét ét ô',
  LMS: 'eo em ét',
  CMS: 'xi em ét',
  CDN: 'xi đi en',
  DNS: 'đi en ét',
  TCP: 'ti xi pi',
  UDP: 'iu đi pi',
  SSH: 'ét ét ếch',
  USB: 'iu ét bi',
  SSD: 'ét ét đi',
  HDD: 'ếch đi đi',
  LLM: 'eo eo em',
  LLMs: 'eo eo em',
  NLP: 'en eo pi',
  CNN: 'xi en en',
  RNN: 'a en en',
  LSTM: 'eo ét ti em',
  GAN: 'gan',
  DiT: 'đi ai ti',
  TTS: 'ti ti ét',
  STT: 'ét ti ti',
  ASR: 'ây ét a',
  WER: 'đắp bồ iu i a',
  SNR: 'ét en a',
  RMS: 'a em ét',
  PCM: 'pi xi em',
  AGC: 'ây gi xi',
  SVD: 'ét vi đi',
  PCA: 'pi xi ây',
  BFS: 'bi ép ét',
  DFS: 'đi ép ét',
  DAG: 'đi ây gi',
  BST: 'bi ét ti',
  AVL: 'ây vi eo',
  DP: 'đi pi',
  OOP: 'ô ô pi',
  SOLID: 'sô lít',
  CRUD: 'xi a iu đi',
  REST: 'rét',
  HUST: 'hắt u ét tê',
};

const UPPERCASE_ACRONYMS_EN: Record<string, string> = {
  AI: 'A I',
  API: 'A P I',
  GPU: 'G P U',
  GPUs: 'G P Us',
  CPU: 'C P U',
  CPUs: 'C P Us',
  SQL: 'S Q L',
  URL: 'U R L',
  HTTP: 'H T T P',
  HTTPS: 'H T T P S',
  HTML: 'H T M L',
  CSS: 'C S S',
  PDF: 'P D F',
  CSV: 'C S V',
  SSO: 'S S O',
  LMS: 'L M S',
  CDN: 'C D N',
  USB: 'U S B',
  LLM: 'L L M',
  NLP: 'N L P',
  TTS: 'T T S',
  STT: 'S T T',
  SVD: 'S V D',
  PCA: 'P C A',
  BFS: 'B F S',
  DFS: 'D F S',
  BST: 'B S T',
  AVL: 'A V L',
};

const SUBSCRIPT_DIGITS: Record<string, string> = {
  '₀': '0',
  '₁': '1',
  '₂': '2',
  '₃': '3',
  '₄': '4',
  '₅': '5',
  '₆': '6',
  '₇': '7',
  '₈': '8',
  '₉': '9',
};

const SUBSCRIPT_LETTERS: Record<string, string> = {
  'ₐ': 'a',
  'ₑ': 'e',
  'ₕ': 'h',
  'ᵢ': 'i',
  'ⱼ': 'j',
  'ₖ': 'k',
  'ₗ': 'l',
  'ₘ': 'm',
  'ₙ': 'n',
  'ₒ': 'o',
  'ₚ': 'p',
  'ᵣ': 'r',
  'ₛ': 's',
  'ₜ': 't',
  'ᵤ': 'u',
  'ᵥ': 'v',
  'ₓ': 'x',
};

const SUPERSCRIPT_DIGITS: Record<string, string> = {
  '⁰': '0',
  '¹': '1',
  '²': '2',
  '³': '3',
  '⁴': '4',
  '⁵': '5',
  '⁶': '6',
  '⁷': '7',
  '⁸': '8',
  '⁹': '9',
  'ⁿ': 'n',
  'ⁱ': 'i',
};

function normalizeUnicodeMathScripts(input: string, viMode: boolean): string {
  let out = input
    // Inverse superscript `f⁻¹`, `A⁻¹`, `f^{-1}`
    .replace(/([A-Za-z0-9)])\s*(?:⁻¹|\^\{\s*-1\s*\}|\^-1\b)/g, (_, base: string) =>
      viMode ? `${base} nghịch đảo ` : `${base} inverse `,
    )
    // Blackboard bold number sets (`ℝ^n`, `ℝ²` keep base letter `R` so power rules read "rờ mũ nờ", "rờ bình phương")
    .replace(/ℝ(?=\s*(?:\^|[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]))/g, 'R')
    .replace(/ℂ(?=\s*(?:\^|[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]))/g, 'C')
    .replace(/ℝ/g, viMode ? ' rờ ' : ' R ')
    .replace(/ℕ/g, viMode ? ' nờ ' : ' N ')
    .replace(/ℤ/g, viMode ? ' dét ' : ' Z ')
    .replace(/ℚ/g, viMode ? ' quy ' : ' Q ')
    .replace(/ℂ/g, viMode ? ' xê ' : ' C ')
    // Unicode subscript runs attached to a variable (`x₁` -> `x_1`, `a₁₂` -> `a_12`, `xᵢ` -> `x_i`)
    .replace(/([A-Za-z)])([₀₁₂₃₄₅₆₇₈₉]+)/g, (_, base: string, subs: string) => {
      const digits = subs
        .split('')
        .map((c) => SUBSCRIPT_DIGITS[c] ?? c)
        .join('');
      return `${base}_${digits}`;
    })
    .replace(/([A-Za-z)])([ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ]+)/g, (_, base: string, subs: string) => {
      const letters = subs
        .split('')
        .map((c) => SUBSCRIPT_LETTERS[c] ?? c)
        .join('');
      return `${base}_${letters}`;
    })
    // Standalone stray subscript chars
    .replace(/[₀₁₂₃₄₅₆₇₈₉]/g, (c) => SUBSCRIPT_DIGITS[c] ?? c)
    .replace(/[ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ]/g, (c) => SUBSCRIPT_LETTERS[c] ?? c)
    // Braced LaTeX subscripts/superscripts (`x_{12}` -> `x_12`, `x^{2}` -> `x^2`)
    .replace(/_\{([A-Za-z0-9]{1,3})\}/g, '_$1')
    .replace(/\^\{([A-Za-z0-9]{1,3})\}/g, '^$1')
    // Unicode superscripts (`²`, `³`, `⁴`, `ⁿ` -> `^2`, `^3`, `^4`, `^n`)
    .replace(/([A-Za-z0-9_)])([⁰¹²³⁴⁵⁶⁷⁸⁹ⁿⁱ]+)/g, (_, base: string, sups: string) => {
      const mapped = sups
        .split('')
        .map((c) => SUPERSCRIPT_DIGITS[c] ?? c)
        .join('');
      return `${base}^${mapped}`;
    });

  // Clean stray non-phonetic bullets/checkmarks
  out = out.replace(/[•✓✔✗✘★☆]/g, ' ');
  return out;
}

const KNOWN_MATH_FUNCS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'log', 'ln', 'exp', 'lim',
  'det', 'dim', 'ker', 'min', 'max', 'sup', 'inf', 'gcd', 'lcm', 'mod',
  'arg', 'deg', 'sgn', 'rank', 'span', 'diag', 'len',
]);

const VI_MATH_FUNC_SPOKEN: Array<[RegExp, string]> = [
  [/\\arcsin(?![A-Za-z])/g, ' ác sin '],
  [/\\arccos(?![A-Za-z])/g, ' ác cốt '],
  [/\\arctan(?![A-Za-z])/g, ' ác tang '],
  [/\\sinh(?![A-Za-z])/g, ' sin hắt '],
  [/\\cosh(?![A-Za-z])/g, ' cốt hắt '],
  [/\\tanh(?![A-Za-z])/g, ' tang hắt '],
  [/\\sin(?![A-Za-z])/g, ' sin '],
  [/\\cos(?![A-Za-z])/g, ' cốt '],
  [/\\tan(?![A-Za-z])/g, ' tang '],
  [/\\cot(?![A-Za-z])/g, ' cô tang '],
  [/\\ln(?![A-Za-z])/g, ' len '],
  [/\\log(?![A-Za-z])/g, ' lốc '],
  [/\\exp(?![A-Za-z])/g, ' e mũ '],
  [/\\lim(?![A-Za-z])/g, ' giới hạn '],
  [/\\det(?![A-Za-z])/g, ' định thức '],
  [/\\rank(?![A-Za-z])/g, ' hạng '],
  [/\\dim(?![A-Za-z])/g, ' số chiều '],
  [/\\ker(?![A-Za-z])/g, ' hạt nhân '],
  [/\\max(?![A-Za-z])/g, ' mắc '],
  [/\\min(?![A-Za-z])/g, ' min '],
];

const NON_UNIT_EXCLUSIONS = new Set([
  'ms', 'cm', 'km', 'kg', 'hz', 'gb', 'mb', 'kb', 'db', 'px', 'pt',
  'em', 'vh', 'vw', 'ns', 'us', 'mm', 'ml', 'mg', 'am', 'pm', 'khz',
  'mhz', 'ghz', 'fps', 'gib', 'mib', 'dbfs',
]);

const DU_VI_TAIL_RE =
  word(/^\s+(?:lịch|học|nhập|kích|hành|dương|xuân|khách|sinh|ngoạn|thuyền|ca|côn|đãng|mục|nhiên|thực|cư|tử)\b/i);

const MATH_CONTEXT_RE =
  word(/(?:đạo hàm|vi phân|tích phân|nguyên hàm|hàm số|hàm|biến|phương trình|công thức|bằng|cộng|trừ|nhân|chia|trên|mũ|căn|\bsin\b|\bcos\b|\btan\b|\bcot\b|\bln\b|\blog\b|[=+\-*/^∫∂])/i);

/** Spoken names of Greek letters: LaTeX names, Unicode characters, Vietnamese reading. */
const GREEK: Array<[string, string, string]> = [
  ['alpha', 'α', 'alpha'],
  ['beta', 'β', 'beta'],
  ['gamma|Gamma', 'γΓ', 'gamma'],
  ['delta|Delta', 'δΔ', 'delta'],
  ['epsilon|varepsilon', 'ε', 'epsilon'],
  ['zeta', 'ζ', 'zeta'],
  ['eta', 'η', 'eta'],
  ['theta|vartheta|Theta', 'θΘ', 'theta'],
  ['iota', 'ι', 'iota'],
  ['kappa', 'κ', 'kappa'],
  ['lambda|Lambda', 'λΛ', 'lambda'],
  ['mu', 'μ', 'mu'],
  ['nu', 'ν', 'nu'],
  ['xi|Xi', 'ξΞ', 'xi'],
  ['pi|Pi', 'πΠ', 'pi'],
  ['rho', 'ρ', 'rho'],
  ['sigma', 'σς', 'sigma'],
  ['tau', 'τ', 'tau'],
  ['phi|varphi|Phi', 'φϕΦ', 'phi'],
  ['chi', 'χ', 'chi'],
  ['psi|Psi', 'ψΨ', 'psi'],
  ['omega|Omega', 'ωΩ', 'omega'],
];
const GREEK_PATTERNS = GREEK.map(
  ([names, chars, spoken]) => [new RegExp(`\\\\(?:${names})(?![A-Za-z])|[${chars}]`, 'g'), ` ${spoken} `] as const,
);

/** Relations and operators, as commands or characters. The order matters: longer arrows come first. */
const RELATIONS: Array<[RegExp, string, string]> = [
  [/\\(?:iff|Leftrightarrow|leftrightarrow|Longleftrightarrow)(?![A-Za-z])|<=>|<->|⇔|↔/g, 'tương đương', 'if and only if'],
  [/\\mapsto(?![A-Za-z])|↦/g, 'ánh xạ sang', 'maps to'],
  [/\\(?:leq|le|leqslant)(?![A-Za-z])|<=|≤/g, 'nhỏ hơn hoặc bằng', 'less than or equal to'],
  [/\\(?:geq|ge|geqslant)(?![A-Za-z])|>=|≥/g, 'lớn hơn hoặc bằng', 'greater than or equal to'],
  [/\\(?:neq|ne)(?![A-Za-z])|!=|≠/g, 'khác', 'not equal to'],
  [/\\(?:approx|simeq)(?![A-Za-z])|≈/g, 'xấp xỉ', 'approximately'],
  [/\\equiv(?![A-Za-z])|≡/g, 'đồng nhất với', 'is equivalent to'],
  [/\\notin(?![A-Za-z])|∉/g, 'không thuộc', 'not in'],
  [/\\in(?![A-Za-z])|∈/g, 'thuộc', 'in'],
  [/\\(?:subseteq|subset)(?![A-Za-z])|[⊂⊆]/g, 'là tập con của', 'subset of'],
  [/\\(?:supseteq|supset)(?![A-Za-z])|[⊃⊇]/g, 'chứa', 'superset of'],
  [/\\(?:cup|bigcup)(?![A-Za-z])|[∪⋃]/g, 'hợp', 'union'],
  [/\\(?:cap|bigcap)(?![A-Za-z])|[∩⋂]/g, 'giao', 'intersection'],
  [/\\setminus(?![A-Za-z])|∖/g, 'hiệu', 'minus'],
  [/\\(?:emptyset|varnothing)(?![A-Za-z])|∅/g, 'tập rỗng', 'empty set'],
  [/\\forall(?![A-Za-z])|∀/g, 'với mọi', 'for all'],
  [/\\exists(?![A-Za-z])|∃/g, 'tồn tại', 'there exists'],
  [/\\(?:land|wedge)(?![A-Za-z])|∧/g, 'và', 'and'],
  [/\\(?:lor|vee)(?![A-Za-z])|∨/g, 'hoặc', 'or'],
  [/\\(?:lnot|neg)(?![A-Za-z])|¬/g, 'phủ định', 'not'],
  [/\\infty(?![A-Za-z])|∞/g, 'vô cùng', 'infinity'],
  [/\\(?:times|cdot)(?![A-Za-z])/g, 'nhân', 'times'],
  [/\\div(?![A-Za-z])|÷/g, 'chia', 'divided by'],
  [/\\pm(?![A-Za-z])|±/g, 'cộng trừ', 'plus or minus'],
  [/\\perp(?![A-Za-z])|⊥/g, 'vuông góc với', 'is perpendicular to'],
  [/\\parallel(?![A-Za-z])|∥/g, 'song song với', 'is parallel to'],
  [/\\angle(?![A-Za-z])|∠/g, 'góc', 'angle'],
  [/\\prime(?![A-Za-z])/g, 'phẩy', 'prime'],
  [/√/g, 'căn bậc hai của', 'square root of'],
  [/∫/g, 'tích phân của', 'integral of'],
  [/∑/g, 'tổng sigma', 'sum of'],
  [/∂/g, 'đạo hàm riêng', 'partial'],
];

/** Puts Greek letters, arrows, relations and operators into words, inside a formula or in running text. */
function speakSymbols(input: string, viMode: boolean, inMath: boolean): string {
  let s = input;
  if (viMode) {
    s = s
      .replace(/\^\s*\{?\s*(?:\\circ(?![A-Za-z])|∘)\s*\}?|°/g, ' độ ')
      .replace(/\\vec\s*\{([^{}]+)\}/g, ' véc tơ $1 ')
      .replace(/\\(?:overline|bar)\s*\{([^{}]+)\}/g, ' $1 ngang ');
  } else {
    s = s.replace(/\^\s*\{?\s*(?:\\circ(?![A-Za-z])|∘)\s*\}?|°/g, ' degrees ');
  }
  s = s.replace(/\\Sigma(?![A-Za-z])|Σ/g, viMode ? ' tổng sigma ' : ' sigma ');
  for (const [pattern, spoken] of GREEK_PATTERNS) s = s.replace(pattern, spoken);

  const arrow = '(?:\\\\(?:to|rightarrow|longrightarrow)(?![A-Za-z])|--?>|→)';
  // The equivalence arrow and `<=` contain other arrows, so they are read before the rest.
  const [equivalent, ...others] = RELATIONS;
  s = s.replace(equivalent[0], ` ${viMode ? equivalent[1] : equivalent[2]} `);
  s = s
    .replace(
      new RegExp(`${arrow}(?=\\s*(?:[-+−]?\\s*(?:\\d|\\\\infty|∞)))`, 'g'),
      viMode ? ' tiến tới ' : ' approaches ',
    )
    .replace(/\\(?:implies|Rightarrow|Longrightarrow)(?![A-Za-z])|==?>|⇒|⟹/g, viMode ? ' suy ra ' : ' implies ')
    .replace(/\\to(?![A-Za-z])/g, viMode ? ' đến ' : ' to ')
    .replace(new RegExp(arrow, 'g'), viMode ? ' suy ra ' : ' implies ');
  for (const [pattern, vi, en] of others) s = s.replace(pattern, ` ${viMode ? vi : en} `);

  if (inMath) {
    s = s.replace(/\\lt(?![A-Za-z])|</g, viMode ? ' nhỏ hơn ' : ' less than ')
      .replace(/\\gt(?![A-Za-z])|>/g, viMode ? ' lớn hơn ' : ' greater than ');
  } else {
    // `<br>` and `<iostream>` are tags. A comparison needs something on both sides.
    s = s
      .replace(/<\/?([A-Za-z][\w.-]*)\s*\/?>/g, ' $1 ')
      .replace(/(?<=[\p{L}\p{N})\]%]\s*)<(?=\s*[-+]?[\p{L}\p{N}(|])/gu, viMode ? ' nhỏ hơn ' : ' less than ')
      .replace(/(?<=[\p{L}\p{N})\]%]\s*)>(?=\s*[-+]?[\p{L}\p{N}(|])/gu, viMode ? ' lớn hơn ' : ' greater than ');
  }
  return s;
}

const FORMULA_SLOT = 0xf000;

function verbalizeLatexMathSpan(expr: string, viMode: boolean): string {
  // Preserve `\text{...}`, `\mathrm{...}`, `\mathbf{...}` verbatim using placeholders
  const textSlots: string[] = [];
  let s = expr.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\{([^{}]*)\}/g, (_, inner: string) => {
    const slot = String.fromCharCode(FORMULA_SLOT + textSlots.length);
    textSlots.push(inner);
    return ` ${slot} `;
  });
  // `3{,}14` is how LaTeX writes a decimal comma.
  s = s.replace(/\{,\}/g, ',').replace(/−/g, '-');

  // Strip sizing & spacing commands
  s = s
    .replace(/\\(?:left|right|big|Big|bigg|Bigg)(?![A-Za-z])/g, ' ')
    .replace(/\\(?:quad|qquad|,|;|!)/g, ' ')
    .replace(/\\\{|\\}/g, ' ');

  // 1. Recursive balanced-brace LaTeX AST expansion (nested \frac, \sqrt[n], \binom, C_n^k, A_n^k, matrices, x^{2n+1}, \int, \sum, \lim)
  s = expandLatexMathAst(s, viMode, spellMathLettersVi);

  if (viMode) {
    s = s.replace(/\\partial(?![A-Za-z])/g, ' đạo hàm riêng ');
    s = s.replace(/\\int(?![A-Za-z])/g, ' tích phân của ');
    s = s.replace(/\\sum(?![A-Za-z])/g, ' tổng sigma ');
    s = s.replace(/\\prod(?![A-Za-z])/g, ' tích ');

    // Named math functions
    for (const [pat, rep] of VI_MATH_FUNC_SPOKEN) {
      s = s.replace(pat, rep);
    }
  } else {
    s = s
      .replace(/\\partial(?![A-Za-z])/g, ' partial ')
      .replace(/\\int(?![A-Za-z])/g, ' integral of ')
      .replace(/\\sum(?![A-Za-z])/g, ' sum of ')
      .replace(/\\prod(?![A-Za-z])/g, ' product of ');
  }

  // Normalize braced subscripts/superscripts inside math span so subsequent rules handle them uniformly
  s = normalizeUnicodeMathScripts(s, viMode);

  // Inside explicit LaTeX math (outside text placeholders), expand ALL contiguous 2-3 letter variable runs
  // (e.g. `du` -> `đê u`, `dv` -> `đê vê`, `dx` -> `đê ích`, `uv` -> `u vê`, `ax` -> `a ích`, `abc` -> `a bê xê`)
  if (viMode) {
    // Handle `f(x)` before splitting letters, and split numeric coef + variable run (`2xy`, `3du`)
    s = s.replace(word(/\b(\d+)([A-Za-z]{2,3})\b/g), (full, num: string, letters: string) => {
      const lower = letters.toLowerCase();
      if (KNOWN_MATH_FUNCS.has(lower) || NON_UNIT_EXCLUSIONS.has(lower)) return full;
      return ` ${integerToVietnameseWords(num)} ${spellMathLettersVi(letters)} `;
    });
    // Handle prime attached to single variable (`u'`, `f'`, `y'`)
    s = s.replace(word(/\b([A-Za-z])'(?![A-Za-z])/g), (_, l: string) => ` ${spellMathLettersVi(l)} phẩy `);
    // Split 2-3 ASCII letter runs that aren't known math function names or Vietnamese spoken words we just inserted
    const insertedSpokenWords = new Set([
      'đê', 'bê', 'xê', 'ép', 'gờ', 'di', 'lờ', 'mờ', 'nờ', 'pê', 'rờ', 'ét', 'tê', 'vê',
      'sin', 'len', 'min', 'mắc', 'cốt', 'lốc', 'phi', 'của', 'từ', 'đến', 'cho', 'với',
      'mọi', 'hợp', 'giao', 'và', 'mũ', 'tập', 'số', 'nhân', 'cộng', 'trừ', 'chia', 'bằng',
      'khác', 'theo', 'khi', 'tích', 'hội', 'đạo', 'hàm', 'giá', 'trị', 'hay', 'là', 'căn',
      'bậc', 'hai', 'ba', 'cơ', 'bản', 'quy', 'ích', 'đáp', 'liu', 'hát', 'tổng', 'âm',
      'ca', 'dét', 'tổ', 'chập', 'trận', 'gồm', 'hàng', 'cấp', 'các', 'tất', 'cả', 'sau',
    ]);
    s = s.replace(/(?<![A-Za-zÀ-ỹ\\])([A-Za-z]{2,3})(?![A-Za-zÀ-ỹ])/g, (full, run: string, offset: number, str: string) => {
      const lower = run.toLowerCase();
      if (lower === 'ma' && /^\s+trận\b/i.test(str.slice(offset + full.length))) return full;
      if (KNOWN_MATH_FUNCS.has(lower) || insertedSpokenWords.has(lower)) return full;
      return ` ${spellMathLettersVi(run)} `;
    });
  }

  // Letter runs are split by now, so the words for Greek letters and relations stay whole.
  s = s.replace(/\\mathbb\{([A-Z])\}/g, (_, ch: string) => (viMode ? ` ${spellMathLettersVi(ch)} ` : ` ${ch} `));
  s = speakSymbols(s, viMode, true).replace(/\\[A-Za-z]+/g, ' ');

  // Restore `\text{...}` placeholders verbatim
  s = s.replace(/[\uf000-\uf0ff]/g, (slot) => textSlots[slot.charCodeAt(0) - FORMULA_SLOT] ?? '');
  return ` ${s} `;
}

/**
 * Expand Vietnamese math expressions (`ax + b` -> `a ích cộng bê`), LaTeX math spans (`$\frac{du}{dx}$`),
 * course codes (`MI1144E`), numbers (`1000`), decimals, percentages, units, and uppercase acronyms into fluent spoken text.
 */
export function verbalizeSpecialTokens(rawInput: string): string {
  if (!rawInput || !rawInput.trim()) return '';
  const viMode = isVietnameseOrCodeSwitchContext(rawInput);
  const numWord = (d: string) => (viMode ? integerToVietnameseWords(d) : integerToEnglishWords(d));

  let s = rawInput.normalize('NFC');

  // 0. Explicit LaTeX math blocks (`$$...$$`, `$...$`, `\[...\]`, `\(...\)`) FIRST so math tokens
  //    like `$du$`, `$\frac{du}{dx}$`, `$\int u\,dv$` are parsed strictly as math without touching prose!
  s = s
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, expr: string) => verbalizeLatexMathSpan(expr, viMode))
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, expr: string) => verbalizeLatexMathSpan(expr, viMode))
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, expr: string) => verbalizeLatexMathSpan(expr, viMode))
    .replace(/\$([^$\n]+?)\$/g, (_, expr: string) => verbalizeLatexMathSpan(expr, viMode));

  // Expand bare LaTeX commands if any appeared outside `$...$`
  if (/\\(?:frac|dfrac|tfrac|sqrt|binom|begin\{(?:bmatrix|pmatrix|vmatrix|matrix)\}|int|sum|prod|lim|partial|alpha|beta|gamma|delta|epsilon|theta|lambda|mu|pi|sigma|omega|mathbb|iff|implies|Rightarrow|rightarrow|leq|geq|neq|approx|in|notin|subset|cup|cap|setminus|emptyset|forall|exists|infty|times|cdot|div|pm)\b/.test(s)) {
    s = expandLatexMathAst(s, viMode, spellMathLettersVi);
    s = s
      .replace(/\\partial(?![A-Za-z])/g, viMode ? ' đạo hàm riêng ' : ' partial ')
      .replace(/\\int(?![A-Za-z])/g, viMode ? ' tích phân của ' : ' integral of ')
      .replace(/\\sum(?![A-Za-z])/g, viMode ? ' tổng sigma ' : ' sum of ')
      .replace(/\\prod(?![A-Za-z])/g, viMode ? ' tích ' : ' product of ')
      .replace(/\\(?:left|right|big|Big|bigg|Bigg)(?![A-Za-z])/g, ' ')
      .replace(/\\(?:quad|qquad|,|;|!)/g, ' ');
  }

  s = speakSymbols(s, viMode, false);
  s = s.replace(/(?<=[\p{L}\p{N})])\s*−\s*(?=[\p{L}\p{N}(])/gu, viMode ? ' trừ ' : ' minus ').replace(/−/g, '-');
  s = normalizeUnicodeMathScripts(s, viMode);

  if (viMode) {
    // Clock times, dates and grouped digits, before their parts are read as units, fractions or numbers.
    s = s
      .replace(/(?<![\p{L}\p{N}])([01]?\d|2[0-4])h([0-5]\d)(?![\p{L}\p{N}])/gu, (_, h: string, m: string) =>
        ` ${integerToVietnameseWords(h)} giờ ${m === '00' ? '' : integerToVietnameseWords(String(Number(m)))} `,
      )
      .replace(
        /(ngày\s+)?(?<![\p{L}\p{N}/])(0?[1-9]|[12]\d|3[01])\/(0?[1-9]|1[0-2])\/(\d{4})(?![\p{L}\p{N}/])/giu,
        (_, _day: string | undefined, d: string, m: string, y: string) =>
          ` ngày ${integerToVietnameseWords(String(Number(d)))} tháng ${integerToVietnameseWords(String(Number(m)))} năm ${integerToVietnameseWords(y)} `,
      )
      .replace(
        /(ngày|sáng|chiều|tối|hôm)\s+(0?[1-9]|[12]\d|3[01])\/(0?[1-9]|1[0-2])(?![\p{L}\p{N}/])/giu,
        (_, cue: string, d: string, m: string) =>
          `${cue} ${integerToVietnameseWords(String(Number(d)))} tháng ${integerToVietnameseWords(String(Number(m)))} `,
      )
      .replace(/(?<![\d.,]\s?)([1-9]\d{0,2}(?:[ \u00a0\u202f]\d{3})*[ \u00a0\u202f]000)(?!\s?\d)/g, (digits) =>
        ` ${integerToVietnameseWords(digits.replace(/\D/g, ''))} `,
      )
      .replace(/(\d)\s*(km|m)\/(h|s)(?![\p{L}\p{N}])/gu, (_, n: string, distance: string, time: string) =>
        `${n} ${distance === 'km' ? 'ki lô mét' : 'mét'} trên ${time === 'h' ? 'giờ' : 'giây'} `,
      )
      // `|x|` without spaces inside the bars. Table cells have spaces.
      .replace(/\|(?=[^\s|])([^|\n]{1,24}?)(?<=[^\s|])\|/g, ' giá trị tuyệt đối của $1 ')
      .replace(/(?<![\p{L}\p{N}/])([a-zA-Z])\s*\/\s*([a-zA-Z])(?![\p{L}\p{N}/])/gu, (full, a: string, b: string) =>
        `${a}${b}`.toLowerCase() === 'na' ? full : ` ${spellMathLettersVi(a)} trên ${spellMathLettersVi(b)} `,
      );
  }

  // Roman numerals in titles and headings, with the surrounding prose deciding the spoken language.
  const romanValues: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  s = s.replace(
    /((?<![\p{L}\p{N}_])(?:giải tích|đại số|vật lý|vật lí|hoá học|hóa học|toán cao cấp|học phần|chương|phần|mục|bài|tập|quyển|thế kỷ|thế chiến|loại|nhóm|calculus|algebra|physics|chapter|section|part|volume|world war|henry|louis)[ \t]+)([IVXLCDM]+|[Ⅰ-Ⅿ]+)(?![\p{L}\p{N}_])/giu,
    (full: string, prefix: string, number: string) => {
      const roman = number.normalize('NFKC');
      // "tập C" is the set C and "nhóm D" is group D, not one hundred and five hundred.
      if (/^[LCDM]$/.test(roman) || (/^tập\s/i.test(prefix) && roman.length === 1)) return full;
      if (!/^M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/.test(roman)) return full;
      const value = [...roman].reduce((sum, char, i) =>
        sum + (romanValues[char] < romanValues[roman[i + 1]] ? -1 : 1) * romanValues[char], 0);
      const englishHeading = /^(?:calculus|algebra|physics|chapter|section|part|volume|world war|henry|louis)\s/i.test(prefix);
      return prefix + (englishHeading ? integerToEnglishWords(String(value)) : integerToVietnameseWords(String(value)));
    },
  );

  // 1. Co-brand & Brand tokens FIRST (before `×`/`x` math operators so `SoDiTEC × RoleFlip` NEVER reads as "nhân" or "ích"!)
  s = s
    .replace(
      word(/\b(?:SoDiTEC|SoDiTech|SolidTech)\s*(?:×|[xX])\s*RoleFlip\b/gi),
      viMode ? ' sô đi tếch kết hợp cùng role flip ' : ' SoDiTEC and Role Flip ',
    )
    .replace(
      word(/\bRoleFlip\s*(?:×|[xX])\s*(?:SoDiTEC|SoDiTech|SolidTech)\b/gi),
      viMode ? ' role flip kết hợp cùng sô đi tếch ' : ' Role Flip and SoDiTEC ',
    )
    .replace(word(/\b(?:SoDiTEC|SoDiTech|SolidTech)\b/gi), viMode ? ' sô đi tếch ' : ' SoDiTEC ')
    .replace(word(/\bRoleFlip\b/gi), ' role flip ')
    .replace(word(/\bC\+\+/g), viMode ? ' xi cộng cộng ' : ' C plus plus ')
    .replace(word(/\bF5-?TTS\b/gi), viMode ? ' ép năm ti ti ét ' : ' F five T T S ')
    .replace(word(/\bPD200X\b/gi), viMode ? ' pi đi hai trăm ích ' : ' P D two hundred X ')
    .replace(word(/\b([AH])(100|200|800)\b/g), (_, l: string, d: string) =>
      viMode ? ` ${spellCodeLetters(l, true)} ${integerToVietnameseWords(d)} ` : ` ${l} ${integerToEnglishWords(d)} `,
    )
    .replace(word(/\bL40S\b/gi), viMode ? ' eo bốn mươi ét ' : ' L forty S ')
    .replace(word(/\bL4\b/g), viMode ? ' eo bốn ' : ' L four ')
    .replace(word(/\bT4\b/g), viMode ? ' ti bốn ' : ' T four ')
    .replace(word(/\bL(1|2)\s+(?=regularization|norm|loss\b)/gi), (_, d: string) =>
      viMode ? ` eo ${integerToVietnameseWords(d)} ` : ` L ${integerToEnglishWords(d)} `,
    )
    .replace(word(/\bR2\b/g), viMode ? ' a hai ' : ' R two ')
    .replace(word(/\bS3\b/g), viMode ? ' ét ba ' : ' S three ')
    .replace(word(/\bMP3\b/gi), viMode ? ' em pi ba ' : ' M P three ')
    .replace(word(/\bMP4\b/gi), viMode ? ' em pi bốn ' : ' M P four ')
    .replace(word(/\b2D\b/gi), viMode ? ' hai đê ' : ' two D ')
    .replace(word(/\b3D\b/gi), viMode ? ' ba đê ' : ' three D ')
    .replace(word(/\b4K\b/g), viMode ? ' bốn ca ' : ' four K ')
    .replace(word(/\bUTF-?8\b/gi), viMode ? ' iu ti ép tám ' : ' U T F eight ')
    .replace(word(/\bIPv4\b/gi), viMode ? ' ai pi vi bốn ' : ' I P v four ')
    .replace(word(/\bIPv6\b/gi), viMode ? ' ai pi vi sáu ' : ' I P v six ')
    .replace(word(/\bfp16\b/gi), viMode ? ' ép pi mười sáu ' : ' F P sixteen ')
    .replace(word(/\bbf16\b/gi), viMode ? ' bi ép mười sáu ' : ' B F sixteen ')
    .replace(word(/\b24\/7\b/g), viMode ? ' hai mươi tư trên bảy ' : ' twenty four seven ');

  // 2. University course codes (`MI1144E`, `MI1111`, `IT3011`, `IT3100E`, `ET2012`, `PH1110`, `SSH1131`, `DSA01`, `CS101`)
  s = s.replace(word(/\b([A-Za-z]{2,4})([- ]?)(\d{2,6})([A-Za-z]{0,2})\b/g), (full, pfx: string, gap: string, digits: string, sfx: string) => {
    const isCourse = /^(mi|it|et|ph|ee|me|ch|em|ssh|fl|cs|dsa|ed|ev|bf|te|he)$/i.test(pfx);
    const isUpper = pfx === pfx.toUpperCase();
    // "Em 12 tuổi" and "GPU 24 lõi" are a word and a number. A code is written together or has four digits.
    const isCode = gap === ' ' ? isCourse && isUpper && digits.length >= 3 : isUpper || (isCourse && digits.length >= 4);
    if (!isCode) return full;
    const spokenPfx = spellCodeLetters(pfx, viMode);
    const spokenDigits = viMode ? spellDigitsVi(digits) : spellDigitsEn(digits);
    const spokenSfx = sfx ? ` ${spellCodeLetters(sfx, viMode)}` : '';
    return ` ${spokenPfx} ${spokenDigits}${spokenSfx} `;
  });

  // 3. Software version tags ONLY when preceded by version/model words (`phiên bản v2`, `model v3`)
  s = s.replace(
    word(/\b(phiên bản|bản|model|version)\s+v(\d{1,2})\b/gi),
    (_, kw: string, d: string) =>
      viMode ? `${kw} vi ${integerToVietnameseWords(d)}` : `${kw} version ${integerToEnglishWords(d)}`,
  );

  // 4. VIETNAMESE MATHEMATICAL EXPRESSIONS, ALGEBRAIC MONOMIALS, FUNCTIONS & OPERATORS ("a ích cộng bê")
  if (viMode) {
    // 4a. Common math functions: `det(A)`, `rank(A)`, `f(x)`, `f(x1)`, `f(x_1)`, `g(x)`, `P(A)`, `T(n)`
    s = s
      .replace(word(/\bdet\(\s*([A-Za-z])\s*\)/g), (_, m: string) => ` định thức của ${spellMathLettersVi(m)} `)
      .replace(word(/\brank\(\s*([A-Za-z])\s*\)/g), (_, m: string) => ` hạng của ${spellMathLettersVi(m)} `)
      .replace(
        word(/\b([fghFGHPT])(\s+nghịch đảo)?\(\s*([a-zA-Z])(?:_?(\d{1,2}))?\s*\)/g),
        (_, fn: string, inv: string | undefined, arg: string, idx: string | undefined) => {
          const fnSpoken = `${spellMathLettersVi(fn)}${inv || ''}`;
          const argSpoken = idx
            ? `${spellMathLettersVi(arg)} ${integerToVietnameseWords(idx)}`
            : spellMathLettersVi(arg);
          return ` ${fnSpoken} ${argSpoken} `;
        },
      )
      .replace(
        word(/\b([fghFGHPT])(\s+nghịch đảo)?\(\s*([0-9a-zA-Z_+\-*/^²³.,\s]{1,36})\s*\)/g),
        (_, fn: string, inv: string | undefined, expr: string) => {
          return ` ${spellMathLettersVi(fn)}${inv || ''} của ${expr} `;
        },
      );

    // Prime notation (`B'`, `f'`, `y'`, `A'` — never touches English contractions like `don't` because `(?![A-Za-z])`)
    s = s.replace(word(/\b([A-Za-z])'(?![A-Za-z])/g), (_, l: string) => ` ${spellMathLettersVi(l)} phẩy `);

    // 4a-bis. Plain-text derivatives & differentials (`du/dx` -> `đê u trên đê ích`, `d/dx` -> `đê trên đê ích`, `dx`, `dy`, `dv`, `du`)
    const hasMathContext = MATH_CONTEXT_RE.test(rawInput);
    s = s
      .replace(word(/\bd([a-zA-Z])\s*\/\s*d([a-zA-Z])\b/g), (_, u: string, v: string) =>
        ` đê ${spellMathLettersVi(u)} trên đê ${spellMathLettersVi(v)} `,
      )
      .replace(word(/\bd\s*\/\s*d([a-zA-Z])\b/g), (_, v: string) =>
        ` đê trên đê ${spellMathLettersVi(v)} `,
      )
      .replace(word(/\bd([xyzvtfsgh])\b/g), (_, v: string) => ` đê ${spellMathLettersVi(v)} `)
      .replace(word(/\bdu\b/g), (full, offset: number, str: string) => {
        if (!hasMathContext) return full;
        const after = str.slice(offset + full.length);
        if (DU_VI_TAIL_RE.test(after)) return full;
        return ' đê u ';
      });

    // Numeric coefficient + 2-letter product (`2xy`, `3ab`, `4uv`) in math context (excluding units like `ms`, `cm`, `km`, `Hz`, `GB`)
    if (hasMathContext) {
      s = s.replace(word(/\b(\d+)([a-zA-Z]{2})\b/g), (full, num: string, pair: string) => {
        if (NON_UNIT_EXCLUSIONS.has(pair.toLowerCase())) return full;
        return ` ${integerToVietnameseWords(num)} ${spellMathLettersVi(pair)} `;
      });
    }

    // Split numeric coefficients glued to indexed variables (`2x_1` -> `2 x_1`, `2x1` -> `2 x1`, `3X2` -> `3 X2`)
    s = s.replace(word(/\b(\d+)([a-zA-Z])(?=(?:_\d{1,2}|\d{1,2})(?:\^\w+)?\b)/g), '$1 $2');

    // Indexed variables WITH powers (`x_1^2`, `x1^2`, `X2^3`, `x_1^n`)
    s = s
      .replace(word(/\b([a-zA-Z])_?(\d{1,2})\^2\b/g), (_, l: string, d: string) => {
        return ` ${spellMathLettersVi(l)} ${integerToVietnameseWords(d)} bình phương `;
      })
      .replace(word(/\b([a-zA-Z])_?(\d{1,2})\^3\b/g), (_, l: string, d: string) => {
        return ` ${spellMathLettersVi(l)} ${integerToVietnameseWords(d)} lập phương `;
      })
      .replace(word(/\b([a-zA-Z])_?(\d{1,2})\^([a-zA-Z\d]+)\b/g), (_, l: string, d: string, exp: string) => {
        const spExp = /^\d+$/.test(exp) ? integerToVietnameseWords(exp) : spellMathLettersVi(exp);
        return ` ${spellMathLettersVi(l)} ${integerToVietnameseWords(d)} mũ ${spExp} `;
      });

    // 4b. ALL Indexed variables & subscripts (`X1`, `X2`, `x1`, `x2`, `x_1`, `x_2`, `a_11` -> `a một một`, `v_n` -> `vê nờ`)
    s = s
      .replace(word(/\b([a-zA-Z])_(\d{1,2})\b/g), (_, l: string, d: string) => {
        const isMatrixRowCol = d.length === 2 && /^[1-9][1-9]$/.test(d) && /^[abcmdABCMD]$/.test(l);
        const spokenIdx = isMatrixRowCol ? spellDigitsVi(d) : integerToVietnameseWords(d);
        return ` ${spellMathLettersVi(l)} ${spokenIdx} `;
      })
      .replace(word(/\b([a-zA-Z])_([ijknmt]{1,2})\b/g), (_, l: string, sub: string) => {
        return ` ${spellMathLettersVi(l)} ${spellMathLettersVi(sub)} `;
      })
      .replace(word(/\b([a-zA-Z])(\d{1,2})\b/g), (_, l: string, d: string) => {
        return ` ${spellMathLettersVi(l)} ${integerToVietnameseWords(d)} `;
      });

    // 4c. Algebraic monomials: split coefficient/variable BEFORE powers so `ax^2` -> `a x^2` -> `a ích bình phương`,
    //     `2x^2` -> `2 x^2` -> `hai ích bình phương`, `ax + b` -> `a ích cộng bê`, `Ax = b` -> `a ích bằng bê`!
    s = s.replace(word(/\b([abcdfkmnABCDFKMN])([xyzXYZ])(?=(?:\^\d+|²|³)?\b)/g), (full, c: string, v: string, offset: number, str: string) => {
      const lower = full.toLowerCase();
      if (lower === 'by' || lower === 'my') {
        const around = str.slice(Math.max(0, offset - 6), Math.min(str.length, offset + full.length + 6));
        if (!/[+\-=<>≤≥≠^²³]/.test(around)) return full;
      }
      return ` ${spellMathLettersVi(c)} ${v}`;
    });

    //     - Two-variable product `ab, bc, ac, xy, yz, xz, mn, uv` when adjacent to math operators (`+`, `-`, `=`, `*`, `<`, `>`)
    s = s.replace(
      word(/(?:(?<=[+\-=<>≤≥≠*×]\s*)\b([abcxyzmnuv]{2})\b|\b([abcxyzmnuv]{2})\b(?=\s*[+\-=<>≤≥≠^²³]))/gi),
      (full, _g1: string, _g2: string, offset: number, str: string) => {
        const lower = full.toLowerCase();
        if (lower === 'an' || lower === 'in' || lower === 'on' || lower === 'up' || lower === 'us') return full;
        if (lower === 'ma' && /^\s+trận\b/i.test(str.slice(offset + full.length))) return full;
        if ((lower === 'ca' || lower === 'ba') && !/^[A-Z]{2}$/.test(full)) return full;
        return ` ${spellMathLettersVi(full[0])} ${full[1]}`;
      },
    );

    //     - Numeric coefficient × variable (`2x`, `2x^2`, `3y`, `5z`, or `2a`, `3b` near math operators)
    s = s.replace(word(/\b(\d+)\s*([xyzXYZ])(?=(?:\^\d+|²|³)?\b)/g), (_, num: string, v: string) => {
      return ` ${integerToVietnameseWords(num)} ${v}`;
    });
    s = s.replace(word(/\b(\d+)([abcdnABCDN])(?=\s*[+\-=<>≤≥≠^²³])/g), (_, num: string, v: string) => {
      return ` ${integerToVietnameseWords(num)} ${v}`;
    });
  } else {
    // Even in English-dominant text, expand indexed math variables (`X1`, `X2`, `x_1`, `x_2`) cleanly!
    s = s.replace(word(/\b([xXyYzZuUvVwWaAbBcCkKmMnN])_?(\d{1,2})\b/g), (_, l: string, d: string) => {
      const spokenL = LETTER_SPOKEN_EN[l.toLowerCase()] || l;
      return ` ${spokenL} ${integerToEnglishWords(d)} `;
    });
  }

  // 5. Math powers (`2^10`, `10^9`, `x^2`, `n^3`, `2^n`)
  s = s
    .replace(word(/\b(\d+)\^(\d+)\b/g), (_, base: string, exp: string) =>
      viMode
        ? ` ${numWord(base)} mũ ${numWord(exp)} `
        : ` ${numWord(base)} to the power of ${numWord(exp)} `,
    )
    .replace(word(/\b(\d+)\^([a-zA-Z])\b/g), (_, base: string, exp: string) =>
      viMode ? ` ${numWord(base)} mũ ${spellMathLettersVi(exp)} ` : ` ${numWord(base)} to the power of ${exp} `,
    )
    .replace(word(/\b([a-zA-Z])(?:\^2|²)\b/g), (_, v: string) =>
      viMode ? ` ${spellMathLettersVi(v)} bình phương ` : ` ${v} squared `,
    )
    .replace(word(/\b([a-zA-Z])(?:\^3|³)\b/g), (_, v: string) =>
      viMode ? ` ${spellMathLettersVi(v)} lập phương ` : ` ${v} cubed `,
    )
    .replace(word(/\b([a-zA-Z])\^([a-zA-Z\d]+)\b/g), (_, v: string, exp: string) => {
      const spExp = /^\d+$/.test(exp) ? numWord(exp) : viMode ? spellMathLettersVi(exp) : exp;
      return viMode ? ` ${spellMathLettersVi(v)} mũ ${spExp} ` : ` ${v} to the power of ${spExp} `;
    })
    // Powers of anything else: `(a+b)^2`, `sigma ^2`, `e^-x`
    .replace(/\s*\^\s*\(?\s*(-?)\s*(\d+|[a-zA-Z])(?![\p{L}\p{N}])\s*\)?/gu, (full, sign: string, exp: string) => {
      const open = full.includes('(') && !full.includes(')') ? '(' : '';
      const close = full.includes(')') && !full.includes('(') ? ')' : '';
      const spoken = /^\d+$/.test(exp) ? numWord(exp) : viMode ? spellMathLettersVi(exp) : exp;
      if (!sign && exp === '2') return (viMode ? ' bình phương ' : ' squared ') + close;
      if (!sign && exp === '3') return (viMode ? ' lập phương ' : ' cubed ') + close;
      return `${viMode ? ' mũ ' : ' to the power of '}${open}${sign ? (viMode ? 'trừ ' : 'minus ') : ''}${spoken} ${close}`;
    });

  // 6. Thousands-grouped integers BEFORE decimals (`1,000`, `6.000`, `48.000`, `1.200`, `1.000.000`)
  if (viMode) {
    // A comma is the decimal sign in Vietnamese, so `3,141` is a decimal and `1,000` is a thousand.
    s = s.replace(word(/\b([1-9]\d{0,2}(?:(?:,\d{3}){2,}|,\d00))\b/g), (m) => ` ${integerToVietnameseWords(m.replace(/,/g, ''))} `);
    s = s.replace(word(/\b([1-9]\d{0,2}(?:\.\d{3}){2,})\b/g), (m) => ` ${integerToVietnameseWords(m.replace(/\./g, ''))} `);
    s = s.replace(word(/\b([1-9]\d{0,2})\.(\d00)\b/g), (_, a: string, b: string) => ` ${integerToVietnameseWords(a + b)} `);
  } else {
    s = s.replace(word(/\b([1-9]\d{0,2}(?:,\d{3})+)\b/g), (m) => ` ${integerToEnglishWords(m.replace(/,/g, ''))} `);
  }

  // 7. Technical units attached to numbers (`48kHz`, `75Hz`, `60fps`, `-16 dBFS`, `24GB`, `85ms`, `15cm`, `0.8s`, `6h`)
  s = s
    .replace(word(/(?<![\w])-\s*(\d+(?:[.,]\d+)?)\s*dBFS\b/gi), (_, n: string) => {
      const cleanN = n.replace(',', '.');
      const [ip, fp] = cleanN.split('.');
      const spoken = fp ? `${numWord(ip)} ${viMode ? 'phẩy' : 'point'} ${readDecimalPart(fp, viMode)}` : numWord(ip);
      return viMode ? ` âm ${spoken} đê xi ben ` : ` minus ${spoken} decibels `;
    })
    .replace(word(/(?<![\w])-\s*(\d+(?:[.,]\d+)?)\s*dB\b/gi), (_, n: string) => {
      const cleanN = n.replace(',', '.');
      const [ip, fp] = cleanN.split('.');
      const spoken = fp ? `${numWord(ip)} ${viMode ? 'phẩy' : 'point'} ${readDecimalPart(fp, viMode)}` : numWord(ip);
      return viMode ? ` âm ${spoken} đê xi ben ` : ` minus ${spoken} decibels `;
    })
    .replace(word(/\b(\d+)\s*kHz\b/gi), (_, n: string) =>
      viMode ? ` ${numWord(n)} ki lô héc ` : ` ${numWord(n)} kilohertz `,
    )
    .replace(word(/\b(\d+)\s*MHz\b/gi), (_, n: string) =>
      viMode ? ` ${numWord(n)} mê ga héc ` : ` ${numWord(n)} megahertz `,
    )
    .replace(word(/\b(\d+)\s*GHz\b/gi), (_, n: string) =>
      viMode ? ` ${numWord(n)} ghi ga héc ` : ` ${numWord(n)} gigahertz `,
    )
    .replace(word(/\b(\d+)\s*Hz\b/gi), (_, n: string) => (viMode ? ` ${numWord(n)} héc ` : ` ${numWord(n)} hertz `))
    .replace(word(/\b(\d+)\s*fps\b/gi), (_, n: string) =>
      viMode ? ` ${numWord(n)} ép pi ét ` : ` ${numWord(n)} frames per second `,
    )
    .replace(word(/\b(\d+)\s*ms\b/g), (_, n: string) =>
      viMode ? ` ${numWord(n)} mi li giây ` : ` ${numWord(n)} milliseconds `,
    )
    .replace(word(/\b(\d+)\s*(?:GB|GiB|Gi)\b/g), (_, n: string) =>
      viMode ? ` ${numWord(n)} ghi ga bai ` : ` ${numWord(n)} gigabytes `,
    )
    .replace(word(/\b(\d+)\s*(?:MB|MiB)\b/g), (_, n: string) =>
      viMode ? ` ${numWord(n)} mê ga bai ` : ` ${numWord(n)} megabytes `,
    )
    .replace(word(/\b(\d+)\s*cm\b/g), (_, n: string) =>
      viMode ? ` ${numWord(n)} xăng ti mét ` : ` ${numWord(n)} centimeters `,
    )
    .replace(word(/\b(\d+(?:[.,]\d+)?)\s*s\b/g), (_, n: string) => {
      const cleanN = n.replace(',', '.');
      const [ip, fp] = cleanN.split('.');
      const spoken = fp ? `${numWord(ip)} ${viMode ? 'phẩy' : 'point'} ${readDecimalPart(fp, viMode)}` : numWord(ip);
      return viMode ? ` ${spoken} giây ` : ` ${spoken} seconds `;
    })
    .replace(word(/\b(\d+)\s*h\b/g), (_, n: string) =>
      viMode ? ` ${numWord(n)} giờ ` : ` ${numWord(n)} hours `,
    );

  // 8. Distinguish numeric ranges (`3–6 giờ`, `từ 3-6`, `10–15 cm`) from subtraction (`5 - 3 = 2`, `n - 1`, `a - b`)
  //    - En-dash/em-dash `3–6` is always a range (`đến` / `to`)
  s = s.replace(word(/\b(\d{1,4})\s*[–—]\s*(\d{1,4})\b/g), (_, a: string, b: string) =>
    viMode ? ` ${numWord(a)} đến ${numWord(b)} ` : ` ${numWord(a)} to ${numWord(b)} `,
  );
  //    - Hyphen `3-6` when preceded by range cues or followed by units/time words is a range (`đến`)
  s = s.replace(
    word(/\b(từ|khoảng|năm|giai đoạn|câu|bài|chương|trang)\s+(\d{1,4})\s*-\s*(\d{1,4})\b/gi),
    (_, kw: string, a: string, b: string) => `${kw} ${numWord(a)} ${viMode ? 'đến' : 'to'} ${numWord(b)}`,
  );
  s = s.replace(
    word(/\b(\d{1,4})\s*-\s*(\d{1,4})(?=\s*(?:giờ|tiếng|phút|giây|ngày|tháng|năm|câu|bài|xăng ti mét|cm|%))/gi),
    (_, a: string, b: string) => ` ${numWord(a)} ${viMode ? 'đến' : 'to'} ${numWord(b)} `,
  );

  // 9. Math arithmetic operators (`+`, `-`, `*`, `×`, `·`, `=`, `/`)!
  // A sign in front of a number or a variable: `-0,5`, `= -b`, `(-x`
  s = s
    .replace(/(?<![\p{L}\p{N}_)\]]\s*)-(?=\d)/gu, viMode ? ' âm ' : ' minus ')
    .replace(/(?<![\p{L}\p{N}_)\]]\s*)-(?=[a-zA-Z](?![\p{L}\p{N}]))/gu, viMode ? ' trừ ' : ' minus ');
  s = s
    .replace(/\+/g, viMode ? ' cộng ' : ' plus ')
    .replace(/[×·]/g, viMode ? ' nhân ' : ' times ')
    .replace(/(?<=[a-zA-Z\d])\s*\*\s*(?=[a-zA-Z\d])/g, viMode ? ' nhân ' : ' times ')
    .replace(/=/g, viMode ? ' bằng ' : ' equals ')
    // Subtraction between single-letter variable and variable/number (`a - b`, `n - 1`, `x-1`, `5 - 3`)
    // Use Unicode-aware boundaries so hyphenated Vietnamese words like `véc-tơ` or `an-pha` are NEVER split!
    .replace(/(?<=[\p{L}\p{N}])\s+-\s+(?=[\p{L}\p{N}])/gu, viMode ? ' trừ ' : ' minus ')
    .replace(/(?<![\p{L}\p{N}])([a-zA-Z])-(\d+)(?![\p{L}\p{N}])/gu, (_, lhs: string, rhs: string) =>
      viMode ? ` ${spellMathLettersVi(lhs)} trừ ${numWord(rhs)} ` : ` ${lhs} minus ${numWord(rhs)} `,
    )
    .replace(/(?<![\p{L}\p{N}])([a-zA-Z])-([a-zA-Z])(?![\p{L}\p{N}])/gu, (_, lhs: string, rhs: string) =>
      viMode ? ` ${spellMathLettersVi(lhs)} trừ ${spellMathLettersVi(rhs)} ` : ` ${lhs} minus ${rhs} `,
    );

  // 10. A fraction whose top or bottom is in brackets (`n(n+1)/2`, `1/(n+1)`). Left alone, the slash is not spoken.
  const over = viMode ? ' trên ' : ' over ';
  s = s
    .replace(/\)\s*\/\s*(?=\d|\(|[A-Za-z](?![\p{L}\p{N}]))/gu, `)${over}`)
    .replace(/(?<![\p{L}\p{N}])(\d+|[A-Za-z])\s*\/\s*(?=\()/gu, `$1${over}`)
    .replace(/(?<![\p{L}\p{N}])([A-Za-z])\s*\/\s*(?=\d)/gu, `$1${over}`);

  // Fractions/ratios (`52/52`, `1/2`, `3/4`, `1/n`)
  s = s.replace(word(/\b(\d{1,4})\/(\d{1,4})\b/g), (_, a: string, b: string) =>
    viMode ? ` ${numWord(a)} trên ${numWord(b)} ` : ` ${numWord(a)} over ${numWord(b)} `,
  );
  if (viMode) {
    s = s.replace(word(/\b(\d{1,4})\/([a-zA-Z])\b/g), (_, a: string, b: string) => {
      return ` ${integerToVietnameseWords(a)} trên ${spellMathLettersVi(b)} `;
    });
  }

  // 11. Split any remaining glued letter-digit boundaries (`float32`, `uint8`, `OAuth2`)
  s = s.replace(/([\p{L}])(\d)/gu, '$1 $2').replace(/(\d)([\p{L}])/gu, '$1 $2');

  // 12. Decimals & Percentages (`98.5%`, `100%`, `3.14`, `0,05`, `2.0`)
  s = s.replace(word(/\b(\d+)[.,](\d+)\s*%/g), (_, ip: string, fp: string) =>
    viMode
      ? ` ${numWord(ip)} phẩy ${readDecimalPart(fp, true)} phần trăm `
      : ` ${numWord(ip)} point ${readDecimalPart(fp, false)} percent `,
  );
  s = s.replace(word(/\b(\d+)\s*%/g), (_, ip: string) =>
    viMode ? ` ${numWord(ip)} phần trăm ` : ` ${numWord(ip)} percent `,
  );
  s = s.replace(word(/\b(\d+)[.,](\d+)\b/g), (_, ip: string, fp: string) =>
    viMode
      ? ` ${numWord(ip)} phẩy ${readDecimalPart(fp, true)} `
      : ` ${numWord(ip)} point ${readDecimalPart(fp, false)} `,
  );

  // 13. Negative standalone integers (`-16`, `-1`) & all remaining standalone integers (`1000`, `2026`, `0`)
  s = s.replace(word(/(?<![\p{L}\p{N}])-\s*(\d+)\b/gu), (_, d: string) =>
    viMode ? ` âm ${numWord(d)} ` : ` minus ${numWord(d)} `,
  );
  s = s.replace(word(/\b\d+\b/g), (d) => ` ${numWord(d)} `);

  // 14. Case-sensitive Uppercase Acronyms (`CLB`, `AI`, `API`, `GPU`, `SVD`, `BFS`...)
  const acronymMap = viMode ? UPPERCASE_ACRONYMS_VI : UPPERCASE_ACRONYMS_EN;
  s = s.replace(word(/\b([A-Za-zĐđ]{2,6})\b/g), (word) => {
    if (Object.hasOwn(acronymMap, word)) {
      return ` ${acronymMap[word]} `;
    }
    return word;
  });

  // 15. Standalone Single-Letter Mathematical Variables in Vietnamese Context!
  //     Ensures `a + b` -> `a cộng bê`, `Ax = b` -> `a ích bằng bê`, `ma trận A` -> `ma trận a`,
  //     `ẩn x` -> `ẩn ích`, `kích thước m nhân n` -> `kích thước mờ nhân nờ` (NEVER "ây", "bi", or "ích xì"!).
  if (viMode) {
    // Do not touch `O` or `n` inside `O of one / O of n / O of n log n / O of two to the n`!
    s = s.replace(/(?<![\p{L}\p{N}-])([A-Za-zôÔơƠ])(?![\p{L}\p{N}-])/gu, (ch, _, offset: number, str: string) => {
      const after = str.slice(offset + 1);
      const before = str.slice(Math.max(0, offset - 10), offset);
      if ((ch === 'O' || ch === 'o') && /^\s+of\b/i.test(after)) {
        return ch;
      }
      if (
        (ch === 'n' || ch === 'N') &&
        (word(/\b(?:of|log|the)\s+$/i).test(before) || /^\s+(?:squared|cubed|log)\b/i.test(after))
      ) {
        return ch;
      }
      if (/^[bcdfghjklmnpqrstvwxzBCDFGHJKLMNPQRSTVWXZAEIOUYôÔơƠ]$/.test(ch)) {
        return MATH_LETTER_VI[ch.toLowerCase()] || ch;
      }
      return ch;
    });
  }

  // Convert any remaining parenthetical remarks `( ... )` into natural breath pauses `, ... ,`
  // so F5-TTS never glues bilingual words across dropped parentheses!
  s = s
    .replace(/\(\s*/g, ', ')
    .replace(/\s*\)/g, ', ')
    .replace(/[*#_~`|\\<>]/g, ' ')
    .replace(/\s+([,.;:?!])/g, '$1')
    .replace(/,(?:\s*,)+/g, ',')
    .replace(/,\s*([.;:?!])/g, '$1')
    .replace(/^,\s*/, '')
    .replace(/,\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return s;
}
