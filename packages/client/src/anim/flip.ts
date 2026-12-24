/**
 * FLIP (First, Last, Invert, Play): cards move between containers by measuring their old
 * and new rects and animating only the transform delta (§6.2). Layout stays correct and the
 * motion stays on the compositor.
 */
import { DUR, EASE, type Timeline } from './timeline';

export interface Snap {
  /** Centre in stage coordinates (the 1920x1080 design space). */
  cx: number;
  cy: number;
  /** Untransformed layout width (for scale). */
  w: number;
  /** Its turn and scale; where it is, is in cx/cy. */
  transform: string;
  faceUp: boolean;
  /** Equipment: the unit it hangs from. */
  on?: string;
}

export function stageScale(): number {
  const st = document.getElementById('stage');
  if (!st) return 1;
  return st.getBoundingClientRect().width / 1920 || 1;
}

export function stageOrigin(): { x: number; y: number; s: number } {
  const st = document.getElementById('stage')!;
  const r = st.getBoundingClientRect();
  return { x: r.left, y: r.top, s: r.width / 1920 || 1 };
}

/** Screen rect -> stage-space rect. */
export function toStage(r: DOMRect): { x: number; y: number; w: number; h: number; cx: number; cy: number } {
  const o = stageOrigin();
  const x = (r.left - o.x) / o.s;
  const y = (r.top - o.y) / o.s;
  const w = r.width / o.s;
  const h = r.height / o.s;
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
}

/** The unit a piece of Equipment hangs from. */
const hostOf = (el: HTMLElement) => (el.classList.contains('equip') && el.nextElementSibling?.classList.contains('unit') ? (el.nextElementSibling as HTMLElement).dataset.uid : undefined);

export function snap(el: HTMLElement): Snap {
  const r = toStage(el.getBoundingClientRect());
  return { cx: r.cx, cy: r.cy, w: el.offsetWidth || 1, transform: turnOf(el).turn, faceUp: !el.classList.contains('face-down'), on: hostOf(el) };
}

/** An element's own transform, its shift apart from its turn and scale (cx/cy already include the shift). */
function turnOf(el: HTMLElement): { full: string; turn: string; x: number; y: number } {
  const t = getComputedStyle(el).transform;
  if (t === 'none') return { full: '', turn: '', x: 0, y: 0 };
  const m = new DOMMatrix(t);
  const { m41: x, m42: y } = m;
  m.m41 = 0;
  m.m42 = 0;
  return { full: t, turn: m.isIdentity ? '' : m.toString(), x, y };
}

export interface FlipOpts {
  duration?: number;
  easing?: string;
  /** Lift the card on an arc (stage px) through the midpoint. */
  arc?: number;
  /** Start paused (pinned at its old position) until .play() is called. */
  paused?: boolean;
  /** Animate the card face from back to front during the move. */
  flipFace?: boolean;
  delay?: number;
  /** Extra scale bump at landing. */
  land?: boolean;
}

/** Animate `el` from a previous snapshot to where it is now. Equipment still on the same unit goes where that unit goes (Timeline.animate). */
export function flipFrom(tl: Timeline, el: HTMLElement, first: Pick<Snap, 'cx' | 'cy' | 'w' | 'transform' | 'on'>, opts: FlipOpts = {}): Animation | null {
  if (first.on && first.on === hostOf(el)) return null;
  const last = { ...snap(el), ...turnOf(el) };
  const dx = first.cx - last.cx;
  const dy = first.cy - last.cy;
  const s = first.w / (last.w || 1);
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(s - 1) < 0.01 && first.transform === last.transform && !opts.flipFace) return null;
  const from = `translate(${dx + last.x}px, ${dy + last.y}px) scale(${s}) ${first.transform}`;
  const to = last.full || 'none';
  const frames: Keyframe[] = [{ transform: from, offset: 0 }];
  if (opts.arc) frames.push({ transform: `translate(${dx / 2}px, ${dy / 2 - opts.arc}px) scale(${(s + 1) / 2 * 1.08}) ${last.full}`, offset: 0.5 });
  if (opts.land) frames.push({ transform: `scale(1.08) ${last.full}`, offset: 0.82 });
  frames.push({ transform: to, offset: 1 });
  const anim = tl.animate(el, frames, { duration: opts.duration ?? DUR.travel, easing: opts.easing ?? EASE.outQuint, fill: 'backwards', delay: opts.delay });
  if (opts.flipFace) flipFace(tl, el, opts.duration ?? DUR.travel, opts.paused, opts.delay);
  if (opts.paused) anim.pause();
  return anim;
}

/** 3D flip of the card face (back -> front) with a specular sweep; cross-fade when 3D flip is off. */
export function flipFace(tl: Timeline, el: HTMLElement, duration: number = DUR.flip, paused = false, delay = 0): Animation | null {
  const inner = el.querySelector('.card-inner') as HTMLElement | null;
  if (!inner) return null;
  const threeD = document.documentElement.dataset.flip !== 'fade';
  let a: Animation;
  if (threeD) {
    a = tl.animate(inner, [
      { transform: 'rotateY(180deg) translateZ(0px)' },
      { transform: 'rotateY(180deg) translateZ(30px)', offset: 0.25 },
      { transform: 'rotateY(90deg) translateZ(40px)', offset: 0.6 },
      { transform: 'rotateY(0deg) translateZ(0px)' },
    ], { duration, easing: EASE.inOutQuart, fill: 'backwards', delay });
    const sheen = document.createElement('div');
    sheen.className = 'sheen';
    el.appendChild(sheen);
    const s = tl.animate(sheen, [{ transform: 'translateX(-120%)', opacity: 0 }, { opacity: 0.9, offset: 0.55 }, { transform: 'translateX(120%)', opacity: 0 }], { duration, easing: EASE.inOutQuart, fill: 'backwards', delay });
    s.finished.finally(() => sheen.remove()).catch(() => {});
    if (paused) s.pause();
  } else {
    a = tl.animate(inner, [{ opacity: 0 }, { opacity: 1 }], { duration: duration * 0.6, easing: EASE.outCubic, fill: 'backwards', delay });
  }
  if (paused) a.pause();
  return a;
}
