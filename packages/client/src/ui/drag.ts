/**
 * Drag-and-drop for everything click-to-select does (§8): play cards, target Equipment and
 * Powers, move Equipment, stack (drag a unit onto its partner), declare attackers (carry them to the
 * battlefield, in the order they should fight) and assign blockers (aim an arrow at an attacker).
 * A carried card follows the hand with a little weight and stays where it was let go until the
 * animation that plays it takes over, so it never jumps back first. Clicks keep working.
 */
import type { Board, CardCtx } from '../render/board';
import { speedFactor } from '../settings';
import { flipFrom, snap, toStage, type Snap } from '../anim/flip';
import { EASE, type Timeline } from '../anim/timeline';
import type { AimKind } from './arrows';
import type { Controller, DragSpec } from './controller';
import { h } from './dom';

export interface AimHooks {
  /** Draw the arrow from a unit to the pointer or a target. */
  aim(from: HTMLElement, x: number, y: number, target: HTMLElement | null, kind: AimKind): void;
  done(): void;
  /** A unit is carried across an enemy one (null: no longer). */
  peek(uid: string, over: HTMLElement | null): void;
  /** A unit was dropped on an enemy one just to compare them. */
  odds(uid: string, other: string): void;
  /** Is a batch of events playing or waiting? (A dropped card then waits for its turn.) */
  busy(): boolean;
}

// Movement (px) before a press becomes a drag; small hand jitter stays a click.
const THRESHOLD = 12;
// A drag let go this close to where it began was meant as a click.
const JITTER = 30;

export class DragManager {
  active = false;
  private suppressClick = false;
  private start: { x: number; y: number; ctx: CardCtx; el: HTMLElement; spec: DragSpec } | null = null;
  private proxy: HTMLElement | null = null;
  private arrow = false;
  private hoverTarget: HTMLElement | null = null;
  /** Dropped and waiting for the game to take it. */
  private held: { uid: string; proxy: HTMLElement; from: Snap } | null = null;
  /** The cards in hand: one, or both of a Stack. */
  private carried: HTMLElement[] = [];
  /** Follow-through: where the card is, where it is going, and the grab offset that eases away. */
  private at = { x: 0, y: 0, vx: 0, vy: 0, k: 1 };
  private to = { x: 0, y: 0 };
  private raf = 0;
  /** Lanes already on the battlefield and where they stood when the drag began. */
  private lanes: { el: HTMLElement; x: number }[] = [];
  private lane = -1;
  private onMove = (e: PointerEvent) => this.move(e);
  private onUp = (e: PointerEvent) => void this.up(e);
  private onCancel = () => this.cancel();

  constructor(private host: HTMLElement, private board: Board, private controller: Controller, private tl: Timeline, private aims: AimHooks) {
    host.addEventListener('pointerdown', (e) => this.down(e));
  }

  dispose(): void {
    this.cancel();
    this.release();
  }

  /** True once if the last pointer interaction was a drag (so the click is ignored). */
  consumeClick(): boolean {
    const s = this.suppressClick;
    this.suppressClick = false;
    return s;
  }

  private down(e: PointerEvent): void {
    // A drag dropped on empty stone sends no click of its own; the next one must not be swallowed for it.
    this.suppressClick = false;
    if (e.button !== 0 || this.held) return;
    const el = (e.target as HTMLElement).closest('.card') as HTMLElement | null;
    const ctx = el ? ((el as any).__ctx as CardCtx | undefined) : undefined;
    if (!el || !ctx) return;
    const spec = this.controller.dragSpec(ctx);
    if (!spec) return;
    this.start = { x: e.clientX, y: e.clientY, ctx, el, spec };
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp, { once: true });
    window.addEventListener('pointercancel', this.onCancel, { once: true });
  }

  private move(e: PointerEvent): void {
    const st = this.start;
    if (!st) return;
    if (!this.active) {
      if (Math.hypot(e.clientX - st.x, e.clientY - st.y) < THRESHOLD) return;
      this.begin();
    }
    const o = toStage(new DOMRect(e.clientX, e.clientY, 0, 0));
    this.to = { x: o.x, y: o.y };
    // Hit-test drop targets under the pointer (proxy has pointer-events: none).
    const under = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const target = this.targetFrom(under);
    if (target !== this.hoverTarget) {
      this.hoverTarget?.classList.remove('drop-hover');
      this.hoverTarget = target;
      target?.classList.add('drop-hover');
    }
    this.openGap(target?.classList.contains('battlefield') ? o.x : null);
    if (this.arrow) this.aims.aim(st.el, e.clientX, e.clientY, target, st.spec.odds ? 'odds' : this.controller.aimKind(st.ctx, target?.dataset.uid ?? null));
    else this.aims.peek(st.ctx.uid, this.enemyUnder(under));
  }

  /** The enemy unit under a carried unit. */
  private enemyUnder(under: HTMLElement | null): HTMLElement | null {
    const ctx = this.start!.ctx;
    const card = under?.closest('.slot .card.unit') as (HTMLElement & { __ctx?: CardCtx }) | null | undefined;
    return ctx.def.cardType === 'BattleUnit' && card?.__ctx && card.__ctx.owner !== ctx.owner && card.__ctx.def.cardType === 'BattleUnit' ? card : null;
  }

  /** The lanes part where the carried attacker would join them. */
  private openGap(x: number | null): void {
    const i = x === null || !this.lanes.length ? -1 : this.lanes.filter((l) => l.x < x).length;
    if (i === this.lane) return;
    this.lane = i;
    this.lanes.forEach((l, k) => {
      l.el.classList.toggle('gap-l', k === i);
      l.el.classList.toggle('gap-r', i === this.lanes.length && k === i - 1);
    });
  }

  private targetFrom(under: HTMLElement | null): HTMLElement | null {
    const spec = this.start?.spec;
    if (!spec || !under) return null;
    const card = under.closest('.card, .socket') as HTMLElement | null;
    const uid = card?.dataset.uid;
    if (uid && spec.targets?.includes(uid)) return card;
    if (spec.recall && under.closest('.area.mine')) return under.closest('.area.mine') as HTMLElement;
    if (spec.targets && spec.zone === 'board') {
      // A spell: anywhere off the hand stages it; a Lab under the pointer is a target too.
      const area = under.closest('.area') as HTMLElement | null;
      if (area && spec.targets.includes(`lab:${area.dataset.seat}`) && !under.closest('.card')) return area;
      return under.closest('.board-main') && !under.closest('.hand') ? (under.closest('.board-main') as HTMLElement) : null;
    }
    if (spec.zone === 'battlefield') return (under.closest('.area.opp:not(.eliminated)') ?? under.closest('.battlefield')) as HTMLElement | null;
    if (spec.zone === 'board') {
      const inHand = under.closest('.hand');
      const onBoard = under.closest('.board-main');
      return onBoard && !inHand ? (onBoard as HTMLElement) : null;
    }
    return null;
  }

  private begin(): void {
    const st = this.start!;
    this.active = true;
    this.suppressClick = true;
    this.proxy = null;
    const unit = st.ctx.zone === 'lab' || st.ctx.zone === 'battle';
    // Attackers are carried into line; a blocker (or a unit that can only be stacked) aims
    this.arrow = !!st.spec.odds || (unit && st.spec.zone !== 'battlefield');
    this.host.classList.add('dragging');
    for (const uid of st.spec.targets ?? []) this.board.elements().get(uid)?.classList.add('target');
    for (const a of st.el.getAnimations()) if (a.effect?.getComputedTiming().iterations !== Infinity) a.finish(); // start from where it stands, not mid-glide
    if (this.arrow) {
      st.el.classList.add('aiming');
      this.host.classList.add('aim-units');
      return;
    }
    // A Stack is carried whole, a unit with its Equipment
    const src = (unit && (st.el.closest('.stack-group') ?? st.el.closest('.slot.has-equip')) as HTMLElement | null) || st.el;
    const r = snap(st.el);
    const c = src === st.el ? r : toStage(src.getBoundingClientRect());
    const proxy = h('div', { class: `drag-proxy${unit ? ' slot' : ''}` });
    proxy.style.setProperty('--w', `${st.el.offsetWidth}px`);
    proxy.style.setProperty('--card-w-unit', `${st.el.offsetWidth}px`);
    const copy = src.cloneNode(true) as HTMLElement;
    copy.classList.remove('interactive', 'selected', 'attacking-pick');
    if (src === st.el) copy.style.width = `${st.el.offsetWidth}px`;
    proxy.append(h('div', { class: 'drag-shadow' }), h('div', { class: 'drag-tilt' }, copy));
    this.host.appendChild(proxy);
    this.proxy = proxy;
    this.carried = src === st.el ? [st.el] : [...src.querySelectorAll<HTMLElement>('.card.unit')];
    for (const el of this.carried) el.classList.add('drag-source');
    if (st.spec.zone === 'battlefield') {
      this.host.querySelector('.battlefield')?.classList.add('drop-zone');
      st.el.closest('.bf-col')?.classList.add('lifted');
      this.lanes = [...this.host.querySelectorAll<HTMLElement>('.bf-col.picked:not(.lifted)')].map((el) => ({ el, x: toStage(el.getBoundingClientRect()).cx }));
    }
    this.at = { x: c.cx, y: c.cy, vx: 0, vy: 0, k: 1 };
    this.to = { x: c.cx, y: c.cy };
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      this.follow(dt);
      this.raf = requestAnimationFrame(tick);
    };
    this.follow(0);
    this.raf = requestAnimationFrame(tick);
  }

  private follow(dt: number): void {
    const a = this.at;
    const e = 1 - Math.exp(-dt * 26);
    const dx = (this.to.x - a.x) * e;
    const dy = (this.to.y - a.y) * e;
    a.x += dx;
    a.y += dy;
    a.k += (1.08 - a.k) * e;
    if (dt) {
      // Speed, smoothed: the tilt leans into a move and settles when the hand rests
      const s = Math.min(1, dt * 12);
      a.vx += (dx / dt - a.vx) * s;
      a.vy += (dy / dt - a.vy) * s;
    }
    const proxy = this.proxy;
    if (!proxy) return;
    proxy.style.transform = `translate(${a.x}px, ${a.y}px) translate(-50%, -50%) scale(${a.k.toFixed(3)})`;
    const still = speedFactor() === 0 || matchMedia('(prefers-reduced-motion: reduce)').matches;
    const lean = (v: number, per: number, max: number) => (still ? 0 : Math.max(-max, Math.min(max, v * per))).toFixed(2);
    const [shadow, tilt] = proxy.children as unknown as [HTMLElement, HTMLElement];
    tilt.style.transform = `perspective(800px) rotateX(${lean(-a.vy, 0.014, 14)}deg) rotateY(${lean(a.vx, 0.014, 14)}deg) rotate(${lean(a.vx, 0.004, 6)}deg)`;
    // The higher the card, the further off and fainter its shadow
    const lift = Math.max(0, Math.min(1, (a.k - 1) / 0.08));
    shadow.style.transform = `translate(${(10 + 28 * lift - Number(lean(a.vx, 0.012, 14))).toFixed(1)}px, ${(14 + 50 * lift).toFixed(1)}px) rotate(${lean(a.vx, 0.004, 6)}deg)`;
    shadow.style.opacity = (1 - 0.3 * lift).toFixed(2);
  }

  private stop(): void {
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onCancel);
    cancelAnimationFrame(this.raf);
  }

  private async up(e: PointerEvent): Promise<void> {
    this.stop();
    const st = this.start;
    if (!this.active || !st) {
      this.start = null;
      return;
    }
    const target = this.targetFrom(document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null);
    const proxy = this.proxy;
    const lane = this.lane;
    const near = Math.hypot(e.clientX - st.x, e.clientY - st.y) < JITTER && !target?.matches('.card, .socket');
    if (target && proxy && !near) this.hold(st.ctx.uid, proxy, st.el);
    this.cleanupVisuals();
    this.start = null;
    this.active = false;
    this.proxy = null;
    if (near) {
      proxy?.remove();
      return void this.controller.click(st.ctx, e);
    }
    if (st.spec.odds) {
      const other = target?.matches('.card') ? target.dataset.uid : undefined;
      if (other) this.aims.odds(st.ctx.uid, other);
      return;
    }
    if (target) {
      let uid = target.matches('.card, .socket') ? target.dataset.uid ?? null : null;
      if (!uid && target.classList.contains('area') && st.spec.targets?.includes(`lab:${target.dataset.seat}`)) uid = `lab:${target.dataset.seat}`;
      const seat = target.classList.contains('area') && target.dataset.seat !== undefined ? Number(target.dataset.seat) : undefined;
      const sent = await this.controller.drop(st.ctx, uid, seat, lane < 0 ? undefined : lane);
      if (!this.held) return;
      // Accepted: its animation is about to fetch it (online, a moment later). Refused or cancelled: back it goes.
      if (sent) setTimeout(() => { if (!this.aims.busy()) this.flyBack(); }, 900);
      else this.flyBack();
    } else if (proxy) this.flyHome(st.ctx.uid, proxy);
  }

  /** Leave the card where it was let go; whatever moves it next starts from there. */
  private hold(uid: string, proxy: HTMLElement, el: HTMLElement): void {
    const all = new Map(this.copies(proxy).map((c): [string, Snap] => {
      const r = toStage(c.getBoundingClientRect());
      return [c.dataset.uid ?? uid, { cx: r.cx, cy: r.cy, w: el.offsetWidth * this.at.k, transform: '', faceUp: true }];
    }));
    const from = all.get(uid) ?? [...all.values()][0]!;
    // Waiting where it was let go, it lies flat again
    proxy.classList.add('held');
    (proxy.children[1] as HTMLElement).style.transform = 'none';
    this.held = { uid, proxy, from };
    this.board.dropped = { uid, from, all };
  }

  /** The units of a stand-in (their Equipment goes along by itself). */
  private copies(proxy: HTMLElement): HTMLElement[] {
    return [...proxy.querySelectorAll<HTMLElement>('.card:not(.equip)')];
  }

  /** The dropped card now stands somewhere else (or is being shown large): the stand-in has done its job. */
  release(): void {
    for (const uid of this.board.dropped?.all.keys() ?? []) this.board.elements().get(uid)?.classList.remove('drag-source');
    this.held?.proxy.remove();
    this.held = null;
    this.board.dropped = null;
  }

  get holding(): string | null {
    return this.held?.uid ?? null;
  }

  flyBack(): void {
    const held = this.held;
    if (!held) return;
    this.held = null;
    this.board.dropped = null;
    this.flyHome(held.uid, held.proxy);
  }

  private flyHome(uid: string, proxy: HTMLElement): void {
    const at = this.copies(proxy).map((c) => [c.dataset.uid ?? uid, toStage(c.getBoundingClientRect())] as const);
    proxy.remove();
    const els = at.map(([u]) => this.board.elements().get(u));
    for (const el of els) el?.classList.remove('drag-source');
    at.forEach(([, r], i) => {
      const el = els[i];
      if (el) flipFrom(this.tl, el, { cx: r.cx, cy: r.cy, w: el.offsetWidth * 1.08, transform: '' }, { duration: 320, easing: EASE.outQuint });
    });
  }

  private cleanupVisuals(): void {
    this.hoverTarget?.classList.remove('drop-hover');
    this.hoverTarget = null;
    if (!this.held) for (const el of this.carried) el.classList.remove('drag-source');
    this.carried = [];
    this.start?.el.classList.remove('aiming');
    this.host.classList.remove('dragging', 'aim-units');
    if (this.arrow) this.aims.done();
    if (this.start) this.aims.peek(this.start.ctx.uid, null);
    for (const uid of this.start?.spec.targets ?? []) this.board.elements().get(uid)?.classList.remove('target');
    this.arrow = false;
    this.openGap(null);
    this.lanes = [];
    for (const l of this.host.querySelectorAll('.bf-col.lifted')) l.classList.remove('lifted');
    this.host.querySelector('.battlefield')?.classList.remove('drop-zone');
  }

  private cancel(): void {
    this.stop();
    this.cleanupVisuals();
    this.proxy?.remove();
    this.proxy = null;
    this.start = null;
    this.active = false;
  }
}
