import type { WhiteboardAction } from './types';

/**
 * Reads the formula written on a board ("y = x² - 4x + 3", "f(x) = 2 sin(x)", "y = |x| / 2") and returns
 * the function it describes, so the drawn curve is the one the lecture talks about. It returns null for
 * anything it does not fully understand, such as "y = ax + b" or "Parabol".
 */
export function compileExpression(label: string): ((x: number) => number) | null {
  const source = expressionSource(label);
  if (!source) return null;
  try {
    const parser = new Parser(source);
    const node = parser.parse();
    const samples = [-3.7, -1.3, 0.6, 2.9, 40];
    if (!samples.some((x) => Number.isFinite(node(x)))) return null;
    return node;
  } catch {
    return null;
  }
}

const SUPERSCRIPTS: Record<string, string> = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
  '⁻': '-', '⁺': '+', 'ˣ': 'x', '⁽': '(', '⁾': ')',
};

function expressionSource(label: string): string | null {
  let s = label
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺ˣ⁽⁾]+/g, (run) => `^(${[...run].map((ch) => SUPERSCRIPTS[ch]).join('')})`)
    .replace(/[−–]/g, '-')
    .replace(/[·×∙]/g, '*')
    .replace(/[÷:](?=\s*[\dx(])/g, '/')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/π/g, ' pi ')
    .trim();
  // "(P): y = x^2" and "f(x) = x^2": the function is on the right of the last equals sign.
  const parts = s.split('=').map((part) => part.trim()).filter(Boolean);
  if (parts.length > 1) {
    if (!/(?:^|[\s:/])(?:y|[a-zA-Z]'?\s*\(\s*[xt]\s*\))$/.test(parts[parts.length - 2])) return null;
    s = parts[parts.length - 1];
  }
  s = s.toLowerCase();
  // A curve over time is drawn over the horizontal axis like any other.
  if (!/x/.test(s.replace(/exp|max/g, '')) && /(?<![a-z])t(?![a-z])/.test(s)) s = s.replace(/(?<![a-z])t(?![a-z])/g, 'x');
  return s && s.length <= 80 ? s : null;
}

type Fn = (x: number) => number;

const FUNCTIONS: Record<string, (v: number) => number> = {
  arcsin: Math.asin,
  arccos: Math.acos,
  arctan: Math.atan,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  tg: Math.tan,
  cot: (v) => 1 / Math.tan(v),
  ln: (v) => (v > 0 ? Math.log(v) : NaN),
  log: (v) => (v > 0 ? Math.log10(v) : NaN),
  exp: Math.exp,
  sqrt: Math.sqrt,
  abs: Math.abs,
};
const FUNCTION_NAMES = Object.keys(FUNCTIONS).sort((a, b) => b.length - a.length);

class Parser {
  private pos = 0;
  private bars = 0;

  constructor(private readonly s: string) {}

  parse(): Fn {
    const node = this.sum();
    this.skip();
    if (this.pos < this.s.length) throw new Error('trailing text');
    return node;
  }

  private skip() {
    while (this.s[this.pos] === ' ') this.pos++;
  }

  private peek(): string {
    this.skip();
    return this.s[this.pos] ?? '';
  }

  private take(ch: string): boolean {
    if (this.peek() !== ch) return false;
    this.pos++;
    return true;
  }

  private sum(): Fn {
    let left = this.product();
    for (;;) {
      if (this.take('+')) {
        const [a, b] = [left, this.product()];
        left = (x) => a(x) + b(x);
      } else if (this.take('-')) {
        const [a, b] = [left, this.product()];
        left = (x) => a(x) - b(x);
      } else return left;
    }
  }

  private product(): Fn {
    let left = this.unary();
    for (;;) {
      if (this.take('*')) {
        const [a, b] = [left, this.unary()];
        left = (x) => a(x) * b(x);
      } else if (this.take('/')) {
        const [a, b] = [left, this.unary()];
        left = (x) => a(x) / b(x);
      } else if (this.startsFactor()) {
        const [a, b] = [left, this.power()];
        left = (x) => a(x) * b(x);
      } else return left;
    }
  }

  private startsFactor(): boolean {
    const ch = this.peek();
    return /[a-z(√]/.test(ch) || (ch === '|' && this.bars === 0) || /\d/.test(ch);
  }

  private unary(): Fn {
    if (this.take('-')) {
      const inner = this.unary();
      return (x) => -inner(x);
    }
    if (this.take('+')) return this.unary();
    return this.power();
  }

  private power(): Fn {
    const base = this.atom();
    if (!this.take('^')) return base;
    const exponent = this.unary();
    return (x) => realPower(base(x), exponent(x));
  }

  private atom(): Fn {
    const ch = this.peek();
    const number = /^\d+(?:\.\d+)?/.exec(this.s.slice(this.pos));
    if (number) {
      this.pos += number[0].length;
      const value = Number(number[0]);
      return () => value;
    }
    if (this.take('(')) {
      const outer = this.bars;
      this.bars = 0;
      const inner = this.sum();
      this.bars = outer;
      if (!this.take(')')) throw new Error('unclosed bracket');
      return inner;
    }
    if (this.take('|')) {
      this.bars++;
      const inner = this.sum();
      if (!this.take('|')) throw new Error('unclosed bar');
      this.bars--;
      return (x) => Math.abs(inner(x));
    }
    if (this.take('√')) {
      const inner = this.atom();
      return (x) => Math.sqrt(inner(x));
    }
    const rest = this.s.slice(this.pos);
    for (const name of FUNCTION_NAMES) {
      if (!rest.startsWith(name)) continue;
      this.pos += name.length;
      return this.call(name);
    }
    if (rest.startsWith('pi')) {
      this.pos += 2;
      return () => Math.PI;
    }
    if (/^e(?![a-z])/.test(rest)) {
      this.pos++;
      return () => Math.E;
    }
    if (ch === 'x') {
      this.pos++;
      return (x) => x;
    }
    throw new Error('unknown symbol');
  }

  private call(name: string): Fn {
    let base = 0;
    if (name === 'log') {
      const subscript = /^\s*(?:_\(?(\d+(?:\.\d+)?)\)?|([₀-₉]+))/.exec(this.s.slice(this.pos));
      if (subscript) {
        this.pos += subscript[0].length;
        base = Number(subscript[1] ?? [...subscript[2]].map((d) => d.charCodeAt(0) - 0x2080).join(''));
        if (!(base > 0) || base === 1) throw new Error('bad base');
      }
    }
    // sin^2(x) is (sin x)^2
    const exponent = this.take('^') ? this.atom() : null;
    // "sin 2x" takes the whole monomial, "sin(x) + 1" and "sin(x) x" only the bracket.
    let argument: Fn;
    if (this.peek() === '(' || this.peek() === '|') argument = this.atom();
    else {
      argument = this.unary();
      while (/[\dx(]/.test(this.peek())) {
        const [a, b] = [argument, this.power()];
        argument = (x) => a(x) * b(x);
      }
    }
    const fn = base ? (v: number) => (v > 0 ? Math.log(v) / Math.log(base) : NaN) : FUNCTIONS[name];
    return exponent ? (x) => realPower(fn(argument(x)), exponent(x)) : (x) => fn(argument(x));
  }
}

/** (-8)^(1/3) is -2 on a school board, not NaN. */
function realPower(base: number, exponent: number): number {
  if (base >= 0 || Number.isInteger(exponent)) return Math.pow(base, exponent);
  const root = Math.round(1 / exponent);
  if (root % 2 !== 0 && Math.abs(1 / exponent - root) < 1e-9) return -Math.pow(-base, exponent);
  return NaN;
}

const NUMBER = '[+-]?\\s*\\d+(?:[.,]\\d+)?';

function toNumber(raw: string): number {
  return Number(raw.replace(/\s+/g, '').replace(',', '.'));
}

/** The coordinates written in a label: "A(2, 4)", "M(1,5; -2)". */
export function parsePoint(label: string): [number, number] | null {
  const s = label.replace(/[−–]/g, '-');
  const match =
    new RegExp(`\\(\\s*(${NUMBER})\\s*;\\s*(${NUMBER})\\s*\\)`).exec(s) ||
    new RegExp(`\\(\\s*([+-]?\\s*\\d+(?:\\.\\d+)?)\\s*,\\s*([+-]?\\s*\\d+(?:\\.\\d+)?)\\s*\\)`).exec(s) ||
    new RegExp(`\\(\\s*(${NUMBER})\\s*,\\s+(${NUMBER})\\s*\\)`).exec(s);
  return match ? [toNumber(match[1]), toNumber(match[2])] : null;
}

export function pointOf(act: WhiteboardAction, label: string): [number, number] | null {
  return parsePoint(label) ?? act.coord ?? null;
}

/** The height of a bar: the number after ":" or "=" ("Nhóm 1: 75"), or the last number in the label. */
export function parseBarValue(label: string): number | null {
  const s = label.replace(/[−–](?=\d)/g, '-');
  const marked = new RegExp(`[:=]\\s*(${NUMBER})`).exec(s);
  if (marked) return toNumber(marked[1]);
  const all = s.match(/\d+(?:[.,]\d+)?/g);
  return all && all.length > 0 && !/^\D*\d+$/.test(s.trim()) ? toNumber(all[all.length - 1]) : null;
}

export function barValueOf(act: WhiteboardAction, label: string): number | null {
  return parseBarValue(label) ?? act.value ?? null;
}

export interface PlotScale {
  /** What one grid step is worth on each axis. */
  unitX: number;
  unitY: number;
  /** The value at the top of the bar chart. */
  barMax: number;
  bars: number;
}

const UNITS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 5000, 10000, 100000, 1000000];
const FINE_UNITS = [0.05, 0.1, 0.2, 0.5];
const GRID_REACH = 4.1;

function unitFor(largest: number): number {
  if (largest > 0 && largest <= GRID_REACH / 2) {
    const fine = FINE_UNITS.find((unit) => largest <= GRID_REACH * unit);
    // Whole numbers keep a grid step of one.
    if (fine && largest < 1) return fine;
  }
  return UNITS.find((unit) => largest <= GRID_REACH * unit) ?? largest / 4;
}

/** Chooses one scale for a whole board, so that every point and every curve on it can be seen. */
export function choosePlotScale(actions: WhiteboardAction[]): PlotScale {
  const points = actions
    .filter((act) => act.type === 'plot_point')
    .map((act) => pointOf(act, act.text || ''))
    .filter((point): point is [number, number] => Boolean(point));
  const curves = actions
    .filter((act) => act.type === 'plot_curve')
    .map((act) => compileExpression(act.text || ''))
    .filter((fn): fn is Fn => Boolean(fn));

  const largest = (axis: 0 | 1) => Math.max(0, ...points.map((point) => Math.abs(point[axis])));
  const share = (fn: Fn, unitX: number, unitY: number) => {
    let finite = 0;
    let visible = 0;
    for (let i = 0; i <= 80; i++) {
      const y = fn((-4.6 + (9.2 * i) / 80) * unitX);
      if (!Number.isFinite(y)) continue;
      finite++;
      if (Math.abs(y) <= 4.4 * unitY) visible++;
    }
    return finite < 4 ? 0 : visible / finite;
  };

  let unitX = curves.length ? Math.max(1, unitFor(largest(0))) : unitFor(largest(0));
  // A curve that only exists far to the right, such as √(x - 10), needs a wider axis.
  while (unitX < 1000 && curves.some((fn) => share(fn, unitX, Infinity) === 0)) {
    unitX = UNITS[UNITS.indexOf(unitX) + 1] ?? 1000;
  }
  let unitY = curves.length ? Math.max(1, unitFor(largest(1))) : unitFor(largest(1));
  while (unitY < 1000000 && curves.some((fn) => share(fn, unitX, unitY) < 0.25)) {
    unitY = UNITS[UNITS.indexOf(unitY) + 1] ?? 1000000;
  }

  const bars = actions.filter((act) => act.type === 'plot_bar');
  const values = bars.map((act) => barValueOf(act, act.text || '')).filter((v): v is number => v !== null);
  const top = Math.max(0, ...values);
  const percent = bars.some((act) => /%/.test(act.text || '')) && top <= 100;
  return { unitX, unitY, barMax: percent ? 100 : top || 1, bars: bars.length };
}

/** "2", "0,5" or "2000" for a tick, with the Vietnamese decimal comma. */
export function tickLabel(value: number): string {
  return String(Number(value.toPrecision(6))).replace('.', ',').replace('-', '−');
}
