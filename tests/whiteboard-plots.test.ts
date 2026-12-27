import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  barValueOf,
  choosePlotScale,
  compileExpression,
  parseBarValue,
  parsePoint,
} from '../lib/plot-expression';
import { inferContainerKind } from '../lib/whiteboard-drawings';
import { compileWhiteboardTimeline } from '../components/whiteboard/whiteboard-timeline';
import type { WhiteboardAction, WhiteboardScript } from '../lib/types';

const at = (label: string, x: number) => {
  const fn = compileExpression(label);
  assert.ok(fn, `should be read as a function: ${label}`);
  return fn(x);
};
const near = (actual: number, expected: number, label: string) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} is not ${expected}`);

test('a board draws the function that is written on it', () => {
  const cases: Array<[string, number, number]> = [
    ['y = x² - 4x + 3', 1, 0],
    ['y = x² - 4x + 3', 2, -1],
    ['y = -x² + 4', 2, 0],
    ['y = −2x + 1', 3, -5],
    ['y = 2x', 1.5, 3],
    ['f(x) = 2 sin(x)', Math.PI / 2, 2],
    ['y = sin 2x', Math.PI / 4, 1],
    ['y = sin(x) + 1', 0, 1],
    ['y = sin²(x)', Math.PI / 2, 1],
    ['y = 1/x', 4, 0.25],
    ['y = 1/(x-2)', 4, 0.5],
    ['y = (x+1)(x-1)', 3, 8],
    ['y = |x - 1|', -2, 3],
    ['y = √x', 9, 3],
    ['y = √(x + 3)', 1, 2],
    ['y = e^x', 1, Math.E],
    ['y = e^(-x)', 0, 1],
    ['y = 2^x', 3, 8],
    ['y = 2ˣ', 3, 8],
    ['y = ln x', Math.E, 1],
    ['y = log₂(x)', 8, 3],
    ['y = 0,5x + 1', 2, 2],
    ['y = x³ - 3x', 2, 2],
    ['(P): y = x^2', 3, 9],
    ['s(t) = 5t²', 2, 20],
    ['y = 2', 7, 2],
    ['y = x/2', 3, 1.5],
    ['y = -x^2', 2, -4],
  ];
  for (const [label, x, expected] of cases) near(at(label, x), expected, `${label} at ${x}`);
});

test('a label that is not a function with known numbers is left to the typical shapes', () => {
  for (const label of ['Parabol', 'y = ax + b', 'y = ax² + bx + c', 'Hàm mũ', 'x = 3', 'x² + y² = 1', '', 'y = f(x)', 'y = x +']) {
    assert.equal(compileExpression(label), null, label);
  }
});

test('points and bars use the numbers in their labels', () => {
  assert.deepEqual(parsePoint('A(2, 4)'), [2, 4]);
  assert.deepEqual(parsePoint('M(1,5; −2)'), [1.5, -2]);
  assert.deepEqual(parsePoint('A(2,4)'), [2, 4]);
  assert.equal(parsePoint('Đỉnh'), null);
  assert.equal(parseBarValue('Nhóm 1: 75'), 75);
  assert.equal(parseBarValue('Lớp 12A = 8,5'), 8.5);
  assert.equal(parseBarValue('Nhóm 1'), null);
  assert.equal(barValueOf({ type: 'plot_bar', value: 30 }, 'Nhóm 1'), 30);
});

test('one scale shows every point and curve of a board', () => {
  const plain = choosePlotScale([{ type: 'plot_curve', text: 'y = x²' }, { type: 'plot_point', text: 'A(2, 4)' }]);
  assert.deepEqual([plain.unitX, plain.unitY], [1, 1]);
  const large = choosePlotScale([{ type: 'plot_point', text: 'A(20, 400)' }]);
  assert.ok(large.unitX * 4.1 >= 20 && large.unitY * 4.1 >= 400);
  const high = choosePlotScale([{ type: 'plot_curve', text: 'y = x² + 10' }]);
  assert.ok(high.unitY > 1, 'the parabola starts above the usual range');
  const far = choosePlotScale([{ type: 'plot_curve', text: 'y = √(x - 10)' }]);
  assert.ok(far.unitX > 2, 'the curve only exists to the right of ten');
  assert.equal(choosePlotScale([{ type: 'plot_bar', text: 'A: 40%' }, { type: 'plot_bar', text: 'B: 60%' }]).barMax, 100);
  assert.equal(choosePlotScale([{ type: 'plot_bar', text: 'A: 400' }, { type: 'plot_bar', text: 'B: 1200' }]).barMax, 1200);
});

const board = (layout: 'graph' | 'illustration' | 'diagram_graph', actions: WhiteboardAction[]): WhiteboardScript =>
  ({
    boards: [{ kind: 'theory', title: 'Bảng thử', layout, steps: actions.map((action) => ({ narration: 'Lời giảng.', action })) }],
  }) as WhiteboardScript;

test('bars keep their proportions and never cover one another', () => {
  const values = [1200, 600, 300, 900, 150, 450, 750];
  const { steps } = compileWhiteboardTimeline(
    board('graph', values.map((v, i) => ({ type: 'plot_bar', text: `Nhóm ${i + 1}: ${v}` }))),
    undefined,
    60,
  );
  const bars = steps.map((step) => {
    const bar = step.ops.find((op) => op.kind === 'fill');
    assert.ok(bar && bar.kind === 'fill');
    return bar;
  });
  bars.forEach((bar, i) => assert.ok(Math.abs(bar.h / bars[0].h - values[i] / values[0]) < 0.02, `bar ${i}: ${bar.h}`));
  bars.slice(1).forEach((bar, i) => assert.ok(bar.x >= bars[i].x + bars[i].w, `bar ${i + 1} covers the one before`));
  assert.ok(bars.at(-1)!.x + bars.at(-1)!.w < 640);
});

test('a seventh object goes to a new page instead of on top of the first', () => {
  const items = Array.from({ length: 8 }, (_, i): WhiteboardAction => ({ type: 'draw_item', icon: 'apple', zone: 'inside', text: `Táo ${i + 1}` }));
  const { pages } = compileWhiteboardTimeline(
    board('illustration', [{ type: 'draw_container', containerKind: 'cart', text: 'Giỏ A' }, ...items]),
    undefined,
    60,
  );
  assert.equal(pages.length, 2);
  for (const page of pages) {
    const places = page.steps.map((step) => step.focusBox).filter(Boolean).map((box) => `${box!.x},${box!.y}`);
    assert.equal(new Set(places).size, places.length, 'two objects share a place');
  }
  assert.ok(pages[1].steps[0].ops.some((op) => op.kind === 'poly'), 'the cart is drawn again');
});

test('larger graphs are laid out without overlapping vertices', () => {
  const { steps } = compileWhiteboardTimeline(
    board('diagram_graph', Array.from({ length: 9 }, (_, i) => ({ type: 'graph_vertex', text: `v${i + 1}` }) as WhiteboardAction)),
    undefined,
    60,
  );
  const boxes = steps.map((step) => step.focusBox!);
  boxes.forEach((a, i) =>
    boxes.slice(i + 1).forEach((b) => {
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      assert.ok(apart, 'two vertices overlap');
    }),
  );
});

test('"Tập hợp A" is one set and "A hợp B" shows two', () => {
  assert.equal(inferContainerKind({ type: 'draw_container', text: 'Tập hợp A' }, ''), 'set_oval');
  assert.equal(inferContainerKind({ type: 'draw_container', text: 'A hợp B' }, ''), 'venn');
  assert.equal(inferContainerKind({ type: 'draw_container', text: 'A ∩ B' }, ''), 'venn');
});
