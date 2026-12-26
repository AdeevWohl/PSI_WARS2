/**
 * What Power cards do to the table, drawn by hand on one canvas (plus the struck cards themselves moving).
 * House rule for all of them: a craft, not magic. Something leaves the card, reaches its target and leaves a
 * mark on it; nothing just glows. Machines are fine green traces, bolts and rivets; minds are blue nerves;
 * bodies are red threads and bone; burning is a hard white absence with a black rim.
 */
import type { GameEvent, Seat } from '@psi-wars/shared';
import type { GameView } from '@psi-wars/engine';
import type { Sfx } from '../audio';
import { h } from '../ui/dom';
import { EASE, gearOn, type Timeline } from './timeline';

export type Pt = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
type G = CanvasRenderingContext2D;
/** t = progress 0..1, ms = time since the start (unscaled by speed). */
type Draw = (g: G, t: number, ms: number) => void;

const INK = '#0a0b0d';
const BONE = '#efe5cf';
const GREEN = '#57dd7f';
const BLUE = '#5fb2ff';
const RED = '#f2493d';
const FLESH = '#b3283a';
const STEEL = '#c3c9d2';
const BRASS = '#d9b36a';

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
/** Progress of one part of a longer motion. */
const part = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const out = (t: number) => 1 - (1 - t) ** 3;
const into = (t: number) => t * t * t;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mid = (a: Pt, b: Pt, t: number): Pt => ({ x: mix(a.x, b.x, t), y: mix(a.y, b.y, t) });
const TAU = Math.PI * 2;

/** Repeatable randomness: a shape keeps its form from frame to frame. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- strokes ----------

function line(g: G, pts: Pt[], color: string, width: number, cap: CanvasLineCap = 'round'): void {
  if (pts.length < 2) return;
  g.beginPath();
  g.moveTo(pts[0]!.x, pts[0]!.y);
  for (const p of pts) g.lineTo(p.x, p.y);
  g.strokeStyle = color;
  g.lineWidth = width;
  g.lineCap = cap;
  g.lineJoin = cap === 'round' ? 'round' : 'miter';
  g.stroke();
}
/** A stroke with a dark edge, so it reads over any art. */
function inked(g: G, pts: Pt[], color: string, width: number): void {
  line(g, pts, INK, width + 4);
  line(g, pts, color, width);
}
function poly(g: G, pts: Pt[], fill: string, edge?: string, width = 2): void {
  if (pts.length < 3) return;
  g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  if (edge) {
    g.strokeStyle = edge;
    g.lineWidth = width;
    g.lineJoin = 'round';
    g.stroke();
  }
}
/** The first `t` of a polyline. */
function upTo(pts: Pt[], t: number): Pt[] {
  if (t >= 1) return pts;
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
  let left = len * clamp(t);
  const o = [pts[0]!];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d >= left) {
      o.push(mid(a, b, d ? left / d : 0));
      break;
    }
    o.push(b);
    left -= d;
  }
  return o;
}
function bolt(a: Pt, b: Pt, seed: number, amp = 0.16): Pt[] {
  const r = rng(seed);
  let pts = [a, b];
  let d = Math.hypot(b.x - a.x, b.y - a.y) * amp;
  for (let k = 0; k < 5; k++) {
    const next: Pt[] = [pts[0]!];
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1]!;
      const q = pts[i]!;
      const l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const o = (r() - 0.5) * d;
      next.push({ x: (p.x + q.x) / 2 - ((q.y - p.y) / l) * o, y: (p.y + q.y) / 2 + ((q.x - p.x) / l) * o }, q);
    }
    pts = next;
    d *= 0.55;
  }
  return pts;
}
/** An engraved trace: straight runs and 45° corners. */
function trace(a: Pt, b: Pt, seed: number): Pt[] {
  const r = rng(seed);
  const pts = [a];
  let p = a;
  for (let i = 0; i < 4; i++) {
    const left = { x: b.x - p.x, y: b.y - p.y };
    const diag = Math.min(Math.abs(left.x), Math.abs(left.y)) * (0.2 + r() * 0.5);
    const flat = Math.abs(left.x) > Math.abs(left.y);
    const run = (flat ? left.x : left.y) * (0.15 + r() * 0.3);
    p = flat ? { x: p.x + run, y: p.y } : { x: p.x, y: p.y + run };
    pts.push(p);
    p = { x: p.x + Math.sign(left.x) * diag, y: p.y + Math.sign(left.y) * diag };
    pts.push(p);
  }
  pts.push({ x: b.x, y: p.y }, b);
  return pts;
}
function pad(g: G, p: Pt, r: number, color: string): void {
  g.beginPath();
  g.arc(p.x, p.y, r, 0, TAU);
  g.fillStyle = INK;
  g.fill();
  g.lineWidth = r * 0.7;
  g.strokeStyle = color;
  g.stroke();
}
/** A living strand that tapers to its tip and never quite holds still. */
function tendril(g: G, a: Pt, b: Pt, t: number, seed: number, ms: number, color: string, width: number, sway = 0.2): Pt {
  const r = rng(seed);
  const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = -(b.y - a.y) / d;
  const ny = (b.x - a.x) / d;
  const s1 = (r() - 0.5) * 2 * sway * d;
  const s2 = (r() - 0.5) * 2 * sway * d;
  const ph = r() * 6;
  const at = (u: number): Pt => {
    const o = s1 * Math.sin(Math.PI * u) + s2 * 0.5 * Math.sin(TAU * u) + Math.sin(ms * 0.012 + ph + u * 9) * 5 * u * (1 - u) * 4;
    return { x: mix(a.x, b.x, u) + nx * o, y: mix(a.y, b.y, u) + ny * o };
  };
  const N = 26;
  const l: Pt[] = [];
  const rr: Pt[] = [];
  const tip = at(t);
  for (let i = 0; i <= N; i++) {
    const u = (i / N) * t;
    const p = at(u);
    const q = at(u + 0.01);
    const m = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const w = width * (1 - (i / N) * 0.85);
    l.push({ x: p.x - ((q.y - p.y) / m) * w, y: p.y + ((q.x - p.x) / m) * w });
    rr.unshift({ x: p.x + ((q.y - p.y) / m) * w, y: p.y - ((q.x - p.x) / m) * w });
  }
  poly(g, [...l, ...rr], color, INK, 3);
  return tip;
}
/** A wet lump with an uneven skin. */
function blob(g: G, p: Pt, r: number, seed: number, ms: number, fill: string, edge = INK): void {
  const q = rng(seed);
  const k = Array.from({ length: 4 }, () => q() * 6);
  const pts = Array.from({ length: 22 }, (_, i): Pt => {
    const a = (i / 22) * TAU;
    const rr = r * (1 + 0.14 * Math.sin(a * 2 + k[0]! + ms * 0.01) + 0.1 * Math.sin(a * 3 + k[1]! - ms * 0.013) + 0.06 * Math.sin(a * 5 + k[2]!));
    return { x: p.x + Math.cos(a) * rr, y: p.y + Math.sin(a) * rr };
  });
  poly(g, pts, fill, edge, 3);
}
/** Points around a card's edge, `n` per card. */
function edge(b: Box, u: number): Pt {
  const per = 2 * (b.w + b.h);
  let d = (((u % 1) + 1) % 1) * per;
  if (d < b.w) return { x: b.x + d, y: b.y };
  d -= b.w;
  if (d < b.h) return { x: b.x + b.w, y: b.y + d };
  d -= b.h;
  if (d < b.w) return { x: b.x + b.w - d, y: b.y + b.h };
  return { x: b.x, y: b.y + b.h - (d - b.w) };
}
const centre = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const around = (p: Pt, w: number): Box => ({ x: p.x - w / 2, y: p.y - (w * 1.38) / 2, w, h: w * 1.38 });

interface Chip { p: Pt; v: Pt; s: number; a: number; va: number; g: number }
function chips(seed: number, n: number, from: () => Pt, dir: number, spread: number, speed: number, size: number, gravity = 1500): Chip[] {
  const r = rng(seed);
  return Array.from({ length: n }, () => {
    const a = dir + (r() - 0.5) * spread;
    const v = speed * (0.35 + r() * 0.8);
    return { p: from(), v: { x: Math.cos(a) * v, y: Math.sin(a) * v }, s: size * (0.4 + r()), a: r() * 6, va: (r() - 0.5) * 16, g: gravity };
  });
}
/** Hard fragments in flight. */
function drawChips(g: G, list: Chip[], ms: number, t: number, fill: string, lit = '#ffffff'): void {
  const s = ms / 1000;
  g.save();
  g.globalAlpha = clamp((1 - t) * 2.4);
  for (const c of list) {
    const x = c.p.x + c.v.x * s;
    const y = c.p.y + c.v.y * s + 0.5 * c.g * s * s;
    const a = c.a + c.va * s;
    const at = (k: number, m: number): Pt => ({ x: x + Math.cos(a + k) * c.s * m, y: y + Math.sin(a + k) * c.s * m });
    poly(g, [at(0, 1), at(2.2, 0.7), at(4, 0.95)], fill, INK, 1.5);
    line(g, [at(0, 1), at(2.2, 0.7)], lit, 1.2);
  }
  g.restore();
}
/** Burned through: white for an instant, then a charred hole whose thin white-hot rim eats outward and dies. */
function scorch(g: G, p: Pt, r: number, seed: number, t: number): void {
  const q = rng(seed);
  const N = 40;
  const jag = Array.from({ length: N }, (_, i) => (i % 2 ? 0.8 : 1) * (0.82 + q() * 0.3));
  const ring = (k: number) => jag.map((j, i): Pt => ({ x: p.x + Math.cos((i / N) * TAU) * r * j * k, y: p.y + Math.sin((i / N) * TAU) * r * j * k * 0.94 }));
  const size = 0.35 + 0.45 * out(part(t, 0, 0.5));
  const heat = 1 - part(t, 0.25, 0.6);
  g.save();
  g.globalAlpha = 1 - part(t, 0.6, 1);
  // splits running out from the hole
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + q() * 0.7;
    const len = r * (0.75 + q() * 0.5);
    const pts = Array.from({ length: 5 }, (_, k): Pt => {
      const d = r * size * 0.7 + (k / 4) * len * out(part(t, 0.04, 0.3));
      const b = a + (q() - 0.5) * 0.35;
      return { x: p.x + Math.cos(b) * d, y: p.y + Math.sin(b) * d };
    });
    line(g, pts, INK, 4.5);
    if (heat > 0) line(g, pts, '#ffffff', 1.8 * heat);
  }
  poly(g, ring(size * 1.1), INK);
  if (heat > 0) {
    poly(g, ring(size), '#ffffff');
    // the char follows the white out from the middle, leaving only a rim of it
    poly(g, ring(size * Math.max(0, 0.93 * out(part(t, 0.07, 0.26)))), '#120d0c');
  }
  g.restore();
}

// ---------- the canvas ----------

interface Layer { draw: Draw; start: number; dur: number; end: () => void }

export class PowerFx {
  readonly canvas = document.createElement('canvas');
  private g: G;
  private layers = new Set<Layer>();
  private raf = 0;

  constructor(private tl: Timeline) {
    this.canvas.className = 'fx-canvas power-canvas';
    this.canvas.width = 1920;
    this.canvas.height = 1080;
    this.g = this.canvas.getContext('2d')!;
  }

  /** Draw for `ms` (scaled by the speed setting). Ends at once when the player skips. */
  run(ms: number, draw: Draw): Promise<void> {
    const dur = this.tl.dur(ms);
    if (dur <= 0) return Promise.resolve();
    let end = () => {};
    const p = new Promise<void>((r) => (end = r));
    const layer: Layer = { draw: (g, t) => draw(g, t, t * ms), start: performance.now(), dur, end };
    this.layers.add(layer);
    if (!this.raf) this.raf = requestAnimationFrame((n) => this.frame(n));
    return this.tl.until(p, dur + 400).then(() => {
      this.layers.delete(layer);
      if (!this.layers.size) this.g.clearRect(0, 0, 1920, 1080);
    });
  }

  private frame(now: number): void {
    this.raf = 0;
    this.g.clearRect(0, 0, 1920, 1080);
    for (const l of [...this.layers]) {
      const t = clamp((now - l.start) / l.dur);
      this.g.save();
      l.draw(this.g, t, 0);
      this.g.restore();
      if (t >= 1) {
        this.layers.delete(l);
        l.end();
      }
    }
    if (this.layers.size) this.raf = requestAnimationFrame((n) => this.frame(n));
  }

  clear(): void {
    for (const l of this.layers) l.end();
    this.layers.clear();
    this.g.clearRect(0, 0, 1920, 1080);
  }

  /**
   * A card has just come down: a ring, and what its kind kicks up (steel sparks off a Robot, earth from under a
   * Creature, both for a Cyborg). Bigger cards throw more, further; not for longer.
   */
  dust(b: Box, color: string, size: 1 | 2 | 3, kind?: string): void {
    const r = rng((b.x * 31 + b.y) | 0);
    const c = centre(b);
    const from = () => {
      const p = edge(b, r());
      const d = Math.hypot(p.x - c.x, p.y - c.y) || 1;
      return { p, d: { x: (p.x - c.x) / d, y: (p.y - c.y) / d } };
    };
    const reach = [30, 55, 90][size - 1]!;
    const earth = kind !== 'Robot';
    const steel = kind === 'Robot' || kind === 'Cyborg';
    const puffs = Array.from({ length: earth ? [9, 18, 30][size - 1]! : 6 }, () => ({ ...from(), l: reach * (0.5 + r() * 0.7), w: (3 + r() * 5) * (0.8 + size * 0.25) }));
    const sparks = Array.from({ length: steel ? [8, 16, 30][size - 1]! : 0 }, () => ({ ...from(), l: reach * (0.9 + r()), w: 1.5 + r() * 1.8 }));
    const soil = kind === 'Creature' ? '#b09470' : '#a9a59b';
    void this.run(440, (g, t) => {
      g.globalAlpha = 0.5 * (1 - t);
      g.fillStyle = soil;
      for (const q of puffs) {
        const d = out(t) * q.l;
        g.beginPath();
        g.arc(q.p.x + q.d.x * d, q.p.y + q.d.y * d * 0.7, q.w * (0.6 + t), 0, TAU);
        g.fill();
      }
      g.globalAlpha = 1 - t * t;
      for (const q of sparks) {
        const a = out(t) * q.l;
        const tail = out(Math.max(0, t - 0.14)) * q.l;
        const fall = 40 * t * t;
        line(g, [{ x: q.p.x + q.d.x * tail, y: q.p.y + q.d.y * tail + fall * 0.6 }, { x: q.p.x + q.d.x * a, y: q.p.y + q.d.y * a + fall }], t < 0.3 ? '#ffffff' : '#ffd98a', q.w * (1 - t));
      }
      g.globalAlpha = 0.9 * (1 - t) ** 2;
      const o = 6 + out(t) * [14, 30, 52][size - 1]!;
      g.strokeStyle = color;
      g.lineWidth = [2.5, 4, 7][size - 1]! * (1 - t);
      g.beginPath();
      g.roundRect(b.x - o, b.y - o, b.w + o * 2, b.h + o * 2, 10 + o);
      g.stroke();
    });
  }

  /** What flies off a unit as it dies: sparks and broken metal, drifting spores, or both. */
  death(b: Box, kind: string | undefined): void {
    const seed = (b.x * 17 + b.y * 5) | 0;
    const r = rng(seed);
    const c = centre(b);
    const metal = kind === 'Robot' || kind === 'Cyborg';
    const flesh = kind !== 'Robot';
    const inside = () => ({ x: b.x + r() * b.w, y: b.y + r() * b.h });
    const bits = metal ? chips(seed, kind === 'Robot' ? 22 : 12, inside, -Math.PI / 2, TAU, 420, 9) : [];
    const sparks = metal ? Array.from({ length: kind === 'Robot' ? 26 : 14 }, () => ({ a: r() * TAU, l: 60 + r() * 120, w: 1.5 + r() * 2 })) : [];
    const spores = flesh ? Array.from({ length: kind === 'Creature' ? 46 : 24 }, () => ({ p: inside(), dx: (r() - 0.5) * 80, up: 40 + r() * 100, s: 2 + r() * 6, late: r() * 0.35, ph: r() * TAU })) : [];
    void this.run(720, (g, t, ms) => {
      for (const q of spores) {
        const u = part(t, q.late, 1);
        if (u <= 0) continue;
        const x = q.p.x + q.dx * out(u) + Math.sin(q.ph + u * 6) * 8;
        const y = q.p.y - q.up * u;
        g.globalAlpha = (1 - u) * Math.min(1, u * 6);
        g.fillStyle = q.s > 5 ? '#8fce5a' : '#d8e79a';
        g.beginPath();
        g.arc(x, y, q.s * (1 - u * 0.5), 0, TAU);
        g.fill();
      }
      g.globalAlpha = 1 - t;
      for (const q of sparks) {
        const a = out(Math.min(1, t * 1.8)) * q.l;
        const tail = out(Math.max(0, t * 1.8 - 0.25)) * q.l;
        line(g, [{ x: c.x + Math.cos(q.a) * tail, y: c.y + Math.sin(q.a) * tail }, { x: c.x + Math.cos(q.a) * a, y: c.y + Math.sin(q.a) * a }], t < 0.25 ? '#ffffff' : '#ffc857', q.w * (1 - t));
      }
      if (bits.length) drawChips(g, bits, ms, t, STEEL);
    });
  }

  /** A small light travelling from the card that causes something to the one it happens to. */
  wisp(a: Pt, b: Pt, color: string, ms: number): Promise<void> {
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const bow = Math.min(90, len * 0.22);
    const lift = { x: (a.x + b.x) / 2 + ((b.y - a.y) / len) * bow, y: (a.y + b.y) / 2 - (Math.abs(b.x - a.x) / len) * bow - 20 };
    const at = (u: number) => mid(mid(a, lift, u), mid(lift, b, u), u);
    return this.run(ms, (g, t) => {
      const head = t * t * (3 - 2 * t);
      for (let i = 9; i >= 0; i--) {
        const p = at(Math.max(0, head - i * 0.028));
        g.globalAlpha = 1 - i / 11;
        g.fillStyle = i ? color : '#ffffff';
        g.shadowColor = color;
        g.shadowBlur = i ? 8 : 22;
        g.beginPath();
        g.arc(p.x, p.y, i ? 8 - i * 0.6 : 7, 0, TAU);
        g.fill();
      }
    });
  }

  /** The air behind something moving fast. */
  streak(a: Pt, b: Pt, delay: number, ms: number, color: string): void {
    const f = this.tl.factor() || 1;
    const all = (delay + ms) / f + 160;
    const d0 = delay / f / all;
    const d1 = (delay + ms) / f / all;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const n = { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
    const r = rng(len | 0);
    const lines = Array.from({ length: 9 }, () => ({ o: (r() - 0.5) * 120, l: 0.25 + r() * 0.35, w: 1.5 + r() * 4, late: r() * 0.2 }));
    void this.run(all, (g, t) => {
      if (t < d0) return;
      const u = into(part(t, d0, d1));
      g.globalAlpha = 0.55 * (1 - part(t, d1, 1));
      for (const l of lines) {
        const e = Math.max(0, u - 0.06 - l.late);
        const s = Math.max(0, e - l.l);
        const p = mid(a, b, s);
        const q = mid(a, b, e);
        line(g, [{ x: p.x + n.x * l.o, y: p.y + n.y * l.o }, { x: q.x + n.x * l.o * 0.7, y: q.y + n.y * l.o * 0.7 }], l.w > 3.6 ? color : '#d8d5cc', l.w);
      }
    });
  }

  /** A card striking a Lab's plate: a hard flash of contact, cracks across the metal, chips flying off. */
  impact(p: Pt, dir: Pt, plate: Box, damage: number): void {
    const big = clamp(0.55 + damage * 0.15, 0.6, 1.3);
    const seed = (p.x * 7 + p.y * 13 + damage) | 0;
    const r = rng(seed);
    const cracks = Array.from({ length: 5 + Math.min(6, damage * 2) }, (_, i) => {
      const a = (i / (5 + Math.min(6, damage * 2))) * TAU + r() * 0.6;
      const l = (50 + r() * 90) * big;
      return bolt(p, { x: p.x + Math.cos(a) * l * 1.5, y: p.y + Math.sin(a) * l }, seed + i, 0.4);
    });
    const back = Math.atan2(-dir.y, -dir.x);
    const bits = chips(seed + 5, Math.round(16 + damage * 6), () => ({ x: p.x + (r() - 0.5) * 60, y: p.y + (r() - 0.5) * 26 }), back, 2.6, 620 * big, 13);
    const star = Array.from({ length: 18 }, (_, i) => (i % 2 ? 0.28 : 0.7 + r() * 0.5));
    void this.run(900, (g, t, ms) => {
      g.save();
      g.beginPath();
      g.roundRect(plate.x, plate.y, plate.w, plate.h, 8);
      g.clip();
      g.globalAlpha = 1 - part(t, 0.55, 1);
      for (const c of cracks) {
        const k = upTo(c, out(part(t, 0, 0.12)));
        line(g, k.map((q) => ({ x: q.x + 1.5, y: q.y + 1.5 })), 'rgba(255,255,255,0.35)', 2.5);
        line(g, k, '#050607', 4 * big);
      }
      g.restore();
      if (t < 0.13) {
        const s = 115 * big * (1 - part(t, 0.04, 0.13) * 0.7);
        const at = (m: number) => star.map((k, i): Pt => ({ x: p.x + Math.cos((i / 18) * TAU) * s * k * m, y: p.y + Math.sin((i / 18) * TAU) * s * k * m }));
        poly(g, at(1.12), INK);
        poly(g, at(1), '#ffffff');
      }
      drawChips(g, bits, ms, t, '#70757f');
    });
  }
}

// ---------- the cards ----------

export interface PowerEnv {
  tl: Timeline;
  fx: PowerFx;
  view: GameView;
  el: (uid: string) => HTMLElement | undefined;
  at: (uid: string | null | undefined) => Box | null;
  place: (seat: Seat) => { lab: Box; discard: Box; deck: Box; units: Box; cus: Box; hand: Box } | null;
  temp: (el: HTMLElement) => HTMLElement;
  shake: (n: number) => void;
  sfx: (n: Sfx) => void;
}
export interface Cast {
  uid: string;
  cardId: string;
  seat: Seat;
  targets: string[];
  /** What follows in this batch (whom it destroys, what it brings back). */
  ahead: GameEvent[];
}

/** Cannibalize: jaws close on the prey, and its strength is pulled across to whoever ate it. */
export async function devour(env: PowerEnv, prey: string, eater: string | null): Promise<void> {
  const { tl, fx } = env;
  const pb = env.at(prey);
  if (!pb || tl.instant) return;
  const seed = [...prey].reduce((n, ch) => (n * 33 + ch.charCodeAt(0)) >>> 0, 7);
  const o = centre(pb);
  const teeth = (g: G, y: number, up: number) => {
    const n = 7;
    const w = pb.w * 1.3;
    const pts: Pt[] = [{ x: o.x - w / 2 - 14, y: y - up * 46 }];
    for (let i = 0; i < n; i++) pts.push({ x: o.x - w / 2 + (i * w) / n, y }, { x: o.x - w / 2 + ((i + 0.5) * w) / n, y: y + up * (i === 1 || i === 5 ? 74 : 48) });
    pts.push({ x: o.x + w / 2, y }, { x: o.x + w / 2 + 14, y: y - up * 46 });
    poly(g, pts, BONE, INK, 5);
    line(g, [{ x: o.x - w / 2 - 10, y: y - up * 26 }, { x: o.x + w / 2 + 10, y: y - up * 26 }], FLESH, 26);
  };
  void tl.wait(350).then(() => {
    env.sfx('crunch');
    env.shake(1.2);
    const el = env.el(prey)?.querySelector('.card-inner');
    // Bitten, it stays crushed and dark until it is dragged off (see `swallow`)
    if (el) tl.animate(el, [{ transform: 'none', filter: 'none' }, { transform: 'scale(1.06, 0.8)', filter: 'brightness(0.6)', offset: 0.2 }, { transform: 'scale(1.02, 0.88)', filter: 'brightness(0.6)' }], { duration: 420, easing: EASE.outCubic, fill: 'forwards' });
  });
  await fx.run(760, (g, t) => {
    const open = 1 - into(part(t, 0.14, 0.46));
    g.globalAlpha = Math.min(1, t * 8) * (1 - part(t, 0.86, 1));
    teeth(g, o.y - 26 - open * pb.h * 0.62, 1);
    teeth(g, o.y + 26 + open * pb.h * 0.62, -1);
  });
  const eb = env.at(eater);
  if (!eb) return;
  const to = centre(eb);
  // Not waited for: the body follows its own flesh across
  void fx.run(620, (g, t, ms) => {
    for (let k = 0; k < 7; k++) {
      const u = part(t, k * 0.05, 0.55 + k * 0.05);
      if (u > 0 && u < 1) tendril(g, mid(o, to, into(u)), mid(o, to, out(u)), 1, seed + k, ms, k % 2 ? RED : FLESH, 9, 0.12);
    }
  });
}

/** Play a resolving Power card. True: it showed the blow landing, so its damage needs no other strike. */
export async function castPower(env: PowerEnv, c: Cast): Promise<boolean> {
  const { tl, fx } = env;
  const run = (ms: number, d: Draw) => fx.run(ms, d);
  const seed = [...c.uid].reduce((n, ch) => (n * 33 + ch.charCodeAt(0)) >>> 0, 7);
  const home = env.place(c.seat);
  const card = env.at(c.uid) ?? around({ x: 960, y: 470 }, 140);
  const from = centre(card);
  const hits = c.targets.flatMap((t): { uid: string; box: Box; p: Pt }[] => {
    const box = t.startsWith('lab:') ? env.place(Number(t.slice(4)) as Seat)?.lab : env.at(t);
    return box ? [{ uid: t, box, p: centre(box) }] : [];
  });
  const first = hits[0];
  /** The free place beside the caster's units, where a unit that comes back will stand. */
  const nextPlace = (): Box => {
    const back = new Set(c.ahead.filter((e) => e.type === 'UnitRevived').map((e) => String(e.uid)));
    const row = (env.view.players.find((p) => p.seat === c.seat)?.lab ?? []).filter((u) => !back.has(u) && env.el(u)?.dataset.zone === 'lab').flatMap((u) => env.at(u) ?? []);
    if (!row.length) return around(centre(home?.units ?? card), 150);
    const last = row.reduce((m, b) => (b.x > m.x ? b : m));
    return { ...last, x: last.x + last.w * 1.12 };
  };

  // ----- how struck cards move -----
  const anim = (uid: string, frames: Keyframe[], ms: number, easing: string = EASE.outCubic) => {
    const el = env.el(uid)?.querySelector('.card-inner');
    return el ? tl.done(tl.animate(el, frames, { duration: ms, easing })) : Promise.resolve();
  };
  const jolt = (hit: { uid: string; p: Pt }, src: Pt, n = 26) => {
    const d = Math.hypot(hit.p.x - src.x, hit.p.y - src.y) || 1;
    const x = ((hit.p.x - src.x) / d) * n;
    const y = ((hit.p.y - src.y) / d) * n;
    return anim(hit.uid, [{ transform: 'none' }, { transform: `translate(${x}px, ${y}px) rotate(${x > 0 ? 5 : -5}deg)`, offset: 0.12 }, { transform: `translate(${-x * 0.3}px, ${-y * 0.3}px) rotate(${x > 0 ? -2 : 2}deg)`, offset: 0.45 }, { transform: 'none' }], 460);
  };
  const swell = (uid: string, n = 3, ms = 760) => anim(uid, [{ transform: 'scale(1)' }, ...Array.from({ length: n }, (_, i) => [{ transform: `scale(${1.06 + i * 0.05}, ${1.03 + i * 0.04})` }, { transform: `scale(${1.01 + i * 0.02})` }]).flat(), { transform: 'scale(1)' }], ms, 'ease-in-out');
  /** A copy of a card laid exactly over it, to be cut, shed or doubled. */
  const copy = (uid: string): HTMLElement | null => {
    const el = env.el(uid);
    const b = env.at(uid);
    if (!el || !b) return null;
    const w = h('div', { class: 'twin slot', style: { left: `${b.x + b.w / 2}px`, top: `${b.y + b.h / 2}px`, '--card-w-unit': `${b.w}px` } as any }, el.cloneNode(true));
    w.firstElementChild!.className = 'card unit';
    const gear = gearOn(el)?.cloneNode(true) as HTMLElement | undefined;
    if (gear) {
      gear.className = 'card equip';
      w.prepend(gear);
    }
    return env.temp(w);
  };
  const copyAnim = (el: HTMLElement | null, frames: Keyframe[], ms: number, easing: string = EASE.outCubic) => {
    if (!el) return Promise.resolve();
    const k = frames.map((f) => ({ ...f, transform: `translate(-50%, -50%) ${f.transform ?? ''}` }));
    return tl.done(tl.animate(el, k, { duration: ms, easing, fill: 'forwards' })).then(() => el.remove());
  };

  // The card rises off the table and acts; it settles again when done.
  const self = env.el(c.uid);
  const lift = self && tl.animate(self, [{ transform: 'none' }, { transform: 'translateY(-16px) scale(1.12)' }], { duration: 200, easing: EASE.outBack, fill: 'forwards' });
  const settle = () => {
    if (!self || !lift) return;
    lift.cancel();
    tl.animate(self, [{ transform: 'translateY(-16px) scale(1.12)' }, { transform: 'none' }], { duration: 180, easing: EASE.inQuad });
  };
  const kick = (to?: Pt) => {
    if (!self || !to) return;
    const d = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    tl.animate(self, [{ transform: 'translateY(-16px) scale(1.12)' }, { transform: `translate(${((from.x - to.x) / d) * 22}px, ${-16 + ((from.y - to.y) / d) * 22}px) scale(1.16)`, offset: 0.15 }, { transform: 'translateY(-16px) scale(1.12)' }], { duration: 320, easing: EASE.outCubic });
  };
  await tl.wait(160);

  /** Current crawling round a card's rim. */
  const crackle = (b: Box, color: string, n: number, ms0: number): Draw => (g, t, ms) => {
    const f = Math.floor((ms + ms0) / 45);
    g.globalAlpha = 1 - part(t, 0.7, 1);
    for (let i = 0; i < n; i++) {
      const r = rng(seed + f * 13 + i * 101);
      const u = r();
      const p = bolt(edge(b, u), edge(b, u + 0.05 + r() * 0.12), seed + f + i, 0.5);
      line(g, p, INK, 6);
      line(g, p, color, 3.4);
      line(g, p, '#ffffff', 1.4);
    }
  };
  const lightning = (a: Pt, b: Pt, color: string, width: number, forks: number): Draw => (g, t, ms) => {
    const f = Math.floor(ms / 55);
    if (f % 4 === 2) return;
    g.globalAlpha = 1 - part(t, 0.75, 1);
    const main = upTo(bolt(a, b, seed + f * 7), out(part(t, 0, 0.12)));
    const r = rng(seed + f);
    for (let i = 0; i < forks; i++) {
      const p = main[Math.floor(main.length * (0.25 + r() * 0.6))];
      if (!p) continue;
      const q = { x: p.x + (r() - 0.5) * 190, y: p.y + (r() - 0.3) * 150 };
      line(g, bolt(p, q, seed + f + i * 9, 0.4), color, width * 0.3);
    }
    line(g, main, INK, width + 7);
    line(g, main, color, width);
    line(g, main, '#ffffff', width * 0.42);
  };

  let struck = false;
  switch (c.cardId) {
    case 'PW_OS': {
      // Overload Strike: the card's own circuit is driven past what it can hold, then let go in one place.
      env.sfx('charge');
      await run(430, (g, t, ms) => {
        crackle(card, RED, 2 + Math.floor(t * 7), 0)(g, t * 0.6, ms);
        for (let i = 0; i < 4; i++) line(g, bolt(edge({ x: card.x - 60, y: card.y - 60, w: card.w + 120, h: card.h + 120 }, i / 4 + t * 0.4), edge(card, i / 4 + t * 0.4), seed + Math.floor(ms / 50) + i, 0.4), RED, 2.5 * t);
      });
      if (first) {
        env.sfx('zap');
        env.shake(1.5);
        kick(first.p);
        void jolt(first, from, 34);
        void run(380, lightning(from, first.p, RED, 15, 6));
        const bits = chips(seed, 26, () => first.p, -Math.PI / 2, 4.6, 520, 10);
        void run(980, (g, t, ms) => {
          scorch(g, first.p, first.box.w * 0.52, seed, t);
          drawChips(g, bits, ms, t, '#2a1614', '#ffb7a0');
        });
        await tl.wait(330);
        struck = true;
      }
      break;
    }
    case 'PW_SB': {
      // Static Burst: one discharge that jumps from chassis to chassis.
      env.sfx('charge');
      await run(260, crackle(card, BLUE, 6, 0));
      let a = from;
      for (const [i, x] of hits.entries()) {
        env.sfx('zap');
        env.shake(0.6);
        const b = a;
        void run(420, lightning(b, x.p, '#66c4ff', 9, 3));
        void anim(x.uid, Array.from({ length: 9 }, (_, k) => ({ transform: k === 0 || k === 8 ? 'none' : `translate(${(k % 2 ? 1 : -1) * (9 - k)}px, ${(k % 3) - 1}px)` })), 420, 'linear');
        const sparks = chips(seed + i, 18, () => edge(x.box, rng(seed + i * 7)()), -Math.PI / 2, 5, 420, 6);
        void run(700, (g, t, ms) => {
          crackle(x.box, '#66c4ff', 7, i * 90)(g, t, ms);
          drawChips(g, sparks, ms, t, '#bfe4ff');
        });
        a = x.p;
        await tl.wait(210);
      }
      await tl.wait(200);
      struck = hits.length > 0;
      break;
    }
    case 'PW_BP': {
      // Bio Pulse: two heavy beats of a sac, and what it pumps out lands wet.
      const SAP = '#93b23c';
      if (self) tl.animate(self.querySelector('.card-inner') ?? self, [{ transform: 'none' }, { transform: 'scale(1.16, 1.08)', offset: 0.18 }, { transform: 'none', offset: 0.42 }, { transform: 'scale(1.24, 1.12)', offset: 0.62 }, { transform: 'none' }], { duration: 620 });
      env.sfx('squelch');
      await run(620, (g, t, ms) => {
        for (const s of [0, 0.45]) {
          const k = part(t, s, s + 0.55);
          if (k <= 0 || k >= 1) continue;
          g.save();
          g.globalAlpha = 1 - k;
          g.beginPath();
          for (let i = 0; i <= 40; i++) {
            const an = (i / 40) * TAU;
            const r = 80 + out(k) * 120 + Math.sin(an * 5 + ms * 0.012) * 9;
            g.lineTo(from.x + Math.cos(an) * r, from.y + Math.sin(an) * r * 1.1);
          }
          g.strokeStyle = INK;
          g.lineWidth = 15 * (1 - k) + 4;
          g.stroke();
          g.strokeStyle = SAP;
          g.lineWidth = 11 * (1 - k) + 1;
          g.stroke();
          g.restore();
        }
      });
      await Promise.all(hits.map(async (x, i) => {
        await tl.wait(i * 130);
        const top = { x: (from.x + x.p.x) / 2, y: Math.min(from.y, x.p.y) - 170 };
        const at = (t: number): Pt => mid(mid(from, top, t), mid(top, x.p, t), t);
        await run(400, (g, t, ms) => {
          for (let k = 5; k >= 0; k--) blob(g, at(clamp(t * t * 0.4 + t * 0.6 - k * 0.045)), 24 - k * 3.4, seed + i + k, ms, k % 2 ? '#6f8a2a' : SAP);
        });
        env.sfx('squelch');
        env.shake(0.5);
        void jolt(x, from, 18);
        const r = rng(seed + i * 3);
        const drops = Array.from({ length: 13 }, (_, k) => ({ a: (k / 13) * TAU + r(), d: x.box.w * (0.3 + r() * 0.55), s: 7 + r() * 15, run: r() * 70 }));
        void run(1100, (g, t, ms) => {
          g.globalAlpha = 1 - part(t, 0.65, 1);
          const o = out(part(t, 0, 0.12));
          for (const d of drops) {
            const p = { x: x.p.x + Math.cos(d.a) * d.d * o, y: x.p.y + Math.sin(d.a) * d.d * o + d.run * part(t, 0.15, 1) };
            line(g, [x.p, p], INK, d.s * 0.62 + 4);
            line(g, [x.p, p], '#7d9a30', d.s * 0.62);
            blob(g, p, d.s, seed + (d.a * 10 | 0), 0, SAP);
          }
          blob(g, x.p, x.box.w * 0.3 * o, seed + i, ms * 0.4, SAP);
        });
      }));
      await tl.wait(140);
      struck = hits.length > 0;
      break;
    }
    case 'PW_HEP': {
      // High-Energy Pulse: a flat wavefront; machines it crosses tear, roll and go dark.
      env.sfx('charge');
      await tl.wait(120);
      env.sfx('zap');
      kick(first?.p);
      const far = 1500;
      void run(720, (g, t) => {
        for (let k = 0; k < 4; k++) {
          const r = out(clamp(t - k * 0.035)) * far;
          g.beginPath();
          g.ellipse(from.x, from.y, r, r * 0.72, 0, 0, TAU);
          g.setLineDash(k ? [3, 13 + k * 8] : []);
          g.strokeStyle = k ? '#b6ecf5' : '#f4fdff';
          g.globalAlpha = (1 - t) * (k ? 0.8 : 1);
          g.lineWidth = k ? 5 : 3;
          g.stroke();
        }
      });
      await Promise.all(hits.map(async (x, i) => {
        await tl.wait(110 + i * 90);
        const N = 7;
        const r = rng(seed + i);
        const strips = Array.from({ length: N }, () => copy(x.uid));
        const el = env.el(x.uid)?.querySelector('.card-inner');
        if (el) tl.animate(el, [{ opacity: 0 }, { opacity: 0, offset: 0.98 }, { opacity: 1 }], { duration: 430, easing: 'linear' });
        await Promise.all(strips.map((s, k) => {
          if (s) s.style.clipPath = `inset(${(k / N) * 100}% -40% ${k === N - 1 ? -40 : ((N - 1 - k) / N) * 100}% -40%)`;
          return copyAnim(s, Array.from({ length: 7 }, (_, q) => ({ transform: `translateX(${q === 6 ? 0 : (r() - 0.5) * 78 * (1 - q / 7)}px)`, easing: 'steps(1)' })), 430, 'linear');
        }));
        env.sfx('down');
        await run(420, (g, t) => {
          // Like a tube switched off: black closes in on one bright line, then a point
          const b = x.box;
          const k = out(part(t, 0, 0.45));
          g.globalAlpha = 1 - part(t, 0.7, 1);
          g.fillStyle = 'rgba(6, 8, 10, 0.86)';
          g.beginPath();
          g.roundRect(b.x, b.y, b.w, b.h, 8);
          g.fill();
          const w = b.w * (1 - into(part(t, 0.45, 0.8)));
          const hh = Math.max(3, b.h * (1 - k));
          g.fillStyle = '#e9fbff';
          g.globalAlpha *= k;
          g.fillRect(b.x + (b.w - w) / 2, b.y + b.h / 2 - hh / 2, w, hh);
        });
      }));
      break;
    }
    case 'PW_MD': {
      // Mental Disrupter: nerves reach the mind, and it starts seeing double.
      env.sfx('psi');
      await run(480, (g, t, ms) => {
        for (const [i, x] of hits.entries()) for (let k = 0; k < 4; k++) tendril(g, from, { x: x.box.x + x.box.w * (0.2 + k * 0.2), y: x.box.y + x.box.h * 0.2 }, out(clamp(t * 1.3 - k * 0.07)), seed + i * 9 + k, ms, k % 2 ? '#2f6fae' : BLUE, 7 - k, 0.22);
      });
      await Promise.all(hits.map(async (x, i) => {
        await tl.wait(i * 80);
        const w = (s: number) => [0, 34, 12, 46, 20, 30, 0].map((d, q) => ({ transform: `translate(${s * d}px, ${(q % 2 ? -1 : 1) * s * d * 0.16}px) rotate(${s * d * 0.12}deg)`, opacity: q === 6 ? 0 : 0.55 }));
        void copyAnim(copy(x.uid), w(1), 900, 'ease-in-out');
        void copyAnim(copy(x.uid), w(-1), 900, 'ease-in-out');
        await run(900, (g, t, ms) => {
          g.globalAlpha = Math.sin(Math.PI * t);
          const p = { x: x.p.x, y: x.box.y + x.box.h * 0.3 };
          for (let k = 1; k < 8; k++) {
            g.beginPath();
            for (let q = 0; q <= 48; q++) {
              const a = (q / 48) * TAU;
              const r = k * 17 + Math.sin(a * 6 + ms * 0.011 * (k % 2 ? 1 : -1) + k) * 6;
              g.lineTo(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r * 0.8);
            }
            g.strokeStyle = k % 2 ? '#0b1c30' : '#a9d6ff';
            g.lineWidth = 3;
            g.stroke();
          }
          for (let k = 0; k < 4; k++) tendril(g, from, { x: x.box.x + x.box.w * (0.2 + k * 0.2), y: x.box.y + x.box.h * 0.2 }, 1 - part(t, 0.6, 0.95), seed + i * 9 + k, ms, k % 2 ? '#2f6fae' : BLUE, 7 - k, 0.22);
        });
      }));
      break;
    }
    case 'TR_GSF': {
      // Grankor Stasis Field: six struts drive in and lock; whatever is inside stops.
      if (!first) break;
      const b = first.box;
      const R = Math.hypot(b.w, b.h) * 0.56;
      const v = (k: number, r: number): Pt => ({ x: first.p.x + Math.cos((k / 6) * TAU + Math.PI / 6) * r, y: first.p.y + Math.sin((k / 6) * TAU + Math.PI / 6) * r });
      kick(first.p);
      for (let k = 0; k < 6; k++) setTimeout(() => env.sfx('clank'), tl.dur(150 + k * 85));
      const el = env.el(first.uid)?.querySelector('.card-inner');
      if (el) tl.animate(el, [{ filter: 'none' }, { filter: 'none', offset: 0.55 }, { filter: 'grayscale(0.9) brightness(1.5)', offset: 0.62 }, { filter: 'grayscale(0.8) brightness(0.9)' }], { duration: 1250, easing: 'linear' });
      await run(1250, (g, t, ms) => {
        const locked = part(t, 0.56, 0.62);
        g.globalAlpha = 1 - part(t, 0.9, 1);
        if (locked > 0) {
          g.save();
          g.beginPath();
          for (let k = 0; k < 6; k++) g.lineTo(v(k, R).x, v(k, R).y);
          g.clip();
          g.strokeStyle = 'rgba(206, 236, 242, 0.75)';
          g.lineWidth = 1.6;
          const s = 26;
          for (let y = -9; y < 10; y++) for (let x = -9; x < 10; x++) {
            const cx = first.p.x + (x + (y & 1) / 2) * s * 1.732;
            const cy = first.p.y + y * s * 1.5;
            if (Math.hypot(cx - first.p.x, cy - first.p.y) > R * 1.1 * out(locked)) continue;
            g.beginPath();
            for (let k = 0; k <= 6; k++) g.lineTo(cx + Math.sin((k / 6) * TAU) * s, cy + Math.cos((k / 6) * TAU) * s);
            g.stroke();
          }
          g.restore();
        }
        for (let k = 0; k < 6; k++) {
          const a = part(ms, k * 85, 150 + k * 85);
          if (a <= 0) continue;
          const rr = mix(R + 420, R, into(a)) + (a >= 1 ? Math.max(0, 9 - (ms - 150 - k * 85) * 0.08) : 0);
          const p = v(k, rr);
          const q = v(k + 1, rr);
          inked(g, [mid(p, q, 0.04), mid(p, q, 0.96)], '#8d97a3', 13);
          line(g, [mid(p, q, 0.08), mid(p, q, 0.92)], '#dfe6ec', 3);
          for (const z of [p, q]) pad(g, z, 8, STEEL);
        }
      });
      break;
    }
    case 'PW_IN': {
      // Interference Net: a weighted net, thrown and drawn tight.
      if (!first) break;
      kick(first.p);
      env.sfx('net');
      setTimeout(() => env.sfx('clank'), tl.dur(520));
      void tl.wait(500).then(() => anim(first.uid, [{ transform: 'none' }, { transform: 'scale(0.9) rotate(-3deg)', offset: 0.2 }, { transform: 'scale(0.96) rotate(2deg)', offset: 0.45 }, { transform: 'scale(0.93)', offset: 0.7 }, { transform: 'none' }], 700));
      await run(1300, (g, t) => {
        const fly = out(part(t, 0, 0.36));
        const shut = part(t, 0.36, 0.5);
        const o = mid(from, first.p, fly);
        const W = mix(30, first.box.w * 0.95, fly) * mix(1, 0.6, out(shut));
        const H = mix(30, first.box.h * 0.85, fly) * mix(1, 0.63, out(shut));
        g.globalAlpha = 1 - part(t, 0.88, 1);
        const N = 7;
        const at = (i: number, j: number): Pt => {
          const u = (i / N) * 2 - 1;
          const w = (j / N) * 2 - 1;
          const sag = (1 - shut) * 0.22 * Math.sin((u + w) * 4 + t * 26);
          const pinch = 1 - 0.12 * shut * (1 - Math.abs(u * w));
          return { x: o.x + (u * pinch + sag * w) * W, y: o.y + (w * pinch + sag * u) * H };
        };
        for (let i = 0; i <= N; i++) {
          inked(g, Array.from({ length: N + 1 }, (_, j) => at(i, j)), GREEN, 2.6);
          inked(g, Array.from({ length: N + 1 }, (_, j) => at(j, i)), GREEN, 2.6);
        }
        for (const [i, j] of [[0, 0], [N, 0], [0, N], [N, N], [3, 0], [3, N], [0, 3], [N, 3]] as const) pad(g, at(i, j), 7, STEEL);
      });
      break;
    }
    case 'PW_PS': {
      // Parasitic Snare: it creeps over, takes hold, and drinks.
      if (!first) break;
      env.sfx('squelch');
      const b = first.box;
      const grips = [0.06, 0.2, 0.36, 0.56, 0.7, 0.88].map((u) => edge(b, u));
      void tl.wait(620).then(() => anim(first.uid, [{ transform: 'none' }, { transform: 'scale(0.93, 0.97)', offset: 0.2 }, { transform: 'none', offset: 0.42 }, { transform: 'scale(0.89, 0.95)', offset: 0.65 }, { transform: 'none' }], 760));
      setTimeout(() => env.sfx('squelch'), tl.dur(640));
      await run(1450, (g, t, ms) => {
        const reach = part(t, 0, 0.4);
        const back = part(t, 0.85, 1);
        grips.forEach((q, i) => {
          tendril(g, from, q, out(clamp(reach * 1.4 - i * 0.07)) * (1 - back), seed + i, ms, i % 2 ? '#7d1c2c' : FLESH, 10, 0.16);
          const grab = part(t, 0.34 + i * 0.012, 0.48 + i * 0.012) * (1 - back);
          if (grab > 0) tendril(g, q, { x: 2 * first.p.x - q.x, y: q.y + (i % 2 ? 50 : -36) }, grab, seed + i + 40, ms, i % 2 ? '#7d1c2c' : FLESH, 8, 0.1);
        });
        const sip = part(t, 0.48, 0.86);
        if (sip > 0 && sip < 1) for (let k = 0; k < 7; k++) {
          const u = (sip * 2.2 + k / 7) % 1;
          const p = mid(first.p, from, u);
          blob(g, { x: p.x, y: p.y + Math.sin(u * 9 + k) * 12 }, 11 * Math.sin(Math.PI * u) + 3, seed + k, ms, RED);
        }
      });
      break;
    }
    case 'PW_CR': {
      // Creature Regenerate: a red helix climbs out of the grave and knits a body-shaped place for it.
      const a = centre(home?.discard ?? card);
      const dest = nextPlace();
      const b = centre(dest);
      env.sfx('bio');
      await run(1150, (g, t, ms) => {
        const grow = out(part(t, 0, 0.55));
        const n = 34;
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const nx = -(b.y - a.y) / len;
        const ny = (b.x - a.x) / len;
        g.globalAlpha = 1 - part(t, 0.82, 1);
        const strand = (s: number) => Array.from({ length: n + 1 }, (_, i): Pt => {
          const u = (i / n) * grow;
          const o = Math.sin(u * 22 - ms * 0.009 + s) * 26 * Math.sin(Math.PI * clamp(u * 1.02 + 0.02));
          const p = mid(a, b, u);
          return { x: p.x + nx * o, y: p.y + ny * o - Math.sin(Math.PI * u) * 60 };
        });
        const s1 = strand(0);
        const s2 = strand(Math.PI);
        for (let i = 2; i < n; i += 2) line(g, [s1[i]!, s2[i]!], '#7d1c2c', 4);
        inked(g, s1, RED, 7);
        inked(g, s2, '#ff9a8c', 5);
        const knit = part(t, 0.45, 0.9);
        const r = rng(seed);
        for (let i = 0; i < 26; i++) {
          const p = edge(dest, r());
          const q = edge(dest, r());
          const k = clamp(knit * 2 - i / 26);
          if (k > 0) line(g, upTo([p, mid({ x: p.x + (r() - 0.5) * 50, y: p.y }, q, 0.5), q], k), i % 4 ? FLESH : BONE, 3.4);
          else { r(); }
        }
      });
      break;
    }
    case 'PW_RR': {
      // Robo Refurb: traces run from the scrap to a frame on the bench, and a weld goes once around it.
      const a = centre(home?.discard ?? card);
      const dest = nextPlace();
      env.sfx('clank');
      const runs = [0.02, 0.3, 0.52, 0.78].map((u, i) => trace(a, edge(dest, u), seed + i));
      setTimeout(() => env.sfx('weld'), tl.dur(480));
      await run(1250, (g, t, ms) => {
        g.globalAlpha = 1 - part(t, 0.88, 1);
        for (const [i, p] of runs.entries()) {
          const k = upTo(p, out(part(t, i * 0.04, 0.4 + i * 0.03)));
          inked(g, k, GREEN, 3);
          pad(g, k[k.length - 1]!, 6, GREEN);
        }
        const w = part(t, 0.4, 0.88);
        if (w <= 0) return;
        const seam = Array.from({ length: 61 }, (_, i) => edge(dest, (i / 60) * w));
        inked(g, seam, STEEL, 6);
        for (let i = 0; i < 60 * w; i += 5) pad(g, edge(dest, i / 60), 5, '#8d97a3');
        const tip = edge(dest, w);
        const r = rng(seed + Math.floor(ms / 40));
        for (let i = 0; i < 12; i++) {
          const an = r() * TAU;
          const l = 14 + r() * 46;
          line(g, [tip, { x: tip.x + Math.cos(an) * l, y: tip.y + Math.sin(an) * l + 10 }], i % 3 ? '#ffe2a8' : '#ffffff', 2);
        }
        g.beginPath();
        g.arc(tip.x, tip.y, 8 + r() * 5, 0, TAU);
        g.fillStyle = '#ffffff';
        g.fill();
      });
      break;
    }
    case 'PW_EH': {
      // Equipment Hunter: brackets close on the deck, its cards riffle past, one is caught.
      const deck = home?.deck ?? card;
      const o = centre(deck);
      const up = o.y > 540 ? -1 : 1;
      env.sfx('charge');
      setTimeout(() => env.sfx('clank'), tl.dur(900));
      await run(1250, (g, t) => {
        const n = 9;
        const pick = 5;
        g.globalAlpha = 1 - part(t, 0.9, 1);
        const spot = (k: number): Pt => ({ x: o.x + 70 + k * 46, y: o.y + up * (60 + Math.sin((k / n) * Math.PI) * 120) });
        const card0 = (p: Pt, s: number, rot: number, on: boolean) => {
          g.save();
          g.translate(p.x, p.y);
          g.rotate(rot);
          g.beginPath();
          g.roundRect(-30 * s, -41 * s, 60 * s, 82 * s, 5);
          g.fillStyle = on ? '#3a2f18' : '#1c2027';
          g.fill();
          g.strokeStyle = on ? BRASS : '#6b717c';
          g.lineWidth = on ? 4 : 2;
          g.stroke();
          g.restore();
        };
        const lock = part(t, 0.6, 0.72);
        for (let k = 0; k < n; k++) {
          const m = out(part(t, 0.12 + k * 0.035, 0.42 + k * 0.035));
          if (m <= 0) continue;
          const gone = k === pick ? 0 : part(t, 0.62, 0.8);
          g.save();
          g.globalAlpha *= 1 - gone;
          card0(mid(o, spot(k), m), k === pick ? 1 + out(lock) * 0.35 : 1, (k - n / 2) * 0.09 * m, k === pick && lock > 0);
          g.restore();
        }
        const c0 = mid(o, spot(pick), out(part(t, 0.42, 0.66)));
        const s = mix(78, 62, out(lock)) - part(t, 0, 0.12) * 16;
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) inked(g, [{ x: c0.x + sx * s, y: c0.y + sy * s * 0.5 }, { x: c0.x + sx * s, y: c0.y + sy * s }, { x: c0.x + sx * s * 0.5, y: c0.y + sy * s }], BRASS, 5);
      });
      break;
    }
    case 'PW_EM': {
      // Equipment Mechanic: gears bite in the scrap heap and hand a part back.
      const o = centre(home?.discard ?? card);
      const to = hits[hits.length - 1]?.p ?? centre(home?.units ?? card);
      env.sfx('clank');
      for (const d of [260, 520]) setTimeout(() => env.sfx('clank'), tl.dur(d));
      const gear = (g: G, p: Pt, r: number, n: number, a: number, fill: string) => {
        const pts: Pt[] = [];
        for (let i = 0; i < n; i++) for (const [k, m] of [[0, 0.82], [0.22, 0.82], [0.32, 1], [0.68, 1], [0.78, 0.82]] as const) {
          const an = a + ((i + k) / n) * TAU;
          pts.push({ x: p.x + Math.cos(an) * r * m, y: p.y + Math.sin(an) * r * m });
        }
        poly(g, pts, fill, INK, 5);
        for (let i = 0; i < 5; i++) {
          const an = a + (i / 5) * TAU;
          g.beginPath();
          g.arc(p.x + Math.cos(an) * r * 0.5, p.y + Math.sin(an) * r * 0.5, r * 0.13, 0, TAU);
          g.fillStyle = INK;
          g.fill();
        }
        pad(g, p, r * 0.17, STEEL);
      };
      await run(1150, (g, t, ms) => {
        const s = out(part(t, 0, 0.16)) * (1 - into(part(t, 0.68, 0.84)));
        // They turn in clunks, not smoothly
        const step = Math.floor(ms / 260);
        const a = (step + out(part(ms % 260, 0, 110))) * (TAU / 12);
        if (s > 0.01) {
          gear(g, o, 88 * s, 12, a, '#9a7b46');
          gear(g, { x: o.x + 128 * s, y: o.y - 34 * s }, 52 * s, 7, -a * (12 / 7) + 0.22, '#7c828d');
        }
        const m = part(t, 0.6, 1);
        if (m > 0) {
          const p = mid(o, to, out(m));
          gear(g, { x: p.x, y: p.y - Math.sin(Math.PI * m) * 120 }, 26, 8, ms * 0.012, BRASS);
        }
      });
      break;
    }
    case 'PW_EF': {
      // Emergency Firewall: plates slam up in the pulse's path and its card is cut in two.
      const x = first ?? { uid: c.uid, box: card, p: from };
      env.sfx('clank');
      const w = { x: x.p.x + (from.x < x.p.x ? -1 : 1) * (x.box.w * 0.5 + 40), y: x.p.y };
      await run(420, (g, t) => {
        for (let i = 0; i < 9; i++) {
          const k = out(part(t, i * 0.05, i * 0.05 + 0.3));
          if (k <= 0) continue;
          const p = { x: w.x + ((i % 3) - 1) * 44, y: w.y + (Math.floor(i / 3) - 1) * 76 + ((i % 3) & 1) * 38 + (1 - k) * 160 };
          const pts = Array.from({ length: 6 }, (_, q): Pt => ({ x: p.x + Math.cos((q / 6) * TAU) * 40 * k, y: p.y + Math.sin((q / 6) * TAU) * 40 * k }));
          poly(g, pts, '#20342a', GREEN, 4);
        }
      });
      env.sfx('zap');
      env.shake(1.1);
      const el = env.el(x.uid)?.querySelector('.card-inner');
      if (el) tl.animate(el, [{ opacity: 0 }, { opacity: 0 }], { duration: 900 });
      const L = copy(x.uid);
      const R = copy(x.uid);
      if (L) L.style.clipPath = 'polygon(0 0, 70% 0, 18% 130%, 0 130%)';
      if (R) R.style.clipPath = 'polygon(70% 0, 100% 0, 100% 130%, 18% 130%)';
      void run(260, (g, t) => line(g, upTo([{ x: x.p.x + x.box.w * 0.55, y: x.box.y - 60 }, { x: x.p.x - x.box.w * 0.55, y: x.box.y + x.box.h + 60 }], out(t * 1.6)), '#ffffff', 13 * (1 - t), 'butt'));
      await Promise.all([
        copyAnim(L, [{ transform: 'none', opacity: 1 }, { transform: 'translate(-14px, 4px) rotate(-3deg)', opacity: 1, offset: 0.35 }, { transform: 'translate(-70px, 90px) rotate(-19deg)', opacity: 0 }], 880, EASE.inQuad),
        copyAnim(R, [{ transform: 'none', opacity: 1 }, { transform: 'translate(14px, -4px) rotate(3deg)', opacity: 1, offset: 0.35 }, { transform: 'translate(80px, 80px) rotate(21deg)', opacity: 0 }], 880, EASE.inQuad),
      ]);
      break;
    }
    case 'PW_SP': {
      // Salvage Protocol: the wreck is stripped and the good parts go back on the rack.
      const a = centre(home?.discard ?? card);
      const b = centre(home?.cus ?? card);
      env.sfx('clank');
      for (const d of [420, 560, 700]) setTimeout(() => env.sfx('clank'), tl.dur(d));
      const r = rng(seed);
      const bits = Array.from({ length: 10 }, (_, i) => ({ s: 13 + r() * 17, up: 90 + r() * 110, late: i * 0.045, spin: (r() - 0.5) * 12, o: (r() - 0.5) * 70, k: i % 3 }));
      await run(1050, (g, t) => {
        for (const q of bits) {
          const m = part(t, q.late, q.late + 0.52);
          if (m <= 0 || m >= 1) continue;
          const p = mid(a, { x: b.x + q.o, y: b.y }, m);
          p.y -= Math.sin(Math.PI * m) * q.up;
          g.save();
          g.translate(p.x, p.y);
          g.rotate(q.spin * m);
          g.fillStyle = ['#7c828d', '#58606c', '#9a7b46'][q.k]!;
          g.strokeStyle = INK;
          g.lineWidth = 3;
          g.beginPath();
          g.roundRect(-q.s, -q.s * 0.6, q.s * 2, q.s * 1.2, 3);
          g.fill();
          g.stroke();
          g.restore();
          for (const z of [-0.6, 0.6]) pad(g, { x: p.x + Math.cos(q.spin * m) * q.s * z, y: p.y + Math.sin(q.spin * m) * q.s * z }, 2.6, GREEN);
        }
        const f = part(t, 0.55, 1);
        if (f > 0) {
          g.globalAlpha = 1 - f;
          g.strokeStyle = GREEN;
          g.lineWidth = 4;
          const e = home?.cus ?? card;
          g.beginPath();
          g.roundRect(e.x - 8 - f * 16, e.y - 6 - f * 12, Math.min(e.w, 280) + 16 + f * 32, e.h + 12 + f * 24, 26);
          g.stroke();
        }
      });
      break;
    }
    case 'PW_MA': {
      // Modular Assembly: blocks leave the deck and click together, one after another.
      const a = centre(home?.deck ?? card);
      const box = first?.box ?? around(centre(home?.units ?? card), 130);
      const cell = box.w / 3;
      const slots = Array.from({ length: 9 }, (_, i): Pt => ({ x: box.x + cell * ((i % 3) + 0.5), y: box.y + box.h - cell * (Math.floor(i / 3) + 0.5) }));
      slots.forEach((_, i) => setTimeout(() => env.sfx('snap'), tl.dur(300 + i * 75)));
      await run(1250, (g, t, ms) => {
        g.globalAlpha = 1 - part(t, 0.88, 1);
        slots.forEach((q, i) => {
          const k = part(ms, i * 75, 300 + i * 75);
          if (k <= 0) return;
          const p = mid(a, q, into(k) * 0.4 + out(k) * 0.6);
          p.y -= Math.sin(Math.PI * k) * 90;
          const s = cell * 0.47 * (k >= 1 ? 1 + 0.18 * (1 - part(ms, 300 + i * 75, 400 + i * 75)) : 0.85);
          g.save();
          g.translate(p.x, p.y);
          g.rotate((1 - k) * 4);
          g.fillStyle = (i + Math.floor(i / 3)) % 2 ? '#4a4356' : '#5d5470';
          g.strokeStyle = INK;
          g.lineWidth = 3;
          g.beginPath();
          g.roundRect(-s, -s, s * 2, s * 2, 5);
          g.fill();
          g.stroke();
          g.strokeStyle = '#c9a5ff';
          g.lineWidth = 2;
          g.strokeRect(-s * 0.55, -s * 0.55, s * 1.1, s * 1.1);
          g.restore();
        });
      });
      break;
    }
    case 'PW_RC': {
      // Repair Circuit: fine green filigree runs in from the corners and closes a loop around the chassis.
      if (!first) break;
      const b = first.box;
      const ins: Box = { x: b.x - 9, y: b.y - 9, w: b.w + 18, h: b.h + 18 };
      const legs = [[b.x + 8, b.y + 8], [b.x + b.w - 8, b.y + 8], [b.x + b.w - 8, b.y + b.h - 8], [b.x + 8, b.y + b.h - 8]].flatMap(([x, y], i) => [0, 1].map((k) => trace({ x: x!, y: y! }, { x: first.p.x + (k ? 24 : -24) * (i % 2 ? 1 : -1), y: first.p.y + (i < 2 ? -20 : 26) }, seed + i * 5 + k)));
      env.sfx('weld');
      setTimeout(() => env.sfx('snap'), tl.dur(760));
      await run(300, (g, t) => inked(g, upTo(trace(from, edge(ins, 0.02), seed), out(t)), GREEN, 3));
      await run(1100, (g, t) => {
        g.globalAlpha = 1 - part(t, 0.85, 1);
        for (const [i, l] of legs.entries()) {
          const k = upTo(l, out(part(t, i * 0.02, 0.38 + i * 0.02)));
          inked(g, k, GREEN, 2.2);
          pad(g, k[k.length - 1]!, 4.5, GREEN);
        }
        const loop = part(t, 0.25, 0.6);
        for (const s of [0, 0.5]) if (loop > 0) inked(g, Array.from({ length: 41 }, (_, i) => edge(ins, s + (i / 80) * out(loop))), GREEN, 4);
        const shut = part(t, 0.6, 0.72);
        if (shut > 0 && shut < 1) line(g, Array.from({ length: 81 }, (_, i) => edge(ins, i / 80)), '#ffffff', 11 * (1 - shut));
      });
      break;
    }
    case 'PW_SJ': {
      // Signal Jam: its signal is drowned in noise, then pressed flat.
      if (!first) break;
      env.sfx('noise');
      setTimeout(() => env.sfx('down'), tl.dur(820));
      await run(1200, (g, t, ms) => {
        const a = { x: from.x, y: from.y };
        const len = Math.hypot(first.p.x - a.x, first.p.y - a.y) || 1;
        const n = { x: -(first.p.y - a.y) / len, y: (first.p.x - a.x) / len };
        const amp = 34 * (1 - out(part(t, 0.55, 0.72)));
        const mess = part(t, 0.15, 0.5);
        const r = rng(seed + Math.floor(ms / 45));
        const N = 90;
        const wave = Array.from({ length: N + 1 }, (_, i): Pt => {
          const u = i / N;
          const o = (Math.sin(u * 46 - ms * 0.02) * (1 - mess * 0.6) + (r() - 0.5) * 2.6 * mess) * amp * Math.sin(Math.PI * u) ** 0.5;
          const p = mid(a, first.p, u);
          return { x: p.x + n.x * o, y: p.y + n.y * o };
        });
        g.globalAlpha = 1 - part(t, 0.86, 1);
        inked(g, upTo(wave, out(part(t, 0, 0.2))), GREEN, 4);
        if (t > 0.18 && t < 0.72) {
          const b = first.box;
          for (let i = 0; i < 34; i++) {
            const y = b.y + r() * b.h;
            const x = b.x + r() * b.w * 0.8;
            g.fillStyle = r() > 0.5 ? '#e8ecef' : INK;
            g.fillRect(x, y, Math.min(10 + r() * 60, b.x + b.w - x), 3 + r() * 6);
          }
        } else if (t >= 0.72) {
          const b = first.box;
          const k = out(part(t, 0.72, 0.8));
          inked(g, upTo([{ x: b.x + b.w * 0.2, y: b.y + b.h * 0.3 }, { x: b.x + b.w * 0.8, y: b.y + b.h * 0.7 }], k), RED, 9);
          inked(g, upTo([{ x: b.x + b.w * 0.8, y: b.y + b.h * 0.3 }, { x: b.x + b.w * 0.2, y: b.y + b.h * 0.7 }], k), RED, 9);
        }
      });
      break;
    }
    case 'PW_M': {
      // Molting: the old hide splits down the back and drops away.
      if (!first) break;
      env.sfx('tear');
      const b = first.box;
      const seam = bolt({ x: first.p.x + 6, y: b.y - 4 }, { x: first.p.x - 6, y: b.y + b.h + 4 }, seed, 0.22);
      await run(320, (g, t) => {
        line(g, upTo(seam, out(t)), INK, 9);
        line(g, upTo(seam, out(t)), BONE, 3);
      });
      env.sfx('crunch');
      const pct = seam.map((p) => `${(((p.x - b.x) / b.w) * 100).toFixed(1)}% ${(((p.y - b.y) / b.h) * 100).toFixed(1)}%`);
      const L = copy(first.uid);
      const R = copy(first.uid);
      for (const s of [L, R]) if (s) s.style.filter = 'sepia(0.9) saturate(0.5) brightness(0.72)';
      if (L) L.style.clipPath = `polygon(0% 0%, ${pct.join(', ')}, ${pct[pct.length - 1]!.split(' ')[0]} 130%, 0% 130%)`;
      if (R) R.style.clipPath = `polygon(100% 0%, ${pct.join(', ')}, ${pct[pct.length - 1]!.split(' ')[0]} 130%, 100% 130%)`;
      const flakes = chips(seed, 24, () => seam[Math.floor(rng(seed + 3)() * seam.length)]!, -Math.PI / 2, 5, 330, 12, 900);
      void run(900, (g, t, ms) => drawChips(g, flakes, ms, t, '#8c7048', BONE));
      void anim(first.uid, [{ transform: 'scale(0.94)', filter: 'brightness(1.7)' }, { transform: 'scale(1.05)', filter: 'brightness(1.25)', offset: 0.35 }, { transform: 'none', filter: 'none' }], 760);
      await Promise.all([
        copyAnim(L, [{ transform: 'none', opacity: 1 }, { transform: 'translate(-34px, -6px) rotate(-8deg)', opacity: 1, offset: 0.35 }, { transform: 'translate(-96px, 130px) rotate(-38deg)', opacity: 0 }], 800, EASE.inQuad),
        copyAnim(R, [{ transform: 'none', opacity: 1 }, { transform: 'translate(34px, -6px) rotate(8deg)', opacity: 1, offset: 0.35 }, { transform: 'translate(96px, 130px) rotate(38deg)', opacity: 0 }], 800, EASE.inQuad),
      ]);
      break;
    }
    case 'PW_NG': {
      // Neural Grip: three leeches come in over the edge, latch on to the head and drink.
      if (!first) break;
      const b = first.box;
      const pink = '#d3558f';
      const bites = [-0.3, 0.02, 0.33].map((x, i): Pt => ({ x: first.p.x + x * b.w, y: b.y + b.h * (i === 1 ? 0.12 : 0.22) }));
      // A unit at the top of the table has no room above it: they come from the sides
      const low = b.y < 230;
      const from3 = bites.map((q, i): Pt => (low && i !== 1 ? { x: q.x + (i - 1) * 300, y: q.y + 70 } : { x: q.x + (i - 1) * 190 + (i === 1 ? 60 : 0), y: q.y - 260 + (i === 1 ? -40 : 30) }));
      env.sfx('squelch');
      for (const d of [430, 520, 610]) setTimeout(() => env.sfx('squelch'), tl.dur(d));
      setTimeout(() => void swell(first.uid, 3, 640), tl.dur(560));
      await run(1300, (g, t, ms) => {
        g.globalAlpha = 1 - part(t, 0.9, 1);
        bites.forEach((q, i) => {
          const k = out(part(t, i * 0.06, 0.34 + i * 0.06));
          if (k <= 0) return;
          const o = from3[i]!;
          const head = mid(o, q, k);
          // The body follows its own head, wriggling less once it has hold
          const len = 150 - 60 * part(t, 0.4, 0.6);
          const d = Math.hypot(q.x - o.x, q.y - o.y) || 1;
          const u = { x: (o.x - q.x) / d, y: (o.y - q.y) / d };
          const body = Array.from({ length: 19 }, (_, j): { p: Pt; r: number } => {
            const s = j / 18;
            const w = Math.sin(s * 7 - ms * 0.016 + i * 2) * 20 * s * (1.2 - 0.5 * part(t, 0.35, 0.5));
            // What it drinks runs down it as a bulge
            const gulp = t > 0.4 ? Math.max(0, 1 - Math.abs(((ms * 0.0021 + i * 0.3) % 1) - s) * 6) * 6 : 0;
            return { p: { x: head.x + u.x * len * s - u.y * w, y: head.y + u.y * len * s + u.x * w }, r: 5 + Math.sin(Math.PI * Math.min(1, s * 0.82 + 0.16)) * 12 + gulp };
          });
          for (const [grow, fill] of [[4, INK], [0, pink]] as const) for (const x of body) {
            g.beginPath();
            g.arc(x.p.x, x.p.y, x.r + grow, 0, TAU);
            g.fillStyle = fill;
            g.fill();
          }
          for (const x of body.slice(2, -2)) {
            g.beginPath();
            g.arc(x.p.x - 3, x.p.y - 4, x.r * 0.28, 0, TAU);
            g.fillStyle = '#ffb9da';
            g.fill();
          }
          if (k >= 1) pad(g, q, 9 + Math.sin(ms * 0.02 + i) * 2, BLUE);
        });
      });
      break;
    }
    case 'PW_PG': {
      // Purge: it swells, roars, and whatever lived in it is thrown out in every direction.
      if (!first) break;
      const o = first.p;
      const R = first.box.h * 0.5;
      const cast = Array.from({ length: 7 }, (_, i) => {
        const a = -Math.PI / 2 + (i - 3) * 0.72 + ((seed >> i) % 7) * 0.03;
        return { a, far: R * (2.1 + ((seed >> (i + 3)) % 5) * 0.16), spin: (i % 2 ? 1 : -1) * (5 + (i % 3)), leech: i % 2 === 0 };
      });
      const bits = chips(seed, 30, () => ({ x: o.x, y: o.y - R * 0.3 }), -Math.PI / 2, 5.4, 640, 9);
      env.sfx('charge');
      void swell(first.uid, 3, 520);
      setTimeout(() => { env.sfx('tear'); env.sfx('squelch'); env.shake(1); void anim(first.uid, [{ transform: 'scale(1.24, 1.16)' }, { transform: 'scale(0.96, 1.02)', offset: 0.4 }, { transform: 'none' }], 460); }, tl.dur(520));
      await run(1350, (g, t, ms) => {
        g.globalAlpha = 1 - part(t, 0.88, 1);
        // Something moves under the skin before it breaks out
        if (ms < 520) for (let i = 0; i < 3; i++) blob(g, { x: o.x + Math.sin(ms * 0.012 + i * 2.1) * first.box.w * 0.26, y: o.y - R * 0.2 + Math.cos(ms * 0.009 + i * 1.7) * R * 0.34 }, 9 + 5 * (ms / 520), seed + i, ms, '#5b2a63');
        const k = part(ms, 520, 1250);
        if (k <= 0) return;
        for (const s of [0, 0.12, 0.24]) {
          const q = out(part(k, s, 0.6 + s));
          if (q > 0 && q < 1) {
            g.beginPath();
            g.arc(o.x, o.y - R * 0.2, R * (0.4 + q * 1.7), 0, TAU);
            g.strokeStyle = '#c79bff';
            g.lineWidth = 9 * (1 - q);
            g.stroke();
          }
        }
        drawChips(g, bits, ms - 520, k, '#8d86a8', '#e6defa');
        for (const c of cast) {
          const q = out(part(k, 0, 0.85));
          const p = { x: o.x + Math.cos(c.a) * c.far * q, y: o.y - R * 0.2 + Math.sin(c.a) * c.far * q + 260 * k * k };
          const turn = c.a + c.spin * q;
          const len = c.leech ? 30 : 14;
          const pts = Array.from({ length: 7 }, (_, j): Pt => {
            const s = j / 6 - 0.5;
            const w = Math.sin(s * 6 + ms * 0.03) * 8;
            return { x: p.x + Math.cos(turn) * s * len * 2 - Math.sin(turn) * w, y: p.y + Math.sin(turn) * s * len * 2 + Math.cos(turn) * w };
          });
          line(g, pts, INK, c.leech ? 22 : 14);
          line(g, pts, c.leech ? '#d3558f' : '#a6e22e', c.leech ? 14 : 7);
        }
      });
      break;
    }
    case 'PW_SR': {
      // Stamping Press: a head of steel comes down twice, and each stroke leaves a piece of armour glowing.
      const o = centre(home?.units ?? card);
      const w = 190;
      const beat = [330, 830];
      for (const d of beat) setTimeout(() => { env.sfx('clank'); env.sfx('slam'); env.shake(0.9); }, tl.dur(d));
      const spray = beat.map((_, i) => chips(seed + i, 26, () => ({ x: o.x + (i ? 1 : -1) * 20, y: o.y + 34 }), -Math.PI / 2, 2.6, 620, 9));
      await run(1350, (g, t, ms) => {
        g.globalAlpha = 1 - part(t, 0.88, 1);
        const up = (at: number) => { const d = ms - at; return d < -190 ? 1 : d < 0 ? (-d / 190) ** 0.5 : d < 120 ? 0 : out(part(d, 120, 380)); };
        const lift = Math.min(up(beat[0]!), up(beat[1]!));
        const y = o.y - 24 - lift * 210;
        // Anvil, blank, ram
        poly(g, [{ x: o.x - w * 0.75, y: o.y + 50 }, { x: o.x + w * 0.75, y: o.y + 50 }, { x: o.x + w * 0.6, y: o.y + 96 }, { x: o.x - w * 0.6, y: o.y + 96 }], '#3a3f48', INK, 6);
        const heat = Math.max(0, 1 - part(ms, beat[1]!, beat[1]! + 420) * 0.6);
        const n = ms < beat[0]! ? 0 : ms < beat[1]! ? 1 : 2;
        for (let i = 0; i < Math.max(1, n); i++) {
          const x = o.x + (n === 2 ? (i ? 52 : -52) : 0);
          const s = n ? 1 : 0.7;
          poly(g, n ? [{ x: x - 44, y: o.y + 48 }, { x: x - 36, y: o.y + 8 }, { x: x - 12, y: o.y + 20 }, { x: x + 12, y: o.y + 20 }, { x: x + 36, y: o.y + 8 }, { x: x + 44, y: o.y + 48 }] : [{ x: x - 60 * s, y: o.y + 48 }, { x: x - 60 * s, y: o.y + 22 }, { x: x + 60 * s, y: o.y + 22 }, { x: x + 60 * s, y: o.y + 48 }], heat > 0.5 ? '#ff9a3c' : '#c9732e', '#5a2407', 4);
        }
        poly(g, [{ x: o.x - 26, y: y - 330 }, { x: o.x + 26, y: y - 330 }, { x: o.x + 26, y: y - 70 }, { x: o.x - 26, y: y - 70 }], STEEL, INK, 6);
        poly(g, [{ x: o.x - w * 0.62, y: y - 74 }, { x: o.x + w * 0.62, y: y - 74 }, { x: o.x + w * 0.54, y: y + 26 }, { x: o.x - w * 0.54, y: y + 26 }], '#6d747f', INK, 7);
        line(g, [{ x: o.x - w * 0.52, y: y - 54 }, { x: o.x + w * 0.52, y: y - 54 }], BRASS, 8);
        beat.forEach((at, i) => {
          const s = part(ms, at, at + 700);
          if (s > 0 && s < 1) drawChips(g, spray[i]!, ms - at, s, '#ff8a2c', '#ffe9b0');
          const f = part(ms, at, at + 110);
          if (f > 0 && f < 1) line(g, [{ x: o.x - w * 0.8, y: o.y + 30 }, { x: o.x + w * 0.8, y: o.y + 30 }], '#fff3d0', 26 * (1 - f));
        });
      });
      break;
    }
    case 'PW_FE': {
      // Forced Evolution: a helix winds round the creature and it grows in lurches.
      if (!first) break;
      const b = first.box;
      env.sfx('bio');
      void swell(first.uid, 3, 1100);
      await run(1150, (g, t, ms) => {
        const k = out(part(t, 0, 0.35)) * (1 - into(part(t, 0.78, 1)));
        for (const [s, col, w] of [[0, RED, 8], [Math.PI, '#ff9a8c', 5]] as const) {
          for (let i = 0; i < 46 * k; i++) {
            const at = (q: number): { p: Pt; front: boolean } => {
              const a = (q / 46) * TAU * 2.6 + s - ms * 0.006;
              return { p: { x: first.p.x + Math.cos(a) * b.w * 0.62, y: b.y + b.h + 24 - (q / 46) * (b.h + 48) + Math.sin(a) * 13 }, front: Math.sin(a) > 0 };
            };
            const p = at(i);
            const q = at(i + 1.15);
            if (p.front) inked(g, [p.p, q.p], col, w);
            else if (Math.abs(p.p.x - first.p.x) > b.w * 0.5) line(g, [p.p, q.p], '#5c1420', w);
          }
        }
      });
      break;
    }
    case 'PW_CI': {
      // Cannibalistic Instinct: the meal was the cost (see `devour`); now it goes to muscle.
      if (first) {
        env.sfx('bio');
        await swell(first.uid, 2, 700);
      }
      break;
    }
    case 'PW_BR': {
      // Brood Recall: the young crawl back out of the pile to you.
      const a = centre(home?.discard ?? card);
      const b = centre(home?.hand ?? card);
      env.sfx('bio');
      const n = Math.max(1, Math.min(2, c.targets.length || c.ahead.filter((e) => e.type === 'CardReturnedToHand').length));
      await run(1100, (g, t, ms) => {
        for (let w = 0; w < n; w++) {
          const head = part(t, w * 0.12, 0.88 + w * 0.12);
          for (let k = 11; k >= 0; k--) {
            const u = clamp(head * 1.12 - k * 0.02);
            if (u <= 0 || u >= 1) continue;
            const p = mid(a, { x: b.x + (w ? 90 : -40), y: b.y }, u);
            p.y += Math.sin(u * 16 + w * 2) * 26 - Math.sin(Math.PI * u) * 70;
            for (const s of [-1, 1]) line(g, [p, { x: p.x + Math.cos(ms * 0.03 + k) * 10, y: p.y + s * 25 }], INK, 4);
            blob(g, p, (k ? 15 - k * 0.7 : 18), seed + k, ms, k ? (k % 2 ? '#c98f5e' : '#a86d42') : FLESH);
          }
        }
      });
      break;
    }
    case 'PW_UC': {
      // Unstable Carapace: plates slam on around the edges and don't sit quite still.
      if (!first) break;
      const b = first.box;
      const spots = [0.1, 0.27, 0.42, 0.6, 0.77, 0.92];
      spots.forEach((_, i) => setTimeout(() => env.sfx('crunch'), tl.dur(130 + i * 90)));
      void tl.wait(640).then(() => anim(first.uid, Array.from({ length: 11 }, (_, k) => ({ transform: k % 10 ? `translate(${k % 2 ? 4 : -4}px, ${k % 3 ? -2 : 3}px)` : 'none' })), 480, 'linear'));
      await run(1250, (g, t, ms) => {
        g.globalAlpha = 1 - part(t, 0.86, 1);
        spots.forEach((u, i) => {
          const k = into(part(ms, i * 90, 130 + i * 90));
          if (k <= 0) return;
          const e = edge(b, u);
          const a = Math.atan2(e.y - first.p.y, e.x - first.p.x);
          const j = ms > 640 ? Math.sin(ms * 0.09 + i * 2) * 4 : 0;
          const p = { x: e.x + Math.cos(a) * ((1 - k) * 260 + j), y: e.y + Math.sin(a) * ((1 - k) * 260 + j) };
          const at = (x: number, y: number): Pt => ({ x: p.x + Math.cos(a) * x - Math.sin(a) * y, y: p.y + Math.sin(a) * x + Math.cos(a) * y });
          poly(g, [at(-22, -46), at(10, -34), at(26, 0), at(10, 34), at(-22, 46), at(-12, 0)], i % 2 ? '#6d3b2a' : '#8a4c32', INK, 4);
          line(g, [at(-8, -30), at(12, 0), at(-8, 30)], '#d59a6a', 3);
        });
      });
      break;
    }
    case 'PW_C':
    case 'PW_ES': {
      const uid = first?.uid;
      const mate = uid ? env.view.cards[uid]?.stackPartner ?? c.targets[1] : undefined;
      const mb = env.at(mate);
      if (!first || !mb || !uid || !mate) break;
      const other = { uid: mate, box: mb, p: centre(mb) };
      const [L, R] = first.p.x < other.p.x ? [first, other] : [other, first];
      const x0 = (L.box.x + L.box.w + R.box.x) / 2;
      const top = L.box.y;
      const tall = L.box.h;
      if (c.cardId === 'PW_C') {
        // Crosslink: two strands stitch the pair together, and pull.
        env.sfx('bio');
        setTimeout(() => env.sfx('snap'), tl.dur(720));
        void tl.wait(700).then(() => Promise.all([anim(L.uid, [{ transform: 'none' }, { transform: 'translateX(12px)', offset: 0.3 }, { transform: 'none' }], 420), anim(R.uid, [{ transform: 'none' }, { transform: 'translateX(-12px)', offset: 0.3 }, { transform: 'none' }], 420)]));
        await run(1250, (g, t, ms) => {
          const k = out(part(t, 0, 0.5));
          const wide = L.box.w * 0.42 * (1 - 0.35 * part(t, 0.55, 0.64));
          g.globalAlpha = 1 - part(t, 0.86, 1);
          const strand = (s: number) => Array.from({ length: 41 }, (_, i): Pt => ({ x: x0 + Math.sin((i / 40) * 13 + s) * wide, y: top + (i / 40) * k * tall }));
          const a = strand(0);
          const b = strand(Math.PI);
          for (let i = 2; i < 40; i += 3) line(g, [a[i]!, b[i]!], '#2b333d', 5);
          inked(g, a, GREEN, 7);
          inked(g, b, BLUE, 7);
          for (let i = 4; i < 40 * k; i += 6) pad(g, a[i]!, 5 + Math.sin(ms * 0.01 + i), STEEL);
        });
      } else {
        // Emergency Separation: bolts blow, rams shove the pair apart, steam goes up.
        env.sfx('clank');
        await run(280, (g, t) => line(g, upTo([{ x: x0, y: top - 24 }, { x: x0, y: top + tall + 24 }], out(t)), '#ffffff', 6, 'butt'));
        env.sfx('slam');
        env.shake(0.9);
        void anim(L.uid, [{ transform: 'none' }, { transform: 'translateX(-46px) rotate(-3deg)', offset: 0.25 }, { transform: 'none' }], 760);
        void anim(R.uid, [{ transform: 'none' }, { transform: 'translateX(46px) rotate(3deg)', offset: 0.25 }, { transform: 'none' }], 760);
        const r = rng(seed);
        const steam = Array.from({ length: 16 }, () => ({ y: top + r() * tall, d: r() > 0.5 ? 1 : -1, l: 60 + r() * 110, w: 5 + r() * 11 }));
        await run(760, (g, t) => {
          const push = Math.sin(Math.PI * clamp(t * 1.15)) ** 0.5 * 46;
          for (const y of [0.22, 0.5, 0.78]) {
            inked(g, [{ x: x0 - push, y: top + tall * y }, { x: x0 + push, y: top + tall * y }], STEEL, 10);
            for (const s of [-1, 1]) inked(g, [{ x: x0 + s * push, y: top + tall * y - 17 }, { x: x0 + s * push, y: top + tall * y + 17 }], '#8d97a3', 9);
          }
          g.globalAlpha = 0.8 * (1 - t);
          for (const s of steam) line(g, [{ x: x0 + s.d * out(Math.max(0, t - 0.2)) * s.l, y: s.y - t * 30 }, { x: x0 + s.d * out(t) * s.l, y: s.y - t * 46 }], '#d9dce0', s.w * (1 - t));
        });
      }
      break;
    }
    default: {
      // Anything new: a struck line to its target and a jolt.
      env.sfx('spell');
      if (first) {
        await run(260, (g, t) => inked(g, upTo([from, first.p], out(t)), BRASS, 7 * (1 - t) + 2));
        await jolt(first, from, 14);
      } else await tl.wait(300);
    }
  }
  settle();
  return struck;
}
