/**
 * Balanced-brace recursive LaTeX math AST expander for Vietnamese & English speech synthesis.
 * Handles arbitrarily nested `\frac`, `\dfrac`, `\sqrt[n]{...}`, `\binom`, matrices (`bmatrix`, `pmatrix`, `vmatrix`),
 * combinatorics (`C_n^k`, `A_n^k`), and multi-token braced subscripts/superscripts (`x^{2n+1}`, `a_{i+1}`)
 * where flat regular expressions break down.
 */

export interface BraceGroup {
  content: string;
  end: number; // index immediately after matching `}`
}

/** Skip ASCII whitespace starting at `pos`. */
function skipWs(input: string, pos: number): number {
  let i = pos;
  while (i < input.length && /\s/.test(input[i])) i++;
  return i;
}

/** Extract a balanced `{ ... }` group starting at or after whitespace from `pos`. */
export function extractBraceGroup(input: string, pos: number): BraceGroup | null {
  const start = skipWs(input, pos);
  if (input[start] !== '{') return null;
  let depth = 0;
  for (let i = start; i < input.length; i++) {
    const ch = input[i];
    if (ch === '\\' && i + 1 < input.length) {
      i++; // skip escaped brace `\{` / `\}`
      continue;
    }
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return { content: input.slice(start + 1, i), end: i + 1 };
      }
    }
  }
  return null;
}

/** Extract an optional balanced `[ ... ]` group starting at or after whitespace from `pos`. */
function extractBracketGroup(input: string, pos: number): BraceGroup | null {
  const start = skipWs(input, pos);
  if (input[start] !== '[') return null;
  let depth = 0;
  for (let i = start; i < input.length; i++) {
    const ch = input[i];
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) {
        return { content: input.slice(start + 1, i), end: i + 1 };
      }
    }
  }
  return null;
}

function readSingleTokenOrBrace(input: string, pos: number): BraceGroup | null {
  const i = skipWs(input, pos);
  if (i >= input.length) return null;
  if (input[i] === '{') return extractBraceGroup(input, i);
  if (input[i] === '\\') {
    const m = /^\\[A-Za-z]+/.exec(input.slice(i));
    if (m) return { content: m[0], end: i + m[0].length };
  }
  return { content: input[i], end: i + 1 };
}

/**
 * Recursively expand balanced-brace LaTeX constructs inside a math expression string.
 * Designed to be called before flat Greek/operator/letter-splitting rules.
 */
export function expandLatexMathAst(
  expr: string,
  viMode: boolean,
  spellMathLetters: (letters: string) => string,
  depth = 0,
): string {
  if (!expr || depth > 6) return expr;

  const recurse = (sub: string) => expandLatexMathAst(sub, viMode, spellMathLetters, depth + 1);

  let out = '';
  let i = 0;

  while (i < expr.length) {
    // 1. Matrix / determinant environments: `\begin{bmatrix|pmatrix|vmatrix} ... \end{...}`
    if (expr.startsWith('\\begin{', i)) {
      const envMatch = /^\\begin\{(bmatrix|pmatrix|vmatrix|matrix)\}/.exec(expr.slice(i));
      if (envMatch) {
        const env = envMatch[1];
        const endTag = `\\end{${env}}`;
        const bodyStart = i + envMatch[0].length;
        const bodyEnd = expr.indexOf(endTag, bodyStart);
        if (bodyEnd >= 0) {
          const rawBody = expr.slice(bodyStart, bodyEnd).trim();
          const rows = rawBody
            .split(/\\\\/)
            .map((r) => r.trim())
            .filter(Boolean);
          const rowTexts = rows.map((row, rIdx) => {
            const cols = row
              .split('&')
              .map((c) => recurse(c.trim()))
              .filter(Boolean);
            return viMode ? `hàng ${rIdx + 1}: ${cols.join(', ')}` : `row ${rIdx + 1}: ${cols.join(', ')}`;
          });
          const label =
            env === 'vmatrix'
              ? viMode
                ? `định thức cấp ${rows.length}`
                : `determinant of size ${rows.length}`
              : viMode
                ? 'ma trận'
                : 'matrix';
          out += viMode
            ? ` ${label} gồm ${rowTexts.join('; ')} `
            : ` ${label} with ${rowTexts.join('; ')} `;
          i = bodyEnd + endTag.length;
          continue;
        }
      }
    }

    // 2. `\frac{A}{B}` and `\dfrac{A}{B}` (including derivatives `\frac{du}{dx}`, `\frac{d^2 u}{dx^2}`, `\frac{\partial u}{\partial x}`)
    if (expr.startsWith('\\frac', i) || expr.startsWith('\\dfrac', i) || expr.startsWith('\\tfrac', i)) {
      const cmdLen = expr.startsWith('\\frac', i) ? 5 : 6;
      const nextCh = expr[i + cmdLen] || '';
      if (!/[A-Za-z]/.test(nextCh)) {
        const num = extractBraceGroup(expr, i + cmdLen);
        const den = num ? extractBraceGroup(expr, num.end) : null;
        if (num && den) {
          const nRaw = num.content.trim();
          const dRaw = den.content.trim();

          // Check derivative forms first
          const d2Match = /^d\^\{?2\}?\s*([A-Za-z])$/.exec(nRaw);
          const d2DenMatch = /^d\s*([A-Za-z])\^\{?2\}?$/.exec(dRaw);
          if (d2Match && d2DenMatch) {
            out += viMode
              ? ` đê bình phương ${spellMathLetters(d2Match[1])} trên đê ${spellMathLetters(d2DenMatch[1])} bình phương `
              : ` d squared ${d2Match[1]} over d ${d2DenMatch[1]} squared `;
            i = den.end;
            continue;
          }

          const duMatch = /^d\s*([A-Za-z])$/.exec(nRaw);
          const dvMatch = /^d\s*([A-Za-z])$/.exec(dRaw);
          if (duMatch && dvMatch) {
            out += viMode
              ? ` đê ${spellMathLetters(duMatch[1])} trên đê ${spellMathLetters(dvMatch[1])} `
              : ` d ${duMatch[1]} over d ${dvMatch[1]} `;
            i = den.end;
            continue;
          }

          if (nRaw === 'd' && dvMatch) {
            out += viMode ? ` đê trên đê ${spellMathLetters(dvMatch[1])} ` : ` d over d ${dvMatch[1]} `;
            i = den.end;
            continue;
          }

          const pNum = /^\\partial\s*([A-Za-z])$/.exec(nRaw);
          const pDen = /^\\partial\s*([A-Za-z])$/.exec(dRaw);
          if (pNum && pDen) {
            out += viMode
              ? ` đạo hàm riêng của ${spellMathLetters(pNum[1])} theo ${spellMathLetters(pDen[1])} `
              : ` partial ${pNum[1]} over partial ${pDen[1]} `;
            i = den.end;
            continue;
          }

          const nExp = recurse(nRaw).trim();
          const dExp = recurse(dRaw).trim();
          const nHasNestedFrac = /\\d?frac\b/.test(nRaw);
          if (viMode) {
            out += nHasNestedFrac
              ? ` ${nExp}, tất cả trên ${dExp} `
              : ` ${nExp} trên ${dExp} `;
          } else {
            out += nHasNestedFrac
              ? ` ${nExp}, all over ${dExp} `
              : ` ${nExp} over ${dExp} `;
          }
          i = den.end;
          continue;
        }
      }
    }

    // 3. `\sqrt[n]{A}` and `\sqrt{A}`
    if (expr.startsWith('\\sqrt', i) && !/[A-Za-z]/.test(expr[i + 5] || '')) {
      const deg = extractBracketGroup(expr, i + 5);
      const radStart = deg ? deg.end : i + 5;
      const rad = extractBraceGroup(expr, radStart);
      if (rad) {
        const radExp = recurse(rad.content.trim()).trim();
        if (deg) {
          const degExp = recurse(deg.content.trim()).trim();
          out += viMode ? ` căn bậc ${degExp} của ${radExp} ` : ` ${degExp} root of ${radExp} `;
        } else {
          out += viMode ? ` căn bậc hai của ${radExp} ` : ` square root of ${radExp} `;
        }
        i = rad.end;
        continue;
      }
    }

    // 4. `\binom{n}{k}` (combinations)
    if (expr.startsWith('\\binom', i) && !/[A-Za-z]/.test(expr[i + 6] || '')) {
      const nGrp = extractBraceGroup(expr, i + 6);
      const kGrp = nGrp ? extractBraceGroup(expr, nGrp.end) : null;
      if (nGrp && kGrp) {
        const nExp = recurse(nGrp.content.trim()).trim();
        const kExp = recurse(kGrp.content.trim()).trim();
        out += viMode ? ` tổ hợp chập ${kExp} của ${nExp} ` : ` ${nExp} choose ${kExp} `;
        i = kGrp.end;
        continue;
      }
    }

    // 5. Combinatorics `C_n^k`, `C_{n}^{k}`, `A_n^k`, `A_{n}^{k}` (also reversed `C^k_n`)
    if (
      (expr[i] === 'C' || expr[i] === 'A') &&
      (i === 0 || !/[A-Za-z\\]/.test(expr[i - 1])) &&
      (expr[i + 1] === '_' || expr[i + 1] === '^')
    ) {
      const firstOp = expr[i + 1];
      const firstArg = readSingleTokenOrBrace(expr, i + 2);
      const secondPos = firstArg ? skipWs(expr, firstArg.end) : -1;
      const secondOp = secondPos >= 0 ? expr[secondPos] : '';
      if (firstArg && (secondOp === '_' || secondOp === '^') && secondOp !== firstOp) {
        const secondArg = readSingleTokenOrBrace(expr, secondPos + 1);
        if (secondArg) {
          const nRaw = firstOp === '_' ? firstArg.content.trim() : secondArg.content.trim();
          const kRaw = firstOp === '^' ? firstArg.content.trim() : secondArg.content.trim();
          const nExp = recurse(nRaw).trim();
          const kExp = recurse(kRaw).trim();
          if (expr[i] === 'C') {
            out += viMode
              ? ` tổ hợp chập ${kExp} của ${nExp} `
              : ` combination of ${kExp} from ${nExp} `;
          } else {
            out += viMode
              ? ` chỉnh hợp chập ${kExp} của ${nExp} `
              : ` permutation of ${kExp} from ${nExp} `;
          }
          i = secondArg.end;
          continue;
        }
      }
    }

    // 6. `\int_{a}^{b}`, `\sum_{a}^{b}`, `\lim_{x \to 0}` with nested braces
    if (expr.startsWith('\\int', i) && !/[A-Za-z]/.test(expr[i + 4] || '')) {
      let cur = skipWs(expr, i + 4);
      let low: string | null = null;
      let high: string | null = null;
      for (let t = 0; t < 2; t++) {
        cur = skipWs(expr, cur);
        if (expr[cur] === '_' && low === null) {
          const g = readSingleTokenOrBrace(expr, cur + 1);
          if (g) {
            low = recurse(g.content.trim()).trim();
            cur = g.end;
          }
        } else if (expr[cur] === '^' && high === null) {
          const g = readSingleTokenOrBrace(expr, cur + 1);
          if (g) {
            high = recurse(g.content.trim()).trim();
            cur = g.end;
          }
        }
      }
      if (low !== null && high !== null) {
        out += viMode
          ? ` tích phân từ ${low} đến ${high} của `
          : ` integral from ${low} to ${high} of `;
        i = cur;
        continue;
      }
    }

    if (expr.startsWith('\\sum', i) && !/[A-Za-z]/.test(expr[i + 4] || '')) {
      let cur = skipWs(expr, i + 4);
      let low: string | null = null;
      let high: string | null = null;
      for (let t = 0; t < 2; t++) {
        cur = skipWs(expr, cur);
        if (expr[cur] === '_' && low === null) {
          const g = readSingleTokenOrBrace(expr, cur + 1);
          if (g) {
            low = recurse(g.content.trim()).trim();
            cur = g.end;
          }
        } else if (expr[cur] === '^' && high === null) {
          const g = readSingleTokenOrBrace(expr, cur + 1);
          if (g) {
            high = recurse(g.content.trim()).trim();
            cur = g.end;
          }
        }
      }
      if (low !== null && high !== null) {
        out += viMode
          ? ` tổng sigma từ ${low} đến ${high} của `
          : ` sum from ${low} to ${high} of `;
        i = cur;
        continue;
      }
    }

    if (expr.startsWith('\\lim', i) && !/[A-Za-z]/.test(expr[i + 4] || '')) {
      const cur = skipWs(expr, i + 4);
      if (expr[cur] === '_') {
        const g = extractBraceGroup(expr, cur + 1);
        if (g) {
          const parts = g.content.split(/\\to|\\rightarrow|→/);
          if (parts.length === 2) {
            const lhs = recurse(parts[0].trim()).trim();
            const rhs = recurse(parts[1].trim()).trim();
            out += viMode
              ? ` giới hạn khi ${lhs} tiến tới ${rhs} của `
              : ` limit as ${lhs} approaches ${rhs} of `;
            i = g.end;
            continue;
          }
        }
      }
    }

    // 7. Multi-token braced superscripts (`x^{2n+1}`, `e^{-x}`) & subscripts (`a_{i+1}`)
    if (expr[i] === '^' && expr[skipWs(expr, i + 1)] === '{') {
      const g = extractBraceGroup(expr, i + 1);
      if (g) {
        const raw = g.content.trim();
        if (raw === '-1') {
          out += viMode ? ' nghịch đảo ' : ' inverse ';
        } else if (raw === '2') {
          out += viMode ? ' bình phương ' : ' squared ';
        } else if (raw === '3') {
          out += viMode ? ' lập phương ' : ' cubed ';
        } else {
          const inner = recurse(raw).trim();
          out += viMode ? ` mũ ${inner} ` : ` to the power of ${inner} `;
        }
        i = g.end;
        continue;
      }
    }

    if (expr[i] === '_' && expr[skipWs(expr, i + 1)] === '{') {
      const g = extractBraceGroup(expr, i + 1);
      if (g) {
        const raw = g.content.trim();
        const inner = recurse(raw).trim();
        // Keep simple indices crisp (`x_1` -> `x 1`, `a_{ij}` -> `a ij`), add clarity when expression has operators
        out += /[+\-*/]/.test(raw) ? ` ${inner} ` : `_${raw.length <= 3 && /^[A-Za-z0-9]+$/.test(raw) ? raw : ` ${inner} `}`;
        i = g.end;
        continue;
      }
    }

    out += expr[i];
    i++;
  }

  return out;
}
