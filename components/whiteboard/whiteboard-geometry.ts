export const W = 1280;
export const H = 642;
export const BOARD = { x: 32, y: 86, w: 1216, h: 542 };
export const BOTTOM = 608;
export const HAND = "'Patrick Hand', 'Be Vietnam Pro', 'Cambria Math', 'Segoe UI Symbol', 'Apple Symbols', sans-serif";
export const UI = "'Be Vietnam Pro', -apple-system, BlinkMacSystemFont, 'Cambria Math', 'Segoe UI Symbol', 'Apple Symbols', sans-serif";
export const MONO = "'JetBrains Mono', monospace";

export const COLORS = {
  ink: '#1d1d1f',
  blue: '#0071e3',
  deepBlue: '#1d4ed8',
  red: '#e11d48',
  green: '#15803d',
  teal: '#0f766e',
  amber: '#b45309',
  muted: '#6e6e73',
};

export function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

export function easeOutCubic(t: number) {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

export function hashSeed(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function charWidth(ch: string, size: number, font: 'hand' | 'mono' | 'ui') {
  if (font === 'mono') return size * 0.62;
  if (/[∈∉⊂⊆⊃⊇∪∩∅∀∃⇒⇔→←↔↦≤≥≠≈∑∫√∞ℝℕℤℚℂ⊕⊗⊥∥✓✔✗✘⚠💡]/.test(ch)) {
    return size * 0.88;
  }
  if (font === 'ui') {
    if (ch === ' ') return size * 0.3;
    if (/[iljt.,:;!|'`]/.test(ch)) return size * 0.32;
    if (/[mwMWĐƯƠẤẦẨẪẬẮẰẲẴẶẾỀỂỄỆỐỒỔỖỘỚỜỞỠỢỨỪỬỮỰ]/.test(ch)) return size * 0.76;
    if (/[A-ZÀ-Ỹ]/.test(ch)) return size * 0.66;
    if (/[0-9+\-=<>*/^%()]/.test(ch)) return size * 0.6;
    return size * 0.58;
  }
  // Calibrated for 'Patrick Hand' + 'Be Vietnam Pro' fallback + Vietnamese diacritics
  if (ch === ' ') return size * 0.28;
  if (/[iljt.,:;!|'`]/.test(ch)) return size * 0.28;
  if (/[mwMWĐƯƠẤẦẨẪẬẮẰẲẴẶẾỀỂỄỆỐỒỔỖỘỚỜỞỠỢỨỪỬỮỰ]/.test(ch)) return size * 0.7;
  if (/[A-ZÀ-Ỹ]/.test(ch)) return size * 0.62;
  if (/[0-9+\-=<>*/^%()]/.test(ch)) return size * 0.54;
  return size * 0.5;
}

export function measureText(str: string, size: number, font: 'hand' | 'mono' | 'ui' = 'hand') {
  let w = 0;
  for (const ch of String(str || '').normalize('NFC')) w += charWidth(ch, size, font);
  return w;
}

export function wrapLines(
  text: string,
  maxW: number,
  size: number,
  font: 'hand' | 'mono' | 'ui' = 'hand',
  maxLines = 5,
): string[] {
  const spaced =
    font === 'mono'
      ? String(text || '').replace(/\s+/g, ' ').trim()
      : String(text || '')
          .replace(/([⇒⇔→↦=+|])/g, ' $1 ')
          .replace(/\s+/g, ' ')
          .trim();
  const words = spaced.split(' ').filter(Boolean);
  if (!words.length) return [''];
  const lines: string[] = [];
  let cur = '';

  const pushLongWord = (w: string) => {
    let chunk = '';
    for (const ch of w) {
      const cand = chunk + ch;
      if (measureText(cand, size, font) <= maxW || !chunk) {
        chunk = cand;
      } else {
        lines.push(chunk);
        chunk = ch;
      }
    }
    cur = chunk;
  };

  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w;
    if (measureText(cand, size, font) <= maxW) {
      cur = cand;
    } else if (!cur) {
      pushLongWord(w);
    } else {
      lines.push(cur);
      if (measureText(w, size, font) <= maxW) {
        cur = w;
      } else {
        pushLongWord(w);
      }
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 2 && measureText(last + '…', size, font) > maxW) {
      last = last.slice(0, -1).trimEnd();
    }
    kept[maxLines - 1] = last + '…';
    return kept;
  }
  return lines.length ? lines : [''];
}

export function fitBoxText(
  text: string,
  maxW: number,
  maxH: number,
  startSize: number,
  minSize: number,
  font: 'hand' | 'mono' | 'ui' = 'hand',
  maxLines = 4,
): { lines: string[]; widths: number[]; size: number; lh: number } {
  let chosenSize = minSize;
  let chosenLines = [''];
  for (let sz = startSize; sz >= minSize; sz -= 2) {
    const lh = Math.round(sz * 1.26);
    const rawWrapped = wrapLines(text, maxW, sz, font, maxLines + 2);
    const fitsWithoutEllipsis = rawWrapped.length <= maxLines;
    const lines = rawWrapped.slice(0, maxLines);
    if (!fitsWithoutEllipsis && lines.length > 0) {
      let last = lines[lines.length - 1];
      while (last.length > 2 && measureText(last + '…', sz, font) > maxW) {
        last = last.slice(0, -1).trimEnd();
      }
      lines[lines.length - 1] = last + '…';
    }
    const maxLineW = Math.max(...lines.map((l) => measureText(l, sz, font)), 0);
    chosenSize = sz;
    chosenLines = lines;
    if (fitsWithoutEllipsis && lines.length * lh <= maxH && maxLineW <= maxW) {
      break;
    }
  }
  const lh = Math.round(chosenSize * 1.26);
  const widths = chosenLines.map((l) => measureText(l, chosenSize, font));
  return { lines: chosenLines, widths, size: chosenSize, lh };
}

export function jitterPolyline(points: [number, number][], seed: number, amp = 1.5, step = 14): [number, number][] {
  const r = rng(seed);
  const out: [number, number][] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[i + 1];
    const len = Math.hypot(x2 - x1, y2 - y1);
    const n = Math.max(1, Math.round(len / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      out.push([
        x1 + (x2 - x1) * t + (r() - 0.5) * amp,
        y1 + (y2 - y1) * t + (r() - 0.5) * amp,
      ]);
    }
  }
  const last = points[points.length - 1];
  out.push([last[0] + (r() - 0.5) * amp, last[1] + (r() - 0.5) * amp]);
  return out;
}

export function polyLen(pts: [number, number][]) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) {
    l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  return l;
}

export function partialPts(pts: [number, number][], p: number): [number, number][] {
  if (p >= 1) return pts;
  const target = polyLen(pts) * clamp(p, 0, 1);
  const out: [number, number][] = [pts[0]];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (acc + seg >= target) {
      const t = seg ? (target - acc) / seg : 0;
      out.push([
        pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t,
        pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t,
      ]);
      return out;
    }
    acc += seg;
    out.push(pts[i]);
  }
  return out;
}

export function pathD(pts: [number, number][]) {
  return pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
}

export function ellipsePts(cx: number, cy: number, rx: number, ry: number, seed: number): [number, number][] {
  const r = rng(seed);
  const pts: [number, number][] = [];
  const start = -Math.PI * 0.9;
  const total = Math.PI * 2.12;
  for (let i = 0; i <= 56; i++) {
    const a = start + (total * i) / 56;
    const wob = 1 + (r() - 0.5) * 0.05;
    pts.push([cx + Math.cos(a) * rx * wob, cy + Math.sin(a) * ry * wob]);
  }
  return pts;
}

export function rectPts(x: number, y: number, w: number, h: number): [number, number][] {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
    [x, y + 1],
  ];
}
