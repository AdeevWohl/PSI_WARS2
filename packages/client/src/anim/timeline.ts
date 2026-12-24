/**
 * The one central animation scheduler (build prompt §6.2). Every animation goes through
 * here, so the speed multiplier, Instant mode and fast-forward apply in one place.
 *
 * Hard rule (§6.1): the engine never waits on animations and animations never change game
 * state. The timeline only *presents* events the engine already committed; skipping or
 * Instant mode changes nothing but timing.
 */
import { speedFactor } from '../settings';

export const EASE = {
  outQuint: 'cubic-bezier(0.22, 1, 0.36, 1)',
  inOutQuart: 'cubic-bezier(0.76, 0, 0.24, 1)',
  outBack: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  outCubic: 'cubic-bezier(0.33, 1, 0.68, 1)',
  inQuad: 'cubic-bezier(0.55, 0.085, 0.68, 0.53)',
  /** Spring-ish settle for snaps (equipment, dice, stacks). */
  spring: 'linear(0, 0.009, 0.035 2.1%, 0.141, 0.281 6.7%, 0.723 12.9%, 0.938 16.7%, 1.017, 1.077, 1.121, 1.149 24.3%, 1.159, 1.163, 1.161, 1.154 29.9%, 1.129 32.8%, 1.051 39.6%, 1.017 43.1%, 0.991, 0.977 51%, 0.974 53.8%, 0.975 57.1%, 0.997 69.8%, 1.003 76.9%, 1.004 83.8%, 1)',
} as const;

/** Base durations (ms) before the speed multiplier. */
// Change Request 1, Part D: slower at Normal so each action can be followed (Fast ~ the old Normal).
export const DUR = { micro: 150, std: 320, travel: 540, drama: 950, flip: 560 } as const;

/** Readable pause after each important beat, by the Hold time setting (before the speed multiplier). */
export const HOLD = { short: 220, normal: 480, long: 900 } as const;

/** Where a unit's centre lies on the Equipment hanging from it: turning about it, the two move as one piece. The stylesheets set it for Equipment in place. */
export const HUNG = '50% 16.6%';

/** The Equipment hanging from a unit (given the unit's card or the body inside it). */
export function gearOn(el: Element): HTMLElement | null {
  const unit = el.classList.contains('card-inner') ? el.parentElement : el;
  const gear = unit?.classList.contains('unit') ? unit.previousElementSibling : null;
  return gear?.classList.contains('equip') && gear.parentElement!.matches('.slot, .twin, .bs-unit') ? (gear as HTMLElement) : null;
}

/** Equipment on its way to a unit moves by itself until it is there. */
const flying = new WeakMap<Element, Animation[]>();

/** Give `gear` the same motion as `a`, and do to it whatever is done to `a`. Equipment still on its way joins in as it arrives. */
function yoke(a: Animation, gear: Element, move: () => Animation): void {
  let b: Animation | null = null;
  const join = () => {
    const own = flying.get(gear)?.filter((x) => x.playState === 'running' || x.playState === 'paused');
    if (own?.length) return void Promise.allSettled(own.map((x) => x.finished)).then(join);
    if (a.playState === 'idle' || a.playState === 'finished') return;
    b = move();
    if (a.currentTime !== null) b.currentTime = a.currentTime;
    if (a.playState === 'paused') b.pause();
  };
  join();
  for (const k of ['play', 'pause', 'cancel', 'finish'] as const) {
    const own = a[k].bind(a);
    a[k] = () => {
      try {
        own();
      } finally {
        b?.[k]();
      }
    };
  }
  const time = Object.getOwnPropertyDescriptor(Animation.prototype, 'currentTime')!;
  Object.defineProperty(a, 'currentTime', {
    configurable: true,
    get: () => time.get!.call(a),
    set: (v) => {
      time.set!.call(a, v);
      if (b) b.currentTime = v;
    },
  });
}

export class Timeline {
  private running = new Set<Animation>();
  private waits = new Set<() => void>();
  private skipping = false;
  /** The skip covers only what is on screen now, not the whole queue. */
  private moment = false;

  constructor() {
    // Nobody is watching a hidden tab, and browsers may stop advancing animation timelines
    // there: present instantly instead of stalling the queue.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.skip();
    });
  }

  /** Below 1 while routine events are queuing up (see the presenter). */
  haste = 1;

  factor(): number {
    return this.skipping || document.hidden ? 0 : speedFactor() * this.haste;
  }

  get instant(): boolean {
    return this.factor() === 0;
  }

  dur(ms: number): number {
    return Math.round(ms * this.factor());
  }

  /** Element.animate with central speed control, will-change only while running. */
  animate(el: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes, opts: KeyframeAnimationOptions & { duration: number }): Animation {
    const duration = this.dur(opts.duration);
    const delay = opts.delay ? this.dur(Number(opts.delay)) : 0;
    const timing = { ...opts, duration: Math.max(duration, 0), delay, fill: opts.fill ?? 'none' };
    // Equipment moving by itself turns about its own centre
    const alone = el.classList.contains('equip');
    const anim = el.animate(alone && Array.isArray(keyframes) ? keyframes.map((k) => ({ transformOrigin: '50% 50%', ...k })) : keyframes, timing);
    const gear = gearOn(el);
    if (gear && Array.isArray(keyframes)) {
      // The body's own motion comes on top of the card's
      const top = el !== gear.nextElementSibling && keyframes.every((k) => !('opacity' in k) && !('filter' in k));
      yoke(anim, gear, () => gear.animate(keyframes, { ...timing, composite: top ? 'add' : 'replace' }));
    }
    if (alone) flying.set(el, [...(flying.get(el) ?? []), anim]);
    const he = el as HTMLElement;
    const prevWill = he.style.willChange;
    // will-change: opacity is a "grouping" hint: on a preserve-3d element (dice cubes, card
    // flips) it makes the browser draw the 3D object flat for as long as the animation runs.
    // ...and on a perspective container (a die's box) it flattens the cube inside. Skip both.
    const cs = getComputedStyle(el);
    const is3d = cs.transformStyle === 'preserve-3d' || cs.perspective !== 'none';
    if (!is3d) he.style.willChange = 'transform, opacity';
    this.running.add(anim);
    const done = () => {
      if (!this.running.delete(anim)) return;
      if (alone) flying.set(el, flying.get(el)!.filter((x) => x !== anim));
      he.style.willChange = prevWill;
    };
    anim.addEventListener('finish', done);
    anim.addEventListener('cancel', done);
    if (duration === 0 && delay === 0) anim.finish();
    return anim;
  }

  /** Resolve after `ms` (scaled), or at once when skipping / instant. */
  wait(ms: number): Promise<void> {
    const d = this.dur(ms);
    if (d <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(id);
        this.waits.delete(finish);
        resolve();
      };
      const id = setTimeout(finish, d);
      this.waits.add(finish);
    });
  }

  /** Resolve with `p`, after `limitMs` (not scaled), or at once when skipping / instant. */
  until(p: Promise<unknown>, limitMs: number): Promise<void> {
    if (this.instant) return Promise.resolve();
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(id);
        this.waits.delete(finish);
        resolve();
      };
      const id = setTimeout(finish, limitMs);
      this.waits.add(finish);
      p.then(finish, finish);
    });
  }

  /**
   * Await an animation (resolves immediately if it was skipped). Safety net: if the page stops
   * drawing frames without reporting itself hidden (an occluded or throttled window), animations
   * never start; after their expected length plus a margin the animation is finished so the game
   * can never freeze on presentation.
   */
  async done(a: Animation | null | undefined): Promise<void> {
    if (!a) return;
    const t = a.effect?.getComputedTiming();
    const expected = Number(t?.endTime ?? t?.activeDuration ?? 1000) || 1000;
    let timer = 0;
    const guard = new Promise<void>((resolve) => {
      timer = window.setTimeout(() => {
        try {
          a.finish();
        } catch {
          /* ignore */
        }
        resolve();
      }, expected + 1500);
    });
    try {
      await Promise.race([a.finished.then(() => undefined), guard]);
    } catch {
      /* cancelled */
    } finally {
      clearTimeout(timer);
    }
  }

  get busy(): boolean {
    return this.running.size > 0 || this.waits.size > 0;
  }

  /** Fast-forward: finish everything now, and run the rest at zero duration: the whole queue, or only this moment of it. */
  skip(moment = false): void {
    this.moment = moment && (!this.skipping || this.moment);
    this.skipping = true;
    for (const a of [...this.running]) {
      try {
        a.finish();
      } catch {
        a.cancel();
      }
    }
    for (const w of [...this.waits]) w();
  }

  /** Called when the presentation queue is empty. */
  settle(): void {
    this.skipping = false;
    this.moment = false;
  }

  /** The next moment begins. True if the last one was skipped alone. */
  next(): boolean {
    if (!this.moment) return false;
    this.settle();
    return true;
  }
}
