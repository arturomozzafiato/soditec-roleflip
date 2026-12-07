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
  [/\\Longleftrightarrow\b/g, '⟺'],
  [/\\Leftrightarrow\b/g, '⇔'],
  [/\\leftrightarrow\b/g, '↔'],
  [/\\Longrightarrow\b/g, '⟹'],
  [/\\Rightarrow\b/g, '⇒'],
  [/\\rightarrow\b/g, '→'],
  [/\\Leftarrow\b/g, '⇐'],
  [/\\leftarrow\b/g, '←'],
  [/\\mapsto\b/g, '↦'],
  [/\\iff\b/g, '⇔'],
  [/\\implies\b/g, '⇒'],
  [/\\to\b/g, '→'],

  // Set theory & logic
  [/\\varnothing\b/g, '∅'],
  [/\\emptyset\b/g, '∅'],
  [/\\subseteq\b/g, '⊆'],
  [/\\subsetneq\b/g, '⊊'],
  [/\\subset\b/g, '⊂'],
  [/\\supseteq\b/g, '⊇'],
  [/\\supset\b/g, '⊃'],
  [/\\setminus\b/g, '∖'],
  [/\\notin\b/g, '∉'],
  [/\\ni\b/g, '∋'],
  [/\\in\b/g, '∈'],
  [/\\bigcup\b/g, '⋃'],
  [/\\bigcap\b/g, '⋂'],
  [/\\cup\b/g, '∪'],
  [/\\cap\b/g, '∩'],
  [/\\forall\b/g, '∀'],
  [/\\nexists\b/g, '∄'],
  [/\\exists\b/g, '∃'],
  [/\\land\b|\\wedge\b/g, '∧'],
  [/\\lor\b|\\vee\b/g, '∨'],
  [/\\lnot\b|\\neg\b/g, '¬'],
  [/\\nmid\b/g, '∤'],
  [/\\mid\b/g, '|'],

  // Relations & operators
  [/\\leqslant\b|\\leq\b|\\le\b/g, '≤'],
  [/\\geqslant\b|\\geq\b|\\ge\b/g, '≥'],
  [/\\neq\b|\\ne\b/g, '≠'],
  [/\\approx\b/g, '≈'],
  [/\\equiv\b/g, '≡'],
  [/\\cong\b/g, '≅'],
  [/\\simeq\b/g, '≃'],
  [/\\sim\b/g, '∼'],
  [/\\propto\b/g, '∝'],
  [/\\pm\b/g, '±'],
  [/\\mp\b/g, '∓'],
  [/\\times\b/g, '×'],
  [/\\cdot\b/g, '·'],
  [/\\div\b/g, '÷'],
  [/\\circ\b/g, '∘'],
  [/\\oplus\b/g, '⊕'],
  [/\\otimes\b/g, '⊗'],
  [/\\perp\b/g, '⊥'],
  [/\\parallel\b/g, '∥'],
  [/\\angle\b/g, '∠'],
  [/\\triangle\b/g, '△'],
  [/\\infty\b/g, '∞'],
  [/\\partial\b/g, '∂'],
  [/\\nabla\b/g, '∇'],
  [/\\sum\b/g, '∑'],
  [/\\prod\b/g, '∏'],
  [/\\oint\b/g, '∮'],
  [/\\int\b/g, '∫'],
  [/\\ldots\b|\\dots\b|\\cdots\b/g, '…'],
  [/\\quad\b|\\qquad\b|\\,|\\;|\\!/g, ' '],

  // Named math functions (strip leading backslash cleanly)
  [/\\(det|rank|dim|ker|im|tr|sin|cos|tan|cot|ln|log|exp|lim|sup|inf|max|min|gcd|lcm)\b/g, '$1'],

  // Greek letters (uppercase & lowercase)
  [/\\Alpha\b/g, 'Α'],
  [/\\Beta\b/g, 'Β'],
  [/\\Gamma\b/g, 'Γ'],
  [/\\Delta\b/g, 'Δ'],
  [/\\Theta\b/g, 'Θ'],
  [/\\Lambda\b/g, 'Λ'],
  [/\\Xi\b/g, 'Ξ'],
  [/\\Pi\b/g, 'Π'],
  [/\\Sigma\b/g, 'Σ'],
  [/\\Phi\b/g, 'Φ'],
  [/\\Psi\b/g, 'Ψ'],
  [/\\Omega\b/g, 'Ω'],
  [/\\alpha\b/g, 'α'],
  [/\\beta\b/g, 'β'],
  [/\\gamma\b/g, 'γ'],
  [/\\delta\b/g, 'δ'],
  [/\\varepsilon\b|\\epsilon\b/g, 'ε'],
  [/\\zeta\b/g, 'ζ'],
  [/\\eta\b/g, 'η'],
  [/\\vartheta\b|\\theta\b/g, 'θ'],
  [/\\kappa\b/g, 'κ'],
  [/\\lambda\b/g, 'λ'],
  [/\\mu\b/g, 'μ'],
  [/\\nu\b/g, 'ν'],
  [/\\xi\b/g, 'ξ'],
  [/\\pi\b/g, 'π'],
  [/\\rho\b/g, 'ρ'],
  [/\\sigma\b/g, 'σ'],
  [/\\tau\b/g, 'τ'],
  [/\\varphi\b|\\phi\b/g, 'φ'],
  [/\\chi\b/g, 'χ'],
  [/\\psi\b/g, 'ψ'],
  [/\\omega\b/g, 'ω'],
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
  s = s.replace(/\\(?:left|right|big|Big|bigg|Bigg)\b\s*/g, '');
  s = s.replace(/\\(?:text|mathrm|mathbf|mathit|mathcal|operatorname)\{([^{}]*)\}/g, '$1');

  // 3. Blackboard bold (`\mathbb{R}` -> `ℝ`)
  s = s.replace(/\\mathbb\{([A-Z])\}/g, (_, ch: string) => BLACKBOARD_BOLD[ch] || ch);

  // 4. Escaped braces `\{` and `\}` -> `{` and `}`
  s = s.replace(/\\\{/g, '{').replace(/\\\}/g, '}');

  // 5. Overline / vector / hat accents (`\overline{A}` -> `Ā`, `\vec{v}` -> `v⃗`)
  s = s.replace(/\\(?:overline|bar)\{([A-Za-z0-9])\}/g, '$1\u0304');
  s = s.replace(/\\(?:vec|overrightarrow)\{([A-Za-z0-9])\}/g, '$1\u20d7');

  // 6. Core LaTeX math symbols & Greek letters (run BEFORE roots & fractions so inner tokens simplify cleanly)
  for (const [pattern, replacement] of LATEX_SYMBOLS) {
    s = s.replace(pattern, replacement);
  }

  // 7. Braced & unbraced superscripts (`A^{-1}` -> `A⁻¹`, `x^{2n}` -> `x²ⁿ`, `R^n` -> `Rⁿ`, `A^c` -> `Aᶜ`, `O(n^2)` -> `O(n²)`)
  s = s.replace(/\^\{([^{}]+)\}/g, (_full, exp: string) => {
    const sup = toSuperscript(exp.trim());
    return sup ?? `^(${exp.trim()})`;
  });
  s = s.replace(/(?<=[A-Za-z0-9α-ωΑ-Ωℝℂℤℕℚ)\]])\^(-?[0-9]+|[nicTtk])\b/g, (full, exp: string) => {
    const sup = toSuperscript(exp);
    return sup ?? full;
  });

  // 8. Braced & unbraced subscripts (`x_{ij}` -> `xᵢⱼ`, `A_i` -> `Aᵢ`, `x_1` -> `x₁`, `log_2` -> `log₂`)
  s = s.replace(/(?<=[A-Za-z0-9α-ωΑ-Ωℝℂℤℕℚ)\]])_\{([^{}]+)\}/g, (_full, sub: string) => {
    const mapped = toSubscript(sub.trim());
    return mapped ?? `_(${sub.trim()})`;
  });
  s = s.replace(/(?<=[A-Za-z0-9α-ωΑ-Ωℝℂℤℕℚ)\]])_([0-9]+|[aeijkmnpstuvx])\b/g, (full, sub: string) => {
    const mapped = toSubscript(sub);
    return mapped ?? full;
  });

  // 9. Square roots & nth roots (`\sqrt[n]{x}` -> `ⁿ√x`, `\sqrt{x+1}` -> `√(x+1)`)
  const isAtomicTerm = (x: string) => !/[\s+±∓/]|(?<=.)[-]/.test(x);
  s = s.replace(/\\sqrt\[([^{}\]]+)\]\{([^{}]+)\}/g, (_, deg: string, rad: string) => {
    const sup = toSuperscript(deg.trim());
    const clean = rad.trim();
    const body = isAtomicTerm(clean) ? clean : `(${clean})`;
    return `${sup || `(${deg.trim()})`}√${body}`;
  });
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, (_, rad: string) => {
    const clean = rad.trim();
    return isAtomicTerm(clean) ? `√${clean}` : `√(${clean})`;
  });

  // 10. Fractions (`\frac{\det(A_i)}{\det(A)}` -> `det(Aᵢ)/det(A)`, `\frac{a+b}{2n}` -> `(a+b)/(2n)`)
  for (let pass = 0; pass < 2; pass++) {
    s = s.replace(/\\d?frac\{([^{}]+)\}\{([^{}]+)\}/g, (_, num: string, den: string) => {
      const n = num.trim();
      const d = den.trim();
      const nStr = isAtomicTerm(n) ? n : `(${n})`;
      const dStr = isAtomicTerm(d) && !/[*/]|(?<=\d)[A-Za-zα-ω]/.test(d) ? d : `(${d})`;
      return `${nStr}/${dStr}`;
    });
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
