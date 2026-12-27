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
  isVisualFull,
  type BBox,
  type DrawOp,
} from '@/lib/whiteboard-drawings';
import type { WhiteboardBoard, WhiteboardScript } from '@/lib/types';
import {
  BOARD,
  BOTTOM,
  COLORS,
  clamp,
  ellipsePts,
  fitBoxText,
  hashSeed,
  jitterPolyline,
  measureText,
  rectPts,
  wrapLines,
} from './whiteboard-geometry';

export interface CompiledStep {
  globalIndex: number;
  boardPageIndex: number;
  start: number;
  end: number;
  narration: string;
  ops: DrawOp[];
  wipeFromPageIndex: number | null;
  focusBox: BBox | null;
}

export interface CompiledPage {
  boardIndex: number;
  title: string;
  kind: WhiteboardBoard['kind'];
  layout: WhiteboardBoard['layout'];
  startTime: number;
  steps: CompiledStep[];
}

export function formatBoardPillTitle(title: string, maxChars = 28): string {
  const clean = formatMathForWhiteboard(title)
    .replace(/^(?:(?:Ví dụ|Tóm tắt|Tổng kết|Bảng)\s*\d*\s*[:·–-]\s*|\d+[.)]\s*)/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxChars) return clean;
  return clean.slice(0, maxChars).replace(/\s+\S*$/, '') + '…';
}

export function compileWhiteboardTimeline(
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
      visual: createInitialVisualSceneState(
        expectedContainers,
        board.steps.map((s) => s.action).filter((action) => Boolean(action)),
      ),
      titled: false,
    };
  };

  const makeTitleOps = (
    title: string,
    kind: WhiteboardBoard['kind'],
    layout: WhiteboardBoard['layout'],
    stepStart: number,
  ): DrawOp[] => {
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

        const isAnnotationOnly = type === 'circle' || type === 'underline' || type === 'highlight';
        if (
          (type === 'none' || !unformattedText) &&
          !isAnnotationOnly &&
          type !== 'draw_container' &&
          type !== 'plot_axes'
        ) {
          const fallbackPhrase = String(step.narration || '')
            .replace(/^(?:Chào các bạn,?|Bây giờ,?|Tiếp theo,?|Trước hết,?|Ở đây,?|Như vậy,?)\s*/i, '')
            .split(/[.!?…;]/)[0]
            ?.trim()
            .slice(0, 68);
          if (fallbackPhrase) {
            unformattedText = fallbackPhrase;
            if (type === 'none') {
              type = st.page.layout === 'flow' ? 'node' : st.page.layout === 'code' ? 'code' : 'write';
            }
          }
        }

        const rawText =
          st.page.layout === 'code' || type === 'code'
            ? unformattedText
            : formatMathForWhiteboard(unformattedText);

        let tSeed = 1;
        const opHelper = {
          nextId: () => `op-${++opCounter}`,
          stepStart: start,
          measure: (t: string, sz: number, f: 'hand' | 'mono' | 'ui' = 'hand') => measureText(t, sz, f),
          jitter: (pts: [number, number][], amp = 1.1) =>
            jitterPolyline(pts, hashSeed(`${st.page.title}-${idx}-${tSeed++}`), amp),
        };

        if (type === 'draw_container') {
          const cKind = inferContainerKind(act, st.page.title);
          st.visual.containerKind = cKind;
          st.visual.hasContainer = true;
          const built = compileContainerOps(cKind, rawText || st.page.title, opHelper, st.visual);
          return { ops: built.ops, target: built.bbox };
        }
        if (type === 'draw_item') {
          if (isVisualFull(act, rawText, st.visual)) return { overflow: true, ops: [] };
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
            const noteW = 280;
            const fitNote = fitBoxText(rawText, noteW - 36, 112, 22, 16, 'hand', 4);
            const nh = fitNote.lines.length * fitNote.lh + 26;
            const ny = clamp(b ? b.y - 8 : 220, 196, BOTTOM - nh);
            const nx = 932;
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
                x: nx + 18,
                y: ny + 14 + fitNote.size * 0.85,
                size: fitNote.size,
                lh: fitNote.lh,
                color: COLORS.amber,
                font: 'hand',
                anchor: 'start',
                maxWidth: noteW - 24,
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
          const bw = cols === 2 ? 496 : 348;
          const stepX = cols === 2 ? 576 : 388;
          const startX = cols === 2 ? 104 : 84;
          const fitNode = fitBoxText(rawText, bw - 48, 96, 24, 17, 'hand', 3);
          const bh = Math.max(108, fitNode.lines.length * fitNode.lh + 30);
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
            maxWidth: bw - 28,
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
          const padX = isBoxed ? 20 : 0;
          const padY = isBoxed ? 12 : 0;
          const maxBoxW = 540;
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
          const boxW = Math.min(maxBoxW, textW + padX * 2 + 24);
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
            maxWidth: maxInnerW,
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
        const padX = isBoxed ? 24 : 0;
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
        const boxW = Math.min(maxBoxW, textW + padX * 2 + 24);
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
          maxWidth: maxInnerW,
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
        const full = curState.visual;
        curState = createBlankPage(board, bIdx, true, start);
        pages.push(curState.page);
        stepOps.length = 0;
        stepOps.push(...makeTitleOps(curState.page.title, curState.page.kind, curState.page.layout, start));
        curState.titled = true;
        if (step.action?.type === 'draw_item' && full.hasContainer) {
          // The drawing goes on in the same kind of container, not in one guessed from the title.
          const page = curState;
          const containers = board.steps.filter((s) => s.action?.type === 'draw_container');
          let seed = 1;
          for (const { action } of containers) {
            stepOps.push(
              ...compileContainerOps(
                full.containerKind,
                formatMathForWhiteboard(String(action.text || '')) || page.page.title,
                {
                  nextId: () => `op-${++opCounter}`,
                  stepStart: start,
                  measure: (t: string, sz: number, f: 'hand' | 'mono' | 'ui' = 'hand') => measureText(t, sz, f),
                  jitter: (pts: [number, number][], amp = 1.1) =>
                    jitterPolyline(pts, hashSeed(`${page.page.title}-${idx}-again-${seed++}`), amp),
                },
                page.visual,
              ).ops,
            );
          }
          page.visual.containerKind = full.containerKind;
          page.visual.hasContainer = containers.length > 0;
        }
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
