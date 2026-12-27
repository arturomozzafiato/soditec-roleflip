'use client';

import { memo, useMemo } from 'react';
import katex from 'katex';
import { formatMathForWhiteboard } from '@/lib/math-format';

const LITERAL_LATEX_DOC_CMD =
  /\\(?:documentclass|usepackage|begin\{document\}|end\{document\}|maketitle|includegraphics)\b/;

const BARE_LATEX_MATH_CMD =
  /\\(?:d?frac|sqrt|int|sum|prod|lim|partial|alpha|beta|gamma|delta|epsilon|varepsilon|theta|vartheta|lambda|mu|pi|sigma|tau|phi|varphi|omega|mathbb|overline|bar|vec|overrightarrow|iff|implies|Leftrightarrow|Rightarrow|rightarrow|Leftarrow|leftarrow|mapsto|leq|le|leqslant|geq|ge|geqslant|neq|ne|approx|equiv|cong|simeq|sim|propto|pm|mp|times|cdot|div|circ|oplus|otimes|perp|parallel|in|notin|subset|subseteq|subsetneq|supset|supseteq|setminus|cup|cap|bigcup|bigcap|emptyset|varnothing|forall|exists|nexists|land|wedge|lor|vee|lnot|neg|infty|nabla|ldots|dots|cdots)\b/;

/** Lecturers also type powers without formula marks: "O(n^2)" reads as "O(n²)". */
const plainPowers = (text: string) =>
  text.replace(/(?<=[\p{L}\p{N})])\^(\d+|n(?![\p{L}\p{N}]))/gu, (_, power: string) =>
    [...power].map((c) => (c === 'n' ? 'ⁿ' : '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(c)])).join(''),
  );

type MathSegment =
  | { kind: 'text'; value: string }
  | { kind: 'inline'; value: string }
  | { kind: 'display'; value: string };

const MATH_TOKEN_RE = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?!\s)[^$\n]+?(?<!\s)\$)/g;

function splitMathSegments(input: string): MathSegment[] {
  const parts: MathSegment[] = [];
  let lastIndex = 0;
  MATH_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MATH_TOKEN_RE.exec(input)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ kind: 'text', value: input.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('$$') && raw.endsWith('$$')) {
      parts.push({ kind: 'display', value: raw.slice(2, -2).trim() });
    } else if (raw.startsWith('\\[') && raw.endsWith('\\]')) {
      parts.push({ kind: 'display', value: raw.slice(2, -2).trim() });
    } else if (raw.startsWith('\\(') && raw.endsWith('\\)')) {
      parts.push({ kind: 'inline', value: raw.slice(2, -2).trim() });
    } else if (raw.startsWith('$') && raw.endsWith('$')) {
      parts.push({ kind: 'inline', value: raw.slice(1, -1).trim() });
    } else {
      parts.push({ kind: 'text', value: raw });
    }
    lastIndex = match.index + raw.length;
  }
  if (lastIndex < input.length) {
    parts.push({ kind: 'text', value: input.slice(lastIndex) });
  }
  return parts;
}

function renderKatex(expr: string, displayMode: boolean): string {
  try {
    return katex.renderToString(expr, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return '';
  }
}

export const MathText = memo(function MathText({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const segments = useMemo(() => {
    const raw = String(text ?? '');
    if (!raw) return [] as MathSegment[];
    // Preserve literal LaTeX document syntax when teaching LaTeX itself
    if (LITERAL_LATEX_DOC_CMD.test(raw)) {
      return [{ kind: 'text' as const, value: raw }];
    }
    const split = splitMathSegments(raw);
    const hasExplicitMath = split.some((p) => p.kind !== 'text');
    if (hasExplicitMath)
      return split.map((p) => (p.kind === 'text' ? { ...p, value: plainPowers(p.value) } : p));
    // Fallback for bare LaTeX math commands without `$...$` delimiters
    if (BARE_LATEX_MATH_CMD.test(raw)) {
      return [{ kind: 'text' as const, value: formatMathForWhiteboard(raw) }];
    }
    return [{ kind: 'text' as const, value: plainPowers(raw) }];
  }, [text]);

  if (!segments.length) return null;

  return (
    <span className={className ? `whitespace-pre-line ${className}` : 'whitespace-pre-line'}>
      {segments.map((seg, idx) => {
        if (seg.kind === 'text') {
          return <span key={idx}>{seg.value}</span>;
        }
        const displayMode = seg.kind === 'display';
        const html = renderKatex(seg.value, displayMode);
        if (!html) {
          return <span key={idx}>{seg.value}</span>;
        }
        return displayMode ? (
          <span
            key={idx}
            className="my-1 block overflow-x-auto"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        ) : (
          <span key={idx} dangerouslySetInnerHTML={{ __html: html }} />
        );
      })}
    </span>
  );
});
