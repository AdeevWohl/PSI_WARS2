/**
 * The four Creation Unit symbols, and costs written with them ("◆◆: do this").
 * Each has its own outline as well as its own colour, so it reads without colour and at text size:
 * a chip, a nerve cell, a drop, a cut gem. Burning (destroying) a unit is its symbol cut in two by one black slash.
 * The same outlines are drawn as SVG on the page and on canvas for the 3D battle cards.
 */
import { h } from '../ui/dom';

export const CU_LABEL: Record<string, string> = { G: 'Digital Splicing', B: 'Neurogenesis', R: 'Bio-Acceleration', P: 'Material Animation' };
export const ALL_CU = ['G', 'B', 'R', 'P'];
const COLOR: Record<string, string> = { G: '#43e06a', B: '#4aa8ff', R: '#ff5348', P: '#c07bff' };
const INK = '#08090b';

const dot = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`;
/** A nerve cell: a round body and five branches ending in knobs. */
function neuron(): string {
  let d = dot(50, 52, 27);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const at = (u: number, v: number) => `${(50 + c * u - s * v).toFixed(1)} ${(52 + s * u + c * v).toFixed(1)}`;
    d += `M${at(16, -5)}L${at(38, -5)}L${at(38, 5)}L${at(16, 5)}Z${dot(+(50 + c * 39).toFixed(1), +(52 + s * 39).toFixed(1), 9)}`;
  }
  return d;
}

interface Shape { body: string; fill?: string; line?: string; w?: number }
const SHAPE: Record<string, Shape> = {
  G: { body: 'M23 23H77V77H23ZM31 8H43V26H31ZM57 8H69V26H57ZM31 74H43V92H31ZM57 74H69V92H57ZM8 31H26V43H8ZM8 57H26V69H8ZM74 31H92V43H74ZM74 57H92V69H74Z', fill: 'M39 39H61V61H39Z' },
  B: { body: neuron(), fill: dot(50, 52, 12) },
  R: { body: 'M50 5C54 22 82 42 82 63A32 32 0 1 1 18 63C18 42 46 22 50 5Z', line: 'M33 60A18 18 0 0 0 51 79', w: 9 },
  P: { body: 'M50 5L89 50L50 95L11 50Z', line: 'M11 50H89M50 5L34 50L50 95M50 5L66 50L50 95', w: 5 },
};
/** Any type: a disc in all four colours. */
const QUARTER: Record<string, string> = { G: 'M50 50V8A42 42 0 0 0 8 50Z', B: 'M50 50H92A42 42 0 0 0 50 8Z', R: 'M50 50H8A42 42 0 0 0 50 92Z', P: 'M50 50V92A42 42 0 0 0 92 50Z' };

type Part = { d: string; fill?: string; stroke?: string; w?: number };
function parts(type: string): Part[] {
  if (type === '*') return [{ d: dot(50, 50, 42), stroke: INK, w: 14 }, ...ALL_CU.map((t) => ({ d: QUARTER[t]!, fill: COLOR[t]! })), { d: 'M50 8V92M8 50H92', stroke: INK, w: 7 }];
  const s = SHAPE[type]!;
  return [{ d: s.body, stroke: INK, w: 14 }, { d: s.body, fill: COLOR[type]! }, ...(s.fill ? [{ d: s.fill, fill: INK }] : []), ...(s.line ? [{ d: s.line, stroke: INK, w: s.w! }] : [])];
}
// Burned: the two halves have slid apart along the slash
const HALF = ['M-30 130L130 -30L-30 -30Z', 'M-30 130L130 -30L130 130Z'];
const SLIDE = [[1, -7], [-1, 7]] as const;
const SLASH = 'M2 98L98 2';

/** What to draw for "one of these types": each symbol with a slash between, or the four-colour disc. */
const glyphs = (types: string[]): string[] => (types.length >= 4 ? ['*'] : types);
const STEP = 118;
export const symbolWidth = (types: string[]): number => 1 + ((glyphs(types).length - 1) * STEP) / 100;

const uris = new Map<string, string>();
function uri(types: string[], burn: boolean): string {
  const key = types.join('') + (burn ? '!' : '');
  let u = uris.get(key);
  if (u) return u;
  const g = glyphs(types);
  const svgPart = (p: Part) => `<path d="${p.d}" fill="${p.fill ?? 'none'}"${p.stroke ? ` stroke="${p.stroke}" stroke-width="${p.w}" stroke-linejoin="round"` : ''}/>`;
  const body = g.map((t, i) => {
    const one = parts(t).map(svgPart).join('');
    const drawn = burn
      ? HALF.map((_, k) => `<g transform="translate(${SLIDE[k]!.join(' ')})"><g clip-path="url(#h${k})">${one}</g></g>`).join('') + `<path d="${SLASH}" stroke="#efe5cf" stroke-width="17"/><path d="${SLASH}" stroke="${INK}" stroke-width="10"/>`
      : one;
    const sep = i ? `<path d="M${i * STEP - 18} 92L${i * STEP} 8" stroke="#f2ede1" stroke-width="8" stroke-linecap="round"/>` : '';
    return `${sep}<g transform="translate(${i * STEP} 0)">${drawn}</g>`;
  }).join('');
  const w = 100 + (g.length - 1) * STEP;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${w + 8} 108"><defs>${HALF.map((d, k) => `<clipPath id="h${k}"><path d="${d}"/></clipPath>`).join('')}</defs>${body}</svg>`;
  u = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  uris.set(key, u);
  return u;
}

export const symbolName = (types: string[]): string => (types.length >= 4 ? 'any type' : types.map((t) => CU_LABEL[t]).join(' or '));

/** One symbol, sized by its font size (1em high). */
export function symbolEl(types: string[], burn = false): HTMLElement {
  const label = `${burn ? 'Burn (destroy)' : 'Deplete'} 1 ${symbolName(types)}`;
  return h('span', { class: `cu-sym${burn ? ' burn' : ''}`, role: 'img', 'aria-label': label, style: { width: `${symbolWidth(types)}em`, backgroundImage: uri(types, burn) } });
}

/** The same symbol on a canvas, `size` high, its left edge at x and centred on y. */
export function drawSymbol(g: CanvasRenderingContext2D, x: number, y: number, size: number, types: string[], burn = false): void {
  g.save();
  g.translate(x, y - size / 2);
  g.scale(size / 100, size / 100);
  g.lineJoin = 'round';
  const paint = (type: string) => {
    for (const p of parts(type)) {
      const path = new Path2D(p.d);
      if (p.fill) {
        g.fillStyle = p.fill;
        g.fill(path);
      }
      if (p.stroke) {
        g.strokeStyle = p.stroke;
        g.lineWidth = p.w!;
        g.stroke(path);
      }
    }
  };
  glyphs(types).forEach((t, i) => {
    if (i) {
      g.strokeStyle = '#f2ede1';
      g.lineWidth = 8;
      g.stroke(new Path2D(`M${i * STEP - 18} 92L${i * STEP} 8`));
    }
    g.save();
    g.translate(i * STEP, 0);
    if (burn) {
      HALF.forEach((d, k) => {
        g.save();
        g.translate(SLIDE[k]![0], SLIDE[k]![1]);
        g.clip(new Path2D(d));
        paint(t);
        g.restore();
      });
      for (const [color, w] of [['#efe5cf', 17], [INK, 10]] as const) {
        g.strokeStyle = color;
        g.lineWidth = w;
        g.stroke(new Path2D(SLASH));
      }
    } else paint(t);
    g.restore();
  });
  g.restore();
}

// ---------- rules text ----------

export interface Sym { types: string[]; burn: boolean }
export type TextPart = string | Sym;

const NAMES = Object.entries(CU_LABEL).map(([k, v]) => [v, k] as const);
const T = '⟦[^⟧]+⟧';
const memo = new Map<string, TextPart[]>();

/**
 * Card text with its costs as symbols: "pay P1: gain…" becomes "◆: gain…".
 * The printed text stays as it is in the data (and for screen readers); only the drawing changes.
 */
export function costText(text: string): TextPart[] {
  const known = memo.get(text);
  if (known) return known;
  const tok = (types: string, n = 1, burn = false) => `⟦${types}${burn ? '!' : ''}⟧`.repeat(n);
  const named = NAMES.map(([n]) => n).join('|');
  const letter = (n: string) => NAMES.find(([k]) => k === n)![1];
  const s = text
    .replace(new RegExp(`\\bPay (\\d) (${named}) or (${named}), and destroy (\\d)\\.\\s*(\\w)`), (_, a, x, y, b, c) => `${tok(letter(x) + letter(y), +a)}${tok(letter(x) + letter(y), +b, true)}: ${c.toUpperCase()}`)
    .replace(/\b([GBRP])(?:\/([GBRP]))?\s?(\d)\b/g, (_, a, b, n) => (b ? tok(a + b, +n) : tok(a, +n)))
    .replace(/\bPay any (\d)\.\s*/, (_, n) => `${tok('GBRP', +n)}: `)
    .replace(/\bpay W\b/g, `pay ${tok('GBRP', 1, true)}`)
    .replace(/\bfewer ([GBRP])\b/g, (_, a) => `fewer ${tok(a)}`)
    .replace(new RegExp(`\\bpay ((?:${T})+):`, 'gi'), '$1:')
    .replace(new RegExp(`\\(deplete ((?:${T})+)\\)`, 'g'), '$1')
    .replace(new RegExp(`Relocate — deplete ((?:${T})+)`, 'g'), 'Relocate: $1');
  const out = s.split(/(⟦[^⟧]+⟧)/).filter(Boolean).map((p): TextPart => (p[0] === '⟦' ? { types: [...p.slice(1, -1).replace('!', '')], burn: p.includes('!') } : p));
  memo.set(text, out);
  return out;
}
