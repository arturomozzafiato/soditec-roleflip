/**
 * Mathematical LaTeX -> Crisp Unicode Typography Converter for the 60fps SVG Whiteboard.
 * Converts inline LaTeX math (`$...$`, `\in`, `\cup`, `\cap`, `\emptyset`, `\setminus`, `\frac{a}{b}`,
 * `\sqrt{x}`, `\mathbb{R}`, Greek letters, subscripts, superscripts, and ASCII arrows) into clean
 * mathematical symbols while preserving literal LaTeX document commands (`\documentclass`, `\usepackage`,
 * `\begin{document}`) for courses teaching LaTeX itself.
 */

const BLACKBOARD_BOLD: Record<string, string> = {
  R: 'ℝ',
  C: 'ℂ',
  Z: 'ℤ',
  N: 'ℕ',
  Q: 'ℚ',
  K: '𝕂',
  F: '𝔽',
  P: 'ℙ',
};

const LATEX_SYMBOLS: Array<[RegExp, string]> = [
  // Multi-character / longer command names first so prefixes never collide
  [/\\Longleftrightarrow(?![A-Za-z])/g, '⟺'],
  [/\\Leftrightarrow(?![A-Za-z])/g, '⇔'],
  [/\\leftrightarrow(?![A-Za-z])/g, '↔'],
  [/\\Longrightarrow(?![A-Za-z])/g, '⟹'],
  [/\\Rightarrow(?![A-Za-z])/g, '⇒'],
  [/\\rightarrow(?![A-Za-z])/g, '→'],
  [/\\Leftarrow(?![A-Za-z])/g, '⇐'],
  [/\\leftarrow(?![A-Za-z])/g, '←'],
  [/\\mapsto(?![A-Za-z])/g, '↦'],
  [/\\iff(?![A-Za-z])/g, '⇔'],
  [/\\implies(?![A-Za-z])/g, '⇒'],
  [/\\to(?![A-Za-z])/g, '→'],

  // Set theory & logic
  [/\\varnothing(?![A-Za-z])/g, '∅'],
  [/\\emptyset(?![A-Za-z])/g, '∅'],
  [/\\subseteq(?![A-Za-z])/g, '⊆'],
  [/\\subsetneq(?![A-Za-z])/g, '⊊'],
  [/\\subset(?![A-Za-z])/g, '⊂'],
  [/\\supseteq(?![A-Za-z])/g, '⊇'],
  [/\\supset(?![A-Za-z])/g, '⊃'],
  [/\\setminus(?![A-Za-z])/g, '∖'],
  [/\\notin(?![A-Za-z])/g, '∉'],
  [/\\ni(?![A-Za-z])/g, '∋'],
  [/\\in(?![A-Za-z])/g, '∈'],
  [/\\bigcup(?![A-Za-z])/g, '⋃'],
  [/\\bigcap(?![A-Za-z])/g, '⋂'],
  [/\\cup(?![A-Za-z])/g, '∪'],
  [/\\cap(?![A-Za-z])/g, '∩'],
  [/\\forall(?![A-Za-z])/g, '∀'],
  [/\\nexists(?![A-Za-z])/g, '∄'],
  [/\\exists(?![A-Za-z])/g, '∃'],
  [/\\land(?![A-Za-z])|\\wedge(?![A-Za-z])/g, '∧'],
  [/\\lor(?![A-Za-z])|\\vee(?![A-Za-z])/g, '∨'],
  [/\\lnot(?![A-Za-z])|\\neg(?![A-Za-z])/g, '¬'],
  [/\\nmid(?![A-Za-z])/g, '∤'],
  [/\\mid(?![A-Za-z])/g, '|'],

  // Relations & operators
  [/\\leqslant(?![A-Za-z])|\\leq(?![A-Za-z])|\\le(?![A-Za-z])/g, '≤'],
  [/\\geqslant(?![A-Za-z])|\\geq(?![A-Za-z])|\\ge(?![A-Za-z])/g, '≥'],
  [/\\neq(?![A-Za-z])|\\ne(?![A-Za-z])/g, '≠'],
  [/\\approx(?![A-Za-z])/g, '≈'],
  [/\\equiv(?![A-Za-z])/g, '≡'],
  [/\\cong(?![A-Za-z])/g, '≅'],
  [/\\simeq(?![A-Za-z])/g, '≃'],
  [/\\sim(?![A-Za-z])/g, '∼'],
  [/\\propto(?![A-Za-z])/g, '∝'],
  [/\\pm(?![A-Za-z])/g, '±'],
  [/\\mp(?![A-Za-z])/g, '∓'],
  [/\\times(?![A-Za-z])/g, '×'],
  [/\\cdot(?![A-Za-z])/g, '·'],
  [/\\div(?![A-Za-z])/g, '÷'],
  [/\\circ(?![A-Za-z])/g, '∘'],
  [/\\oplus(?![A-Za-z])/g, '⊕'],
  [/\\otimes(?![A-Za-z])/g, '⊗'],
  [/\\perp(?![A-Za-z])/g, '⊥'],
  [/\\parallel(?![A-Za-z])/g, '∥'],
  [/\\angle(?![A-Za-z])/g, '∠'],
  [/\\triangle(?![A-Za-z])/g, '△'],
  [/\\infty(?![A-Za-z])/g, '∞'],
  [/\\partial(?![A-Za-z])/g, '∂'],
  [/\\nabla(?![A-Za-z])/g, '∇'],
  [/\\sum(?![A-Za-z])/g, '∑'],
  [/\\prod(?![A-Za-z])/g, '∏'],
  [/\\oint(?![A-Za-z])/g, '∮'],
  [/\\int(?![A-Za-z])/g, '∫'],
  [/\\ldots(?![A-Za-z])|\\dots(?![A-Za-z])|\\cdots(?![A-Za-z])/g, '…'],
  [/\\quad(?![A-Za-z])|\\qquad(?![A-Za-z])|\\,|\\;|\\!/g, ' '],

  // Named math functions (strip leading backslash cleanly)
  [/\\(det|rank|dim|ker|im|tr|sin|cos|tan|cot|ln|log|exp|lim|sup|inf|max|min|gcd|lcm)(?![A-Za-z])/g, '$1'],

  // Greek letters (uppercase & lowercase)
  [/\\Alpha(?![A-Za-z])/g, 'Α'],
  [/\\Beta(?![A-Za-z])/g, 'Β'],
  [/\\Gamma(?![A-Za-z])/g, 'Γ'],
  [/\\Delta(?![A-Za-z])/g, 'Δ'],
  [/\\Theta(?![A-Za-z])/g, 'Θ'],
  [/\\Lambda(?![A-Za-z])/g, 'Λ'],
  [/\\Xi(?![A-Za-z])/g, 'Ξ'],
  [/\\Pi(?![A-Za-z])/g, 'Π'],
  [/\\Sigma(?![A-Za-z])/g, 'Σ'],
  [/\\Phi(?![A-Za-z])/g, 'Φ'],
  [/\\Psi(?![A-Za-z])/g, 'Ψ'],
  [/\\Omega(?![A-Za-z])/g, 'Ω'],
  [/\\alpha(?![A-Za-z])/g, 'α'],
  [/\\beta(?![A-Za-z])/g, 'β'],
  [/\\gamma(?![A-Za-z])/g, 'γ'],
  [/\\delta(?![A-Za-z])/g, 'δ'],
  [/\\varepsilon(?![A-Za-z])|\\epsilon(?![A-Za-z])/g, 'ε'],
  [/\\zeta(?![A-Za-z])/g, 'ζ'],
  [/\\eta(?![A-Za-z])/g, 'η'],
  [/\\vartheta(?![A-Za-z])|\\theta(?![A-Za-z])/g, 'θ'],
  [/\\kappa(?![A-Za-z])/g, 'κ'],
  [/\\lambda(?![A-Za-z])/g, 'λ'],
  [/\\mu(?![A-Za-z])/g, 'μ'],
  [/\\nu(?![A-Za-z])/g, 'ν'],
  [/\\xi(?![A-Za-z])/g, 'ξ'],
  [/\\pi(?![A-Za-z])/g, 'π'],
  [/\\rho(?![A-Za-z])/g, 'ρ'],
  [/\\sigma(?![A-Za-z])/g, 'σ'],
  [/\\tau(?![A-Za-z])/g, 'τ'],
  [/\\varphi(?![A-Za-z])|\\phi(?![A-Za-z])/g, 'φ'],
  [/\\chi(?![A-Za-z])/g, 'χ'],
  [/\\psi(?![A-Za-z])/g, 'ψ'],
  [/\\omega(?![A-Za-z])/g, 'ω'],
];

const SUPERSCRIPT_MAP: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  '=': '⁼',
  '(': '⁽',
  ')': '⁾',
  n: 'ⁿ',
  i: 'ⁱ',
  c: 'ᶜ',
  T: 'ᵀ',
  t: 'ᵗ',
  k: 'ᵏ',
  m: 'ᵐ',
  x: 'ˣ',
  y: 'ʸ',
};

const SUBSCRIPT_MAP: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
  '=': '₌',
  '(': '₍',
  ')': '₎',
  a: 'ₐ',
  e: 'ₑ',
  i: 'ᵢ',
  j: 'ⱼ',
  k: 'ₖ',
  m: 'ₘ',
  n: 'ₙ',
  o: 'ₒ',
  p: 'ₚ',
  r: 'ᵣ',
  s: 'ₛ',
  t: 'ₜ',
  u: 'ᵤ',
  v: 'ᵥ',
  x: 'ₓ',
};

function toSuperscript(expr: string): string | null {
  let out = '';
  for (const ch of expr) {
    const mapped = SUPERSCRIPT_MAP[ch];
    if (!mapped) return null;
    out += mapped;
  }
  return out;
}

function toSubscript(expr: string): string | null {
  let out = '';
  for (const ch of expr) {
    const mapped = SUBSCRIPT_MAP[ch];
    if (!mapped) return null;
    out += mapped;
  }
  return out;
}

const LITERAL_LATEX_DOC_CMD =
  /\\(?:documentclass|usepackage|begin\{document\}|end\{document\}|maketitle|includegraphics)\b/;

export function formatMathForWhiteboard(input: string): string {
  if (!input) return '';
  // Preserve literal LaTeX document-authoring syntax when teaching LaTeX itself
  if (LITERAL_LATEX_DOC_CMD.test(input)) {
    return input;
  }

  let s = input;

  // 1. Strip inline/display math delimiters `$...$` and `\(...\)` / `\[...\]`
  s = s.replace(/\$\$([^$]+)\$\$/g, '$1').replace(/\$([^$\n]+)\$/g, '$1');
  s = s.replace(/\\\((.*?)\\\)/g, '$1').replace(/\\\[(.*?)\\\]/g, '$1');

  // 2. Unwrap sizing & text wrappers (`\left`, `\right`, `\text{...}`, `\mathrm{...}`, `\mathbf{...}`)
  s = s.replace(/\\(?:left|right|big|Big|bigg|Bigg)(?![A-Za-z])\s*/g, '');
  s = s.replace(/\\(?:text|mathrm|mathbf|mathit|mathcal|operatorname)\{([^{}]*)\}/g, '$1');

  // 3. Blackboard bold (`\mathbb{R}` -> `ℝ`)
  s = s.replace(/\\mathbb\{([A-Z])\}/g, (_, ch: string) => BLACKBOARD_BOLD[ch] || ch);

  // 4. Escaped braces `\{` and `\}` -> `{` and `}`
  s = s.replace(/\\\{/g, '{').replace(/\\\}/g, '}');

  // 5. Overline / vector / hat accents (`\overline{A}` -> `Ā`, `\vec{v}` -> `v⃗`)
  s = s.replace(/\\(?:overline|bar)\{([A-Za-z0-9])\}/g, '$1\u0304');
  s = s.replace(/\\(?:vec|overrightarrow)\{([A-Za-z0-9])\}/g, '$1\u20d7');

  s = s.replace(/\^\s*\{?\s*\\circ(?![A-Za-z])\s*\}?/g, '°');
  s = s.replace(/\\binom\{([^{}]+)\}\{([^{}]+)\}/g, 'C($1, $2)');

  // 6. Core LaTeX math symbols & Greek letters (run BEFORE roots & fractions so inner tokens simplify cleanly)
  for (const [pattern, replacement] of LATEX_SYMBOLS) {
    s = s.replace(pattern, replacement);
  }

  // 7. Unbraced superscripts (`R^n` -> `Rⁿ`, `A^c` -> `Aᶜ`, `x^2y` -> `x²y`). Braced ones follow below.
  s = s.replace(/(?<=[A-Za-z0-9α-ωΑ-Ωℝℂℤℕℚ)\]}])\^(-?[0-9]+|[nicTtkxy](?![A-Za-z0-9]))/g, (full, exp: string) => {
    const sup = toSuperscript(exp);
    return sup ?? full;
  });

  // 8. Unbraced subscripts (`A_i` -> `Aᵢ`, `x_1` -> `x₁`, `log_2` -> `log₂`)
  s = s.replace(/(?<=[A-Za-z0-9α-ωΑ-Ωℝℂℤℕℚ)\]])_([0-9]+|[aeijkmnpstuvx])\b/g, (full, sub: string) => {
    const mapped = toSubscript(sub);
    return mapped ?? full;
  });

  // 9. Braced scripts, roots and fractions, from the inside out until nothing changes:
  //    `x^{2n}` -> `x²ⁿ`, `\sqrt[n]{x}` -> `ⁿ√x`, `\sqrt{\frac{a}{b}}` -> `√(a/b)`, `\frac{a+b}{2n}` -> `(a+b)/(2n)`
  const isAtomicTerm = (x: string) => /^√\([^()]*\)$/.test(x) || !/[\s+±∓/]|(?<=.)[-]/.test(x);
  const grouped = (x: string) => (isAtomicTerm(x) ? x : `(${x})`);
  for (let pass = 0; pass < 8; pass++) {
    const before = s;
    s = s.replace(/\^\{([^{}]+)\}/g, (_full, exp: string) => {
      const clean = exp.trim();
      return toSuperscript(clean) ?? (clean.length === 1 ? `^${clean}` : `^(${clean})`);
    });
    s = s.replace(/(?<=[A-Za-z0-9α-ωΑ-Ωℝℂℤℕℚ)\]])_\{([^{}]+)\}/g, (_full, sub: string) => {
      const clean = sub.trim();
      return toSubscript(clean) ?? (clean.length === 1 ? `_${clean}` : `_(${clean})`);
    });
    s = s.replace(/\\sqrt\[([^{}\]]+)\]\{([^{}]+)\}/g, (_, deg: string, rad: string) => {
      const degree = deg.trim();
      return `${toSuperscript(degree) || `(${degree})`}√${grouped(rad.trim())}`;
    });
    s = s.replace(/\\sqrt\{([^{}]+)\}/g, (_, rad: string) => `√${grouped(rad.trim())}`);
    s = s.replace(/\\[dt]?frac\{([^{}]+)\}\{([^{}]+)\}/g, (_, num: string, den: string) => {
      const d = den.trim();
      const dStr = isAtomicTerm(d) && !/[*/]|(?<=\d)[A-Za-zα-ω]/.test(d) ? d : `(${d})`;
      return `${grouped(num.trim())}/${dStr}`;
    });
    if (s === before) break;
  }

  // 11. Clean ASCII arrow & inequality shorthands commonly emitted on boards
  s = s
    .replace(/<==>|⇔/g, '⇔')
    .replace(/<=>/g, '⇔')
    .replace(/==>/g, '⇒')
    .replace(/-->|->/g, '→')
    .replace(/<=/g, '≤')
    .replace(/>=/g, '≥')
    .replace(/!=/g, '≠')
    .replace(/−/g, '-')
    .replace(/\.\.\./g, '…');

  return s.replace(/\s{2,}/g, ' ').trim();
}
