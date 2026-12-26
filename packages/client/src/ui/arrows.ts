/**
 * The aiming arrow: from the unit you picked to the pointer (or the thing under it), with an optional
 * forecast at its tip. Drawn as one tapered ribbon with a dark edge, in stage coordinates.
 */
import { h, svg } from './dom';

export type AimKind = 'attack' | 'block' | 'stack' | 'gear' | 'odds' | 'free';
type Pt = { x: number; y: number };

export class Aim {
  readonly el = h('div', { class: 'aim-layer', 'aria-hidden': 'true' });
  private art = svg('<svg viewBox="0 0 1920 1080"><path class="aim-edge"/><path class="aim-body"/><path class="aim-flow"/><path class="aim-head"/></svg>');
  private tip = h('div', { class: 'aim-tip' });
  on = false;

  constructor() {
    this.el.append(this.art, this.tip);
  }

  show(from: Pt, to: Pt, kind: AimKind, locked = false, tip: Node | string | null = null): void {
    this.on = true;
    this.el.className = `aim-layer on ${kind}${locked ? ' locked' : ''}`;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy);
    if (len < 24) return this.hide();
    // Bow away from the straight line so it reads as thrown, not ruled
    const bow = Math.min(90, len * 0.18) * (dx >= 0 ? 1 : -1);
    const c = { x: from.x + dx / 2 + (dy / len) * -bow * 0.6, y: from.y + dy / 2 - Math.abs(bow) * 0.5 };
    const end = Math.atan2(to.y - c.y, to.x - c.x);
    const neck = { x: to.x - Math.cos(end) * 30, y: to.y - Math.sin(end) * 30 };
    const at = (t: number): Pt => ({ x: (1 - t) ** 2 * from.x + 2 * t * (1 - t) * c.x + t * t * neck.x, y: (1 - t) ** 2 * from.y + 2 * t * (1 - t) * c.y + t * t * neck.y });
    const ribbon = (w0: number, w1: number): string => {
      const l: string[] = [];
      const r: string[] = [];
      for (let i = 0; i <= 20; i++) {
        const t = i / 20;
        const p = at(t);
        const q = at(Math.min(1, t + 0.02));
        const o = at(Math.max(0, t - 0.02));
        const n = Math.atan2(q.y - o.y, q.x - o.x) + Math.PI / 2;
        const w = w0 + (w1 - w0) * t;
        l.push(`${(p.x + Math.cos(n) * w).toFixed(1)} ${(p.y + Math.sin(n) * w).toFixed(1)}`);
        r.unshift(`${(p.x - Math.cos(n) * w).toFixed(1)} ${(p.y - Math.sin(n) * w).toFixed(1)}`);
      }
      return `M${l.join('L')}L${r.join('L')}Z`;
    };
    const p = (a: number, d: number) => `${(neck.x + Math.cos(end + a) * d).toFixed(1)} ${(neck.y + Math.sin(end + a) * d).toFixed(1)}`;
    const set = (cls: string, d: string) => this.art.querySelector(cls)!.setAttribute('d', d);
    set('.aim-edge', ribbon(5, 12));
    set('.aim-body', ribbon(2.5, 8.5));
    set('.aim-flow', `M${from.x} ${from.y}Q${c.x} ${c.y} ${neck.x} ${neck.y}`);
    set('.aim-head', `M${p(0, 34)}L${p(2.0, 27)}L${p(Math.PI, 3)}L${p(-2.0, 27)}Z`);
    this.tip.replaceChildren(...(tip ? [tip] : []));
    this.tip.style.transform = `translate(${Math.min(1420, Math.max(120, to.x))}px, ${to.y < 110 ? to.y + 46 : to.y - 46}px) translate(-50%, ${to.y < 110 ? '0' : '-100%'})`;
  }

  hide(): void {
    this.on = false;
    this.el.className = 'aim-layer';
  }
}
