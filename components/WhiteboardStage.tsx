'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Maximize2, Pause, PenTool, Play, RotateCcw, Subtitles, X } from 'lucide-react';
import { formatMathForWhiteboard } from '@/lib/math-format';
import {
  compileAxesOps,
  compileBarOps,
  compileContainerOps,
  compileCurveOps,
  compileGraphEdgeOps,
  compileGraphVertexOps,
  compileObjectItemOps,
  compilePointOps,
  createInitialVisualSceneState,
  inferContainerKind,
  type BBox,
  type DrawOp,
} from '@/lib/whiteboard-drawings';
import {
  stamp,
  type FeinCoDrawSketch,
  type WhiteboardBoard,
  type WhiteboardScript,
} from '@/lib/types';

export interface WhiteboardPlaybackHandle {
  seek: (second: number) => void;
  pause: () => void;
  play: () => void;
  duration: () => number;
  currentTime: () => number;
}

const W = 1280;
const H = 642;
const BOARD = { x: 32, y: 86, w: 1216, h: 542 };
const BOTTOM = 608;
const HAND = "'Patrick Hand', 'Be Vietnam Pro', 'Cambria Math', 'Segoe UI Symbol', 'Apple Symbols', sans-serif";
const UI = "'Be Vietnam Pro', -apple-system, BlinkMacSystemFont, 'Cambria Math', 'Segoe UI Symbol', 'Apple Symbols', sans-serif";
const MONO = "'JetBrains Mono', monospace";

const COLORS = {
  ink: '#1d1d1f',
  blue: '#0071e3',
  deepBlue: '#1d4ed8',
  red: '#e11d48',
  green: '#15803d',
  teal: '#0f766e',
  amber: '#b45309',
  muted: '#6e6e73',
};

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

function easeOutCubic(t: number) {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

function hashSeed(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function charWidth(ch: string, size: number, font: 'hand' | 'mono' | 'ui') {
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
  if (ch === ' ') return size * 0.3;
  if (/[iljt.,:;!|'`]/.test(ch)) return size * 0.32;
  if (/[mwMWĐƯƠẤẦẨẪẬẮẰẲẴẶẾỀỂỄỆỐỒỔỖỘỚỜỞỠỢỨỪỬỮỰ]/.test(ch)) return size * 0.74;
  if (/[A-ZÀ-Ỹ]/.test(ch)) return size * 0.65;
  if (/[0-9+\-=<>*/^%()]/.test(ch)) return size * 0.58;
  return size * 0.56;
}

function measureText(str: string, size: number, font: 'hand' | 'mono' | 'ui' = 'hand') {
  let w = 0;
  for (const ch of String(str || '').normalize('NFC')) w += charWidth(ch, size, font);
  return w;
}

function wrapLines(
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

function fitBoxText(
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

function jitterPolyline(points: [number, number][], seed: number, amp = 1.5, step = 14): [number, number][] {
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

function polyLen(pts: [number, number][]) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) {
    l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  return l;
}

function partialPts(pts: [number, number][], p: number): [number, number][] {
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

function pathD(pts: [number, number][]) {
  return pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
}

function ellipsePts(cx: number, cy: number, rx: number, ry: number, seed: number): [number, number][] {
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

function rectPts(x: number, y: number, w: number, h: number): [number, number][] {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
    [x, y + 1],
  ];
}

interface CompiledStep {
  globalIndex: number;
  boardPageIndex: number;
  start: number;
  end: number;
  narration: string;
  ops: DrawOp[];
  wipeFromPageIndex: number | null;
  focusBox: BBox | null;
}

interface CompiledPage {
  boardIndex: number;
  title: string;
  kind: WhiteboardBoard['kind'];
  layout: WhiteboardBoard['layout'];
  startTime: number;
  steps: CompiledStep[];
}

function compileWhiteboardTimeline(
  script: WhiteboardScript,
  timings: { start: number; end: number }[] | undefined,
  fallbackDuration: number,
): { pages: CompiledPage[]; steps: CompiledStep[]; totalDuration: number } {
  const flatCount = script.boards.reduce((s, b) => s + b.steps.length, 0) || 1;
  const perStep = Math.max(2, fallbackDuration / flatCount);

  let opCounter = 0;
  let globalStepIdx = 0;
  const pages: CompiledPage[] = [];
  const allSteps: CompiledStep[] = [];

  const createBlankPage = (board: WhiteboardBoard, boardIdx: number, cont: boolean, startTime: number) => {
    const cleanTitle = board.layout === 'code' ? board.title : formatMathForWhiteboard(board.title);
    const expectedContainers = board.steps.filter((s) => s.action?.type === 'draw_container').length;
    const expectedNodes = board.steps.filter((s) => s.action?.type === 'node').length;
    return {
      page: {
        boardIndex: boardIdx,
        title: cleanTitle + (cont ? ' (tiếp)' : ''),
        kind: board.kind || 'theory',
        layout: board.layout || 'notes',
        startTime,
        steps: [] as CompiledStep[],
      },
      cursorY: 206,
      leftY: 224,
      rightY: 224,
      sideNoteY: 214,
      codeY: 232,
      flowTop: null as number | null,
      expectedNodes,
      nodes: [] as { x: number; y: number; w: number; h: number; row: number }[],
      targets: [] as BBox[],
      visual: createInitialVisualSceneState(expectedContainers),
      titled: false,
    };
  };

  const makeTitleOps = (title: string, kind: WhiteboardBoard['kind'], layout: WhiteboardBoard['layout'], stepStart: number): DrawOp[] => {
    const color = kind === 'example' ? COLORS.amber : kind === 'summary' ? COLORS.green : COLORS.deepBlue;
    const maxTitleW = kind === 'example' || kind === 'summary' ? 980 : 1120;
    const fitTitle = fitBoxText(title, maxTitleW, 50, 34, 24, 'hand', 1);
    const w = Math.min(maxTitleW, Math.max(...fitTitle.widths, 40));
    const ops: DrawOp[] = [
      {
        id: `op-${++opCounter}`,
        kind: 'text',
        lines: fitTitle.lines,
        widths: fitTitle.widths,
        x: 78,
        y: 150,
        size: fitTitle.size,
        lh: fitTitle.lh,
        color,
        font: 'hand',
        anchor: 'start',
        maxWidth: maxTitleW,
        bbox: { x: 78, y: 116, w, h: 46 },
        weight: title.length + 2,
        stepStart,
      },
      {
        id: `op-${++opCounter}`,
        kind: 'stroke',
        pts: jitterPolyline(
          [
            [76, 166],
            [76 + Math.min(920, w + 12), 165],
          ],
          hashSeed(title),
          1.3,
        ),
        color,
        width: 3.4,
        weight: 6,
        stepStart,
      },
    ];
    if (layout === 'compare' || layout === 'illustration' || layout === 'graph' || layout === 'diagram_graph') {
      const divX = layout === 'compare' ? 640 : 652;
      ops.push({
        id: `op-${++opCounter}`,
        kind: 'stroke',
        pts: jitterPolyline(
          [
            [divX, 196],
            [divX, 594],
          ],
          hashSeed(title + 'div'),
          1.2,
        ),
        color: layout === 'compare' ? '#cbd5e1' : '#e2e8f0',
        width: layout === 'compare' ? 2.5 : 2,
        weight: 4,
        stepStart,
      });
    }
    if (layout === 'code') {
      ops.push({
        id: `op-${++opCounter}`,
        kind: 'fill',
        x: 76,
        y: 188,
        w: 1128,
        h: 406,
        rx: 16,
        fill: '#1e293b',
        opacity: 1,
        weight: 3,
        stepStart,
      });
    }
    return ops;
  };

  const STYLE_MAP = {
    heading: { size: 34, color: COLORS.deepBlue },
    bullet: { size: 30, color: COLORS.ink },
    plain: { size: 30, color: COLORS.ink },
    formula: { size: 33, color: COLORS.teal },
    result: { size: 32, color: COLORS.green },
  } as const;

  let curState: ReturnType<typeof createBlankPage> | null = null;

  script.boards.forEach((board, bIdx) => {
    let firstInBoard = true;
    board.steps.forEach((step) => {
      const idx = globalStepIdx++;
      const timing = timings?.[idx];
      const start = timing ? timing.start : idx * perStep;
      const end = timing ? timing.end : (idx + 1) * perStep;

      let wipeFrom: number | null = null;
      if (firstInBoard || !curState) {
        wipeFrom = curState ? pages.length - 1 : null;
        curState = createBlankPage(board, bIdx, false, start);
        pages.push(curState.page);
        firstInBoard = false;
      }

      const tryLayout = (st: NonNullable<typeof curState>): { overflow?: boolean; ops: DrawOp[]; target?: BBox } => {
        const act = step.action || { type: 'none' };
        let type = act.type || 'none';
        let unformattedText = String(act.text || '').trim();

        // Safety fallback: never leave a non-annotation step visually empty!
        const isAnnotationOnly =
          type === 'circle' || type === 'underline' || type === 'highlight';
        if ((type === 'none' || !unformattedText) && !isAnnotationOnly && type !== 'draw_container' && type !== 'plot_axes') {
          const fallbackPhrase = String(step.narration || '')
            .replace(/^(?:Chào các bạn,?|Bây giờ,?|Tiếp theo,?|Trước hết,?|Ở đây,?|Như vậy,?)\s*/i, '')
            .split(/[.!?…;]/)[0]
            ?.trim()
            .slice(0, 68);
          if (fallbackPhrase) {
            unformattedText = fallbackPhrase;
            if (type === 'none') {
              type =
                st.page.layout === 'flow'
                  ? 'node'
                  : st.page.layout === 'code'
                    ? 'code'
                    : 'write';
            }
          }
        }

        const rawText =
          st.page.layout === 'code' || type === 'code'
            ? unformattedText
            : formatMathForWhiteboard(unformattedText);

        const opHelper = {
          nextId: () => `op-${++opCounter}`,
          stepStart: start,
          measure: (t: string, sz: number, f: 'hand' | 'mono' | 'ui' = 'hand') => measureText(t, sz, f),
          jitter: (pts: [number, number][], amp = 1.1) =>
            jitterPolyline(pts, hashSeed(`${st.page.title}-${idx}-${tSeed++}`), amp),
        };
        let tSeed = 1;

        if (type === 'draw_container') {
          const cKind = inferContainerKind(act, st.page.title);
          st.visual.containerKind = cKind;
          st.visual.hasContainer = true;
          const built = compileContainerOps(cKind, rawText || st.page.title, opHelper, st.visual);
          return { ops: built.ops, target: built.bbox };
        }

        if (type === 'draw_item') {
          const built = compileObjectItemOps(act, rawText, st.page.title, st.visual, opHelper);
          return { ops: built.ops, target: built.bbox };
        }

        if (type === 'plot_axes') {
          const built = compileAxesOps(rawText || 'x | y', st.visual, opHelper);
          return { ops: built.ops, target: built.bbox };
        }

        if (type === 'plot_curve') {
          const built = compileCurveOps(act, rawText, st.visual, opHelper);
          return { ops: built.ops, target: built.bbox };
        }

        if (type === 'plot_point') {
          const built = compilePointOps(act, rawText, st.visual, opHelper);
          return { ops: built.ops, target: built.bbox };
        }

        if (type === 'plot_bar') {
          const built = compileBarOps(act, rawText, st.visual, opHelper);
          return { ops: built.ops, target: built.bbox };
        }

        if (type === 'graph_vertex') {
          const built = compileGraphVertexOps(rawText, st.visual, opHelper);
          return { ops: built.ops, target: built.bbox };
        }

        if (type === 'graph_edge') {
          const built = compileGraphEdgeOps(act, rawText, st.visual, opHelper);
          return { ops: built.ops, target: built.bbox };
        }

        if (type === 'circle' || type === 'underline' || type === 'highlight' || type === 'note') {
          const tIdx =
            typeof act.target === 'number' && act.target >= 0 && act.target < st.targets.length
              ? act.target
              : st.targets.length - 1;
          const b = st.targets[tIdx];
          const seed = hashSeed(`${st.page.title}-${type}-${tIdx}-${rawText}`);
          if (type === 'circle' && b) {
            const cx = clamp(b.x + b.w / 2, BOARD.x + 48, BOARD.x + BOARD.w - 48);
            const cy = clamp(b.y + b.h / 2, BOARD.y + 36, BOTTOM - 18);
            const rx = Math.min(b.w / 2 + 20, cx - (BOARD.x + 14), BOARD.x + BOARD.w - 14 - cx);
            const ry = Math.min(b.h / 2 + 16, cy - (BOARD.y + 14), BOTTOM + 8 - cy);
            return {
              ops: [
                {
                  id: `op-${++opCounter}`,
                  kind: 'stroke',
                  pts: ellipsePts(cx, cy, Math.max(24, rx), Math.max(18, ry), seed),
                  color: COLORS.red,
                  width: 3.6,
                  weight: 10,
                  stepStart: start,
                },
              ],
              target: b,
            };
          }
          if (type === 'underline' && b) {
            const y = b.y + b.h + 4;
            const pts: [number, number][] = [];
            for (let x = b.x; x <= b.x + b.w; x += 10) {
              pts.push([x, y + Math.sin((x - b.x) / 9) * 2.2]);
            }
            return {
              ops: [
                {
                  id: `op-${++opCounter}`,
                  kind: 'stroke',
                  pts: pts.length >= 2 ? pts : [[b.x, y], [b.x + b.w, y]],
                  color: COLORS.red,
                  width: 3.4,
                  weight: 8,
                  stepStart: start,
                },
              ],
              target: b,
            };
          }
          if (type === 'highlight' && b) {
            return {
              ops: [
                {
                  id: `op-${++opCounter}`,
                  kind: 'fill',
                  x: b.x - 6,
                  y: b.y - 2,
                  w: b.w + 12,
                  h: b.h + 6,
                  rx: 6,
                  fill: '#fde047',
                  opacity: 0.52,
                  under: true,
                  grow: true,
                  weight: 8,
                  stepStart: start,
                },
              ],
              target: b,
            };
          }
          if (type === 'note' && rawText) {
            const noteW = 268;
            const fitNote = fitBoxText(rawText, noteW - 28, 108, 22, 16, 'hand', 4);
            const nh = fitNote.lines.length * fitNote.lh + 22;
            const ny = clamp(b ? b.y - 8 : 220, 196, BOTTOM - nh);
            const nx = 944;
            const ops: DrawOp[] = [
              {
                id: `op-${++opCounter}`,
                kind: 'fill',
                x: nx,
                y: ny,
                w: noteW,
                h: nh,
                rx: 10,
                fill: '#fef3c7',
                opacity: 0.96,
                weight: 3,
                stepStart: start,
              },
              {
                id: `op-${++opCounter}`,
                kind: 'stroke',
                pts: jitterPolyline(rectPts(nx, ny, noteW, nh), seed + 3, 1.1),
                color: '#f59e0b',
                width: 1.8,
                weight: 4,
                stepStart: start,
              },
              {
                id: `op-${++opCounter}`,
                kind: 'text',
                lines: fitNote.lines,
                widths: fitNote.widths,
                x: nx + 14,
                y: ny + 12 + fitNote.size * 0.85,
                size: fitNote.size,
                lh: fitNote.lh,
                color: COLORS.amber,
                font: 'hand',
                anchor: 'start',
                maxWidth: noteW - 28,
                bbox: { x: nx, y: ny, w: noteW, h: nh },
                weight: rawText.length + 2,
                stepStart: start,
              },
            ];
            if (b && b.x + b.w < nx - 24) {
              ops.push({
                id: `op-${++opCounter}`,
                kind: 'stroke',
                pts: jitterPolyline(
                  [
                    [nx - 6, ny + nh / 2],
                    [b.x + b.w + 14, b.y + b.h / 2],
                  ],
                  seed,
                  1.2,
                ),
                color: COLORS.amber,
                width: 2.8,
                arrowHead: true,
                weight: 6,
                stepStart: start,
              });
            }
            return { ops, target: { x: nx, y: ny, w: noteW, h: nh } };
          }
          return { ops: [] };
        }

        if (type === 'none' || !rawText) return { ops: [] };

        if (st.page.layout === 'flow' && type === 'node') {
          if (st.nodes.length >= 6) return { overflow: true, ops: [] };
          if (st.flowTop === null) st.flowTop = st.cursorY + 6;
          const nIdx = st.nodes.length;
          const cols = st.expectedNodes <= 4 ? 2 : 3;
          const row = Math.floor(nIdx / cols);
          const col = nIdx % cols;
          const bw = cols === 2 ? 492 : 344;
          const stepX = cols === 2 ? 576 : 388;
          const startX = cols === 2 ? 106 : 86;
          const fitNode = fitBoxText(rawText, bw - 36, 94, 24, 17, 'hand', 3);
          const bh = Math.max(108, fitNode.lines.length * fitNode.lh + 28);
          const x = startX + col * stepX;
          const y = st.flowTop + row * 172;
          if (y + bh > BOTTOM) return { overflow: true, ops: [] };
          const seed = hashSeed(`${st.page.title}-node-${nIdx}-${rawText}`);
          const ops: DrawOp[] = [];
          const prev = st.nodes[nIdx - 1];
          if (prev) {
            const pts: [number, number][] =
              prev.row === row
                ? [
                    [prev.x + prev.w + 6, prev.y + prev.h / 2],
                    [x - 10, y + bh / 2],
                  ]
                : [
                    [prev.x + prev.w / 2, prev.y + prev.h + 6],
                    [prev.x + prev.w / 2, prev.y + prev.h + 26],
                    [x + bw / 2, prev.y + prev.h + 26],
                    [x + bw / 2, y - 10],
                  ];
            ops.push({
              id: `op-${++opCounter}`,
              kind: 'stroke',
              pts: jitterPolyline(pts, seed + 5, 1.1),
              color: COLORS.muted,
              width: 2.8,
              arrowHead: true,
              weight: 6,
              stepStart: start,
            });
          }
          ops.push(
            {
              id: `op-${++opCounter}`,
              kind: 'fill',
              x,
              y,
              w: bw,
              h: bh,
              rx: 14,
              fill: '#eff6ff',
              opacity: 1,
              weight: 2,
              stepStart: start,
            },
            {
              id: `op-${++opCounter}`,
              kind: 'stroke',
              pts: jitterPolyline(rectPts(x, y, bw, bh), seed, 1.6),
              color: COLORS.deepBlue,
              width: 2.6,
              weight: 8,
              stepStart: start,
            },
          );
          const ty = y + bh / 2 - ((fitNode.lines.length - 1) * fitNode.lh) / 2 + fitNode.size * 0.34;
          ops.push({
            id: `op-${++opCounter}`,
            kind: 'text',
            lines: fitNode.lines,
            widths: fitNode.widths,
            x: x + bw / 2,
            y: ty,
            size: fitNode.size,
            lh: fitNode.lh,
            color: COLORS.ink,
            font: 'hand',
            anchor: 'middle',
            maxWidth: bw - 32,
            bbox: { x, y, w: bw, h: bh },
            weight: rawText.length + 2,
            stepStart: start,
          });
          st.nodes.push({ x, y, w: bw, h: bh, row });
          st.cursorY = Math.max(st.cursorY, y + bh + 24);
          return { ops, target: { x, y, w: bw, h: bh } };
        }

        if (st.page.layout === 'compare' && (type === 'left' || type === 'right' || type === 'write')) {
          const side = type === 'right' ? 'right' : 'left';
          const x = side === 'left' ? 78 : 668;
          const colMaxW = side === 'left' ? 536 : 540;
          const key = side === 'left' ? 'leftY' : 'rightY';
          const isHeader = st[key] === 224;
          const fitCmp = fitBoxText(
            (isHeader ? '' : '• ') + rawText,
            colMaxW,
            132,
            isHeader ? 28 : 24,
            18,
            'hand',
            4,
          );
          const color = isHeader ? COLORS.deepBlue : COLORS.ink;
          const h = fitCmp.lines.length * fitCmp.lh;
          if (st[key] + h > BOTTOM + 6) return { overflow: true, ops: [] };
          const bbox = {
            x,
            y: st[key] - fitCmp.size * 0.88,
            w: Math.min(colMaxW, Math.max(...fitCmp.widths, 40)),
            h,
          };
          const op: DrawOp = {
            id: `op-${++opCounter}`,
            kind: 'text',
            lines: fitCmp.lines,
            widths: fitCmp.widths,
            x,
            y: st[key],
            size: fitCmp.size,
            lh: fitCmp.lh,
            color,
            font: 'hand',
            anchor: 'start',
            maxWidth: colMaxW,
            bbox,
            weight: rawText.length + 2,
            stepStart: start,
          };
          st[key] += h + (isHeader ? 16 : 10);
          return { ops: [op], target: bbox };
        }

        if (st.page.layout === 'code' && (type === 'code' || type === 'write')) {
          const lines = rawText.split(/\r?\n/).flatMap((l) => wrapLines(l, 1060, 21, 'mono', 3));
          const widths = lines.map((l) => measureText(l, 21, 'mono'));
          const h = lines.length * 30;
          if (st.codeY + h > 580) return { overflow: true, ops: [] };
          const bbox = { x: 104, y: st.codeY - 20, w: Math.min(1068, Math.max(...widths, 60)), h };
          const op: DrawOp = {
            id: `op-${++opCounter}`,
            kind: 'text',
            lines,
            widths,
            x: 104,
            y: st.codeY,
            size: 21,
            lh: 30,
            color: act.style === 'result' ? '#86efac' : '#e2e8f0',
            font: 'mono',
            anchor: 'start',
            maxWidth: 1068,
            bbox,
            weight: rawText.length + 2,
            stepStart: start,
          };
          st.codeY += h + 5;
          return { ops: [op], target: bbox };
        }

        const isSplitVisualLayout =
          st.page.layout === 'illustration' ||
          st.page.layout === 'graph' ||
          st.page.layout === 'diagram_graph' ||
          st.visual.hasContainer ||
          st.visual.hasAxes ||
          st.visual.vertices.length > 0;

        if (isSplitVisualLayout) {
          const stCfg = STYLE_MAP[act.style || 'bullet'] || STYLE_MAP.bullet;
          const isBoxed = act.style === 'formula' || act.style === 'result';
          const isBullet = (act.style || 'bullet') === 'bullet';
          const padX = isBoxed ? 18 : 0;
          const padY = isBoxed ? 12 : 0;
          const maxBoxW = 540; // x=670 .. 1210 (strictly inside BOARD right edge 1248!)
          const maxInnerW = maxBoxW - padX * 2;
          const fitSplit = fitBoxText(
            (isBullet ? '• ' : '') + rawText,
            maxInnerW,
            136,
            isBoxed ? 24 : 25,
            17,
            'hand',
            4,
          );
          const h = fitSplit.lines.length * fitSplit.lh;
          if (st.sideNoteY + h + padY * 2 > BOTTOM + 6) return { overflow: true, ops: [] };

          const x = 670;
          const y = st.sideNoteY + padY + fitSplit.size * 0.86;
          const textW = Math.min(maxInnerW, Math.max(...fitSplit.widths, 48));
          const boxW = Math.min(maxBoxW, textW + padX * 2 + 8);
          const boxH = h + padY * 2;
          const bbox: BBox = isBoxed
            ? { x, y: st.sideNoteY, w: boxW, h: boxH }
            : { x, y: y - fitSplit.size * 0.86, w: textW, h };

          const ops: DrawOp[] = [];
          if (isBoxed) {
            ops.push(
              {
                id: `op-${++opCounter}`,
                kind: 'fill',
                x,
                y: st.sideNoteY,
                w: boxW,
                h: boxH,
                rx: 11,
                fill: act.style === 'result' ? '#f0fdf4' : '#f0fdfa',
                opacity: 1,
                weight: 2,
                stepStart: start,
              },
              {
                id: `op-${++opCounter}`,
                kind: 'stroke',
                pts: jitterPolyline(rectPts(x, st.sideNoteY, boxW, boxH), hashSeed(rawText), 1.2),
                color: stCfg.color,
                width: 2.3,
                weight: 5,
                stepStart: start,
              },
            );
          }
          ops.push({
            id: `op-${++opCounter}`,
            kind: 'text',
            lines: fitSplit.lines,
            widths: fitSplit.widths,
            x: x + padX,
            y,
            size: fitSplit.size,
            lh: fitSplit.lh,
            color: stCfg.color,
            font: 'hand',
            anchor: 'start',
            maxWidth: isBoxed ? boxW - padX * 2 : maxInnerW,
            bbox,
            weight: rawText.length + 2,
            stepStart: start,
          });
          st.sideNoteY += boxH + 12;
          return { ops, target: bbox };
        }

        const stCfg = STYLE_MAP[act.style || 'bullet'] || STYLE_MAP.bullet;
        const isBoxed = act.style === 'formula' || act.style === 'result';
        const isBullet = (act.style || 'bullet') === 'bullet';
        const x = act.style === 'formula' ? 104 : 84;
        const maxBoxW = 1212 - x;
        const padX = isBoxed ? 22 : 0;
        const padY = isBoxed ? 13 : 0;
        const maxInnerW = maxBoxW - padX * 2;
        const startFontSize = act.style === 'heading' ? 31 : isBoxed ? 28 : 27;
        const fitFull = fitBoxText(
          (isBullet ? '• ' : '') + rawText,
          maxInnerW,
          156,
          startFontSize,
          19,
          'hand',
          4,
        );
        const h = fitFull.lines.length * fitFull.lh;
        if (st.cursorY + h + padY * 2 > BOTTOM + 6) return { overflow: true, ops: [] };

        const y = st.cursorY + padY + fitFull.size * 0.86;
        const textW = Math.min(maxInnerW, Math.max(...fitFull.widths, 56));
        const boxW = Math.min(maxBoxW, textW + padX * 2 + 10);
        const boxH = h + padY * 2;
        const bbox: BBox = isBoxed
          ? { x, y: st.cursorY, w: boxW, h: boxH }
          : { x, y: y - fitFull.size * 0.86, w: textW, h };

        const ops: DrawOp[] = [];
        if (isBoxed) {
          ops.push(
            {
              id: `op-${++opCounter}`,
              kind: 'fill',
              x,
              y: st.cursorY,
              w: boxW,
              h: boxH,
              rx: 12,
              fill: act.style === 'result' ? '#f0fdf4' : '#f0fdfa',
              opacity: 1,
              weight: 2,
              stepStart: start,
            },
            {
              id: `op-${++opCounter}`,
              kind: 'stroke',
              pts: jitterPolyline(rectPts(x, st.cursorY, boxW, boxH), hashSeed(rawText), 1.4),
              color: stCfg.color,
              width: 2.5,
              weight: 6,
              stepStart: start,
            },
          );
        }
        ops.push({
          id: `op-${++opCounter}`,
          kind: 'text',
          lines: fitFull.lines,
          widths: fitFull.widths,
          x: x + padX,
          y,
          size: fitFull.size,
          lh: fitFull.lh,
          color: stCfg.color,
          font: 'hand',
          anchor: 'start',
          maxWidth: isBoxed ? boxW - padX * 2 : maxInnerW,
          bbox,
          weight: rawText.length + 2,
          stepStart: start,
        });
        st.cursorY += boxH + 13;
        return { ops, target: bbox };
      };

      const stepOps: DrawOp[] = [];
      if (!curState.titled) {
        stepOps.push(...makeTitleOps(curState.page.title, curState.page.kind, curState.page.layout, start));
        curState.titled = true;
      }
      let res = tryLayout(curState);
      if (res.overflow) {
        wipeFrom = pages.length - 1;
        curState = createBlankPage(board, bIdx, true, start);
        pages.push(curState.page);
        stepOps.length = 0;
        stepOps.push(...makeTitleOps(curState.page.title, curState.page.kind, curState.page.layout, start));
        curState.titled = true;
        res = tryLayout(curState);
      }
      stepOps.push(...res.ops);
      if (res.target) {
        if (
          [
            'write',
            'node',
            'left',
            'right',
            'code',
            'draw_container',
            'draw_item',
            'plot_curve',
            'plot_point',
            'plot_bar',
            'graph_vertex',
          ].includes(step.action?.type || '') ||
          curState.targets.length === 0
        ) {
          curState.targets.push(res.target);
        }
      }

      const compiled: CompiledStep = {
        globalIndex: idx,
        boardPageIndex: pages.length - 1,
        start,
        end,
        narration: step.narration || '',
        ops: stepOps,
        wipeFromPageIndex: wipeFrom,
        focusBox: res.target || curState.targets[curState.targets.length - 1] || null,
      };
      curState.page.steps.push(compiled);
      allSteps.push(compiled);
    });
  });

  const totalDuration = Math.max(
    fallbackDuration,
    allSteps[allSteps.length - 1]?.end ?? fallbackDuration,
  );
  return { pages, steps: allSteps, totalDuration };
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

export interface WhiteboardStageProps {
  audioSrc: string;
  script: WhiteboardScript;
  stepTimings?: { start: number; end: number }[];
  duration: number;
  title: string;
  blocked?: boolean;
  controlsLocked?: boolean;
  autoPlay?: boolean;
  startAt?: number;
  stopAt?: number;
  compact?: boolean;
  feinSketch?: FeinCoDrawSketch | null;
  onDismissSketch?: () => void;
  onReady?: () => void;
  onTime?: (second: number) => void;
  onEnd?: () => void;
}

function formatBoardPillTitle(title: string, maxChars = 28): string {
  const clean = formatMathForWhiteboard(title)
    .replace(/^(?:(?:Ví dụ|Tóm tắt|Tổng kết|Bảng)\s*\d*\s*[:·–-]\s*|\d+[.)]\s*)/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxChars) return clean;
  return clean.slice(0, maxChars).replace(/\s+\S*$/, '') + '…';
}

/**
 * Standalone 60fps Live Co-Drawing Canvas where Fein sketches auxiliary flowcharts,
 * comparisons, and red-marker callouts in real time (works on both Whiteboard & MP4/YouTube lessons!).
 */
export function FeinCoDrawBoard({
  sketch,
  onClose,
  compact = false,
}: {
  sketch: FeinCoDrawSketch;
  onClose?: () => void;
  compact?: boolean;
}) {
  const totalSec = 3.2;
  const [elapsed, setElapsed] = useState(0);
  const [runKey, setRunKey] = useState(0);

  useEffect(() => {
    setElapsed(0);
    let raf = 0;
    const t0 = performance.now();
    const loop = (ts: number) => {
      const sec = (ts - t0) / 1000;
      if (sec >= totalSec) {
        setElapsed(totalSec);
        return;
      }
      setElapsed(sec);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [sketch.id, runKey]);

  const prog = easeOutCubic(clamp(elapsed / totalSec, 0, 1));
  const seed = hashSeed(sketch.id);

  // Extract structured content cleanly so ZERO boxes ever overlap or truncate at 34 chars!
  const nodes = sketch.steps
    .filter((s) => s.action.type === 'node' && s.action.text)
    .map((s) => s.action.text!.trim())
    .slice(0, 3);
  const leftItems = sketch.steps
    .filter((s) => s.action.type === 'left' && s.action.text)
    .map((s) => s.action.text!.trim());
  const rightItems = sketch.steps
    .filter((s) => s.action.type === 'right' && s.action.text)
    .map((s) => s.action.text!.trim());
  const noteItem =
    sketch.steps.find((s) => s.action.type === 'note' && s.action.text)?.action.text?.trim() ||
    'Đối chiếu sơ đồ này với lời giảng gốc rồi diễn đạt lại theo ý hiểu của bạn.';

  const isCompare = sketch.layout === 'compare' && (leftItems.length > 0 || rightItems.length > 0);
  const VB_W = 1200;
  const VB_H = 500;

  // Compute animated pen position along progress 0..1
  const penPos =
    prog < 0.99
      ? {
          x: 110 + ((prog * 3.1) % 1) * 940,
          y: isCompare ? (prog < 0.5 ? 210 : 280) : 130 + Math.floor(prog * 3) * 108,
        }
      : null;

  return (
    <div
      className="rf-fein-codraw-card"
      aria-label="Bảng trắng Fein vẽ minh hoạ trực tiếp"
      style={{
        background: '#ffffff',
        border: '1.5px solid rgba(18, 103, 214, 0.28)',
        borderRadius: compact ? 14 : 18,
        overflow: 'hidden',
        boxShadow: '0 10px 28px rgba(11, 59, 102, 0.1)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '9px 14px',
          background: 'linear-gradient(90deg, #0b3b66 0%, #1267d6 100%)',
          color: '#ffffff',
          fontSize: '0.8rem',
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 7,
            fontWeight: 600,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          <PenTool size={14} color="#f2b705" />
          <span>{sketch.title}</span>
        </span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => setRunKey((k) => k + 1)}
            style={{
              border: '1px solid rgba(255,255,255,0.32)',
              background: 'rgba(255,255,255,0.16)',
              color: '#ffffff',
              borderRadius: 999,
              padding: '4px 10px',
              fontSize: '0.74rem',
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            <RotateCcw size={12} /> Vẽ lại
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng bảng vẽ Fein"
              style={{
                border: 0,
                background: 'rgba(255,255,255,0.18)',
                color: '#ffffff',
                borderRadius: '50%',
                width: 26,
                height: 26,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        role="img"
        aria-label={sketch.title}
        style={{ width: '100%', height: 'auto', display: 'block' }}
      >
        <defs>
          <pattern id="wbFeinDots" width="26" height="26" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1.2" fill="#dbeafe" />
          </pattern>
        </defs>
        <rect width={VB_W} height={VB_H} fill="#f1f5f9" />
        <rect
          x="24"
          y="16"
          width={VB_W - 48}
          height={VB_H - 32}
          rx="16"
          fill={sketch.trigger === 'mistake' ? '#fffdf7' : '#ffffff'}
          stroke="#cbd5e1"
          strokeWidth="1.5"
        />
        <rect x="24" y="16" width={VB_W - 48} height={VB_H - 32} rx="16" fill="url(#wbFeinDots)" />

        {/* Sketched Header Title */}
        <text x="56" y="56" fontFamily={HAND} fontSize="29" fontWeight="700" fill="#0b3b66">
          {sketch.title}
        </text>
        <path
          d={pathD(
            partialPts(
              jitterPolyline(
                [
                  [56, 66],
                  [Math.min(1120, 60 + measureText(sketch.title, 29, 'hand')), 66],
                ],
                seed,
                1.2,
              ),
              clamp(prog / 0.2, 0, 1),
            ),
          )}
          fill="none"
          stroke="#1267d6"
          strokeWidth="3"
          strokeLinecap="round"
        />

        {isCompare ? (
          <>
            {/* Left Column: Misconception / Check */}
            {prog > 0.12 && (
              <g opacity={clamp((prog - 0.12) / 0.25, 0, 1)}>
                <rect x="56" y="88" width="522" height="296" rx="14" fill="#fff1f2" stroke="#fb7185" strokeWidth="2.2" />
                <text x="80" y="124" fontFamily={UI} fontSize="20" fontWeight="700" fill="#be123c">
                  ⚠ Điểm cần rà soát lại
                </text>
                {wrapLines(leftItems.join(' '), 472, 21, 'ui', 6).map((ln, idx) => (
                  <text key={idx} x="80" y={162 + idx * 31} fontFamily={UI} fontSize="20.5" fill="#4c0519">
                    {ln}
                  </text>
                ))}
              </g>
            )}

            {/* Right Column: Valid Reasoning + Red Marker Circle */}
            {prog > 0.35 && (
              <g opacity={clamp((prog - 0.35) / 0.25, 0, 1)}>
                <rect x="622" y="88" width="522" height="296" rx="14" fill="#ecfdf5" stroke="#10b981" strokeWidth="2.2" />
                <text x="646" y="124" fontFamily={UI} fontSize="20" fontWeight="700" fill="#047857">
                  ✓ Hướng suy luận &amp; kiểm chứng đúng
                </text>
                {wrapLines(rightItems.join(' • '), 472, 21, 'ui', 6).map((ln, idx) => (
                  <text key={idx} x="646" y={162 + idx * 31} fontFamily={UI} fontSize="20.5" fill="#064e3b">
                    {ln}
                  </text>
                ))}
                {prog > 0.65 && (
                  <path
                    d={pathD(
                      partialPts(
                        ellipsePts(883, 224, 248, 92, seed + 7),
                        clamp((prog - 0.65) / 0.25, 0, 1),
                      ),
                    )}
                    fill="none"
                    stroke="#e11d48"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                  />
                )}
              </g>
            )}
          </>
        ) : (
          <>
            {/* 3 Spacious Full-Width Vertical Flow Cards (Zero 34-char truncation, Zero Box 3 Overlap!) */}
            {nodes.map((nd, idx) => {
              const startP = 0.1 + idx * 0.24;
              const localP = clamp((prog - startP) / 0.22, 0, 1);
              if (localP <= 0) return null;
              const y = 84 + idx * 106;
              const palettes = [
                { bg: '#eff6ff', border: '#3b82f6', text: '#0c2340' },
                { bg: '#f0fdfa', border: '#0d9488', text: '#134e4a' },
                { bg: '#fefce8', border: '#eab308', text: '#422006' },
              ];
              const pal = palettes[idx % palettes.length];
              const lines = wrapLines(nd, 1020, 21.5, 'ui', 2);
              return (
                <g key={idx} opacity={localP}>
                  <rect x="56" y={y} width="1088" height="84" rx="13" fill={pal.bg} stroke={pal.border} strokeWidth="2.2" />
                  {lines.map((ln, li) => (
                    <text
                      key={li}
                      x="82"
                      y={y + (lines.length === 1 ? 50 : 36 + li * 29)}
                      fontFamily={UI}
                      fontSize="21"
                      fontWeight={li === 0 ? '600' : '500'}
                      fill={pal.text}
                    >
                      {ln}
                    </text>
                  ))}
                  {idx < nodes.length - 1 && localP > 0.7 && (
                    <g stroke="#64748b" strokeWidth="2.6" fill="none" strokeLinecap="round">
                      <line x1="600" y1={y + 85} x2="600" y2={y + 104} />
                      <polyline points={`593,${y + 98} 600,${y + 105} 607,${y + 98}`} />
                    </g>
                  )}
                </g>
              );
            })}

            {/* Hand-drawn Red Highlight Loop on Step 2 (Core Lesson Principle) */}
            {prog > 0.72 && nodes.length >= 2 && (
              <path
                d={pathD(
                  partialPts(
                    ellipsePts(600, 232, 536, 46, seed + 13),
                    clamp((prog - 0.72) / 0.2, 0, 1),
                  ),
                )}
                fill="none"
                stroke="#e11d48"
                strokeWidth="3.2"
                strokeDasharray="10 5"
                strokeLinecap="round"
              />
            )}
          </>
        )}

        {/* Dedicated Bottom Takeaway Banner at y=406 (NEVER overlaps Box 3 or Columns!) */}
        {prog > 0.8 && (
          <g opacity={clamp((prog - 0.8) / 0.2, 0, 1)}>
            <rect x="56" y="406" width="1088" height="58" rx="12" fill="#0b3b66" />
            <text x="82" y="442" fontFamily={UI} fontSize="19.5" fontWeight="600" fill="#fef08a">
              💡 {wrapLines(noteItem, 1020, 19.5, 'ui', 1)[0]}
            </text>
          </g>
        )}

        {/* Animated Marker Pen */}
        {penPos && (
          <g transform={`translate(${penPos.x} ${penPos.y}) rotate(-28)`}>
            <rect x="-6" y="-66" width="12" height="50" rx="4" fill="#0b3b66" />
            <rect x="-6" y="-25" width="12" height="8" fill="#f2b705" />
            <polygon points="-6,-15 6,-15 0,0" fill="#e11d48" />
          </g>
        )}
      </svg>
    </div>
  );
}

export const WhiteboardStage = forwardRef<WhiteboardPlaybackHandle, WhiteboardStageProps>(
  function WhiteboardStage(props, ref) {
    const audioRef = useRef<HTMLAudioElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const latest = useRef(props);
    latest.current = props;

    const [playing, setPlaying] = useState(false);
    const [now, setNow] = useState(props.startAt || 0);
    const [audioDur, setAudioDur] = useState(props.duration || 0);
    const [speedIdx, setSpeedIdx] = useState(1);
    const [showCaptions, setShowCaptions] = useState(true);
    const [pulsePhase, setPulsePhase] = useState(0);
    const [coDrawMode, setCoDrawMode] = useState<'board' | 'subboard'>('board');
    const [annotProg, setAnnotProg] = useState(0);
    const fxCanvasRef = useRef<HTMLCanvasElement>(null);
    const trailRef = useRef<{ x: number; y: number; alpha: number }[]>([]);
    const useWallClockRef = useRef(false);
    const nowRef = useRef(props.startAt || 0);
    nowRef.current = now;

    // Animate Fein's live red-marker circle / highlight right onto the lecturer's board when feinSketch arrives!
    useEffect(() => {
      if (!props.feinSketch) {
        setAnnotProg(0);
        return;
      }
      setCoDrawMode('board');
      setAnnotProg(0);
      let raf = 0;
      const t0 = performance.now();
      const step = (ts: number) => {
        const p = clamp((ts - t0) / 1100, 0, 1);
        setAnnotProg(easeOutCubic(p));
        if (p < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
      return () => cancelAnimationFrame(raf);
    }, [props.feinSketch]);

    const compiled = useMemo(
      () => compileWhiteboardTimeline(props.script, props.stepTimings, props.duration || 60),
      [props.script, props.stepTimings, props.duration],
    );

    const effectiveDuration = Math.max(audioDur, compiled.totalDuration, 1);

    const seekInternal = useCallback((second: number) => {
      const maxDur = Math.max(0.1, audioRef.current?.duration || compiled.totalDuration, compiled.totalDuration);
      const clamped = clamp(second, 0, maxDur);
      if (audioRef.current && !useWallClockRef.current) {
        try {
          if (!Number.isFinite(audioRef.current.duration) || clamped <= audioRef.current.duration) {
            audioRef.current.currentTime = clamped;
          }
        } catch {
          // Audio metadata still loading
        }
      }
      nowRef.current = clamped;
      setNow(clamped);
      latest.current.onTime?.(clamped);
    }, [compiled.totalDuration]);

    useImperativeHandle(
      ref,
      () => ({
        seek(second: number) {
          seekInternal(second);
        },
        pause() {
          useWallClockRef.current = false;
          audioRef.current?.pause();
          setPlaying(false);
        },
        play() {
          if (latest.current.blocked) return;
          if (nowRef.current >= compiled.totalDuration - 0.15) {
            seekInternal(0);
          }
          const el = audioRef.current;
          if (el && props.audioSrc && !useWallClockRef.current) {
            void el.play().catch(() => {
              useWallClockRef.current = true;
              setPlaying(true);
            });
          } else {
            useWallClockRef.current = true;
            setPlaying(true);
          }
        },
        duration() {
          return Math.max(audioRef.current?.duration || 0, compiled.totalDuration, latest.current.duration || 0);
        },
        currentTime() {
          return useWallClockRef.current ? nowRef.current : (audioRef.current?.currentTime ?? nowRef.current);
        },
      }),
      [compiled.totalDuration, props.audioSrc, seekInternal],
    );

    useEffect(() => {
      if (props.blocked) {
        audioRef.current?.pause();
        setPlaying(false);
      }
    }, [props.blocked]);

    // Smooth 60fps animation loop synced to HTMLAudioElement with seamless wall-clock fallback
    useEffect(() => {
      if (!playing) return;
      let raf = 0;
      let lastFrameTs = performance.now();
      const tick = (ts: number) => {
        const dt = Math.min(0.1, Math.max(0, (ts - lastFrameTs) / 1000));
        lastFrameTs = ts;
        const el = audioRef.current;

        let t = nowRef.current;
        if (el && !useWallClockRef.current && !el.paused && !el.ended) {
          t = el.currentTime;
        } else {
          t = Math.min(compiled.totalDuration, nowRef.current + dt * SPEEDS[speedIdx]);
        }

        nowRef.current = t;
        setNow(t);
        setPulsePhase(ts / 320);
        latest.current.onTime?.(t);

        if (latest.current.stopAt !== undefined && t >= latest.current.stopAt) {
          el?.pause();
          setPlaying(false);
          return;
        }
        if (useWallClockRef.current && t >= compiled.totalDuration - 0.02) {
          useWallClockRef.current = false;
          setPlaying(false);
          latest.current.onEnd?.();
          return;
        }
        raf = window.requestAnimationFrame(tick);
      };
      raf = window.requestAnimationFrame(tick);
      return () => window.cancelAnimationFrame(raf);
    }, [compiled.totalDuration, playing, speedIdx]);

    useEffect(() => {
      const el = audioRef.current;
      if (!el) return;
      el.playbackRate = SPEEDS[speedIdx];
    }, [speedIdx]);

    // Locate current active step & page at timestamp `now`
    // When paused at an exact board-end checkpoint (e.g. 00:28), stay on the completed board instead of wiping to blank next board!
    const activeStepIdx = useMemo(() => {
      const steps = compiled.steps;
      if (!steps.length) return 0;
      for (let i = 0; i < steps.length; i++) {
        const tolerance = !playing && (props.controlsLocked || props.blocked) ? 0.08 : 0;
        if (now < steps[i].end + tolerance) return i;
      }
      return steps.length - 1;
    }, [compiled.steps, now, playing, props.blocked, props.controlsLocked]);

    const activeStep = compiled.steps[activeStepIdx];
    const activePage = compiled.pages[activeStep?.boardPageIndex ?? 0];

    // Calculate wipe progress & active drawing op progress at 60fps
    const renderState = useMemo(() => {
      if (!activeStep || !activePage) return null;
      const stepElapsed = Math.max(0, now - activeStep.start);
      const stepTotal = Math.max(0.2, activeStep.end - activeStep.start);

      const hasWipe = activeStep.wipeFromPageIndex !== null && playing;
      const wipeDur = hasWipe ? Math.min(0.52, stepTotal * 0.25) : 0;
      if (hasWipe && stepElapsed < wipeDur) {
        const prevPage = compiled.pages[activeStep.wipeFromPageIndex!];
        const prevOps = prevPage ? prevPage.steps.flatMap((s) => s.ops.map((op) => ({ op, p: 1 }))) : [];
        return {
          page: prevPage || activePage,
          nextKind: activePage.kind,
          drawnOps: prevOps,
          wipeProgress: easeOutCubic(stepElapsed / wipeDur),
          penHead: null as { x: number; y: number; mode: 'pen' | 'caret' | 'pointer'; size?: number } | null,
          caption: activeStep.narration,
        };
      }

      const completedOps: { op: DrawOp; p: number }[] = [];
      for (const st of activePage.steps) {
        if (st.globalIndex < activeStep.globalIndex) {
          for (const op of st.ops) completedOps.push({ op, p: 1 });
        }
      }

      const isPausedAtStepStart = !playing && stepElapsed < 0.06;
      const drawElapsed = Math.max(0, stepElapsed - wipeDur);
      const totalWeight = activeStep.ops.reduce((s, o) => s + o.weight, 0);
      const drawBudget = totalWeight > 0 ? clamp(totalWeight / 22, 0.55, Math.min(4.2, Math.max(0.55, stepTotal - wipeDur - 0.25))) : 0;
      const drawProgress = isPausedAtStepStart
        ? 1
        : drawBudget > 0
          ? easeOutCubic(drawElapsed / drawBudget)
          : 1;
      const weightCursor = drawProgress * totalWeight;

      let accW = 0;
      let penHead: { x: number; y: number; mode: 'pen' | 'caret' | 'pointer'; size?: number } | null = null;

      for (const op of activeStep.ops) {
        const localP = clamp((weightCursor - accW) / Math.max(0.01, op.weight), 0, 1);
        accW += op.weight;
        if (localP <= 0) continue;
        completedOps.push({ op, p: localP });

        if (localP < 1) {
          if (op.kind === 'text') {
            const totalChars = op.lines.reduce((s, l) => s + l.length, 0) || 1;
            let rem = localP * totalChars;
            for (let li = 0; li < op.lines.length; li++) {
              const lineLen = op.lines[li].length || 1;
              const lp = clamp(rem / lineLen, 0, 1);
              rem -= lineLen;
              if (lp > 0 && lp < 1) {
                const left = op.anchor === 'middle' ? op.x - op.widths[li] / 2 : op.x;
                const hx = left + op.widths[li] * lp;
                const hy = op.y + li * op.lh;
                penHead =
                  op.font === 'mono'
                    ? { x: hx, y: hy - op.size * 0.85, mode: 'caret', size: op.size }
                    : { x: hx, y: hy - op.size * 0.18, mode: 'pen' };
                break;
              }
            }
          } else if (op.kind === 'stroke') {
            const pts = partialPts(op.pts, localP);
            const tip = pts[pts.length - 1];
            if (tip) penHead = { x: tip[0], y: tip[1], mode: 'pen' };
          } else if (op.kind === 'fill' && op.grow) {
            penHead = { x: op.x + op.w * localP, y: op.y + op.h * 0.55, mode: 'pen' };
          }
        }
      }

      // Subtle living laser pointer while lecturer elaborates after finishing writing a line
      if (!penHead && playing && activeStep.focusBox) {
        const fb = activeStep.focusBox;
        penHead = {
          x: Math.max(58, fb.x - 16),
          y: fb.y + fb.h * 0.52 + Math.sin(pulsePhase) * 3.5,
          mode: 'pointer',
        };
      }

      return {
        page: activePage,
        nextKind: activePage.kind,
        drawnOps: completedOps,
        wipeProgress: 0,
        penHead,
        caption: activeStep.narration,
      };
    }, [activePage, activeStep, compiled.pages, now, playing, pulsePhase]);

    function togglePlay() {
      if (props.blocked || props.controlsLocked) return;
      if (playing) {
        useWallClockRef.current = false;
        audioRef.current?.pause();
        setPlaying(false);
        return;
      }
      if (nowRef.current >= compiled.totalDuration - 0.15) {
        seekInternal(0);
      }
      const el = audioRef.current;
      if (el && props.audioSrc && !useWallClockRef.current) {
        void el.play().catch(() => {
          useWallClockRef.current = true;
          setPlaying(true);
        });
      } else {
        useWallClockRef.current = true;
        setPlaying(true);
      }
    }

    function jumpTo(second: number) {
      if (props.blocked || props.controlsLocked) return;
      useWallClockRef.current = false;
      seekInternal(second);
      const el = audioRef.current;
      if (el && props.audioSrc) {
        void el.play().catch(() => {
          useWallClockRef.current = true;
          setPlaying(true);
        });
      } else {
        useWallClockRef.current = true;
        setPlaying(true);
      }
    }

    const boardFill =
      renderState?.page.kind === 'example'
        ? '#fffdf5'
        : renderState?.page.kind === 'summary'
          ? '#f8fdf9'
          : '#ffffff';

    // Render 60fps ink-nib trail & glow on HTML5 Canvas overlay
    useEffect(() => {
      const cvs = fxCanvasRef.current;
      if (!cvs) return;
      const ctx = cvs.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, W, H);
      const ph = renderState?.penHead;
      if (ph && renderState?.wipeProgress === 0) {
        trailRef.current.push({ x: ph.x, y: ph.y, alpha: 0.55 });
        if (trailRef.current.length > 14) trailRef.current.shift();
      } else if (trailRef.current.length > 0) {
        trailRef.current.shift();
      }
      for (let i = 0; i < trailRef.current.length; i++) {
        const pt = trailRef.current[i];
        pt.alpha *= 0.86;
        if (pt.alpha < 0.03) continue;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 2.5 + (i / trailRef.current.length) * 3.5, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(18, 103, 214, ${pt.alpha.toFixed(3)})`;
        ctx.fill();
      }
    }, [renderState]);

    // Distinct boards for quick interactive navigation strip
    const uniqueBoardTabs = useMemo(() => {
      const seen = new Set<number>();
      return compiled.pages.filter((p) => {
        if (seen.has(p.boardIndex)) return false;
        seen.add(p.boardIndex);
        return true;
      });
    }, [compiled.pages]);

    return (
      <div
        ref={stageRef}
        className="rf-wb-stage"
        style={{
          position: 'relative',
          width: '100%',
          background: '#ececea',
          borderRadius: 16,
          overflow: 'hidden',
          userSelect: 'none',
        }}
      >
        <audio
          ref={audioRef}
          src={props.audioSrc || undefined}
          preload="metadata"
          autoPlay={props.autoPlay}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setAudioDur(d);
            if (props.startAt) {
              e.currentTarget.currentTime = props.startAt;
              setNow(props.startAt);
            }
            props.onReady?.();
          }}
          onPlay={(e) => {
            if (latest.current.blocked) {
              e.currentTarget.pause();
              return;
            }
            useWallClockRef.current = false;
            setPlaying(true);
          }}
          onPause={() => {
            if (!useWallClockRef.current) setPlaying(false);
          }}
          onError={() => {
            props.onReady?.();
            if (playing) {
              useWallClockRef.current = true;
            }
          }}
          onSeeked={(e) => {
            if (!useWallClockRef.current) {
              nowRef.current = e.currentTarget.currentTime;
              setNow(e.currentTarget.currentTime);
              props.onTime?.(e.currentTarget.currentTime);
            }
          }}
          onEnded={(e) => {
            // If audio stream ended earlier than remaining boards, continue smoothly via 60fps wall clock!
            if (e.currentTarget.currentTime < compiled.totalDuration - 0.8 && !latest.current.blocked) {
              useWallClockRef.current = true;
              setPlaying(true);
              return;
            }
            useWallClockRef.current = false;
            setPlaying(false);
            props.onEnd?.();
          }}
        />

        {/* Interactive Board Chapter Pills + Fein Co-Drawing Switcher (Wrapped cleanly, zero clipping!) */}
        {!props.compact && (uniqueBoardTabs.length > 1 || props.feinSketch) && (
          <div
            aria-label="Các bảng trong bài giảng"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
              padding: '8px 12px',
              background: '#e5e7eb',
              borderBottom: '1px solid rgba(0,0,0,0.06)',
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {uniqueBoardTabs.map((bTab, idx) => {
                const isCurrent = coDrawMode === 'board' && renderState?.page.boardIndex === bTab.boardIndex;
                const lockedFuture = Boolean(props.controlsLocked && bTab.startTime > now + 0.1);
                const pillColor =
                  bTab.kind === 'example' ? '#b45309' : bTab.kind === 'summary' ? '#15803d' : '#1267d6';
                return (
                  <button
                    key={`${bTab.boardIndex}-${idx}`}
                    type="button"
                    disabled={lockedFuture}
                    onClick={() => {
                      setCoDrawMode('board');
                      if (props.controlsLocked) {
                        seekInternal(bTab.startTime);
                      } else {
                        jumpTo(bTab.startTime);
                      }
                    }}
                    style={{
                      border: isCurrent ? `1.5px solid ${pillColor}` : '1px solid rgba(0,0,0,0.1)',
                      background: isCurrent ? '#ffffff' : 'rgba(255,255,255,0.72)',
                      color: isCurrent ? pillColor : '#475569',
                      borderRadius: 999,
                      padding: '4px 10px',
                      fontSize: '0.73rem',
                      fontWeight: isCurrent ? 600 : 500,
                      cursor: lockedFuture ? 'default' : 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {bTab.kind === 'example' ? 'Ví dụ · ' : bTab.kind === 'summary' ? 'Tóm tắt · ' : `${idx + 1}. `}
                    {formatBoardPillTitle(bTab.title, 28)}
                  </button>
                );
              })}
            </div>

            {props.feinSketch && (
              <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 6, pointerEvents: 'auto' }}>
                <button
                  type="button"
                  onClick={() => setCoDrawMode('board')}
                  style={{
                    border: coDrawMode === 'board' ? '1.5px solid #e11d48' : '1px solid rgba(0,0,0,0.12)',
                    background: coDrawMode === 'board' ? '#fff1f2' : '#ffffff',
                    color: '#be123c',
                    borderRadius: 999,
                    padding: '4px 10px',
                    fontSize: '0.73rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  🔴 Bút đỏ Fein trên bảng chính
                </button>
                <button
                  type="button"
                  onClick={() => setCoDrawMode('subboard')}
                  style={{
                    border: coDrawMode === 'subboard' ? '1.5px solid #1267d6' : '1px solid rgba(0,0,0,0.12)',
                    background: coDrawMode === 'subboard' ? '#eff6ff' : '#ffffff',
                    color: '#0b3b66',
                    borderRadius: 999,
                    padding: '4px 10px',
                    fontSize: '0.73rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  ✏️ Sơ đồ phụ Fein vẽ
                </button>
                {props.onDismissSketch && (
                  <button
                    type="button"
                    onClick={props.onDismissSketch}
                    aria-label="Ẩn nét vẽ Fein"
                    style={{
                      border: '1px solid rgba(0,0,0,0.12)',
                      background: '#ffffff',
                      color: '#52637a',
                      borderRadius: 999,
                      padding: '4px 9px',
                      fontSize: '0.73rem',
                      cursor: 'pointer',
                    }}
                  >
                    ✕
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Non-occluding Red Marker Callout Strip above the Board (NEVER covers slide content!) */}
        {props.feinSketch && coDrawMode === 'board' && (
          <div
            style={{
              padding: '7px 14px',
              background: '#fff1f2',
              borderBottom: '1px solid #fecdd3',
              color: '#9f1239',
              fontSize: '0.8rem',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <span>🔴 {props.feinSketch.annotations?.[0]?.label || props.feinSketch.title}</span>
            <button
              type="button"
              onClick={() => setCoDrawMode('subboard')}
              style={{
                border: '1px solid #fda4af',
                background: '#ffffff',
                color: '#be123c',
                borderRadius: 999,
                padding: '2px 10px',
                fontSize: '0.73rem',
                fontWeight: 600,
                whiteSpace: 'nowrap',
              }}
            >
              Xem sơ đồ phụ Fein vẽ →
            </button>
          </div>
        )}

        {props.feinSketch && coDrawMode === 'subboard' ? (
          <div style={{ padding: '10px', pointerEvents: 'auto' }}>
            <FeinCoDrawBoard sketch={props.feinSketch} onClose={() => setCoDrawMode('board')} compact />
          </div>
        ) : (
        <div style={{ position: 'relative', width: '100%' }}>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={props.title}
            onClick={togglePlay}
            style={{ width: '100%', height: 'auto', display: 'block', cursor: props.controlsLocked ? 'default' : 'pointer' }}
          >
          <defs>
            <pattern id="wbDots" width="28" height="28" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1.2" fill="#e2e2dc" />
            </pattern>
            <clipPath id="wbBoardSafeClip">
              <rect x={BOARD.x + 6} y={BOARD.y + 6} width={BOARD.w - 12} height={BOARD.h - 12} rx="14" />
            </clipPath>
          </defs>

          <rect width={W} height={H} fill="#ececea" />
          <text x="42" y="42" fontFamily={UI} fontSize="16" fontWeight="700" fill="#0071e3">
            {props.title}
          </text>
          <text x="42" y="64" fontFamily={UI} fontSize="13" fill={COLORS.muted}>
            {renderState?.page.kind === 'example'
              ? 'Ví dụ giải chi tiết từng bước'
              : renderState?.page.kind === 'summary'
                ? 'Tổng kết kiến thức trọng tâm'
                : 'Bài giảng lý thuyết bảng trắng · Bấm vào dòng bất kỳ trên bảng để nghe lại'}
          </text>

          {/* Progress hairline */}
          <rect x="42" y="74" width="1196" height="4" rx="2" fill="#d4d4ce" />
          <rect
            x="42"
            y="74"
            width={1196 * clamp(now / effectiveDuration, 0, 1)}
            height="4"
            rx="2"
            fill="#0071e3"
          />

          {/* Whiteboard Surface */}
          <rect
            x={BOARD.x}
            y={BOARD.y}
            width={BOARD.w}
            height={BOARD.h}
            rx="18"
            fill={boardFill}
            stroke="#d6d6d0"
            strokeWidth="1.5"
          />
          <rect x={BOARD.x} y={BOARD.y} width={BOARD.w} height={BOARD.h} rx="18" fill="url(#wbDots)" />

          {/* Kind Badge */}
          {renderState?.page.kind === 'example' && (
            <g>
              <rect x="1096" y="106" width="126" height="32" rx="16" fill="#fef3c7" />
              <text x="1159" y="127" textAnchor="middle" fontFamily={UI} fontSize="14" fontWeight="700" fill={COLORS.amber}>
                VÍ DỤ
              </text>
            </g>
          )}
          {renderState?.page.kind === 'summary' && (
            <g>
              <rect x="1096" y="106" width="126" height="32" rx="16" fill="#dcfce7" />
              <text x="1159" y="127" textAnchor="middle" fontFamily={UI} fontSize="14" fontWeight="700" fill={COLORS.green}>
                TÓM TẮT
              </text>
            </g>
          )}

          <g clipPath="url(#wbBoardSafeClip)">
          {/* Underlay Highlights */}
          {renderState?.drawnOps
            .filter((d) => d.op.kind === 'fill' && d.op.under)
            .map(({ op, p }) => {
              if (op.kind !== 'fill') return null;
              const w = op.grow ? op.w * p : op.w;
              return (
                <rect
                  key={op.id}
                  x={op.x}
                  y={op.y}
                  width={w}
                  height={op.h}
                  rx={op.rx}
                  fill={op.fill}
                  fillOpacity={op.opacity * (op.grow ? 1 : p)}
                />
              );
            })}

          {/* Ink Fills, Sketched Strokes & Handwritten Text */}
          {renderState?.drawnOps
            .filter((d) => !(d.op.kind === 'fill' && d.op.under))
            .map(({ op, p }) => {
              if (op.kind === 'fill') {
                const w = op.grow ? op.w * p : op.w;
                return (
                  <rect
                    key={op.id}
                    x={op.x}
                    y={op.y}
                    width={w}
                    height={op.h}
                    rx={op.rx}
                    fill={op.fill}
                    fillOpacity={op.opacity * (op.grow ? 1 : p)}
                  />
                );
              }
              if (op.kind === 'poly') {
                if (op.pts.length < 3) return null;
                return (
                  <path
                    key={op.id}
                    d={`${pathD(op.pts)} Z`}
                    fill={op.fill}
                    fillOpacity={op.opacity * easeOutCubic(p)}
                  />
                );
              }
              if (op.kind === 'stroke') {
                const pts = partialPts(op.pts, p);
                if (pts.length < 2) return null;
                let arrowD = '';
                if (op.arrowHead && p >= 0.99) {
                  const a = op.pts[op.pts.length - 2];
                  const b = op.pts[op.pts.length - 1];
                  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
                  const s = 13;
                  const l = [b[0] - Math.cos(ang - 0.45) * s, b[1] - Math.sin(ang - 0.45) * s];
                  const r = [b[0] - Math.cos(ang + 0.45) * s, b[1] - Math.sin(ang + 0.45) * s];
                  arrowD = `M${l[0].toFixed(1)} ${l[1].toFixed(1)} L${b[0].toFixed(1)} ${b[1].toFixed(1)} L${r[0].toFixed(1)} ${r[1].toFixed(1)}`;
                }
                return (
                  <g key={op.id}>
                    <path
                      d={pathD(pts)}
                      fill="none"
                      stroke={op.color}
                      strokeWidth={op.width}
                      strokeDasharray={op.dashed ? '6 6' : undefined}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    {arrowD && (
                      <path
                        d={arrowD}
                        fill="none"
                        stroke={op.color}
                        strokeWidth={op.width}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    )}
                  </g>
                );
              }

              // Interactive Text Line (click to jump right to when lecturer wrote it!)
              const fam = op.font === 'mono' ? MONO : op.font === 'ui' ? UI : HAND;
              const totalChars = op.lines.reduce((s, l) => s + l.length, 0) || 1;
              let shownChars = p * totalChars;

              return (
                <g
                  key={op.id}
                  onClick={(e) => {
                    if (!props.controlsLocked && !props.blocked) {
                      e.stopPropagation();
                      jumpTo(op.stepStart);
                    }
                  }}
                  style={{ cursor: props.controlsLocked ? 'default' : 'pointer' }}
                >
                  <title>Bấm để nghe lại từ {stamp(op.stepStart)}</title>
                  {op.lines.map((line, li) => {
                    const lineLen = line.length || 1;
                    const lp = clamp(shownChars / lineLen, 0, 1);
                    shownChars -= lineLen;
                    if (lp <= 0) return null;
                    const ly = op.y + li * op.lh;
                    const estW = op.widths[li] || 10;
                    const safeBoundW =
                      op.maxWidth ??
                      (op.anchor === 'middle'
                        ? Math.min((op.x - (BOARD.x + 12)) * 2, (BOARD.x + BOARD.w - 12 - op.x) * 2)
                        : op.anchor === 'end'
                          ? op.x - (BOARD.x + 12)
                          : BOARD.x + BOARD.w - 16 - op.x);
                    const clampW = Math.max(20, safeBoundW);
                    const needsCompress = estW > clampW * 0.98;
                    const renderedW = needsCompress ? clampW : estW;
                    const left =
                      op.anchor === 'middle'
                        ? op.x - renderedW / 2
                        : op.anchor === 'end'
                          ? op.x - renderedW
                          : op.x;
                    const clipId = `clip-${op.id}-${li}`;
                    return (
                      <g key={li}>
                        {lp < 1 && (
                          <clipPath id={clipId}>
                            <rect
                              x={left - 4}
                              y={ly - op.size * 1.12}
                              width={renderedW * lp + 8}
                              height={op.size * 1.56}
                            />
                          </clipPath>
                        )}
                        <text
                          x={op.x}
                          y={ly}
                          fontFamily={fam}
                          fontSize={op.size}
                          fill={op.color}
                          textAnchor={
                            op.anchor === 'middle' ? 'middle' : op.anchor === 'end' ? 'end' : undefined
                          }
                          textLength={needsCompress ? clampW : undefined}
                          lengthAdjust={needsCompress ? 'spacingAndGlyphs' : undefined}
                          clipPath={lp < 1 ? `url(#${clipId})` : undefined}
                        >
                          {line}
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </g>

          {/* Fein Co-Drawing Direct Red/Gold Marker Annotations on Main Whiteboard */}
          {props.feinSketch && coDrawMode === 'board' && renderState && annotProg > 0 && (() => {
            const textOps = renderState.drawnOps
              .map((d) => d.op)
              .filter((o): o is Extract<DrawOp, { kind: 'text' }> => o.kind === 'text');
            const ann = props.feinSketch.annotations?.[0];
            let targetBox: BBox | null = null;
            if (ann?.matchText) {
              const needle = ann.matchText.slice(0, 18).toLowerCase();
              const matched = textOps.find((o) => o.lines.join(' ').toLowerCase().includes(needle));
              if (matched) targetBox = matched.bbox;
            }
            if (!targetBox && textOps.length > 0) {
              const idx = clamp(ann?.targetIndex ?? textOps.length - 1, 0, textOps.length - 1);
              targetBox = textOps[idx]?.bbox || null;
            }
            if (!targetBox) {
              targetBox = { x: 140, y: 240, w: 540, h: 58 };
            }
            const loopPts = partialPts(
              ellipsePts(
                targetBox.x + targetBox.w / 2,
                targetBox.y + targetBox.h / 2,
                Math.min(480, targetBox.w / 2 + 28),
                targetBox.h / 2 + 20,
                hashSeed(props.feinSketch.id),
              ),
              annotProg,
            );
            const tip = loopPts[loopPts.length - 1];
            const label = ann?.label || props.feinSketch.title;
            const noteX = 870;
            const noteY = clamp(targetBox.y - 12, 118, 520);
            return (
              <g aria-label="Nét bút đỏ Fein khoanh trực tiếp trên bảng">
                <rect
                  x={targetBox.x - 8}
                  y={targetBox.y - 4}
                  width={(targetBox.w + 16) * annotProg}
                  height={targetBox.h + 10}
                  rx="8"
                  fill="#fde047"
                  fillOpacity="0.28"
                />
                {loopPts.length >= 2 && (
                  <path
                    d={pathD(loopPts)}
                    fill="none"
                    stroke="#e11d48"
                    strokeWidth="4.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {annotProg < 1 && tip && (
                  <g transform={`translate(${tip[0]} ${tip[1]}) rotate(-28)`}>
                    <rect x="-6.5" y="-72" width="13" height="54" rx="4.5" fill="#0b3b66" />
                    <rect x="-6.5" y="-28" width="13" height="9" fill="#f2b705" />
                    <polygon points="-6.5,-17 6.5,-17 0,0" fill="#e11d48" />
                  </g>
                )}
              </g>
            );
          })()}

          {/* Eraser Wipe Between Boards */}
          {renderState && renderState.wipeProgress > 0 && (
            <g>
              <rect
                x={BOARD.x}
                y={BOARD.y}
                width={BOARD.w * renderState.wipeProgress}
                height={BOARD.h}
                rx="18"
                fill={renderState.nextKind === 'example' ? '#fffdf5' : '#ffffff'}
              />
              <g
                transform={`translate(${BOARD.x + BOARD.w * renderState.wipeProgress} ${BOARD.y + BOARD.h / 2})`}
              >
                <rect x="-28" y="-66" width="56" height="132" rx="12" fill="#374151" />
                <rect x="-28" y="38" width="56" height="28" rx="7" fill="#9ca3af" />
              </g>
            </g>
          )}

          {/* Animated Pen / Caret / Laser Pointer */}
          {renderState?.penHead && renderState.wipeProgress === 0 && (
            <>
              {renderState.penHead.mode === 'caret' ? (
                <rect
                  x={renderState.penHead.x + 2}
                  y={renderState.penHead.y}
                  width={(renderState.penHead.size || 22) * 0.55}
                  height={(renderState.penHead.size || 22) * 1.1}
                  fill="#60a5fa"
                  fillOpacity="0.88"
                />
              ) : renderState.penHead.mode === 'pointer' ? (
                <g transform={`translate(${renderState.penHead.x} ${renderState.penHead.y})`}>
                  <circle r="11" fill="#ef4444" fillOpacity="0.22" />
                  <circle r="5.5" fill="#ef4444" />
                </g>
              ) : (
                <g transform={`translate(${renderState.penHead.x} ${renderState.penHead.y}) rotate(-32)`}>
                  <rect x="-6.5" y="-74" width="13" height="56" rx="4.5" fill="#1f2937" />
                  <rect x="-6.5" y="-28" width="13" height="9" fill="#0071e3" />
                  <polygon points="-6.5,-17 6.5,-17 0,0" fill="#4b5563" />
                </g>
              )}
            </>
          )}

          {/* Big Center Play Button when Paused at Start */}
          {!playing && !props.controlsLocked && now < 0.25 && (
            <g style={{ pointerEvents: 'none' }}>
              <circle cx="640" cy="340" r="42" fill="#0071e3" fillOpacity="0.92" />
              <polygon points="628,318 628,362 664,340" fill="#ffffff" />
            </g>
          )}
          </svg>
          <canvas
            ref={fxCanvasRef}
            width={W}
            height={H}
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              display: 'block',
              pointerEvents: 'none',
            }}
          />
        </div>
        )}

        {/* Responsive HTML Live Synchronized Caption Bar (Zero Clipping on Desktop & Mobile) */}
        {showCaptions && renderState?.caption && (
          <div
            aria-live="off"
            style={{
              background: '#0f172a',
              color: '#f8fafc',
              padding: '9px 16px',
              fontSize: 'clamp(0.82rem, 1.35vw, 0.94rem)',
              lineHeight: 1.48,
              textAlign: 'center',
              whiteSpace: 'normal',
              overflowWrap: 'break-word',
              wordBreak: 'break-word',
              borderTop: '1px solid rgba(255,255,255,0.08)',
            }}
          >
            {renderState.caption}
          </div>
        )}

        {/* Sleek Apple Minimalist Control Bar (or Clear Fein Checkpoint Pause Banner when locked) */}
        {props.controlsLocked ? (
          <div
            role="status"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '10px 14px',
              background: '#eff6ff',
              borderTop: '1px solid #bfdbfe',
              color: '#0b3b66',
              fontSize: '0.81rem',
              fontWeight: 600,
            }}
          >
            <span>
              ⏸ Điểm dừng đối thoại cùng Fein ({stamp(now)} / {stamp(effectiveDuration)}) — Trả lời câu hỏi của Fein ở khung đối thoại để mở tiếp bảng kế tiếp!
            </span>
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '8px 14px',
              background: 'rgba(255,255,255,0.92)',
              borderTop: '1px solid rgba(0,0,0,0.07)',
              fontSize: '0.8rem',
            }}
          >
            <button
              type="button"
              aria-label={playing ? 'Tạm dừng' : 'Phát bài giảng'}
              onClick={togglePlay}
              style={{
                width: 32,
                height: 32,
                borderRadius: '50%',
                border: 0,
                background: '#0071e3',
                color: '#ffffff',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {playing ? <Pause size={15} /> : <Play size={15} fill="currentColor" />}
            </button>

            <span style={{ fontVariantNumeric: 'tabular-nums', color: '#1d1d1f', fontWeight: 500, whiteSpace: 'nowrap', fontSize: props.compact ? '0.73rem' : '0.8rem' }}>
              {stamp(now)} / {stamp(effectiveDuration)}
            </span>

            <input
              type="range"
              aria-label="Thanh thời gian bài giảng"
              min={0}
              max={effectiveDuration}
              step={0.1}
              value={Math.min(now, effectiveDuration)}
              onChange={(e) => seekInternal(Number(e.currentTarget.value))}
              style={{ flex: 1, minWidth: 0, width: '100%', accentColor: '#0071e3', cursor: 'pointer' }}
            />

            {!props.compact && (
              <button
                type="button"
                onClick={() => setSpeedIdx((i) => (i + 1) % SPEEDS.length)}
                title="Tốc độ giảng"
                style={{
                  border: '1px solid rgba(0,0,0,0.1)',
                  background: '#ffffff',
                  borderRadius: 999,
                  padding: '3px 9px',
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  color: '#1d1d1f',
                  flexShrink: 0,
                }}
              >
                {SPEEDS[speedIdx]}×
              </button>
            )}

            <button
              type="button"
              aria-label="Bật tắt phụ đề"
              aria-pressed={showCaptions}
              onClick={() => setShowCaptions((c) => !c)}
              style={{
                border: '1px solid rgba(0,0,0,0.1)',
                background: showCaptions ? 'rgba(0,113,227,0.1)' : '#ffffff',
                color: showCaptions ? '#0071e3' : '#6e6e73',
                borderRadius: 8,
                padding: '4px 7px',
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              <Subtitles size={15} />
            </button>

            <button
              type="button"
              aria-label="Toàn màn hình"
              onClick={() => {
                if (!document.fullscreenElement) {
                  void stageRef.current?.requestFullscreen?.().catch(() => {});
                } else {
                  void document.exitFullscreen?.().catch(() => {});
                }
              }}
              style={{
                border: '1px solid rgba(0,0,0,0.1)',
                background: '#ffffff',
                color: '#1d1d1f',
                borderRadius: 8,
                padding: '4px 7px',
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              <Maximize2 size={14} />
            </button>
          </div>
        )}
      </div>
    );
  },
);
