/**
 * The 3D battlefield used in matches. One view and one set of effects are kept for the whole session and lent
 * to each battle. If 3D isn't available, or anything goes wrong, `play` returns false and the flat animation runs.
 */
import '../styles/clash.css';
import type { CardDef } from '@psi-wars/engine';
import { baseCards } from '../data';
import { Card3D, kindOf, trimTextures } from './card3d';
import type { LabLook } from './lab';
import { Clash, Effects, type Fighter } from './clash';
import type { LiveStats } from './face';
import { Sound } from './sound';
import { Stage } from './stage';

export interface ArenaUnit { uid: string; def: CardDef; gear?: CardDef; stats?: LiveStats; lab?: LabLook }
export interface ArenaBattle { att: ArenaUnit[]; def: ArenaUnit[]; friends: ArenaUnit[]; foes: ArenaUnit[] }
export interface ArenaResult {
  dead: Set<string>;
  hurt: Map<string, number>;
  totals: { att: number | null; def: number | null };
  dir: 1 | -1;
  /** A strike on a Lab: its HP before and after. */
  lab?: { from: number; to: number; amount: number };
  seed: number;
}
export interface ArenaOpts {
  speed: number;
  shake: number;
  amount: number;
  volume: number;
  /** Called once, a moment after the outcome is plain to see. */
  onOutcome: () => void;
  /** Resolves with the promise, at the time limit, or as soon as the player skips. */
  until: (p: Promise<void>, limitMs: number) => Promise<void>;
}
type Loaded = { battle: ArenaBattle; cards: Map<string, Card3D> };

const START = 0.28; // battles open with the cards already at rest
const KEY = 'psiwars.arena.sharpness';
const rest = () => new Promise<void>((r) => setTimeout(r, 0));
const quiet = () => new Promise<void>((r) => ('requestIdleCallback' in window ? requestIdleCallback(() => r(), { timeout: 400 }) : setTimeout(r, 30)));

export class Arena {
  readonly view = document.createElement('div');
  readonly stage: Stage;
  private fx: Effects;
  private sound = new Sound();
  private lost = false;
  private pending: { key: string; load: Promise<Loaded> } | null = null;
  /** The clash on screen (for tests and tuning). */
  clash: Clash | null = null;
  frames: number[] = [];

  private constructor() {
    this.view.className = 'clash-view';
    this.stage = new Stage(this.view);
    this.fx = new Effects(this.stage);
    this.stage.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
    });
    const saved = Number(localStorage.getItem(KEY));
    if (saved) this.stage.sharpness = saved;
  }

  private static ready: Promise<Arena | null> | null = null;
  /** The shared arena, or null when this browser can't show it. */
  static get(): Promise<Arena | null> {
    return (Arena.ready ??= (async () => {
      try {
        await Promise.allSettled(['800 20px Orbitron', '700 20px Orbitron', '500 20px "Exo 2"'].map((f) => document.fonts.load(f)));
        const a = new Arena();
        await a.stage.board();
        await quiet();
        // One tiny card stays under the table for good: it keeps the card shader built between battles
        const keep = await Card3D.create(baseCards.cards.find((c) => c.id === 'BU_SM')!, {}, false);
        keep.group.position.y = -1;
        keep.group.scale.setScalar(0.001);
        keep.group.traverse((x) => (x.frustumCulled = false));
        a.stage.scene.add(keep.group);
        a.stage.camera.position.set(0, 14.6, 9.1);
        a.stage.camera.lookAt(0, 0, 0);
        a.stage.render();
        await quiet();
        void a.sound.warm(quiet);
        return a;
      } catch (e) {
        console.warn('3D battles are unavailable:', e);
        return null;
      }
    })());
  }
  get ok(): boolean {
    return !this.lost;
  }

  /** Load a battle's cards ahead of time, one per frame, while the dice are rolling. */
  prepare(key: string, battle: ArenaBattle): void {
    if (this.pending?.key === key || this.lost) return;
    this.discard();
    const load = (async () => {
      const cards = new Map<string, Card3D>();
      for (const [list, sharp] of [[battle.att, true], [battle.def, true], [battle.friends, false], [battle.foes, false]] as const)
        for (const u of list) {
          const card = u.lab ? Card3D.lab(u.lab) : await Card3D.create(u.def, u.stats, sharp);
          cards.set(u.uid, card);
          if (u.gear) card.hang(await Card3D.create(u.gear, {}, false));
          await rest();
        }
      return { battle, cards };
    })();
    load.catch(() => {});
    this.pending = { key, load };
  }

  /** Drop a battle that was prepared but never shown. */
  discard(): void {
    const p = this.pending;
    this.pending = null;
    if (p) void p.load.then(({ cards }) => cards.forEach((c) => c.dispose()), () => {});
  }

  async play(key: string, host: HTMLElement, before: Element | null, res: ArenaResult, o: ArenaOpts): Promise<boolean> {
    if (this.lost || this.pending?.key !== key) return false;
    const { load } = this.pending;
    let got: Loaded | null = null;
    await o.until(load.then((l) => void (got = l), () => {}), 2500);
    if (!got || this.pending?.key !== key) {
      this.discard();
      return false;
    }
    this.pending = null;
    const { battle, cards } = got as Loaded;
    const fighter = (u: ArenaUnit): Fighter => ({ card: cards.get(u.uid)!, dies: res.dead.has(u.uid), hurt: res.hurt.get(u.uid) });
    this.view.style.opacity = '0';
    host.insertBefore(this.view, before);
    let clash: Clash | null = null;
    let raf = 0;
    try {
      this.stage.resize();
      clash = this.clash = new Clash(this.stage, this.fx, { attackers: battle.att.map(fighter), defenders: battle.def.map(fighter), friends: battle.friends.map((u) => cards.get(u.uid)!), foes: battle.foes.map((u) => cards.get(u.uid)!) },
        { dir: res.dir, totals: res.totals, lab: res.lab, seed: res.seed, shake: o.shake, amount: o.amount });
      clash.seek(START); // first drawing, still invisible: uploads everything
      const units = [...battle.att, ...battle.def];
      const kind = (u: ArenaUnit) => kindOf(u.def);
      this.sound.volume = o.volume;
      this.sound.play({ attacker: kind(battle.att[0]!), struck: kind(battle.def[0]!), breaks: units.filter((u) => res.dead.has(u.uid)).map(kind), core: units.some((u) => res.dead.has(u.uid) && u.def.id === 'BU_SH'), land: clash.land }, o.speed, START);
      const c = clash;
      const tell = c.kill ? 2.35 : 1.95;
      let told = false;
      this.frames = [];
      const run = new Promise<void>((done) => {
        let last = performance.now();
        let acc = 0;
        const frame = () => {
          const now = performance.now();
          const real = Math.min(0.1, (now - last) / 1000);
          last = now;
          acc += real * o.speed;
          while (acc >= 1 / 120) {
            acc -= 1 / 120;
            c.step(1 / 120);
          }
          c.draw();
          this.view.style.opacity = String(Math.min(1, (c.rt - START) / 0.24));
          if (real > 0.001 && real < 0.1) this.frames.push(real * 1000);
          if (!told && c.rt >= tell) {
            told = true;
            o.onOutcome();
          }
          if (c.rt >= c.end || this.lost) return done();
          raf = requestAnimationFrame(frame);
        };
        raf = requestAnimationFrame(frame);
      });
      await o.until(run, ((c.end - START) * 1600) / o.speed + 1500);
      if (!told) o.onOutcome();
      if (c.rt < c.end) this.sound.stop();
      this.adapt();
      return true;
    } catch (e) {
      console.warn('3D battle failed, using the flat animation:', e);
      this.lost = true;
      this.sound.stop();
      this.hide();
      return false;
    } finally {
      cancelAnimationFrame(raf);
      if (clash && !this.lost) this.retire = clash;
      else if (clash) clash.dispose();
      else cards.forEach((c) => c.dispose());
    }
  }

  private retire: Clash | null = null;
  /** Take the view away once it has faded out, and free the battle's cards. */
  hide(): void {
    this.view.remove();
    this.retire?.dispose();
    this.retire = this.clash = null;
    trimTextures();
  }

  /** Remember a lower sharpness if this computer couldn't keep up. */
  private adapt(): void {
    const f = [...this.frames].sort((a, b) => a - b);
    if (f.length < 90) return; // skipped, or a throttled window
    const typical = f[f.length >> 1]!;
    if (typical > 45 && this.stage.sharpness <= 0.85) {
      this.lost = true; // under ~22 frames a second at the lowest setting: the flat version is kinder
      return;
    }
    if (typical > 21 && this.stage.easeOff()) {
      try {
        localStorage.setItem(KEY, String(this.stage.sharpness));
      } catch { /* private mode */ }
    }
  }
}
