import {
  barValueOf,
  choosePlotScale,
  compileExpression,
  pointOf,
  tickLabel,
  type PlotScale,
} from './plot-expression';
import type {
  WhiteboardAction,
  WhiteboardContainerKind,
  WhiteboardCurveKind,
  WhiteboardObjectIcon,
} from './types';

export type BBox = { x: number; y: number; w: number; h: number };

export type DrawOp =
  | {
      id: string;
      kind: 'text';
      lines: string[];
      widths: number[];
      x: number;
      y: number;
      size: number;
      lh: number;
      color: string;
      font: 'hand' | 'mono' | 'ui';
      anchor: 'start' | 'middle' | 'end';
      maxWidth?: number;
      bbox: BBox;
      weight: number;
      stepStart: number;
    }
  | {
      id: string;
      kind: 'stroke';
      pts: [number, number][];
      color: string;
      width: number;
      dashed?: boolean;
      arrowHead?: boolean;
      weight: number;
      stepStart: number;
    }
  | {
      id: string;
      kind: 'fill';
      x: number;
      y: number;
      w: number;
      h: number;
      rx: number;
      fill: string;
      opacity: number;
      under?: boolean;
      grow?: boolean;
      weight: number;
      stepStart: number;
    }
  | {
      id: string;
      kind: 'poly';
      pts: [number, number][];
      fill: string;
      opacity: number;
      weight: number;
      stepStart: number;
    };

export interface VisualSceneState {
  hasContainer: boolean;
  containerKind: WhiteboardContainerKind;
  containerCount: number;
  expectedContainers: number;
  insideCount: number;
  leftCount: number;
  midCount: number;
  rightCount: number;
  outsideCount: number;
  hasAxes: boolean;
  curveCount: number;
  pointCount: number;
  barCount: number;
  /** What a grid step and a full bar are worth on this board. */
  scale: PlotScale;
  expectedVertices: number;
  vertices: Array<{ x: number; y: number; rx: number; ry: number; label: string }>;
}

export function createInitialVisualSceneState(
  expectedContainers = 1,
  actions: WhiteboardAction[] = [],
): VisualSceneState {
  return {
    scale: choosePlotScale(actions),
    expectedVertices: actions.filter((act) => act.type === 'graph_vertex').length,
    hasContainer: false,
    containerKind: 'basket',
    containerCount: 0,
    expectedContainers: Math.max(1, expectedContainers),
    insideCount: 0,
    leftCount: 0,
    midCount: 0,
    rightCount: 0,
    outsideCount: 0,
    hasAxes: false,
    curveCount: 0,
    pointCount: 0,
    barCount: 0,
    vertices: [],
  };
}

/**
 * True when the drawing has no free place left for this item, so it belongs on a new page.
 * The places are fixed, and a seventh apple would be drawn on top of the first.
 */
export function isVisualFull(act: WhiteboardAction, label: string, scene: VisualSceneState): boolean {
  if (act.type !== 'draw_item' || !scene.hasContainer) return false;
  if (act.zone === 'outside' || OUTSIDE_LABEL.test(label)) return scene.outsideCount >= 4;
  const paired = scene.expectedContainers >= 2 && ['set_oval', 'box'].includes(scene.containerKind);
  if (scene.containerKind === 'venn' || paired) {
    if (act.zone === 'intersection') return scene.midCount >= 2;
    if (act.zone === 'right') return scene.rightCount >= 2;
    if (act.zone === 'left') return scene.leftCount >= 2;
    return scene.leftCount + scene.midCount + scene.rightCount >= (paired ? 4 : 6);
  }
  return scene.insideCount >= 6;
}

const OUTSIDE_LABEL = /∉|không thuộc|bên ngoài|ngoài giỏ|ngoài tập/i;

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

function circlePoly(cx: number, cy: number, rx: number, ry = rx, steps = 28, close = true): [number, number][] {
  const pts: [number, number][] = [];
  const limit = close ? steps : steps - 1;
  for (let i = 0; i <= limit; i++) {
    const a = (Math.PI * 2 * i) / steps;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return pts;
}

function arcPoly(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, steps = 20): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return pts;
}

export function inferContainerKind(act: WhiteboardAction, boardTitle: string): WhiteboardContainerKind {
  if (act.containerKind && ['basket', 'cart', 'set_oval', 'venn', 'box'].includes(act.containerKind)) {
    return act.containerKind;
  }
  const probe = `${act.text || ''} ${boardTitle || ''}`.toLowerCase();
  if (/cart|xe đẩy|giỏ hàng|siêu thị/.test(probe)) return 'cart';
  if (/giỏ|rổ|túi|basket|hoa quả|trái cây/.test(probe)) return 'basket';
  // "Tập hợp A" is one set. Only "A hợp B" and "A giao B" show two.
  if (/venn|\||∪|∩|(?<!tập\s)(?<!tổng\s)(?<!phù\s)(?<!trường\s)(?<!kết\s)(?<!phối\s)(?<!tổ\s)(?<![\p{L}])hợp(?![\p{L}])|(?<![\p{L}])giao(?![\p{L}])/u.test(probe)) return 'venn';
  if (/hộp|ngăn|mảng|ô nhớ|array|box/.test(probe)) return 'box';
  if (/tập|set/.test(probe)) return 'set_oval';
  return 'basket';
}

const FALLBACK_ICONS: WhiteboardObjectIcon[] = [
  'apple',
  'orange',
  'banana',
  'grape',
  'strawberry',
  'book',
  'star',
  'cube',
  'coin',
  'ball',
];

export function inferObjectIcon(act: WhiteboardAction, index: number): WhiteboardObjectIcon {
  if (act.icon && FALLBACK_ICONS.concat(['watermelon', 'person', 'laptop', 'card', 'flask', 'gem']).includes(act.icon)) {
    return act.icon;
  }
  const t = (act.text || '').toLowerCase();
  if (/táo|apple/.test(t)) return 'apple';
  if (/cam|quýt|bưởi|chanh|orange/.test(t)) return 'orange';
  if (/chuối|banana/.test(t)) return 'banana';
  if (/nho|grape/.test(t)) return 'grape';
  if (/dâu|berry|đào/.test(t)) return 'strawberry';
  if (/dưa|melon/.test(t)) return 'watermelon';
  if (/sách|vở|giáo trình|tài liệu|book/.test(t)) return 'book';
  if (/bóng|bi|cầu|ball/.test(t)) return 'ball';
  if (/sao|star/.test(t)) return 'star';
  if (/xu|tiền|đồng|coin/.test(t)) return 'coin';
  if (/khối|hộp|quà|cube|block/.test(t)) return 'cube';
  if (/người|sinh viên|bạn|học sinh|person|user/.test(t)) return 'person';
  if (/máy tính|laptop|server|thiết bị|phone/.test(t)) return 'laptop';
  if (/bình|dung dịch|hoá|flask/.test(t)) return 'flask';
  if (/ngọc|kim cương|gem/.test(t)) return 'gem';
  return FALLBACK_ICONS[index % FALLBACK_ICONS.length];
}

export interface OpHelper {
  nextId: () => string;
  stepStart: number;
  measure: (text: string, size: number, font?: 'hand' | 'mono' | 'ui') => number;
  jitter: (pts: [number, number][], amp?: number) => [number, number][];
}

function splitWrapTokens(raw: string): string[] {
  const spaced = String(raw || '')
    .replace(/([⇒⇔→↦=+|/])/g, ' $1 ')
    .replace(/\s+/g, ' ')
    .trim();
  return spaced ? spaced.split(' ') : [];
}

function wrapVisualAtSize(
  h: OpHelper,
  text: string,
  maxW: number,
  size: number,
  font: 'hand' | 'mono' | 'ui',
  maxLines: number,
): { lines: string[]; truncated: boolean } {
  const tokens = splitWrapTokens(text);
  if (!tokens.length) return { lines: [''], truncated: false };
  const lines: string[] = [];
  let cur = '';

  const pushHardChunked = (word: string) => {
    let chunk = '';
    for (const ch of word) {
      const cand = chunk + ch;
      if (h.measure(cand, size, font) <= maxW || !chunk) {
        chunk = cand;
      } else {
        lines.push(chunk);
        chunk = ch;
      }
    }
    cur = chunk;
  };

  for (const tok of tokens) {
    const cand = cur ? `${cur} ${tok}` : tok;
    if (h.measure(cand, size, font) <= maxW) {
      cur = cand;
    } else if (!cur) {
      pushHardChunked(tok);
    } else {
      lines.push(cur);
      if (h.measure(tok, size, font) <= maxW) {
        cur = tok;
      } else {
        pushHardChunked(tok);
      }
    }
  }
  if (cur) lines.push(cur);

  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 2 && h.measure(last + '…', size, font) > maxW) {
      last = last.slice(0, -1).trimEnd();
    }
    kept[maxLines - 1] = last + '…';
    return { lines: kept, truncated: true };
  }
  return { lines, truncated: false };
}

export function fitVisualText(
  h: OpHelper,
  text: string,
  maxW: number,
  maxH: number,
  startSize: number,
  minSize: number,
  font: 'hand' | 'mono' | 'ui' = 'hand',
  maxLines = 2,
): { lines: string[]; widths: number[]; size: number; lh: number; maxW: number } {
  let chosenSize = minSize;
  let chosenLines = [''];
  for (let sz = startSize; sz >= minSize; sz -= 2) {
    const lh = Math.round(sz * 1.24);
    const wrapped = wrapVisualAtSize(h, text, maxW, sz, font, maxLines);
    const totalH = wrapped.lines.length * lh;
    const maxMeasured = Math.max(...wrapped.lines.map((l) => h.measure(l, sz, font)), 0);
    chosenSize = sz;
    chosenLines = wrapped.lines;
    if (!wrapped.truncated && totalH <= maxH && maxMeasured <= maxW) {
      break;
    }
  }
  const lh = Math.round(chosenSize * 1.24);
  const widths = chosenLines.map((l) => h.measure(l, chosenSize, font));
  return { lines: chosenLines, widths, size: chosenSize, lh, maxW };
}

/**
 * Draw a Set/Metaphor Container on the left half of the whiteboard (`x: 84..632, y: 206..576`):
 * - `cart` (wheeled shopping cart with wire mesh!)
 * - `basket` (woven wicker fruit basket with arched handle!)
 * - `venn` (intersecting sets A and B!)
 * - `set_oval` (Euler set boundary — automatically draws side-by-side Domain → Codomain when 2 containers are on one board!)
 * - `box` (compartmentalized box!)
 */
export function compileContainerOps(
  kind: WhiteboardContainerKind,
  rawLabel: string,
  h: OpHelper,
  scene?: VisualSceneState,
): { ops: DrawOp[]; bbox: BBox } {
  const ops: DrawOp[] = [];
  const cIdx = scene ? scene.containerCount++ : 0;
  const dualMapping = Boolean(scene && scene.expectedContainers >= 2 && (kind === 'set_oval' || kind === 'box'));
  const label = rawLabel.trim() || (kind === 'cart' ? 'Giỏ hàng A' : kind === 'basket' ? 'Giỏ đồ A' : 'Tập hợp A');

  if (dualMapping) {
    const isRight = cIdx % 2 === 1;
    const cx = isRight ? 488 : 204;
    const cy = 392;
    const rx = 104;
    const ry = 132;
    const strokeCol = isRight ? '#0f766e' : '#0071e3';
    const fillCol = isRight ? '#ecfdf5' : '#eff6ff';
    const oval = circlePoly(cx, cy, rx, ry, 38);
    ops.push(
      { id: h.nextId(), kind: 'poly', pts: oval, fill: fillCol, opacity: 0.82, weight: 2, stepStart: h.stepStart },
      { id: h.nextId(), kind: 'stroke', pts: h.jitter(oval, 1.1), color: strokeCol, width: 3.2, weight: 7, stepStart: h.stepStart },
    );
    const fit = fitVisualText(h, label, 196, 54, 24, 17, 'hand', 2);
    const maxLw = Math.max(...fit.widths, 36);
    ops.push({
      id: h.nextId(),
      kind: 'text',
      lines: fit.lines,
      widths: fit.widths,
      x: cx,
      y: 234 - (fit.lines.length > 1 ? 14 : 0),
      size: fit.size,
      lh: fit.lh,
      color: strokeCol,
      font: 'hand',
      anchor: 'middle',
      maxWidth: 196,
      bbox: { x: cx - maxLw / 2, y: 204, w: maxLw, h: fit.lines.length * fit.lh },
      weight: 4,
      stepStart: h.stepStart,
    });
    if (isRight) {
      // Draw curved mapping arrow `f` from Domain (left oval) -> Codomain (right oval)
      ops.push(
        {
          id: h.nextId(),
          kind: 'stroke',
          pts: h.jitter([
            [316, 356],
            [346, 338],
            [376, 356],
          ], 0.6),
          color: '#1d4ed8',
          width: 3,
          arrowHead: true,
          weight: 5,
          stepStart: h.stepStart,
        },
        {
          id: h.nextId(),
          kind: 'text',
          lines: ['f'],
          widths: [16],
          x: 346,
          y: 328,
          size: 24,
          lh: 26,
          color: '#1d4ed8',
          font: 'hand',
          anchor: 'middle',
          maxWidth: 40,
          bbox: { x: 332, y: 306, w: 28, h: 26 },
          weight: 2,
          stepStart: h.stepStart,
        },
      );
    }
    return { ops, bbox: { x: cx - rx, y: 204, w: rx * 2, h: 324 } };
  }

  if (kind === 'cart') {
    // Shopping Cart: push handle + trapezoid wire basket + mesh wires + lower frame + 2 wheels
    const basketPoly: [number, number][] = [
      [150, 290],
      [536, 290],
      [488, 458],
      [194, 458],
      [150, 290],
    ];
    ops.push({
      id: h.nextId(),
      kind: 'poly',
      pts: basketPoly,
      fill: '#eff6ff',
      opacity: 0.65,
      weight: 2,
      stepStart: h.stepStart,
    });
    // Handlebar on left
    ops.push({
      id: h.nextId(),
      kind: 'stroke',
      pts: h.jitter([
        [98, 246],
        [134, 246],
        [194, 458],
        [208, 496],
        [496, 496],
      ]),
      color: '#1e3a8a',
      width: 4,
      weight: 7,
      stepStart: h.stepStart,
    });
    // Grip cap
    ops.push({
      id: h.nextId(),
      kind: 'stroke',
      pts: [
        [90, 246],
        [114, 246],
      ],
      color: '#e11d48',
      width: 7,
      weight: 2,
      stepStart: h.stepStart,
    });
    // Basket outline
    ops.push({
      id: h.nextId(),
      kind: 'stroke',
      pts: h.jitter(basketPoly),
      color: '#0b3b66',
      width: 3.4,
      weight: 8,
      stepStart: h.stepStart,
    });
    // Subtle wire mesh lines
    for (const wy of [346, 402]) {
      const t = (wy - 290) / (458 - 290);
      const lx = 150 + (194 - 150) * t;
      const rx = 536 + (488 - 536) * t;
      ops.push({
        id: h.nextId(),
        kind: 'stroke',
        pts: h.jitter([
          [lx + 4, wy],
          [rx - 4, wy],
        ], 0.8),
        color: '#93c5fd',
        width: 1.8,
        weight: 2,
        stepStart: h.stepStart,
      });
    }
    for (const frac of [0.25, 0.5, 0.75]) {
      const tx = 150 + (536 - 150) * frac;
      const bx = 194 + (488 - 194) * frac;
      ops.push({
        id: h.nextId(),
        kind: 'stroke',
        pts: h.jitter([
          [tx, 292],
          [bx, 456],
        ], 0.8),
        color: '#93c5fd',
        width: 1.8,
        weight: 2,
        stepStart: h.stepStart,
      });
    }
    // Two wheels
    for (const wx of [232, 462]) {
      ops.push(
        {
          id: h.nextId(),
          kind: 'poly',
          pts: circlePoly(wx, 520, 22),
          fill: '#dbeafe',
          opacity: 1,
          weight: 1,
          stepStart: h.stepStart,
        },
        {
          id: h.nextId(),
          kind: 'stroke',
          pts: circlePoly(wx, 520, 22),
          color: '#0b3b66',
          width: 3.4,
          weight: 3,
          stepStart: h.stepStart,
        },
        {
          id: h.nextId(),
          kind: 'poly',
          pts: circlePoly(wx, 520, 6),
          fill: '#0b3b66',
          opacity: 1,
          weight: 1,
          stepStart: h.stepStart,
        },
      );
    }
    const fit = fitVisualText(h, label, 420, 36, 25, 18, 'hand', 1);
    const lw = fit.widths[0] || 40;
    ops.push({
      id: h.nextId(),
      kind: 'text',
      lines: fit.lines,
      widths: fit.widths,
      x: 342,
      y: 572,
      size: fit.size,
      lh: fit.lh,
      color: '#0b3b66',
      font: 'hand',
      anchor: 'middle',
      maxWidth: 420,
      bbox: { x: 342 - lw / 2, y: 544, w: lw, h: 34 },
      weight: 5,
      stepStart: h.stepStart,
    });
    return { ops, bbox: { x: 96, y: 240, w: 450, h: 336 } };
  }

  if (kind === 'basket') {
    // Woven Wicker Basket: arched braided handle + curved rim + warm woven body
    const bodyPoly: [number, number][] = [
      [136, 336],
      [534, 336],
      [486, 510],
      [184, 510],
      [136, 336],
    ];
    ops.push({
      id: h.nextId(),
      kind: 'poly',
      pts: bodyPoly,
      fill: '#fef3c7',
      opacity: 0.78,
      weight: 2,
      stepStart: h.stepStart,
    });
    // Arched handle above basket so fruits sit visibly inside & peeking over rim
    ops.push({
      id: h.nextId(),
      kind: 'stroke',
      pts: arcPoly(335, 336, 172, 126, Math.PI, Math.PI * 2, 26),
      color: '#92400e',
      width: 4.5,
      weight: 6,
      stepStart: h.stepStart,
    });
    ops.push({
      id: h.nextId(),
      kind: 'stroke',
      pts: arcPoly(335, 336, 162, 116, Math.PI, Math.PI * 2, 24),
      color: '#d97706',
      width: 2.2,
      weight: 3,
      stepStart: h.stepStart,
    });
    // Wicker weave cross-lines on lower basket half
    for (const wy of [392, 448]) {
      const t = (wy - 336) / (510 - 336);
      const lx = 136 + (184 - 136) * t;
      const rx = 534 + (486 - 534) * t;
      ops.push({
        id: h.nextId(),
        kind: 'stroke',
        pts: h.jitter([
          [lx + 6, wy],
          [rx - 6, wy],
        ], 1),
        color: '#d97706',
        width: 2,
        weight: 2,
        stepStart: h.stepStart,
      });
    }
    for (const frac of [0.2, 0.4, 0.6, 0.8]) {
      const tx = 136 + (534 - 136) * frac;
      const bx = 184 + (486 - 184) * frac;
      ops.push({
        id: h.nextId(),
        kind: 'stroke',
        pts: h.jitter([
          [tx, 342],
          [bx, 508],
        ], 0.9),
        color: '#f59e0b',
        width: 1.8,
        weight: 2,
        stepStart: h.stepStart,
      });
    }
    // Rim & body outline
    ops.push(
      {
        id: h.nextId(),
        kind: 'fill',
        x: 124,
        y: 324,
        w: 422,
        h: 18,
        rx: 9,
        fill: '#fde68a',
        opacity: 1,
        weight: 2,
        stepStart: h.stepStart,
      },
      {
        id: h.nextId(),
        kind: 'stroke',
        pts: h.jitter(bodyPoly),
        color: '#92400e',
        width: 3.4,
        weight: 6,
        stepStart: h.stepStart,
      },
    );
    const fit = fitVisualText(h, label, 420, 36, 25, 18, 'hand', 1);
    const lw = fit.widths[0] || 40;
    ops.push({
      id: h.nextId(),
      kind: 'text',
      lines: fit.lines,
      widths: fit.widths,
      x: 335,
      y: 556,
      size: fit.size,
      lh: fit.lh,
      color: '#92400e',
      font: 'hand',
      anchor: 'middle',
      maxWidth: 420,
      bbox: { x: 335 - lw / 2, y: 528, w: lw, h: 34 },
      weight: 5,
      stepStart: h.stepStart,
    });
    return { ops, bbox: { x: 124, y: 210, w: 422, h: 352 } };
  }

  if (kind === 'venn') {
    const parts = label.split(/\||vs|và|,/).map((s) => s.trim()).filter(Boolean);
    const labelA = parts[0] || 'Tập A';
    const labelB = parts[1] || 'Tập B';
    const ovalA = circlePoly(258, 386, 152, 132, 38);
    const ovalB = circlePoly(432, 386, 152, 132, 38);
    ops.push(
      {
        id: h.nextId(),
        kind: 'poly',
        pts: ovalA,
        fill: '#60a5fa',
        opacity: 0.18,
        weight: 2,
        stepStart: h.stepStart,
      },
      {
        id: h.nextId(),
        kind: 'poly',
        pts: ovalB,
        fill: '#34d399',
        opacity: 0.18,
        weight: 2,
        stepStart: h.stepStart,
      },
      {
        id: h.nextId(),
        kind: 'stroke',
        pts: h.jitter(ovalA, 1.2),
        color: '#1d4ed8',
        width: 3.2,
        weight: 7,
        stepStart: h.stepStart,
      },
      {
        id: h.nextId(),
        kind: 'stroke',
        pts: h.jitter(ovalB, 1.2),
        color: '#0f766e',
        width: 3.2,
        weight: 7,
        stepStart: h.stepStart,
      },
    );
    const fitA = fitVisualText(h, labelA, 210, 34, 24, 17, 'hand', 1);
    const fitB = fitVisualText(h, labelB, 210, 34, 24, 17, 'hand', 1);
    const wA = fitA.widths[0] || 40;
    const wB = fitB.widths[0] || 40;
    ops.push(
      {
        id: h.nextId(),
        kind: 'text',
        lines: fitA.lines,
        widths: fitA.widths,
        x: 204,
        y: 238,
        size: fitA.size,
        lh: fitA.lh,
        color: '#1d4ed8',
        font: 'hand',
        anchor: 'middle',
        maxWidth: 210,
        bbox: { x: 204 - wA / 2, y: 212, w: wA, h: 32 },
        weight: 4,
        stepStart: h.stepStart,
      },
      {
        id: h.nextId(),
        kind: 'text',
        lines: fitB.lines,
        widths: fitB.widths,
        x: 486,
        y: 238,
        size: fitB.size,
        lh: fitB.lh,
        color: '#0f766e',
        font: 'hand',
        anchor: 'middle',
        maxWidth: 210,
        bbox: { x: 486 - wB / 2, y: 212, w: wB, h: 32 },
        weight: 4,
        stepStart: h.stepStart,
      },
    );
    return { ops, bbox: { x: 102, y: 212, w: 488, h: 314 } };
  }

  if (kind === 'box') {
    ops.push(
      {
        id: h.nextId(),
        kind: 'fill',
        x: 112,
        y: 266,
        w: 464,
        h: 244,
        rx: 18,
        fill: '#f1f5f9',
        opacity: 0.9,
        weight: 2,
        stepStart: h.stepStart,
      },
      {
        id: h.nextId(),
        kind: 'stroke',
        pts: h.jitter([
          [112, 266],
          [576, 266],
          [576, 510],
          [112, 510],
          [112, 266],
        ]),
        color: '#0b3b66',
        width: 3.2,
        weight: 7,
        stepStart: h.stepStart,
      },
    );
    const fit = fitVisualText(h, label, 440, 36, 25, 18, 'hand', 1);
    const lw = fit.widths[0] || 40;
    ops.push({
      id: h.nextId(),
      kind: 'text',
      lines: fit.lines,
      widths: fit.widths,
      x: 344,
      y: 248,
      size: fit.size,
      lh: fit.lh,
      color: '#0b3b66',
      font: 'hand',
      anchor: 'middle',
      maxWidth: 440,
      bbox: { x: 344 - lw / 2, y: 220, w: lw, h: 34 },
      weight: 4,
      stepStart: h.stepStart,
    });
    return { ops, bbox: { x: 112, y: 220, w: 464, h: 294 } };
  }

  // Default `set_oval`: Euler Set Oval
  const oval = circlePoly(336, 388, 220, 144, 42);
  ops.push(
    {
      id: h.nextId(),
      kind: 'poly',
      pts: oval,
      fill: '#eff6ff',
      opacity: 0.72,
      weight: 2,
      stepStart: h.stepStart,
    },
    {
      id: h.nextId(),
      kind: 'stroke',
      pts: h.jitter(oval, 1.3),
      color: '#0071e3',
      width: 3.4,
      weight: 8,
      stepStart: h.stepStart,
    },
  );
  const fitOval = fitVisualText(h, label, 420, 36, 26, 18, 'hand', 1);
  const lw = fitOval.widths[0] || 40;
  ops.push({
    id: h.nextId(),
    kind: 'text',
    lines: fitOval.lines,
    widths: fitOval.widths,
    x: 336,
    y: 226,
    size: fitOval.size,
    lh: fitOval.lh,
    color: '#0071e3',
    font: 'hand',
    anchor: 'middle',
    maxWidth: 420,
    bbox: { x: 336 - lw / 2, y: 198, w: lw, h: 34 },
    weight: 4,
    stepStart: h.stepStart,
  });
  return { ops, bbox: { x: 112, y: 198, w: 448, h: 340 } };
}

/** Draw a concrete recognizable vector icon (apple, orange, banana, grape, book, cube, etc.) centered at (cx, cy)! */
function drawVectorIconAt(
  icon: WhiteboardObjectIcon,
  cx: number,
  cy: number,
  r: number,
  h: OpHelper,
): DrawOp[] {
  const ops: DrawOp[] = [];
  switch (icon) {
    case 'apple': {
      const appleBody: [number, number][] = [];
      for (let i = 0; i <= 28; i++) {
        const a = (Math.PI * 2 * i) / 28;
        const indent = Math.sin(a) < -0.55 ? 0.78 : 1;
        appleBody.push([cx + Math.cos(a) * r * 0.92, cy + 4 + Math.sin(a) * r * 0.88 * indent]);
      }
      ops.push(
        { id: h.nextId(), kind: 'poly', pts: appleBody, fill: '#fca5a5', opacity: 0.88, weight: 2, stepStart: h.stepStart },
        { id: h.nextId(), kind: 'stroke', pts: h.jitter(appleBody, 0.7), color: '#dc2626', width: 2.8, weight: 5, stepStart: h.stepStart },
        {
          id: h.nextId(),
          kind: 'stroke',
          pts: [
            [cx, cy - r * 0.58],
            [cx + 3, cy - r * 1.05],
          ],
          color: '#78350f',
          width: 3,
          weight: 2,
          stepStart: h.stepStart,
        },
        {
          id: h.nextId(),
          kind: 'poly',
          pts: [
            [cx + 2, cy - r * 0.84],
            [cx + r * 0.56, cy - r * 1.05],
            [cx + r * 0.34, cy - r * 0.62],
          ],
          fill: '#22c55e',
          opacity: 0.95,
          weight: 2,
          stepStart: h.stepStart,
        },
      );
      break;
    }
    case 'orange': {
      const c = circlePoly(cx, cy + 3, r * 0.9);
      ops.push(
        { id: h.nextId(), kind: 'poly', pts: c, fill: '#fdba74', opacity: 0.92, weight: 2, stepStart: h.stepStart },
        { id: h.nextId(), kind: 'stroke', pts: h.jitter(c, 0.7), color: '#ea580c', width: 2.8, weight: 5, stepStart: h.stepStart },
        {
          id: h.nextId(),
          kind: 'stroke',
          pts: [
            [cx - 5, cy - r * 0.78],
            [cx, cy - r * 0.94],
            [cx + 5, cy - r * 0.78],
          ],
          color: '#15803d',
          width: 2.8,
          weight: 2,
          stepStart: h.stepStart,
        },
      );
      break;
    }
    case 'banana': {
      const outer = arcPoly(cx - 4, cy - 10, r * 1.08, r * 0.98, 0.25, 2.55, 16);
      const inner = arcPoly(cx - 2, cy - 16, r * 0.78, r * 0.64, 2.5, 0.3, 14);
      const bananaPoly = [...outer, ...inner, outer[0]];
      ops.push(
        { id: h.nextId(), kind: 'poly', pts: bananaPoly, fill: '#fde047', opacity: 0.94, weight: 2, stepStart: h.stepStart },
        { id: h.nextId(), kind: 'stroke', pts: h.jitter(bananaPoly, 0.6), color: '#ca8a04', width: 2.7, weight: 5, stepStart: h.stepStart },
      );
      break;
    }
    case 'grape': {
      const offsets: [number, number][] = [
        [-10, -4],
        [0, -4],
        [10, -4],
        [-5, 6],
        [5, 6],
        [0, 15],
      ];
      for (const [dx, dy] of offsets) {
        const g = circlePoly(cx + dx, cy + dy, r * 0.34, r * 0.34, 14);
        ops.push(
          { id: h.nextId(), kind: 'poly', pts: g, fill: '#c4b5fd', opacity: 0.92, weight: 1, stepStart: h.stepStart },
          { id: h.nextId(), kind: 'stroke', pts: g, color: '#6d28d9', width: 2, weight: 2, stepStart: h.stepStart },
        );
      }
      ops.push({
        id: h.nextId(),
        kind: 'stroke',
        pts: [
          [cx, cy - 14],
          [cx + 3, cy - 24],
        ],
        color: '#15803d',
        width: 2.8,
        weight: 1,
        stepStart: h.stepStart,
      });
      break;
    }
    case 'strawberry': {
      const berry: [number, number][] = [
        [cx - r * 0.75, cy - r * 0.32],
        [cx + r * 0.75, cy - r * 0.32],
        [cx, cy + r * 0.96],
        [cx - r * 0.75, cy - r * 0.32],
      ];
      ops.push(
        { id: h.nextId(), kind: 'poly', pts: berry, fill: '#fda4af', opacity: 0.92, weight: 2, stepStart: h.stepStart },
        { id: h.nextId(), kind: 'stroke', pts: h.jitter(berry, 0.7), color: '#e11d48', width: 2.6, weight: 4, stepStart: h.stepStart },
        {
          id: h.nextId(),
          kind: 'stroke',
          pts: [
            [cx - r * 0.55, cy - r * 0.42],
            [cx, cy - r * 0.65],
            [cx + r * 0.55, cy - r * 0.42],
          ],
          color: '#15803d',
          width: 3,
          weight: 2,
          stepStart: h.stepStart,
        },
      );
      break;
    }
    case 'watermelon': {
      const rind = arcPoly(cx, cy - 4, r * 0.95, r * 0.9, 0.1, Math.PI - 0.1, 18);
      const slice: [number, number][] = [...rind, rind[0]];
      ops.push(
        { id: h.nextId(), kind: 'poly', pts: slice, fill: '#fb7185', opacity: 0.9, weight: 2, stepStart: h.stepStart },
        { id: h.nextId(), kind: 'stroke', pts: rind, color: '#15803d', width: 4.2, weight: 4, stepStart: h.stepStart },
        {
          id: h.nextId(),
          kind: 'stroke',
          pts: [rind[0], rind[rind.length - 1]],
          color: '#be123c',
          width: 2.4,
          weight: 2,
          stepStart: h.stepStart,
        },
      );
      break;
    }
    case 'book': {
      const bx = cx - r * 0.92;
      const by = cy - r * 0.68;
      const bw = r * 1.84;
      const bh = r * 1.36;
      ops.push(
        { id: h.nextId(), kind: 'fill', x: bx, y: by, w: bw, h: bh, rx: 4, fill: '#dbeafe', opacity: 0.95, weight: 2, stepStart: h.stepStart },
        {
          id: h.nextId(),
          kind: 'stroke',
          pts: h.jitter([
            [bx, by],
            [bx + bw, by],
            [bx + bw, by + bh],
            [bx, by + bh],
            [bx, by],
          ], 0.6),
          color: '#1d4ed8',
          width: 2.6,
          weight: 5,
          stepStart: h.stepStart,
        },
        {
          id: h.nextId(),
          kind: 'stroke',
          pts: [
            [cx, by + 2],
            [cx, by + bh - 2],
          ],
          color: '#1d4ed8',
          width: 2.2,
          weight: 2,
          stepStart: h.stepStart,
        },
      );
      break;
    }
    case 'star': {
      const starPts: [number, number][] = [];
      for (let i = 0; i <= 10; i++) {
        const a = -Math.PI / 2 + (Math.PI * i) / 5;
        const rad = i % 2 === 0 ? r * 0.95 : r * 0.42;
        starPts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
      }
      ops.push(
        { id: h.nextId(), kind: 'poly', pts: starPts, fill: '#fde047', opacity: 0.92, weight: 2, stepStart: h.stepStart },
        { id: h.nextId(), kind: 'stroke', pts: starPts, color: '#b45309', width: 2.6, weight: 5, stepStart: h.stepStart },
      );
      break;
    }
    case 'cube': {
      const s = r * 0.72;
      const front: [number, number][] = [
        [cx - s, cy - s * 0.4],
        [cx + s * 0.5, cy - s * 0.4],
        [cx + s * 0.5, cy + s],
        [cx - s, cy + s],
        [cx - s, cy - s * 0.4],
      ];
      const top: [number, number][] = [
        [cx - s, cy - s * 0.4],
        [cx - s * 0.4, cy - s],
        [cx + s, cy - s],
        [cx + s * 0.5, cy - s * 0.4],
      ];
      ops.push(
        { id: h.nextId(), kind: 'poly', pts: front, fill: '#bae6fd', opacity: 0.9, weight: 2, stepStart: h.stepStart },
        { id: h.nextId(), kind: 'stroke', pts: front, color: '#0369a1', width: 2.5, weight: 4, stepStart: h.stepStart },
        { id: h.nextId(), kind: 'stroke', pts: top, color: '#0369a1', width: 2.5, weight: 3, stepStart: h.stepStart },
        {
          id: h.nextId(),
          kind: 'stroke',
          pts: [
            [cx + s, cy - s],
            [cx + s, cy + s * 0.4],
            [cx + s * 0.5, cy + s],
          ],
          color: '#0369a1',
          width: 2.5,
          weight: 3,
          stepStart: h.stepStart,
        },
      );
      break;
    }
    case 'coin': {
      const outer = circlePoly(cx, cy, r * 0.86);
      const inner = circlePoly(cx, cy, r * 0.58);
      ops.push(
        { id: h.nextId(), kind: 'poly', pts: outer, fill: '#fef08a', opacity: 0.95, weight: 2, stepStart: h.stepStart },
        { id: h.nextId(), kind: 'stroke', pts: outer, color: '#b45309', width: 2.8, weight: 4, stepStart: h.stepStart },
        { id: h.nextId(), kind: 'stroke', pts: inner, color: '#d97706', width: 1.8, weight: 2, stepStart: h.stepStart },
      );
      break;
    }
    case 'person': {
      const head = circlePoly(cx, cy - r * 0.38, r * 0.36);
      const body = arcPoly(cx, cy + r * 0.78, r * 0.68, r * 0.68, Math.PI * 1.1, Math.PI * 1.9, 14);
      ops.push(
        { id: h.nextId(), kind: 'poly', pts: head, fill: '#bfdbfe', opacity: 0.92, weight: 1, stepStart: h.stepStart },
        { id: h.nextId(), kind: 'stroke', pts: head, color: '#1d4ed8', width: 2.6, weight: 3, stepStart: h.stepStart },
        { id: h.nextId(), kind: 'stroke', pts: body, color: '#1d4ed8', width: 3, weight: 3, stepStart: h.stepStart },
      );
      break;
    }
    case 'laptop': {
      const sx = cx - r * 0.78;
      const sy = cy - r * 0.62;
      ops.push(
        { id: h.nextId(), kind: 'fill', x: sx, y: sy, w: r * 1.56, h: r * 1.02, rx: 4, fill: '#e0f2fe', opacity: 0.95, weight: 2, stepStart: h.stepStart },
        {
          id: h.nextId(),
          kind: 'stroke',
          pts: [
            [sx, sy],
            [sx + r * 1.56, sy],
            [sx + r * 1.56, sy + r * 1.02],
            [sx, sy + r * 1.02],
            [sx, sy],
          ],
          color: '#0b3b66',
          width: 2.5,
          weight: 4,
          stepStart: h.stepStart,
        },
        {
          id: h.nextId(),
          kind: 'stroke',
          pts: [
            [cx - r * 1.02, sy + r * 1.12],
            [cx + r * 1.02, sy + r * 1.12],
          ],
          color: '#0b3b66',
          width: 3.6,
          weight: 2,
          stepStart: h.stepStart,
        },
      );
      break;
    }
    case 'flask': {
      const poly: [number, number][] = [
        [cx - r * 0.25, cy - r * 0.85],
        [cx - r * 0.25, cy - r * 0.3],
        [cx - r * 0.82, cy + r * 0.82],
        [cx + r * 0.82, cy + r * 0.82],
        [cx + r * 0.25, cy - r * 0.3],
        [cx + r * 0.25, cy - r * 0.85],
      ];
      ops.push(
        {
          id: h.nextId(),
          kind: 'poly',
          pts: [
            [cx - r * 0.52, cy + r * 0.25],
            [cx + r * 0.52, cy + r * 0.25],
            [cx + r * 0.78, cy + r * 0.8],
            [cx - r * 0.78, cy + r * 0.8],
          ],
          fill: '#67e8f9',
          opacity: 0.75,
          weight: 2,
          stepStart: h.stepStart,
        },
        { id: h.nextId(), kind: 'stroke', pts: poly, color: '#0f766e', width: 2.6, weight: 5, stepStart: h.stepStart },
      );
      break;
    }
    case 'gem': {
      const gemPts: [number, number][] = [
        [cx - r * 0.5, cy - r * 0.72],
        [cx + r * 0.5, cy - r * 0.72],
        [cx + r * 0.9, cy - r * 0.18],
        [cx, cy + r * 0.88],
        [cx - r * 0.9, cy - r * 0.18],
        [cx - r * 0.5, cy - r * 0.72],
      ];
      ops.push(
        { id: h.nextId(), kind: 'poly', pts: gemPts, fill: '#a5f3fc', opacity: 0.88, weight: 2, stepStart: h.stepStart },
        { id: h.nextId(), kind: 'stroke', pts: gemPts, color: '#0284c7', width: 2.6, weight: 5, stepStart: h.stepStart },
      );
      break;
    }
    default: {
      // `ball` / `card`
      const c = circlePoly(cx, cy, r * 0.86);
      ops.push(
        { id: h.nextId(), kind: 'poly', pts: c, fill: '#bbf7d0', opacity: 0.9, weight: 2, stepStart: h.stepStart },
        { id: h.nextId(), kind: 'stroke', pts: h.jitter(c, 0.7), color: '#15803d', width: 2.7, weight: 5, stepStart: h.stepStart },
        {
          id: h.nextId(),
          kind: 'stroke',
          pts: arcPoly(cx, cy, r * 0.78, r * 0.4, 0.2, Math.PI - 0.2, 12),
          color: '#15803d',
          width: 2,
          weight: 2,
          stepStart: h.stepStart,
        },
      );
      break;
    }
  }
  return ops;
}

export function compileObjectItemOps(
  act: WhiteboardAction,
  rawLabel: string,
  boardTitle: string,
  scene: VisualSceneState,
  h: OpHelper,
): { ops: DrawOp[]; bbox: BBox } {
  const ops: DrawOp[] = [];
  if (!scene.hasContainer) {
    scene.containerKind = inferContainerKind(act, boardTitle);
    const cont = compileContainerOps(scene.containerKind, boardTitle.slice(0, 26), h, scene);
    ops.push(...cont.ops);
    scene.hasContainer = true;
  }

  const totalIdx =
    scene.insideCount + scene.leftCount + scene.midCount + scene.rightCount + scene.outsideCount;
  const icon = inferObjectIcon(act, totalIdx);

  const isOutside =
    act.zone === 'outside' || OUTSIDE_LABEL.test(rawLabel);
  const isDualMapping =
    scene.expectedContainers >= 2 && (scene.containerKind === 'set_oval' || scene.containerKind === 'box');

  let cx = 240;
  let cy = 385;
  const r = 22;
  let itemMaxW = 104;

  if (isOutside) {
    const oIdx = scene.outsideCount++;
    const slots: [number, number][] = [
      [584, 256],
      [584, 376],
      [584, 494],
      [96, 248],
    ];
    [cx, cy] = slots[oIdx % slots.length];
    itemMaxW = 108;
  } else if (isDualMapping) {
    const toRight =
      act.zone === 'right' ||
      /(?<![\p{L}])(?:đích|codomain|ảnh)(?![\p{L}])|(?<![\p{L}])y\s*∈/iu.test(rawLabel) ||
      (act.zone !== 'left' && scene.containerCount >= 2 && totalIdx % 2 === 1);
    if (toRight) {
      const rIdx = scene.rightCount++;
      cx = 488;
      cy = 344 + (rIdx % 2) * 96;
    } else {
      const lIdx = scene.leftCount++;
      cx = 204;
      cy = 344 + (lIdx % 2) * 96;
    }
    itemMaxW = 152;
  } else if (scene.containerKind === 'venn') {
    const zone =
      act.zone === 'intersection' || /∩|giao|cả hai/i.test(rawLabel)
        ? 'intersection'
        : act.zone === 'right'
          ? 'right'
          : act.zone === 'left'
            ? 'left'
            : totalIdx % 3 === 1
              ? 'intersection'
              : totalIdx % 3 === 2
                ? 'right'
                : 'left';
    if (zone === 'intersection') {
      const mIdx = scene.midCount++;
      cx = 345;
      cy = 340 + (mIdx % 2) * 86;
      itemMaxW = 92;
    } else if (zone === 'right') {
      const rIdx = scene.rightCount++;
      cx = 472;
      cy = 340 + (rIdx % 2) * 86;
      itemMaxW = 104;
    } else {
      const lIdx = scene.leftCount++;
      cx = 212;
      cy = 340 + (lIdx % 2) * 86;
      itemMaxW = 104;
    }
  } else if (scene.containerKind === 'cart') {
    const idx = scene.insideCount++;
    const slots: [number, number][] = [
      [226, 336],
      [344, 336],
      [460, 336],
      [254, 416],
      [356, 416],
      [444, 416],
    ];
    [cx, cy] = slots[idx % slots.length];
    itemMaxW = 104;
  } else if (scene.containerKind === 'basket') {
    const idx = scene.insideCount++;
    const slots: [number, number][] = [
      [224, 374],
      [336, 370],
      [446, 374],
      [252, 456],
      [344, 458],
      [428, 456],
    ];
    [cx, cy] = slots[idx % slots.length];
    itemMaxW = 104;
  } else {
    const idx = scene.insideCount++;
    const slots: [number, number][] = [
      [226, 342],
      [338, 342],
      [448, 342],
      [246, 434],
      [342, 434],
      [436, 434],
    ];
    [cx, cy] = slots[idx % slots.length];
    itemMaxW = 106;
  }

  ops.push(...drawVectorIconAt(icon, cx, cy, r, h));

  // If outside set/basket, draw a crisp red cross badge at top-right of icon
  if (isOutside) {
    ops.push(
      {
        id: h.nextId(),
        kind: 'stroke',
        pts: [
          [cx + 16, cy - 26],
          [cx + 30, cy - 12],
        ],
        color: '#e11d48',
        width: 3,
        weight: 2,
        stepStart: h.stepStart,
      },
      {
        id: h.nextId(),
        kind: 'stroke',
        pts: [
          [cx + 30, cy - 26],
          [cx + 16, cy - 12],
        ],
        color: '#e11d48',
        width: 3,
        weight: 2,
        stepStart: h.stepStart,
      },
    );
  }

  const shortTag = rawLabel.trim();
  if (shortTag) {
    const safeMaxW = Math.min(itemMaxW, Math.max(64, (638 - cx) * 2, (cx - 52) * 2));
    const fit = fitVisualText(h, shortTag, safeMaxW, 42, 19, 14, 'hand', 2);
    const tw = Math.max(...fit.widths, 28);
    ops.push({
      id: h.nextId(),
      kind: 'text',
      lines: fit.lines,
      widths: fit.widths,
      x: cx,
      y: cy + r + 18,
      size: fit.size,
      lh: fit.lh,
      color: isOutside ? '#be123c' : '#1e293b',
      font: 'hand',
      anchor: 'middle',
      maxWidth: safeMaxW,
      bbox: { x: cx - tw / 2, y: cy - r, w: Math.max(tw, r * 2), h: r * 2 + fit.lines.length * fit.lh + 6 },
      weight: 4,
      stepStart: h.stepStart,
    });
  }

  return { ops, bbox: { x: cx - 36, y: cy - 32, w: 72, h: 78 } };
}

// ================================================================ 2D COORDINATE GRAPHING ENGINE
const PLOT = {
  left: 96,
  right: 604,
  top: 214,
  bottom: 534,
  ox: 350,
  oy: 374,
  scaleX: 50, // 1 math unit = 50px (domain ~ [-5.0, +5.0])
  scaleY: 34, // 1 math unit = 34px (range  ~ [-4.6, +4.6])
};

const CURVE_COLORS = ['#0071e3', '#e11d48', '#15803d', '#b45309', '#7c3aed'];

export function compileAxesOps(rawLabel: string, scene: VisualSceneState, h: OpHelper): { ops: DrawOp[]; bbox: BBox } {
  scene.hasAxes = true;
  const ops: DrawOp[] = [];
  const hasExplicitPair = rawLabel.includes('|');
  const parts = rawLabel.split('|').map((s) => s.trim()).filter(Boolean);
  let xLabel = 'x';
  let yLabel = 'y';
  let plotCaption = '';

  if (hasExplicitPair && parts.length >= 2) {
    xLabel = parts[0].slice(0, 10) || 'x';
    yLabel = parts[1].slice(0, 12) || 'y';
  } else {
    const clean = rawLabel.trim();
    if (clean && clean.length <= 5 && !/oxy/i.test(clean)) {
      xLabel = clean;
    } else if (clean && clean.toLowerCase() !== 'x' && clean.toLowerCase() !== 'oxy') {
      plotCaption = clean;
    }
  }

  // Subtle light grid lines + numeric tick marks
  for (let gx = -4; gx <= 4; gx++) {
    if (gx === 0) continue;
    const px = PLOT.ox + gx * PLOT.scaleX;
    if (gx % 2 === 0) {
      ops.push({
        id: h.nextId(),
        kind: 'stroke',
        pts: [
          [px, PLOT.top + 8],
          [px, PLOT.bottom - 8],
        ],
        color: '#e2e8f0',
        width: 1.3,
        weight: 1,
        stepStart: h.stepStart,
      });
    }
    ops.push({
      id: h.nextId(),
      kind: 'stroke',
      pts: [
        [px, PLOT.oy - 4],
        [px, PLOT.oy + 4],
      ],
      color: '#64748b',
      width: 1.8,
      weight: 1,
      stepStart: h.stepStart,
    });
  }
  for (let gy = -4; gy <= 4; gy++) {
    if (gy === 0) continue;
    const py = PLOT.oy - gy * PLOT.scaleY;
    if (gy % 2 === 0) {
      ops.push({
        id: h.nextId(),
        kind: 'stroke',
        pts: [
          [PLOT.left + 8, py],
          [PLOT.right - 8, py],
        ],
        color: '#e2e8f0',
        width: 1.3,
        weight: 1,
        stepStart: h.stepStart,
      });
    }
    ops.push({
      id: h.nextId(),
      kind: 'stroke',
      pts: [
        [PLOT.ox - 4, py],
        [PLOT.ox + 4, py],
      ],
      color: '#64748b',
      width: 1.8,
      weight: 1,
      stepStart: h.stepStart,
    });
  }

  // Numbers on the ticks, or the reader cannot tell what a curve or a point is worth.
  const { unitX, unitY } = scene.scale;
  const tickText = (value: number, x: number, y: number, anchor: 'middle' | 'end') => {
    const text = tickLabel(value);
    const w = h.measure(text, 15, 'hand');
    ops.push({
      id: h.nextId(),
      kind: 'text',
      lines: [text],
      widths: [w],
      x,
      y,
      size: 15,
      lh: 18,
      color: '#64748b',
      font: 'hand',
      anchor,
      maxWidth: 64,
      bbox: { x: anchor === 'end' ? x - w : x - w / 2, y: y - 13, w, h: 18 },
      weight: 1,
      stepStart: h.stepStart,
    });
  };
  for (const tick of [-4, -2, 2, 4]) {
    tickText(tick * unitX, PLOT.ox + tick * PLOT.scaleX, PLOT.oy + 19, 'middle');
    tickText(tick * unitY, PLOT.ox - 9, PLOT.oy - tick * PLOT.scaleY + 5, 'end');
  }

  // X-axis and Y-axis with arrowheads
  ops.push(
    {
      id: h.nextId(),
      kind: 'stroke',
      pts: h.jitter([
        [PLOT.left, PLOT.oy],
        [PLOT.right, PLOT.oy],
      ], 0.7),
      color: '#334155',
      width: 2.8,
      arrowHead: true,
      weight: 6,
      stepStart: h.stepStart,
    },
    {
      id: h.nextId(),
      kind: 'stroke',
      pts: h.jitter([
        [PLOT.ox, PLOT.bottom],
        [PLOT.ox, PLOT.top],
      ], 0.7),
      color: '#334155',
      width: 2.8,
      arrowHead: true,
      weight: 6,
      stepStart: h.stepStart,
    },
  );

  // Origin O + right-aligned X label (NEVER crosses PLOT.right!) + top Y label
  const wx = Math.min(92, h.measure(xLabel, 21, 'hand'));
  const wy = Math.min(110, h.measure(yLabel, 21, 'hand'));
  ops.push(
    {
      id: h.nextId(),
      kind: 'text',
      lines: ['O'],
      widths: [16],
      x: PLOT.ox - 18,
      y: PLOT.oy + 22,
      size: 20,
      lh: 24,
      color: '#475569',
      font: 'hand',
      anchor: 'start',
      maxWidth: 24,
      bbox: { x: PLOT.ox - 20, y: PLOT.oy + 4, w: 20, h: 24 },
      weight: 1,
      stepStart: h.stepStart,
    },
    {
      id: h.nextId(),
      kind: 'text',
      lines: [xLabel],
      widths: [wx],
      x: PLOT.right - 8,
      y: PLOT.oy - 12,
      size: 21,
      lh: 25,
      color: '#0f172a',
      font: 'hand',
      anchor: 'end',
      maxWidth: 92,
      bbox: { x: PLOT.right - wx - 8, y: PLOT.oy - 32, w: wx, h: 25 },
      weight: 2,
      stepStart: h.stepStart,
    },
    {
      id: h.nextId(),
      kind: 'text',
      lines: [yLabel],
      widths: [wy],
      x: PLOT.ox + 12,
      y: PLOT.top + 18,
      size: 21,
      lh: 25,
      color: '#0f172a',
      font: 'hand',
      anchor: 'start',
      maxWidth: 110,
      bbox: { x: PLOT.ox + 12, y: PLOT.top - 2, w: wy, h: 25 },
      weight: 2,
      stepStart: h.stepStart,
    },
  );

  if (plotCaption) {
    const fitCap = fitVisualText(h, plotCaption, 460, 28, 19, 15, 'hand', 1);
    const cw = fitCap.widths[0] || 60;
    ops.push({
      id: h.nextId(),
      kind: 'text',
      lines: fitCap.lines,
      widths: fitCap.widths,
      x: PLOT.ox,
      y: PLOT.bottom + 32,
      size: fitCap.size,
      lh: fitCap.lh,
      color: '#475569',
      font: 'hand',
      anchor: 'middle',
      maxWidth: 460,
      bbox: { x: PLOT.ox - cw / 2, y: PLOT.bottom + 12, w: cw, h: 26 },
      weight: 3,
      stepStart: h.stepStart,
    });
  }

  return { ops, bbox: { x: PLOT.left, y: PLOT.top, w: PLOT.right - PLOT.left, h: PLOT.bottom - PLOT.top } };
}

function inferCurveEval(act: WhiteboardAction, text: string, curveIdx: number): (x: number) => number {
  const t = text.toLowerCase();
  const kind: WhiteboardCurveKind | undefined =
    act.curve ||
    (/sin/.test(t)
      ? 'sine'
      : /cos/.test(t)
        ? 'cosine'
        : /gauss|chuẩn|phân phối|bell/.test(t)
          ? 'bell'
          : /1\/x|phân thức|nghịch đảo|hyperbol/.test(t)
            ? 'hyperbola'
            : /log|ln/.test(t)
              ? 'log'
              : /e\^|2\^|mũ|exp/.test(t)
                ? 'exp'
                : /√|sqrt|căn/.test(t)
                  ? 'sqrt'
                  : /\^3|³|bậc ba/.test(t)
                    ? 'cubic'
                    : /\^2|²|parabol|bậc hai/.test(t)
                      ? 'quadratic'
                      : undefined);

  switch (kind) {
    case 'quadratic':
      return /-\s*x/.test(t) ? (x) => -0.55 * x * x + 2.4 : (x) => 0.55 * x * x - 1.8;
    case 'cubic':
      return (x) => 0.22 * x * x * x - 0.5 * x;
    case 'sine':
      return (x) => 2.2 * Math.sin(x * 1.15);
    case 'cosine':
      return (x) => 2.2 * Math.cos(x * 1.15);
    case 'exp':
      return (x) => Math.exp(x * 0.55) - 1.2;
    case 'log':
      return (x) => (x <= -3.6 ? NaN : 1.55 * Math.log(x + 3.8) - 1.1);
    case 'sqrt':
      return (x) => (x < -3 ? NaN : 1.65 * Math.sqrt(x + 3) - 1.4);
    case 'hyperbola':
      return (x) => (Math.abs(x) < 0.38 ? NaN : 1.8 / x);
    case 'bell':
      return (x) => 3.4 * Math.exp(-0.45 * x * x) - 1.0;
    default: {
      // Linear `y = ax + b` with smart slope distinction across multiple lines
      const slopes = [0.75, -0.85, 1.35, 0.35];
      const intercepts = [0.8, 1.1, -0.6, -1.2];
      let m = slopes[curveIdx % slopes.length];
      let b = intercepts[curveIdx % intercepts.length];
      const linMatch = t.match(/=\s*([+-]?\d*(?:\.\d+)?)\s*x\s*([+-]\s*\d+(?:\.\d+)?)?/);
      if (linMatch) {
        const rawM = linMatch[1].trim();
        m = rawM === '' || rawM === '+' ? 1 : rawM === '-' ? -1 : Number(rawM) || m;
        m = clamp(m, -2.2, 2.2);
        if (linMatch[2]) b = clamp(Number(linMatch[2].replace(/\s+/g, '')) || 0, -3, 3);
      }
      return (x) => m * x + b;
    }
  }
}

export function compileCurveOps(
  act: WhiteboardAction,
  rawLabel: string,
  scene: VisualSceneState,
  h: OpHelper,
): { ops: DrawOp[]; bbox: BBox } {
  const ops: DrawOp[] = [];
  if (!scene.hasAxes) {
    ops.push(...compileAxesOps('x | y', scene, h).ops);
  }
  const cIdx = scene.curveCount++;
  const color = CURVE_COLORS[cIdx % CURVE_COLORS.length];
  const { unitX, unitY } = scene.scale;
  const written = compileExpression(act.text || '') ?? compileExpression(rawLabel);
  // Without a formula, the label only names a family ("Parabol") and a typical shape stands for it.
  const fn = written ? (x: number) => written(x * unitX) / unitY : inferCurveEval(act, rawLabel, cIdx);

  const segments: [number, number][][] = [];
  let currentSeg: [number, number][] = [];
  const samples = 184;
  let lastY = NaN;
  for (let i = 0; i <= samples; i++) {
    const x = -4.6 + (9.2 * i) / samples;
    const y = fn(x);
    const px = PLOT.ox + x * PLOT.scaleX;
    const py = PLOT.oy - y * PLOT.scaleY;
    // A jump over a pole (1/x, tan x) is not part of the curve.
    const jumps = Number.isFinite(lastY) && Math.sign(lastY) !== Math.sign(y) && Math.abs(y - lastY) > 4;
    lastY = y;
    if (jumps) {
      if (currentSeg.length >= 2) segments.push(currentSeg);
      currentSeg = [];
    }
    if (
      !Number.isFinite(y) ||
      px < PLOT.left + 8 ||
      px > PLOT.right - 8 ||
      py < PLOT.top + 8 ||
      py > PLOT.bottom - 8
    ) {
      if (currentSeg.length >= 2) segments.push(currentSeg);
      currentSeg = [];
      continue;
    }
    currentSeg.push([px, py]);
  }
  if (currentSeg.length >= 2) segments.push(currentSeg);

  for (const seg of segments) {
    ops.push({
      id: h.nextId(),
      kind: 'stroke',
      pts: seg,
      color,
      width: 3.4,
      weight: 12,
      stepStart: h.stepStart,
    });
  }

  const label = rawLabel.trim();
  const anchorPt = segments[0]?.[Math.min(segments[0].length - 1, Math.floor(segments[0].length * 0.76))] || [
    PLOT.ox + 80,
    PLOT.oy - 64,
  ];
  if (label) {
    const fit = fitVisualText(h, label, 184, 28, 20, 15, 'hand', 1);
    const lw = Math.min(184, fit.widths[0] || 48);
    const badgeW = lw + 18;
    const badgeH = fit.lh + 6;
    const bx = clamp(anchorPt[0] - badgeW / 2, PLOT.left + 8, PLOT.right - badgeW - 8);
    const by = clamp(anchorPt[1] - badgeH - 8 - (cIdx % 2) * 28, PLOT.top + 8, PLOT.bottom - badgeH - 8);
    ops.push(
      {
        id: h.nextId(),
        kind: 'fill',
        x: bx,
        y: by,
        w: badgeW,
        h: badgeH,
        rx: 7,
        fill: '#ffffff',
        opacity: 0.92,
        weight: 1,
        stepStart: h.stepStart,
      },
      {
        id: h.nextId(),
        kind: 'stroke',
        pts: [
          [bx, by],
          [bx + badgeW, by],
          [bx + badgeW, by + badgeH],
          [bx, by + badgeH],
          [bx, by],
        ],
        color,
        width: 1.5,
        weight: 2,
        stepStart: h.stepStart,
      },
      {
        id: h.nextId(),
        kind: 'text',
        lines: fit.lines,
        widths: fit.widths,
        x: bx + badgeW / 2,
        y: by + fit.size + 2,
        size: fit.size,
        lh: fit.lh,
        color,
        font: 'hand',
        anchor: 'middle',
        maxWidth: 184,
        bbox: { x: bx, y: by, w: badgeW, h: badgeH },
        weight: 4,
        stepStart: h.stepStart,
      },
    );
  }

  return { ops, bbox: { x: PLOT.left, y: PLOT.top, w: PLOT.right - PLOT.left, h: PLOT.bottom - PLOT.top } };
}

export function compilePointOps(
  act: WhiteboardAction,
  rawLabel: string,
  scene: VisualSceneState,
  h: OpHelper,
): { ops: DrawOp[]; bbox: BBox } {
  const ops: DrawOp[] = [];
  if (!scene.hasAxes) {
    ops.push(...compileAxesOps('x | y', scene, h).ops);
  }
  const pIdx = scene.pointCount++;
  const { unitX, unitY } = scene.scale;
  const known = pointOf(act, rawLabel);
  const defaults: [number, number][] = [
    [-1.1, 0],
    [2.0, 2.3],
    [0, 0.8],
    [-2.0, -1.5],
  ];
  const mx = clamp(known ? known[0] / unitX : defaults[pIdx % defaults.length][0], -4.6, 4.6);
  const my = clamp(known ? known[1] / unitY : defaults[pIdx % defaults.length][1], -4.4, 4.4);
  const px = PLOT.ox + mx * PLOT.scaleX;
  const py = PLOT.oy - my * PLOT.scaleY;
  const isVec = Boolean(act.asVector || /vectơ|vector|\bv\b\s*=|→/.test(rawLabel.toLowerCase()));

  if (isVec) {
    ops.push({
      id: h.nextId(),
      kind: 'stroke',
      pts: [
        [PLOT.ox, PLOT.oy],
        [px, py],
      ],
      color: '#e11d48',
      width: 3.6,
      arrowHead: true,
      weight: 7,
      stepStart: h.stepStart,
    });
  } else {
    // Dashed projections to X and Y axes
    if (Math.abs(my) > 0.15) {
      ops.push({
        id: h.nextId(),
        kind: 'stroke',
        pts: [
          [px, PLOT.oy],
          [px, py],
        ],
        color: '#94a3b8',
        width: 1.8,
        dashed: true,
        weight: 2,
        stepStart: h.stepStart,
      });
    }
    if (Math.abs(mx) > 0.15) {
      ops.push({
        id: h.nextId(),
        kind: 'stroke',
        pts: [
          [PLOT.ox, py],
          [px, py],
        ],
        color: '#94a3b8',
        width: 1.8,
        dashed: true,
        weight: 2,
        stepStart: h.stepStart,
      });
    }
    const dot = circlePoly(px, py, 6.5, 6.5, 16);
    ops.push(
      { id: h.nextId(), kind: 'poly', pts: dot, fill: '#e11d48', opacity: 1, weight: 2, stepStart: h.stepStart },
      { id: h.nextId(), kind: 'stroke', pts: circlePoly(px, py, 10, 10, 16), color: '#fda4af', width: 2, weight: 2, stepStart: h.stepStart },
    );
  }

  const label = rawLabel.trim();
  if (label) {
    const fit = fitVisualText(h, label, 152, 26, 19, 14, 'hand', 1);
    const lw = Math.min(152, fit.widths[0] || 36);
    const badgeW = lw + 14;
    const badgeH = fit.lh + 4;
    const bx = clamp(px + 10, PLOT.left + 8, PLOT.right - badgeW - 8);
    const by = clamp(py - badgeH - 8, PLOT.top + 8, PLOT.bottom - badgeH - 8);
    ops.push(
      {
        id: h.nextId(),
        kind: 'fill',
        x: bx,
        y: by,
        w: badgeW,
        h: badgeH,
        rx: 6,
        fill: '#fff1f2',
        opacity: 0.94,
        weight: 1,
        stepStart: h.stepStart,
      },
      {
        id: h.nextId(),
        kind: 'text',
        lines: fit.lines,
        widths: fit.widths,
        x: bx + badgeW / 2,
        y: by + fit.size + 1,
        size: fit.size,
        lh: fit.lh,
        color: '#be123c',
        font: 'hand',
        anchor: 'middle',
        maxWidth: 152,
        bbox: { x: bx, y: by, w: badgeW, h: badgeH },
        weight: 4,
        stepStart: h.stepStart,
      },
    );
  }

  return { ops, bbox: { x: px - 20, y: py - 24, w: 120, h: 48 } };
}

export function compileBarOps(
  act: WhiteboardAction,
  rawLabel: string,
  scene: VisualSceneState,
  h: OpHelper,
): { ops: DrawOp[]; bbox: BBox } {
  const ops: DrawOp[] = [];
  const baseY = 524;
  if (scene.barCount === 0 && !scene.hasAxes) {
    scene.hasAxes = true;
    ops.push(
      {
        id: h.nextId(),
        kind: 'stroke',
        pts: h.jitter([
          [116, baseY],
          [612, baseY],
        ]),
        color: '#334155',
        width: 2.8,
        weight: 4,
        stepStart: h.stepStart,
      },
      {
        id: h.nextId(),
        kind: 'stroke',
        pts: h.jitter([
          [126, baseY],
          [126, 224],
        ]),
        color: '#334155',
        width: 2.8,
        arrowHead: true,
        weight: 4,
        stepStart: h.stepStart,
      },
    );
  }
  const bIdx = scene.barCount++;
  const value = barValueOf(act, rawLabel);
  const total = Math.max(5, scene.scale.bars, bIdx + 1);
  const top = Math.max(scene.scale.barMax, scene.scale.bars === 0 ? (value ?? 0) : 0) || 1;
  // Heights are in proportion to the largest bar, and a bar without a number says nothing about its size.
  const norm = value === null ? 0.5 : clamp(value / top, 0.012, 1);
  const barH = Math.round(norm * 250);
  const slotW = 460 / total;
  const barW = Math.min(64, slotW * 0.72);
  const bx = 142 + bIdx * slotW + (slotW - barW) / 2;
  const by = baseY - barH;
  const color = CURVE_COLORS[bIdx % CURVE_COLORS.length];

  ops.push(
    {
      id: h.nextId(),
      kind: 'fill',
      x: bx,
      y: by,
      w: barW,
      h: barH,
      rx: 8,
      fill: color,
      opacity: 0.22,
      weight: 2,
      stepStart: h.stepStart,
    },
    {
      id: h.nextId(),
      kind: 'stroke',
      pts: h.jitter([
        [bx, baseY],
        [bx, by],
        [bx + barW, by],
        [bx + barW, baseY],
      ]),
      color,
      width: 2.8,
      weight: 6,
      stepStart: h.stepStart,
    },
  );
  if (value !== null) {
    const valueText = tickLabel(value) + (/%/.test(rawLabel) ? '%' : '');
    const valueW = h.measure(valueText, 18, 'hand');
    ops.push({
      id: h.nextId(),
      kind: 'text',
      lines: [valueText],
      widths: [valueW],
      x: bx + barW / 2,
      y: by - 7,
      size: 18,
      lh: 21,
      color,
      font: 'hand',
      anchor: 'middle',
      maxWidth: slotW,
      bbox: { x: bx + barW / 2 - valueW / 2, y: by - 24, w: valueW, h: 21 },
      weight: 2,
      stepStart: h.stepStart,
    });
  }
  const labelW = Math.min(84, slotW - 6);
  const shortLbl = rawLabel.split(/[:=]/)[0]?.trim() || `#${bIdx + 1}`;
  const fitBar = fitVisualText(h, shortLbl, labelW, 38, 18, 13, 'hand', 2);
  ops.push({
    id: h.nextId(),
    kind: 'text',
    lines: fitBar.lines,
    widths: fitBar.widths,
    x: bx + barW / 2,
    y: baseY + 22,
    size: fitBar.size,
    lh: fitBar.lh,
    color: '#1e293b',
    font: 'hand',
    anchor: 'middle',
    maxWidth: labelW,
    bbox: { x: bx - 8, y: by, w: barW + 16, h: barH + 34 },
    weight: 3,
    stepStart: h.stepStart,
  });
  return { ops, bbox: { x: bx - 8, y: by, w: barW + 16, h: barH + 34 } };
}

// ================================================================ NETWORK / TREE VERTEX-EDGE GRAPH ENGINE
const VERTEX_SLOTS: [number, number][] = [
  [350, 246], // 0: Root / Top
  [192, 384], // 1: Left child
  [508, 384], // 2: Right child
  [142, 520], // 3: L-L
  [280, 520], // 4: L-R
  [420, 520], // 5: R-L
  [558, 520], // 6: R-R
];

export function compileGraphVertexOps(
  rawLabel: string,
  scene: VisualSceneState,
  h: OpHelper,
): { ops: DrawOp[]; bbox: BBox } {
  const ops: DrawOp[] = [];
  const vIdx = scene.vertices.length;
  // The tree layout has seven places. A larger graph is drawn on a ring.
  const ringSize = Math.max(scene.expectedVertices, vIdx + 1);
  const onRing = scene.expectedVertices > VERTEX_SLOTS.length || vIdx >= VERTEX_SLOTS.length;
  const ringAngle = -Math.PI / 2 + (2 * Math.PI * vIdx) / ringSize;
  const [rawVx, vy] = onRing
    ? [350 + 222 * Math.cos(ringAngle), 384 + 146 * Math.sin(ringAngle)]
    : VERTEX_SLOTS[vIdx];
  const label = rawLabel.trim() || `v${vIdx + 1}`;

  // Adaptive circle vs rounded stadium/ellipse so text NEVER spills outside a vertex!
  const slotMaxW = onRing ? 104 : vIdx >= 3 ? 116 : 156;
  const fit = fitVisualText(h, label, slotMaxW - 24, 48, 20, 14, 'hand', 2);
  const textMaxW = Math.max(...fit.widths, 20);
  const isCompactCircle = label.length <= 3 && fit.lines.length === 1;
  const rx = isCompactCircle ? 32 : clamp(Math.ceil(textMaxW / 2) + 18, 40, Math.floor(slotMaxW / 2));
  const ry = isCompactCircle ? 32 : fit.lines.length > 1 ? 35 : 28;
  const vx = clamp(rawVx, 64 + rx, 636 - rx);
  const ring = circlePoly(vx, vy, rx, ry, 28);

  ops.push(
    { id: h.nextId(), kind: 'poly', pts: ring, fill: '#eff6ff', opacity: 0.96, weight: 2, stepStart: h.stepStart },
    { id: h.nextId(), kind: 'stroke', pts: h.jitter(ring, 0.8), color: '#1d4ed8', width: 2.8, weight: 5, stepStart: h.stepStart },
  );

  const firstBaselineY = vy - ((fit.lines.length - 1) * fit.lh) / 2 + fit.size * 0.34;
  ops.push({
    id: h.nextId(),
    kind: 'text',
    lines: fit.lines,
    widths: fit.widths,
    x: vx,
    y: firstBaselineY,
    size: fit.size,
    lh: fit.lh,
    color: '#0f172a',
    font: 'hand',
    anchor: 'middle',
    maxWidth: rx * 2 - 16,
    bbox: { x: vx - rx, y: vy - ry, w: rx * 2, h: ry * 2 },
    weight: 3,
    stepStart: h.stepStart,
  });

  scene.vertices.push({ x: vx, y: vy, rx, ry, label });
  return { ops, bbox: { x: vx - rx, y: vy - ry, w: rx * 2, h: ry * 2 } };
}

export function compileGraphEdgeOps(
  act: WhiteboardAction,
  rawLabel: string,
  scene: VisualSceneState,
  h: OpHelper,
): { ops: DrawOp[]; bbox: BBox } {
  const ops: DrawOp[] = [];
  if (scene.vertices.length < 2) {
    if (scene.vertices.length === 0) compileGraphVertexOps('u', scene, h).ops.forEach((o) => ops.push(o));
    compileGraphVertexOps('v', scene, h).ops.forEach((o) => ops.push(o));
  }
  const n = scene.vertices.length;
  const fromIdx = clamp(act.from ?? Math.max(0, Math.floor((n - 2) / 2)), 0, n - 1);
  const toIdx = clamp(act.to ?? n - 1, 0, n - 1);
  const a = scene.vertices[fromIdx];
  const b = scene.vertices[toIdx === fromIdx ? (fromIdx + 1) % n : toIdx];
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const cosA = Math.cos(ang);
  const sinA = Math.sin(ang);
  const radA = (a.rx * a.ry) / Math.max(1, Math.hypot(a.ry * cosA, a.rx * sinA));
  const radB = (b.rx * b.ry) / Math.max(1, Math.hypot(b.ry * cosA, b.rx * sinA));
  const sx = a.x + cosA * (radA + 4);
  const sy = a.y + sinA * (radA + 4);
  const ex = b.x - cosA * (radB + 8);
  const ey = b.y - sinA * (radB + 8);

  ops.push({
    id: h.nextId(),
    kind: 'stroke',
    pts: h.jitter([
      [sx, sy],
      [ex, ey],
    ], 0.8),
    color: '#0f766e',
    width: 2.8,
    arrowHead: act.directed !== false,
    weight: 6,
    stepStart: h.stepStart,
  });

  const lbl = rawLabel.trim();
  if (lbl) {
    const fit = fitVisualText(h, lbl, 132, 24, 17, 13, 'hand', 1);
    const lw = Math.min(132, fit.widths[0] || 32);
    const pillW = lw + 14;
    const pillH = fit.lh + 4;
    const mx = clamp((sx + ex) / 2, 68 + pillW / 2, 636 - pillW / 2);
    const my = clamp((sy + ey) / 2 - 4, 206 + pillH / 2, 578 - pillH / 2);
    ops.push(
      {
        id: h.nextId(),
        kind: 'fill',
        x: mx - pillW / 2,
        y: my - pillH / 2,
        w: pillW,
        h: pillH,
        rx: 6,
        fill: '#ffffff',
        opacity: 0.94,
        weight: 1,
        stepStart: h.stepStart,
      },
      {
        id: h.nextId(),
        kind: 'stroke',
        pts: [
          [mx - pillW / 2, my - pillH / 2],
          [mx + pillW / 2, my - pillH / 2],
          [mx + pillW / 2, my + pillH / 2],
          [mx - pillW / 2, my + pillH / 2],
          [mx - pillW / 2, my - pillH / 2],
        ],
        color: '#99f6e4',
        width: 1.4,
        weight: 1,
        stepStart: h.stepStart,
      },
      {
        id: h.nextId(),
        kind: 'text',
        lines: fit.lines,
        widths: fit.widths,
        x: mx,
        y: my + fit.size * 0.34,
        size: fit.size,
        lh: fit.lh,
        color: '#0f766e',
        font: 'hand',
        anchor: 'middle',
        maxWidth: 132,
        bbox: { x: mx - pillW / 2, y: my - pillH / 2, w: pillW, h: pillH },
        weight: 3,
        stepStart: h.stepStart,
      },
    );
  }

  return {
    ops,
    bbox: {
      x: Math.min(sx, ex),
      y: Math.min(sy, ey),
      w: Math.max(24, Math.abs(ex - sx)),
      h: Math.max(24, Math.abs(ey - sy)),
    },
  };
}
