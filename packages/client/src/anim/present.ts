/**
 * Presenter: plays one batch of (per-seat filtered) engine events as animations (§6.7).
 *
 * The board shows the table as of the event now playing (see reel.ts) and ends on the engine's own view.
 * Every card that moves is pinned at its old position with a paused FLIP, and released when the event
 * that moves it plays; cards that left the board become ghosts. Overlay effects (dice, banners, damage
 * numbers, particles) play in event order. Skipping jumps to the final view, so outcomes can never
 * depend on animation.
 */
import type { Ability, CUType, GameEvent, Seat } from '@psi-wars/shared';
import type { CardDef, GameView } from '@psi-wars/engine';
import { playSfx, sfxVolume, type Sfx, type Voice } from '../audio';
import { settings } from '../settings';
import { AFFLICTION, createCardEl, updateOverlays, type Affliction } from '../render/card';
import { BattleStage } from './battle-stage';
import type { Arena, ArenaUnit } from '../battle3d/arena';
import { LAB } from '../battle3d/lab-def';
import { castPower, devour, type Box, type PowerEnv, type PowerFx } from './power-fx';
import { rules } from '../data';
import { SEAT_COLORS, type Board } from '../render/board';
import { DIE_COLOR } from '../render/dice';
import { h, whose } from '../ui/dom';
import { Die3D } from './dice3d';
import { flipFace, flipFrom, snap, toStage, type Snap } from './flip';
import { SEEN_FIRST } from './reel';
import type { Fx } from './fx';
import { DUR, EASE, gearOn, HOLD, HUNG, type Timeline } from './timeline';

type Anchors = NonNullable<ReturnType<Board['anchors']>>;

export interface PresentEnv {
  board: Board;
  tl: Timeline;
  fx: Fx;
  power: PowerFx;
  layer: HTMLElement;
  shakeEl: HTMLElement;
  names: (seat: unknown) => string;
  /** Strengths on the table at the event now playing (null: use the view's). */
  stats: () => GameView['unitStats'] | null;
  onEvent: (index: number) => void;
  /** Redraw the table as it stands after event `index`; false (and nothing done) if it looks the same. `test` only asks. */
  stage: (index: number, test?: boolean) => boolean;
  onBattle: (ev: GameEvent) => void;
  /** Plain-language narration for one event (null = nothing to say). */
  /** Where the caption goes (default: over the board). */
  captionHost?: HTMLElement;
  /** A waiting card starts to take effect. */
  resolving?(uid: string): void;
  caption?: (ev: GameEvent) => { text: string; kind?: string } | null;
  /** The 3D battlefield, once it has loaded (null = use the flat animations). */
  arena?: () => Arena | null;
}

/** Events after which the rest of the board re-lays out (cards left or joined a row). */
const LAYOUT = new Set(['UnitDestroyed', 'StackResolved', 'UnitTrapped', 'UnitFreed', 'UnitRevived', 'CardReturnedToHand', 'BattleEnded']);
/** Of those, the ones that bring a card in: its neighbours make room while it is on its way, not after it has landed on them. */
const ARRIVES = new Set(['UnitRevived', 'UnitFreed', 'CardReturnedToHand']);

/** Events that get their own readable beat (a hold afterwards) and a caption. */
const BEATS = new Set(['CardPlayed', 'AttackersDeclared', 'BlockersAssigned', 'BattleResolved', 'UnitDestroyed', 'UnitDamaged', 'LabDamaged', 'UnitTrapped', 'EscapeAttempt', 'CardsRevealed', 'CardDiscarded', 'UnitRevived', 'Obliterated', 'Disoriented', 'SweepDamage', 'StackResolving', 'EquipmentAttached', 'EquipmentMoved', 'UnitsDisabled', 'PlayerEliminated']);

export interface BatchStart {
  before: Map<string, Snap & { zone?: string }>;
  anchors: Map<Seat, Anchors>;
  hp: Map<Seat, number>;
}

/** Small everyday events: several in a row play faster. */
const ROUTINE = new Set(['CardDrawn', 'CUEntered', 'CUDepleted', 'CUDestroyed', 'CardDiscarded', 'CardMilled', 'StatModified', 'ResourceFortified']);
/** How long the first, second and later fights of a battle take. */
const PACE = [1, 0.7, 0.55];
/** What a lasting gain is called as it lands. */
const GROWTH: Record<string, string> = { mutation: 'MUTATE', feast: 'FEAST' };
const GROWTH_BY: Record<string, string> = { Defy: 'DEFY', Harden: 'HARDEN', Hatch: 'HATCHED', Inherit: 'INHERIT' };
/** The keyword behind a lasting gain ends its label: "Chitin Weaver: Harden". */
const growthWord = (e: GameEvent): string => GROWTH_BY[String(e.label ?? '').split(': ').pop()!] ?? GROWTH[String(e.kind)] ?? 'FOR GOOD';
const LASTING = new Set(['mutation', 'feast', 'permanent', 'reanimated']);
/** Landing tint and light by unit type. */
const TYPE_COLOR: Record<string, string> = { Robot: '#4fd1ff', Creature: '#ff8a4c', Cyborg: '#c77dff' };
/** How big a unit lands, by printed total cost. */
function sizeOf(def: CardDef | undefined): 1 | 2 | 3 {
  const c = def?.cost;
  const total = c ? c.G + c.B + c.R + c.P + c.W + (c.A ?? 0) + (c.choice?.length ?? 0) : 1;
  return total <= 1 ? 1 : total <= 3 ? 2 : 3;
}

const CU_OF: Record<string, CUType> = { CU_DS: 'G', CU_NG: 'B', CU_BA: 'R', CU_MA: 'P' };
const CU_COLOR: Record<CUType, string> = { G: '#3ddc5c', B: '#3aa0ff', R: '#ff4a4a', P: '#b867ff' };

export class Presenter {
  /** Cards waiting at their old place for the event that moves them. */
  private pins = new Map<string, Animation>();
  private pinnedAt = new Map<string, Snap>();
  private hidden = new Set<HTMLElement>();
  private ghosts = new Map<string, HTMLElement>();
  private temps = new Set<HTMLElement>();
  private diceBox: HTMLElement | null = null;
  private dice = new Map<string, Die3D>();
  private start!: BatchStart;
  private view!: GameView;
  private viewer: Seat | null = null;
  private stage: BattleStage | null = null;
  private batch: GameEvent[] = [];
  private idx = 0;
  /** Events up to here have already been shown together with an earlier one. */
  private grouped = -1;
  /** The fights of this battle so far: the first takes its time, the later ones hurry up. */
  private fought = new Set<string>();
  /** Units that have had their grand entrance this game. */
  private entered = new Set<string>();
  /** Strengths lent for this turn only ("uid ability"), to see them go. */
  private lent = new Set<string>();
  private fighters = new Map<string, { att: string[]; def: string[]; attSeat: Seat; defSeat: Seat }>();

  constructor(private env: PresentEnv) {}

  private get tl(): Timeline {
    return this.env.tl;
  }

  async play(events: GameEvent[], start: BatchStart, view: GameView, viewer: Seat | null): Promise<void> {
    this.start = start;
    this.view = view;
    this.viewer = viewer;
    const { board } = this.env;
    const now = board.elements();
    const removed = board.lastRemoved;

    // Who fights in each battle of this batch (for the spotlight).
    for (const e of events) {
      if (e.type === 'BattleResolved') {
        const a = e.att as { units: string[]; seat: Seat };
        const d = e.def as { units: string[]; seat: Seat };
        this.fighters.set(String(e.attackId), { att: a.units, def: d.units, attSeat: a.seat, defSeat: d.seat });
      }
    }
    // Which cards each event moves ("claims")
    const claimed = new Set<string>();
    for (const e of events) for (const u of this.claims(e)) claimed.add(u);

    // Pin claimed movers at their old place; animate everything else now (or after the
    // layout-changing event, when the batch has one).
    const holdLayout = events.some((e) => LAYOUT.has(e.type));
    for (const [uid, el] of now) {
      const b = start.before.get(uid);
      if (b) {
        if (claimed.has(uid)) {
          this.pin(uid, el, b);
        } else if (holdLayout) {
          // Other cards make room only once the event that changes the layout has played
          // (e.g. after a destroyed unit has shattered), not at the start of the batch.
          const a = flipFrom(this.tl, el, b, { paused: true, duration: DUR.std + 120 });
          if (a) this.reflow.push({ a, el, uid, from: b });
        } else {
          flipFrom(this.tl, el, b, { duration: DUR.std + 80 });
        }
      } else if (claimed.has(uid)) {
        el.style.opacity = '0';
        this.hidden.add(el);
      } else if (!this.tl.instant) {
        this.tl.animate(el, [{ opacity: 0, transform: 'scale(0.9)' }, { opacity: 1, transform: getComputedStyle(el).transform === 'none' ? 'none' : getComputedStyle(el).transform }], { duration: DUR.std, easing: EASE.outCubic });
      }
    }
    // Cards that left the board become ghosts at their last position.
    for (const [uid, el] of removed) {
      const b = start.before.get(uid);
      if (!b) continue;
      const g = this.ghost(el, b);
      if (claimed.has(uid)) this.ghosts.set(uid, g);
      else this.tl.done(this.tl.animate(g, [{ opacity: 1 }, { opacity: 0, transform: `${b.transform} scale(0.8)` }], { duration: DUR.std, easing: EASE.inQuad, fill: 'forwards' })).then(() => g.remove());
    }

    this.grouped = -1;
    let fight: string | null = null;
    for (let i = 0; i < events.length; i++) {
      if (i <= this.grouped) continue;
      const ev = events[i]!;
      // A skip covers one moment: a whole fight, or one event
      const of = ev.attackId === undefined || ev.attackId === null ? null : String(ev.attackId);
      if ((!of || of !== fight) && this.tl.next()) {
        this.stage?.dispose();
        this.stage = null;
      }
      fight = of;
      if (ev.type === 'AttackersDeclared') this.fought.clear();
      if (ev.type === 'DiceRolled' && of) this.fought.add(of);
      this.batch = events;
      this.idx = i;
      // A queue of routine things hurries up; they still happen one cause after the other
      this.tl.haste = ROUTINE.has(ev.type) && events.slice(i).filter((x) => ROUTINE.has(x.type)).length >= 3 ? 0.6 : of ? PACE[Math.min(this.fought.size, PACE.length) - 1] ?? 1 : 1;
      this.env.onEvent(i);
      this.narrate(ev);
      try {
        // A death is seen first, then the card goes; everything else takes its new place as it happens
        if (i > 0 && !SEEN_FIRST.has(ev.type)) this.advance(i, ev);
        if (ARRIVES.has(ev.type)) this.releaseReflow(this.reflowScope(ev));
        await this.step(ev);
        if (LAYOUT.has(ev.type)) this.releaseReflow(this.reflowScope(ev));
        if (BEATS.has(ev.type) && !this.tl.instant && !this.seenIn3d(ev)) await this.tl.wait(HOLD[settings().holdTime] ?? HOLD.normal);
      } catch (err) {
        console.warn('animation step failed', ev?.type, err);
      }
    }
    this.tl.haste = 1;
    this.env.onEvent(events.length);
    this.advance(events.length, null);
    if (this.reflow.length && !this.tl.instant) {
      const pending = this.reflow.map((r) => r.a);
      this.releaseReflow();
      await Promise.all(pending.map((a) => this.tl.done(a)));
    }
    this.finish();
  }

  private pin(uid: string, el: HTMLElement, from: Snap): void {
    const a = flipFrom(this.tl, el, from, { paused: true, duration: DUR.travel });
    if (!a) return;
    this.pins.set(uid, a);
    this.pinnedAt.set(uid, from);
  }

  /**
   * Let the table catch up with event `i`. Whoever that event moves is pinned at its old place for `step` to release;
   * everyone else glides over; cards still waiting for a later event keep waiting where they were.
   */
  private advance(i: number, ev: GameEvent | null): void {
    if ((this.tl.instant && ev) || !this.env.stage(i, true)) return;
    const { board } = this.env;
    const claimed = new Set(ev ? this.claims(ev) : []);
    const before = board.snapshot();
    const waiting = new Map(this.pinnedAt);
    for (const a of this.pins.values()) a.cancel();
    this.pins.clear();
    this.pinnedAt.clear();
    const loose = new Map(this.reflow.map((r) => [r.uid, r.from] as const));
    for (const r of this.reflow) r.a.cancel();
    this.reflow = [];
    for (const [uid, g] of this.ghosts) if (claimed.has(uid) && this.start.before.has(uid)) waiting.set(uid, this.start.before.get(uid)!), void g;
    this.env.stage(i);
    for (const [uid, el] of board.lastRemoved) if (claimed.has(uid) && before.has(uid) && !this.ghosts.has(uid) && ev!.type !== 'UnitDestroyed') this.ghosts.set(uid, this.ghost(el, before.get(uid)!));
    for (const [uid, el] of board.elements()) {
      if (this.hidden.has(el)) continue;
      const from = waiting.get(uid) ?? loose.get(uid) ?? before.get(uid);
      if (!from) {
        if (claimed.has(uid)) {
          el.style.opacity = '0';
          this.hidden.add(el);
        }
      } else if (waiting.has(uid) || claimed.has(uid)) {
        this.ghosts.get(uid)?.remove();
        this.ghosts.delete(uid);
        this.pin(uid, el, from);
      } else if (loose.has(uid)) {
        const a = flipFrom(this.tl, el, from, { paused: true, duration: DUR.std + 120 });
        if (a) this.reflow.push({ a, el, uid, from });
      } else flipFrom(this.tl, el, from, { duration: DUR.std + 120 });
    }
  }

  private reflow: { a: Animation; el: HTMLElement; uid: string; from: Snap }[] = [];
  /** Which waiting cards an event's layout change affects: that player's area and the battlefield. */
  private reflowScope(e: GameEvent): (el: HTMLElement) => boolean {
    const bf = this.env.board.root.querySelector('.battlefield');
    const area = typeof e.seat === 'number' ? this.env.board.areaFor(e.seat)?.root : undefined;
    if (e.type === 'BattleEnded') return () => true;
    if (e.type === 'StackResolved') return (el) => !!bf?.contains(el);
    if (e.type === 'CardReturnedToHand') return (el) => !!area?.querySelector('.hand')?.contains(el);
    return (el) => !!area?.contains(el) || !!bf?.contains(el);
  }

  /** Let (part of) the board slide into its new layout. */
  private releaseReflow(scope: (el: HTMLElement) => boolean = () => true): void {
    const keep: typeof this.reflow = [];
    for (const r of this.reflow) {
      if (!scope(r.el)) {
        keep.push(r);
        continue;
      }
      try {
        r.a.currentTime = 0;
        r.a.play();
      } catch {
        /* ignore */
      }
    }
    this.reflow = keep;
  }

  /** Release anything still pinned/hidden and clear overlays. */
  finish(): void {
    for (const { a } of this.reflow) {
      try {
        a.play();
        a.finish();
      } catch {
        /* ignore */
      }
    }
    this.reflow = [];
    for (const a of this.pins.values()) {
      try {
        a.play();
        a.finish();
      } catch {
        /* ignore */
      }
    }
    this.pins.clear();
    this.pinnedAt.clear();
    for (const el of this.hidden) el.style.opacity = '';
    this.hidden.clear();
    for (const g of this.ghosts.values()) g.remove();
    this.ghosts.clear();
    for (const t of this.temps) t.remove();
    this.temps.clear();
    this.diceBox?.remove();
    this.diceBox = null;
    this.dice.clear();
    this.env.board.hpOverride.clear();
    this.tl.haste = 1;
    this.lent.clear();
    for (const [uid, st] of Object.entries(this.view?.unitStats ?? {})) for (const [ab, n] of Object.entries(st.temp ?? {})) if (n) this.lent.add(`${uid} ${ab}`);
    // Keep the spotlight only while its battle is waiting on a decision (e.g. a re-roll).
    if (this.stage && (this.tl.instant || this.view?.battle?.current?.attackId !== this.stage.attackId)) {
      this.stage.dispose();
      this.stage = null;
    }
    this.fighters.clear();
    this.clashed.clear();
    this.struck.clear();
  }

  // ---------- spotlight / showcase ----------

  /** The two sides of a battle, if it is a fight (blocked). */
  private sidesOf(attackId: string): { att: string[]; def: string[]; attSeat: Seat; defSeat: Seat } | null {
    let f = this.fighters.get(attackId);
    if (!f) {
      const atk = this.view.battle?.attacks.find((a) => a.id === attackId);
      if (atk) f = { att: atk.units, def: atk.blockers, attSeat: atk.seat, defSeat: atk.target };
    }
    return f && f.att.length && f.def.length ? f : null;
  }

  private openStage(attackId: string): BattleStage | null {
    if (this.stage?.attackId === attackId) return this.stage;
    if (!settings().spotlight || this.tl.instant) return null;
    const f = this.sidesOf(attackId);
    if (!f) return null;
    const host = this.env.layer.parentElement ?? this.env.layer;
    this.stage = new BattleStage(host, this.tl, { ...this.view, unitStats: { ...this.view.unitStats, ...this.env.stats() } }, attackId, { units: f.att, seat: f.attSeat }, { units: f.def, seat: f.defSeat }, this.env.names, (u) => this.env.board.gear(u));
    this.stage.setUnits(f.att, f.def);
    return this.stage;
  }

  // ---------- 3D clash ----------

  /** Battles of this batch whose outcome was already shown on the 3D battlefield. */
  private clashed = new Set<string>();
  private seenIn3d(e: GameEvent): boolean {
    return (e.type === 'UnitDestroyed' || (e.type === 'UnitDamaged' && e.cause === 'combat')) && this.clashed.has(String(e.attackId));
  }

  private arena(): Arena | null {
    const a = settings().battles3d && !this.tl.instant ? this.env.arena?.() ?? null : null;
    return a?.ok ? a : null;
  }

  /** Start loading a battle's cards (called as its dice begin to roll). */
  private prepareClash(attackId: string): void {
    const arena = this.arena();
    const f = arena && this.sidesOf(attackId);
    if (!f) return;
    const v = this.view;
    const res = this.batch.find((x) => x.type === 'BattleResolved' && x.attackId === attackId) as Record<string, any> | undefined;
    const unit = (uid: string, side?: Record<string, any>): ArenaUnit[] => {
      const c = v.cards[uid];
      const def = c && v.defs[c.cardId];
      if (!def || def.cardType !== 'BattleUnit') return [];
      const now = this.env.stats()?.[uid] ?? v.unitStats[uid];
      // A lone fighter's exact strengths come with the result (a destroyed unit has none left on the board).
      const st = (ab: Ability) => side?.[ab]?.strength ?? now?.[ab] ?? null;
      return [{ uid, def, gear: this.env.board.gear(uid), stats: { cyber: st('cyber'), psionic: st('psionic'), physical: st('physical'), temp: now?.temp, damage: now?.damage } }];
    };
    const side = (units: string[], r?: Record<string, any>) => units.flatMap((u) => unit(u, units.length === 1 ? r : undefined));
    const att = side(f.att, res?.att);
    const def = side(f.def, res?.def);
    if (att.length && def.length) arena.prepare(attackId, { att, def });
  }

  /** The blow that destroys a Lab is shown on the 3D battlefield; every other hit is a quick lunge. */
  private async playStrike(e: GameEvent): Promise<boolean> {
    const arena = this.arena();
    const v = this.view;
    const id = String(e.attackId);
    const hit = this.batch.slice(this.idx + 1).find((x) => x.type === 'LabDamaged' && x.source === id && x.seat === e.target);
    const seat = e.target as Seat;
    const amount = Number(hit?.amount ?? 0);
    const to = Math.max(0, Number(hit?.hp ?? 0));
    const units = ((e.units as string[]) ?? []).flatMap((uid): ArenaUnit[] => {
      const c = v.cards[uid];
      const def = c && v.defs[c.cardId];
      return def?.cardType === 'BattleUnit' ? [{ uid, def, gear: this.env.board.gear(uid), stats: this.env.stats()?.[uid] ?? v.unitStats[uid] }] : [];
    });
    if (!arena || !hit || !amount || !units.length || to > 0) return false;
    const who = v.players.find((p) => p.seat === seat)!;
    const key = `lab:${id}`;
    arena.prepare(key, { att: units, def: [{ uid: 'lab', def: LAB, lab: { color: SEAT_COLORS[seat]!, name: `${whose(who.name)} Lab`.toUpperCase() } }] });
    const host = this.temp(h('div', { class: 'battle-stage', 'aria-hidden': 'true' }));
    const s = settings();
    try {
      const shown = await arena.play(key, host, null, {
        dead: new Set(['lab']), hurt: new Map([['lab', amount]]), totals: { att: null, def: null }, lab: { from: Number(hit.hp) + amount, to, amount },
        dir: seat === this.viewer ? 1 : -1, seed: [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 77 + v.turn.number),
      }, {
        speed: 1.12 / this.tl.factor(), shake: { off: 0, subtle: 0.6, full: 1 }[s.shake], amount: { off: 0, reduced: 0.45, full: 1 }[s.particles], volume: sfxVolume(),
        onOutcome: () => {},
        until: (p, ms) => this.tl.until(p, ms),
      });
      if (!shown) return false;
      if (!this.tl.instant) await this.tl.done(this.tl.animate(host, [{ opacity: 1 }, { opacity: 0 }], { duration: DUR.std, easing: EASE.inQuad, fill: 'forwards' }));
      arena.hide();
      return true;
    } finally {
      host.remove();
      this.temps.delete(host);
    }
  }

  /** Play a resolved battle on the 3D battlefield. False = not shown; carry on with the flat version. */
  private async playClash(e: GameEvent, stage: BattleStage | null): Promise<boolean> {
    const arena = this.arena();
    const id = String(e.attackId);
    const f = this.sidesOf(id);
    if (!arena || !f) return false;
    this.prepareClash(id);
    const att = e.att as Record<string, any>;
    const def = e.def as Record<string, any>;
    const mine = this.batch.slice(this.idx + 1).filter((x) => String(x.attackId) === id);
    const damaged = mine.filter((x) => x.type === 'UnitDamaged' && x.cause === 'combat');
    const dead = new Set(mine.filter((x) => x.type === 'UnitDestroyed').map((x) => String(x.uid)));
    if (att.destroyed) for (const u of f.att) dead.add(u);
    if (def.destroyed) for (const u of f.def) dead.add(u);
    const hurt = new Map(damaged.filter((x) => !x.lethal).map((x) => [String(x.uid), Number(x.amount)] as const));
    const bare = stage ? null : this.temp(h('div', { class: 'battle-stage', 'aria-hidden': 'true' }));
    const [host, before] = stage ? stage.slot : [bare!, null];
    const s = settings();
    try {
      const shown = await arena.play(id, host, before, {
        dead, hurt, totals: { att: att.physical?.total ?? null, def: def.physical?.total ?? null },
        // Your own units fight from the near side
        dir: def.seat === this.viewer ? 1 : -1,
        seed: [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 2026 + this.idx + Number(att.physical?.total ?? 0) * 97),
      }, {
        speed: 1 / this.tl.factor(),
        shake: { off: 0, subtle: 0.6, full: 1 }[s.shake],
        amount: { off: 0, reduced: 0.45, full: 1 }[s.particles],
        volume: sfxVolume(),
        onOutcome: () => stage?.outcome(e, damaged),
        until: (p, ms) => this.tl.until(p, ms),
      });
      if (!shown) return false;
      this.clashed.add(id);
      // The fallen have already broken apart: clear their stand-ins before the board shows again
      for (const uid of dead) {
        this.ghosts.get(uid)?.remove();
        this.ghosts.delete(uid);
        const el = this.el(uid);
        if (el) {
          el.style.opacity = '0';
          this.hidden.add(el);
        }
      }
      if (stage) {
        // Leave time to read what the fight cost
        await stage.close(damaged.length ? 1100 : dead.size ? 250 : 700);
        this.stage = null;
      } else if (!this.tl.instant) await this.tl.done(this.tl.animate(bare!, [{ opacity: 1 }, { opacity: 0 }], { duration: DUR.std, easing: EASE.inQuad, fill: 'forwards' }));
      arena.hide();
      return true;
    } finally {
      if (bare) {
        bare.remove();
        this.temps.delete(bare);
      }
    }
  }

  /** A played card is shown large in the middle first, then flies to where it goes. */
  private async showcase(cardId: string, from: { cx: number; cy: number } | null, fromOpponent: boolean): Promise<{ cx: number; cy: number; w: number } | null> {
    const def = this.view.defs[cardId];
    if (!def) return null;
    const W = 280;
    const cx = 960;
    const cy = 470;
    const card = createCardEl(null, def, { size: 'lg' });
    updateOverlays(card, def);
    card.style.setProperty('--w', `${W}px`);
    const color = def.cardType === 'BattleUnit' ? (def.unitType === 'Robot' ? '#4fd1ff' : def.unitType === 'Creature' ? '#ff8a4c' : '#c77dff') : def.cardType === 'Equipment' ? '#b867ff' : '#ffc857';
    const label = h('div', { class: 'showcase-name' }, def.name);
    const wrap = this.temp(h('div', { class: 'showcase', style: { left: `${cx}px`, top: `${cy}px`, '--glow': color } as any }, h('div', { class: 'sc-card' }, card), label));
    this.sfx('showcase');
    const sx = from ? from.cx - cx : 0;
    const sy = from ? from.cy - cy : 320;
    await this.tl.done(this.tl.animate(wrap, [
      { transform: `translate(-50%, -50%) translate(${sx}px, ${sy}px) scale(0.3) rotateY(${fromOpponent ? 90 : 0}deg)`, opacity: 0.5 },
      { transform: 'translate(-50%, -50%) translate(0px, 0px) scale(1.06) rotateY(0deg)', opacity: 1, offset: 0.75 },
      { transform: 'translate(-50%, -50%) translate(0px, 0px) scale(1) rotateY(0deg)', opacity: 1 },
    ], { duration: DUR.travel, easing: EASE.outQuint, fill: 'forwards' }));
    await this.tl.wait(650);
    wrap.remove();
    this.temps.delete(wrap);
    // The name sits under the card, so the card itself is a little above the middle
    return { cx, cy: cy - (label.offsetHeight + 12) / 2, w: W };
  }

  /**
   * A card comes down on the table: it travels to just above its place, hangs for a moment, and drops.
   * Its full face (as held in the hand) turns into the plain in-play face on the way.
   */
  private async land(uid: string, first: { cx: number; cy: number; w: number; transform?: string }, color: string, weight: 0 | 1 | 2, grand = false): Promise<void> {
    const el = this.el(uid);
    if (!el || this.tl.instant) return;
    this.pins.get(uid)?.cancel();
    this.pins.delete(uid);
    this.pinnedAt.delete(uid);
    this.hidden.delete(el);
    el.style.opacity = '';
    const base = getComputedStyle(el).transform;
    const rest = base === 'none' ? '' : base;
    const to = this.centre(el);
    const w = el.offsetWidth || to.w;
    const dx = first.cx - to.cx;
    const dy = first.cy - to.cy;
    // Units come down by size: a bigger one from higher up, faster, and with more of a squash
    const unit = weight === 2 ? this.view.defs[el.dataset.cardId ?? ''] : undefined;
    const size = weight === 2 ? sizeOf(unit) : 1;
    const lift = weight === 2 ? [1.18, 1.3, 1.46][size - 1]! : 1.14;
    const travel = grand ? 300 : Math.min(560, 260 + Math.hypot(dx, dy) * 0.34);
    const drop = weight === 2 ? 130 : 170;
    const total = travel + 60 + drop;
    const a = travel / total;
    const b = (travel + 60) / total;
    el.classList.add('in-air');
    const fall = this.tl.animate(el, [
      { transform: `translate(${dx}px, ${dy}px) scale(${first.w / w}) ${first.transform ?? ''}`, easing: EASE.inOutQuart },
      { transform: `translateY(-30px) scale(${lift}) ${rest}`, offset: a },
      { transform: `translateY(-34px) scale(${lift + 0.02}) ${rest}`, offset: b, easing: EASE.inQuad },
      { transform: rest || 'none' },
    ], { duration: total, easing: 'linear' });
    const def = this.view.defs[el.dataset.cardId ?? ''];
    if (def && el.closest('.slot')) {
      const twin = createCardEl(null, def, { size: 'md' });
      updateOverlays(twin, def, { stats: this.view.unitStats[uid] });
      twin.style.setProperty('--w', `${first.w}px`);
      const wrap = this.temp(h('div', { class: 'twin', style: { left: `${to.cx}px`, top: `${to.cy}px` } }, twin));
      const k = (w * lift) / first.w;
      void this.tl.done(this.tl.animate(wrap, [
        { transform: `translate(-50%, -50%) translate(${dx}px, ${dy}px) ${first.transform ?? ''}`, opacity: 1, easing: EASE.inOutQuart },
        { transform: `translate(-50%, -50%) translateY(-30px) scale(${k})`, opacity: 0 },
      ], { duration: travel, easing: 'linear', fill: 'forwards' })).then(() => {
        wrap.remove();
        this.temps.delete(wrap);
      });
    }
    await this.tl.done(fall);
    el.classList.remove('in-air');
    if (this.tl.instant) return;
    const r = this.centre(el);
    if (!weight) return;
    this.sfx(size === 3 || grand ? 'slam' : 'play');
    // It gives on contact, the table throws up what its kind would, and (for the big ones) the neighbours jump
    const squash = [0.035, 0.06, 0.1][size - 1]!;
    this.tl.animate(el, [{ transform: `${rest} scale(${1 + squash}, ${1 - squash})` }, { transform: `${rest} scale(${1 - squash / 4}, ${1 + squash / 4})`, offset: 0.5 }, { transform: rest || 'none' }], { duration: 260, easing: EASE.outCubic });
    this.env.power.dust({ x: r.x, y: r.y, w: r.w, h: r.h }, unit?.unitType ? TYPE_COLOR[unit.unitType]! : color, size, unit?.unitType);
    if (size < 2) return;
    this.shake(grand ? 1.3 : size === 3 ? 0.8 : 0.25);
    const reach = grand ? 620 : size === 3 ? 420 : 240;
    for (const [u, other] of this.env.board.elements()) {
      if (u === uid || !['lab', 'battle'].includes(other.dataset.zone ?? '')) continue;
      const o = this.centre(other);
      const gx = o.cx - r.cx;
      const gy = o.cy - r.cy;
      const d = Math.hypot(gx, gy);
      if (d > reach || d < 20) continue;
      const p = (1 - d / reach) * (size === 3 ? 18 : 8);
      this.tl.animate(other, [{ transform: 'none' }, { transform: `translate(${(gx / d) * p}px, ${(gy / d) * p - p * 0.5}px)`, offset: 0.25 }, { transform: 'none' }], { duration: 340, easing: EASE.outCubic, delay: d * 0.12 });
    }
  }

  /**
   * A commander (or a unit that costs a Creation Unit) takes the stage: the table dims, the card sweeps to
   * the middle at twice the size in a burst of its colour, then slams into its slot.
   */
  private async entrance(uid: string, cardId: string, from: { cx: number; cy: number } | null): Promise<void> {
    const def = this.view.defs[cardId]!;
    const W = 300;
    const at = { cx: 960, cy: 500, w: W };
    const color = TYPE_COLOR[def.unitType ?? ''] ?? '#ffc857';
    const el = this.el(uid);
    if (el) {
      this.pins.get(uid)?.cancel();
      this.pins.delete(uid);
      this.pinnedAt.delete(uid);
      el.style.opacity = '0';
      this.hidden.add(el);
    }
    const dim = this.temp(h('div', { class: 'cmd-dim' }));
    const light = this.temp(h('div', { class: 'cmd-light', style: { left: `${at.cx}px`, top: `${at.cy}px`, '--glow': color } as any }));
    const card = createCardEl(null, def, { size: 'lg' });
    updateOverlays(card, def);
    card.style.setProperty('--w', `${W}px`);
    const wrap = this.temp(h('div', { class: 'showcase', style: { left: `${at.cx}px`, top: `${at.cy}px`, '--glow': color } as any }, h('div', { class: 'sc-card' }, card)));
    const gone = (n: HTMLElement) => {
      n.remove();
      this.temps.delete(n);
    };
    this.sfx('entrance');
    const sx = from ? from.cx - at.cx : 0;
    const sy = from ? from.cy - at.cy : 380;
    this.tl.animate(dim, [{ opacity: 0 }, { opacity: 1 }], { duration: 220, fill: 'forwards' });
    void this.tl.done(this.tl.animate(light, [
      { opacity: 0, transform: 'translate(-50%, -50%) scale(0.2) rotate(0deg)' },
      { opacity: 1, transform: 'translate(-50%, -50%) scale(1.05) rotate(14deg)', offset: 0.45 },
      { opacity: 0, transform: 'translate(-50%, -50%) scale(1.35) rotate(30deg)' },
    ], { duration: 760, delay: 180, easing: EASE.outCubic, fill: 'both' })).then(() => gone(light));
    await this.tl.done(this.tl.animate(wrap, [
      { transform: `translate(-50%, -50%) translate(${sx}px, ${sy}px) scale(0.3)`, opacity: 0.4 },
      { transform: 'translate(-50%, -50%) scale(1.08)', opacity: 1, offset: 0.8 },
      { transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
    ], { duration: 330, easing: EASE.outQuint, fill: 'forwards' }));
    await this.tl.wait(330);
    gone(wrap);
    void this.tl.done(this.tl.animate(dim, [{ opacity: 1 }, { opacity: 0 }], { duration: 440, easing: EASE.inQuad, fill: 'forwards' })).then(() => gone(dim));
    await this.land(uid, at, color, 2, true);
    const landed = this.el(uid);
    if (!landed || this.tl.instant) return;
    const r = this.centre(landed);
    const ring = this.temp(h('div', { class: 'shockwave', style: { left: `${r.cx}px`, top: `${r.cy}px`, '--glow': color } as any }));
    void this.tl.done(this.tl.animate(ring, [{ transform: 'translate(-50%, -50%) scale(0.4)', opacity: 1 }, { transform: 'translate(-50%, -50%) scale(3.6)', opacity: 0 }], { duration: 480, easing: EASE.outCubic, fill: 'forwards' })).then(() => gone(ring));
  }

  /** The changed strengths jump, and say whether they last. A light first runs over from whatever changed them. */
  private async statsChange(events: GameEvent[]): Promise<void> {
    const tl = this.tl;
    const changes = events.flatMap((e) => {
      const el = this.el(e.uid);
      if (!el) return [];
      const lasts = LASTING.has(String(e.kind));
      if (!lasts) this.lent.add(`${e.uid} ${e.stat}`);
      return [{ e, el, lasts, n: Number(e.amount), box: el.querySelector<HTMLElement>(`.lf-box[data-ab="${e.stat}"]`) }];
    });
    const src = events[0]!.source;
    const from = typeof src === 'string' ? this.el(src) ?? this.ghosts.get(src) : undefined;
    const flights = changes.filter((c) => from && c.e.uid !== src);
    if (from && flights.length) {
      const a = this.centre(from);
      // Until the light arrives the box still reads as it did
      const undo = flights.flatMap(({ box, n }) => {
        const now = Number(box?.textContent);
        if (!box || !Number.isFinite(now)) return [];
        const was = { text: box.textContent, cls: box.className };
        box.textContent = String(Math.max(0, now - n));
        box.classList.remove('temp', 'up', 'down', 'loss');
        return [() => {
          box.textContent = was.text;
          box.className = was.cls;
        }];
      });
      this.aura(from, 'gold');
      await Promise.all(flights.map(({ box, el, n, lasts }) => {
        const b = this.centre(box ?? el);
        return this.env.power.wisp({ x: a.cx, y: a.cy }, { x: b.cx, y: b.cy }, lasts ? '#5affaa' : n > 0 ? '#ffc857' : '#b9a4ff', 300);
      }));
      for (const u of undo) u();
      if (tl.instant) return;
    }
    // Growth is worth looking at, even in a lane whose fight is over
    const lanes = changes.filter((c) => c.lasts).flatMap((c) => c.el.closest('.bf-col') ?? []);
    for (const l of lanes) l.classList.add('growing');
    // One card gaining two strengths for the same reason says the word once, above both numbers
    const wordOf = (c: (typeof changes)[number]) => (c.lasts ? growthWord(c.e) : 'THIS TURN');
    const said = new Set<string>();
    for (const c of changes) {
      const { e, box, el, n, lasts } = c;
      const r = this.centre(box ?? el);
      this.sfx(n > 0 ? 'charge' : 'down');
      const word = wordOf(c);
      const cls = `stat-num ${lasts ? 'lasts' : n > 0 ? 'gain' : 'loss'}`;
      const num = `${n > 0 ? '+' : '−'}${Math.abs(n)}`;
      const shared = changes.some((x) => x !== c && x.e.uid === e.uid && wordOf(x) === word);
      this.floatNumber(r.cx, r.cy - r.h, shared ? num : `${num} ${word}`, cls);
      if (shared && !said.has(`${e.uid} ${word}`)) {
        said.add(`${e.uid} ${word}`);
        const whole = this.centre(el);
        this.floatNumber(whole.cx, r.cy - r.h * 2.3, word, cls);
      }
      if (box) {
        tl.animate(box, [{ transform: 'scale(1)' }, { transform: 'scale(1.55)', offset: 0.35 }, { transform: 'scale(1)' }], { duration: 520, easing: EASE.outBack });
        this.env.fx.burst(r.cx, r.cy, { color: lasts ? '#5affaa' : n > 0 ? '#ffc857' : '#b9a4ff', count: 7, speed: 2.2, size: 2.5, life: 26 });
      }
    }
    await tl.wait(changes.some((c) => c.lasts) ? 720 : 380);
    for (const l of lanes) l.classList.remove('growing');
  }

  /** A unit falls ill, is eaten at, or gets rid of it. Several units losing a point at the start of a turn do so together. */
  private async sickness(all: GameEvent[]): Promise<void> {
    const tl = this.tl;
    let wait = 0;
    for (const e of all) {
      const el = this.el(e.uid);
      if (!el) continue;
      const kinds = (e.type === 'Cured' ? e.afflictions : [e.affliction]) as Affliction[];
      const a = AFFLICTION[kinds[0]!];
      const chip = el.querySelector<HTMLElement>(`.lf-sick .sick-${kinds[0]}`);
      const box = el.querySelector<HTMLElement>(`.lf-box[data-ab="${a.stat}"]`);
      const c = this.centre(el);
      const b = this.centre(box ?? el);
      if (e.type === 'Afflicted') {
        const src = typeof e.source === 'string' ? this.el(e.source) ?? this.ghosts.get(e.source) : undefined;
        if (chip) chip.style.opacity = '0';
        // Neural Grip has already shown its leeches landing
        if (src && src !== el && src.dataset.cardId !== 'PW_NG') {
          // A carrier that died in the fight is on its way to the discard pile: it comes from where it stood, across the lane
          const s = src.dataset.zone === 'lab' || c.w < 100 ? this.centre(src) : { cx: c.cx, cy: c.cy + (c.cy > 460 ? -270 : 270) };
          await this.env.power.wisp({ x: s.cx, y: s.cy }, { x: c.cx, y: c.cy }, a.color, 320);
        }
        if (chip) {
          chip.style.opacity = '';
          tl.animate(chip, [{ transform: 'scale(2.6)', opacity: 0 }, { transform: 'scale(0.9)', opacity: 1, offset: 0.55 }, { transform: 'none' }], { duration: 420, easing: EASE.outCubic });
        }
        this.sfx(kinds[0] === 'malware' ? 'noise' : 'squelch');
        this.env.fx.burst(c.cx, c.cy, { color: a.color, count: 22, speed: 2.6, size: 3, life: 34, ring: true });
        this.floatNumber(c.cx, c.cy - c.h * 0.12, a.name.toUpperCase(), 'stat-num ill', a.color);
        if (e.amount) this.floatNumber(b.cx, b.cy - b.h, `−${e.amount}`, 'stat-num ill', a.color);
        wait = Math.max(wait, 640);
      } else if (e.type === 'AfflictionBites') {
        this.sfx('down', { pitch: 0.8 + wait * 0.0004 });
        this.floatNumber(b.cx, b.cy - b.h, `−1 ${a.name.toUpperCase()}`, 'stat-num ill', a.color);
        if (box) tl.animate(box, [{ transform: 'none', filter: 'none' }, { transform: 'translateX(-5px) scale(0.86)', filter: 'brightness(0.5)', offset: 0.25 }, { transform: 'translateX(5px) scale(0.9)', offset: 0.5 }, { transform: 'none', filter: 'none' }], { duration: 480 });
        if (chip) tl.animate(chip, [{ transform: 'none' }, { transform: 'scale(1.35)', offset: 0.35 }, { transform: 'none' }], { duration: 480, easing: EASE.outCubic });
        this.env.fx.burst(b.cx, b.cy, { color: a.color, count: 9, speed: 1.8, size: 2.5, life: 26 });
        wait = Math.max(wait, 520);
      } else {
        const reboot = e.reason === 'reboot';
        const body = el.querySelector<HTMLElement>('.card-inner') ?? el;
        // Off for a moment, then on again; otherwise it shakes the sickness off
        if (reboot) {
          const medic = this.el(e.source);
          if (medic && medic !== el) {
            const m = this.centre(medic);
            this.sfx('weld');
            await this.env.power.wisp({ x: m.cx, y: m.cy }, { x: c.cx, y: c.cy }, '#57dd7f', 340);
          }
          this.sfx('down');
          await tl.done(tl.animate(body, [{ filter: 'none', transform: 'none' }, { filter: 'brightness(4)', transform: 'scaleY(0.04)', offset: 0.7 }, { filter: 'brightness(0)', transform: 'scale(0, 0.02)' }], { duration: 300, easing: EASE.inQuad }));
          await tl.wait(130);
          this.sfx('charge');
          tl.animate(body, [{ filter: 'brightness(5)', transform: 'scale(1, 0.03)' }, { filter: 'brightness(2)', transform: 'none', offset: 0.45 }, { filter: 'none', transform: 'none' }], { duration: 460, easing: EASE.outCubic });
        } else {
          this.sfx('revive');
          tl.animate(body, [{ transform: 'none', filter: 'brightness(1.8)' }, { transform: 'rotate(-3deg) scale(1.05)', offset: 0.3 }, { transform: 'rotate(3deg) scale(1.05)', offset: 0.55 }, { transform: 'none', filter: 'none' }], { duration: 460 });
        }
        for (const k of kinds) this.env.fx.burst(c.cx, c.cy - c.h * 0.2, { color: AFFLICTION[k].color, count: 14, speed: 3.6, size: 3, life: 40 });
        this.floatNumber(c.cx, c.cy - c.h * 0.12, reboot ? 'REBOOTED' : e.reason === 'purged' ? 'PURGED' : 'REPAIRED', 'stat-num lasts');
        for (const [ab, n] of Object.entries((e.back ?? {}) as Record<string, number>)) {
          const at = n ? el.querySelector(`.lf-box[data-ab="${ab}"]`) : null;
          if (at) this.floatNumber(this.centre(at).cx, this.centre(at).cy - this.centre(at).h, `+${n}`, 'stat-num lasts');
        }
        wait = Math.max(wait, 720);
      }
    }
    if (wait) await tl.wait(wait);
  }

  /** One more survived battle: an egg on the card breaks open, or the unit slips a little further into the dark. */
  private async markChange(e: GameEvent): Promise<void> {
    const el = this.el(e.uid);
    if (!el) return;
    const tl = this.tl;
    const hatch = e.type === 'HatchCracked';
    const box = el.querySelector<HTMLElement>(hatch ? '.lf-hatch' : '.lf-fade');
    const egg = hatch ? box?.querySelectorAll<SVGElement>('.egg')[Number(e.of) - Number(e.left) - 1] : box;
    const r = this.centre((egg ?? el) as HTMLElement);
    const lane = el.closest('.bf-col');
    lane?.classList.add('growing');
    const color = hatch ? '#ffe2a8' : '#a99bff';
    if (egg) {
      tl.animate(egg as HTMLElement, hatch
        ? [{ transform: 'rotate(0) scale(1)' }, { transform: 'rotate(-14deg) scale(1.35)', offset: 0.2 }, { transform: 'rotate(13deg) scale(1.5)', offset: 0.4 }, { transform: 'rotate(-9deg) scale(1.6)', offset: 0.6 }, { transform: 'rotate(0) scale(1)' }]
        : [{ transform: 'scale(1)' }, { transform: 'scale(1.4)', offset: 0.35 }, { transform: 'scale(1)' }], { duration: 620, easing: EASE.outCubic });
    }
    if (!hatch) tl.animate(el, [{ opacity: 1 }, { opacity: 0.25, offset: 0.4 }, { opacity: 1 }], { duration: 620, easing: EASE.outCubic });
    this.sfx(hatch ? 'hatch' : 'disorient');
    await tl.wait(hatch ? 260 : 120);
    this.env.fx.burst(r.cx, r.cy, { color, count: e.left === 0 ? 26 : 10, speed: e.left === 0 ? 3.4 : 2, size: 3, life: 34, ring: e.left === 0 });
    const c = this.centre(el);
    if (!hatch) this.floatNumber(c.cx, c.cy, 'FADED', 'stat-num fades');
    else if (e.left) this.floatNumber(c.cx, c.cy, `${e.left} LEFT TO HATCH`, 'stat-num hatches');
    await tl.wait(e.left === 0 ? 260 : 620);
    if (e.left !== 0) lane?.classList.remove('growing');
  }

  /** A strength lent for the turn goes back: its dashed mark lifts off the box and puffs away. */
  private async lapse(): Promise<void> {
    let any = false;
    for (const key of this.lent) {
      const [uid, ab] = key.split(' ');
      const box = this.el(uid)?.querySelector<HTMLElement>(`.lf-box[data-ab="${ab}"]`);
      if (!box || this.tl.instant) continue;
      const r = this.centre(box);
      const mark = this.temp(h('div', { class: 'temp-puff' }));
      Object.assign(mark.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
      void this.tl.done(this.tl.animate(mark, [{ opacity: 1, transform: 'none' }, { opacity: 0.9, transform: 'scale(1.3)', offset: 0.3 }, { opacity: 0, transform: 'translateY(-26px) scale(1.9)' }], { duration: 480, easing: EASE.outCubic, fill: 'forwards' })).then(() => {
        mark.remove();
        this.temps.delete(mark);
      });
      this.env.fx.burst(r.cx, r.cy, { color: '#ffc857', count: 8, speed: 1.6, size: 2.5, life: 30 });
      any = true;
    }
    this.lent.clear();
    if (any) await this.tl.wait(260);
  }

  /** A card takes a blow: flattened and held for an instant, then thrown back and settling. */
  private recoil(el: HTMLElement, amount: number): void {
    const k = Math.min(1.4, 0.6 + amount * 0.2);
    const body = el.querySelector<HTMLElement>('.card-inner') ?? el;
    const held = `translateY(${6 * k}px) scale(${1 + 0.07 * k}, ${1 - 0.09 * k})`;
    this.tl.animate(body, [
      { transform: held, filter: 'brightness(3) saturate(0.3)' },
      { transform: held, filter: 'brightness(1.8)', offset: 0.22 },
      { transform: `translateY(${-14 * k}px) rotate(${-3 * k}deg)`, filter: 'brightness(1)', offset: 0.45 },
      { transform: `translateY(${4 * k}px) rotate(${1.2 * k}deg)`, offset: 0.72 },
      { transform: 'none', filter: 'brightness(1)' },
    ], { duration: 420, easing: 'linear' });
  }

  /** A unit's ability strikes: the unit rears back and throws it, so the hit has someone behind it. */
  private async hurl(sourceUid: unknown, to: { cx: number; cy: number }): Promise<boolean> {
    const el = this.el(sourceUid);
    if (!el || this.tl.instant || this.view.defs[el.dataset.cardId ?? '']?.cardType !== 'BattleUnit') return false;
    const r = this.centre(el);
    const d = Math.hypot(to.cx - r.cx, to.cy - r.cy) || 1;
    const x = (to.cx - r.cx) / d;
    const y = (to.cy - r.cy) / d;
    const body = el.querySelector<HTMLElement>('.card-inner') ?? el;
    this.tl.animate(body, [{ transform: 'none' }, { transform: `translate(${-x * 14}px, ${-y * 14}px) scale(1.1)`, offset: 0.45 }, { transform: `translate(${x * 22}px, ${y * 22}px) scale(1.04)`, offset: 0.65 }, { transform: 'none' }], { duration: 400, easing: EASE.outCubic });
    await this.tl.wait(170);
    this.sfx('dash');
    await this.env.power.wisp({ x: r.cx, y: r.cy }, { x: to.cx, y: to.cy }, '#ff5a4a', 180);
    return true;
  }

  private hide(el: HTMLElement): void {
    el.style.opacity = '0';
    this.hidden.add(el);
  }

  /** One unit takes damage. `swept`: a wave passing over everything did it, so nothing is thrown at it. */
  private async wound(e: GameEvent, swept = false): Promise<void> {
    const tl = this.tl;
    // A unit killed outright is already off the board: aim at its stand-in at the old spot.
    const el = this.el(e.uid) ?? this.ghosts.get(String(e.uid));
    this.sfx('damage');
    if (this.stage && String(e.attackId) === this.stage.attackId) this.stage.damaged(e);
    if (el) {
      const r = this.centre(el);
      const amount = Number(e.amount);
      if (!swept && e.cause === 'effect' && !this.struck.has(String(e.source))) {
        await this.hurl(e.source, r);
        this.env.power.impact({ x: r.cx, y: r.cy }, { x: 0, y: 1 }, { x: r.x, y: r.y, w: r.w, h: r.h }, amount);
      }
      if (!tl.instant) this.recoil(el, amount);
      // Hold on the blow, then everything that follows from it
      await tl.wait(90);
      this.floatNumber(r.cx, r.cy, `−${e.amount}`, amount >= 3 ? 'dmg-num crit' : 'dmg-num');
      this.aura(el, 'danger');
      this.env.fx.burst(r.cx, r.cy, { color: '#ff4d6d', count: 12 + amount * 3, speed: 2.4 });
      this.shake(0.3 + amount * 0.15);
    }
  }

  /** Everything one source struck, from event `at` on: all of it is hit together, and what that kills falls together. */
  private async wave(source: unknown, at: number): Promise<void> {
    const run: GameEvent[] = [];
    for (let x = this.batch[at]; x && ((x.type === 'UnitDamaged' && x.source === source) || (x.type === 'UnitDestroyed' && (x.attackId ?? null) === null)); x = this.batch[at + run.length]) run.push(x);
    if (this.tl.instant || !run.length) return;
    await Promise.all(run.filter((x) => x.type === 'UnitDamaged').map(async (x, k) => {
      await this.tl.wait(k * 60);
      await this.wound(x, true);
    }));
    await this.tl.wait(160);
    return this.perish(run.filter((x) => x.type === 'UnitDestroyed'), at + run.length - 1);
  }

  /** Units die together, and only then turn up in the discard pile. `to`: the last event this covers. */
  private async perish(all: GameEvent[], to: number): Promise<void> {
    const tl = this.tl;
    // Its Equipment goes down with it
    const dead = all.map((x) => {
      const real = this.el(String(x.uid));
      return { uid: String(x.uid), gear: real && gearOn(real) };
    });
    // Only now do they turn up in the discard pile
    const bury = () => {
      for (const { gear } of dead) if (gear) this.hide(gear);
      this.grouped = Math.max(this.grouped, to);
      this.advance(to, this.batch[to]!);
      for (const { uid, gear } of dead) {
        this.ghosts.get(uid)?.remove();
        this.ghosts.delete(uid);
        for (const el of [this.el(uid), gear]) {
          if (!el) continue;
          this.hidden.delete(el);
          el.style.opacity = '';
          if (!tl.instant && el.isConnected) tl.animate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: DUR.std, delay: 120, fill: 'backwards' });
        }
      }
    };
    if (tl.instant || (all[0] && this.seenIn3d(all[0]))) return bury();
    await Promise.all(dead.map(async ({ uid, gear }, k) => {
      await tl.wait(k * 80);
      await this.fall(uid, gear);
    }));
    bury();
    await tl.wait(DUR.std);
  }

  /** One unit dies where it stands, its Equipment with it. */
  private async fall(uid: string, gear: HTMLElement | null | undefined): Promise<void> {
    const tl = this.tl;
    const real = this.el(uid);
    const b = real && !this.hidden.has(real) ? snap(real) : null;
    this.sfx('destroy');
    let shell = this.ghosts.get(uid);
    if (!shell && real && b) {
      shell = this.ghost(real.cloneNode(true) as HTMLElement, b);
      this.temps.add(shell);
      if (gear) {
        const g = this.temp(this.ghost(gear.cloneNode(true) as HTMLElement, snap(gear)));
        shell.before(g);
        void tl.done(tl.animate(g, [{ filter: 'brightness(0.9)' }, { filter: 'brightness(4) saturate(0)', offset: 0.35 }, { filter: 'brightness(2)', opacity: 0, transform: `${b.transform} scale(1.08)` }].map((k) => ({ ...k, transformOrigin: HUNG })), { duration: 420, easing: EASE.outQuint, fill: 'forwards' })).then(() => g.remove());
        this.hide(gear);
      }
      this.hide(real);
    }
    if (shell) {
      this.ghosts.delete(uid);
      const card = this.view.cards[uid];
      const eaten = this.batch.slice(0, this.idx).find((x) => x.type === 'Cannibalized' && x.uid === uid);
      const eaterUid = eaten && (this.view.stack.find((x) => x.uid === eaten.source)?.target ?? String(eaten.source));
      const eater = eaterUid && eaterUid !== uid ? this.el(eaterUid) : undefined;
      if (eater) await this.swallow(shell, eater);
      else await this.die(shell, card && this.view.defs[card.cardId]?.unitType);
      shell.remove();
      this.temps.delete(shell);
    }
  }

  /** The last word: stamped on the table under a burst of light (a defeat just comes down, heavy). */
  private async finale(text: string, color: string, bright: boolean): Promise<void> {
    const tl = this.tl;
    if (tl.instant) return;
    const dim = this.temp(h('div', { class: 'cmd-dim' }));
    const word = this.temp(h('div', { class: 'finale', style: { '--glow': color } as any }, text));
    tl.animate(dim, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, fill: 'forwards' });
    if (bright) {
      const light = this.temp(h('div', { class: 'cmd-light', style: { left: '960px', top: '500px', '--glow': color } as any }));
      tl.animate(light, [
        { opacity: 0, transform: 'translate(-50%, -50%) scale(0.3) rotate(0deg)' },
        { opacity: 0.9, transform: 'translate(-50%, -50%) scale(1.5) rotate(12deg)', offset: 0.3 },
        { opacity: 0.55, transform: 'translate(-50%, -50%) scale(1.7) rotate(34deg)' },
      ], { duration: 1700, delay: 240, easing: EASE.outCubic, fill: 'both' });
    }
    await tl.done(tl.animate(word, [
      { transform: `translate(-50%, -50%) scale(${bright ? 2.6 : 1.5})`, opacity: 0 },
      { transform: 'translate(-50%, -50%) scale(0.94)', opacity: 1, offset: 0.7 },
      { transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
    ], { duration: bright ? 380 : 620, easing: EASE.inQuad, fill: 'forwards' }));
    if (tl.instant) return;
    this.sfx('slam', { pitch: bright ? 1 : 0.7 });
    this.shake(bright ? 1.6 : 0.9);
    if (bright) for (const [x, c] of [[640, color], [960, '#ffffff'], [1280, color]] as const) this.env.fx.burst(x, 500, { color: c, count: 46, speed: 6.5, size: 4, life: 75 });
    await tl.wait(1250);
  }

  /** A Lab falls: its plate cracks three times, each harder, and bursts. */
  private async breakLab(plate: HTMLElement): Promise<void> {
    const tl = this.tl;
    const r = this.centre(plate);
    for (let k = 1; k <= 3; k++) {
      this.sfx('crunch', { pitch: 1.3 - k * 0.2 });
      this.shake(0.5 * k);
      this.env.fx.burst(r.x + r.w * (0.2 + 0.25 * k), r.cy, { color: '#ffb36b', count: 10 * k, speed: 2 + k });
      await tl.done(tl.animate(plate, [{ transform: 'none', filter: 'none' }, { transform: `translate(${k % 2 ? -5 : 5}px, 2px) rotate(${k % 2 ? -k : k}deg)`, filter: `brightness(${1 + k})`, offset: 0.25 }, { transform: 'none', filter: 'none' }], { duration: 300 - k * 40 }));
    }
    if (tl.instant) return;
    this.sfx('obliterate');
    this.shake(2.2);
    this.env.fx.shards({ x: r.x, y: r.y, w: r.w, h: r.h }, '#8fa6c8');
    this.env.fx.shards({ x: r.x, y: r.y, w: r.w, h: r.h }, '#ff6a4a');
    this.env.fx.burst(r.cx, r.cy, { color: '#ff6a4a', count: 60, speed: 6, size: 4, life: 60, ring: true });
    await tl.done(tl.animate(plate, [{ opacity: 1, filter: 'brightness(6)', transform: 'scale(1.08)' }, { opacity: 0, filter: 'brightness(1)', transform: 'translateY(26px) rotate(-5deg) scale(0.92)' }], { duration: 420, easing: EASE.outCubic }));
  }

  /** A unit dies the way it lived: metal breaks apart, flesh goes to spores, a Cyborg does both. */
  private async die(shell: HTMLElement, kind: string | undefined): Promise<void> {
    const tl = this.tl;
    const r = this.centre(shell);
    const base = shell.style.transform === 'none' ? '' : shell.style.transform;
    // The killing blow is held for an instant before anything gives
    await tl.done(tl.animate(shell, [{ filter: 'brightness(1)', transform: base || 'none' }, { filter: 'brightness(3.5) saturate(0)', transform: `${base} scale(1.07)`, offset: 0.4 }, { filter: 'brightness(2.4) saturate(0.2)', transform: `${base} scale(1.07)` }], { duration: 170, easing: EASE.outCubic, fill: 'forwards' }));
    if (tl.instant) return;
    this.env.power.death({ x: r.x, y: r.y, w: r.w, h: r.h }, kind);
    if (kind === 'Creature') {
      await tl.done(tl.animate(shell, [
        { opacity: 1, filter: 'brightness(1.6) sepia(1) hue-rotate(40deg)', transform: `${base} scale(1.07)` },
        { opacity: 0.7, filter: 'brightness(1.2) sepia(1) hue-rotate(50deg) blur(2px)', transform: `translateY(-8px) ${base} scale(0.98, 1.04)`, offset: 0.4 },
        { opacity: 0, filter: 'brightness(1) sepia(1) hue-rotate(60deg) blur(9px)', transform: `translateY(-34px) ${base} scale(0.86, 1.12)` },
      ], { duration: 520, easing: 'linear', fill: 'forwards' }));
      return;
    }
    // Six jagged pieces of the card itself, thrown apart
    const PIECES: [string, number, number, number][] = [
      ['0 0, 58% 0, 44% 38%, 0 30%', -1, -1, -34],
      ['58% 0, 100% 0, 100% 42%, 44% 38%', 1, -0.9, 28],
      ['0 30%, 44% 38%, 36% 68%, 0 64%', -1.2, 0, -22],
      ['44% 38%, 100% 42%, 100% 70%, 36% 68%', 1.2, 0.1, 18],
      ['0 64%, 36% 68%, 52% 100%, 0 100%', -0.8, 1, 40],
      ['36% 68%, 100% 70%, 100% 100%, 52% 100%', 0.9, 1.1, -30],
    ];
    const bits = PIECES.map(([clip, x, y, turn]) => {
      const bit = this.temp(shell.cloneNode(true) as HTMLElement);
      for (const a of bit.getAnimations()) a.cancel();
      bit.style.clipPath = `polygon(${clip})`;
      const far = r.w * 0.75;
      return tl.done(tl.animate(bit, [
        { opacity: 1, filter: 'brightness(2)', transform: base || 'none' },
        { opacity: 1, filter: 'brightness(1)', transform: `translate(${x * far * 0.7}px, ${y * far * 0.6}px) ${base} rotate(${turn * 0.7}deg)`, offset: 0.55 },
        { opacity: 0, filter: 'brightness(0.6)', transform: `translate(${x * far}px, ${y * far * 0.6 + 46}px) ${base} rotate(${turn}deg) scale(0.8)` },
      ], { duration: 520, easing: EASE.outCubic, fill: 'forwards' })).then(() => {
        bit.remove();
        this.temps.delete(bit);
      });
    });
    shell.style.visibility = 'hidden';
    await Promise.all(bits);
  }

  /** Cannibalized: what is left of it is dragged into the unit that ate it. */
  private async swallow(shell: HTMLElement, eater: HTMLElement): Promise<void> {
    const tl = this.tl;
    const from = this.centre(shell);
    const to = this.centre(eater);
    const base = shell.style.transform === 'none' ? '' : shell.style.transform;
    const dx = to.cx - from.cx;
    const dy = to.cy - from.cy;
    await tl.done(tl.animate(shell, [
      { opacity: 1, transform: `${base} scale(1.02, 0.88)`, filter: 'brightness(0.6)' },
      { opacity: 1, transform: `translate(${-dx * 0.08}px, ${-dy * 0.08}px) ${base} scale(0.92, 1.04)`, filter: 'brightness(0.6)', offset: 0.25 },
      { opacity: 0.2, transform: `translate(${dx}px, ${dy}px) ${base} scale(0.12) rotate(${dx > 0 ? 50 : -50}deg)`, filter: 'brightness(0.6) sepia(1) hue-rotate(-30deg) saturate(3)' },
    ], { duration: 420, easing: EASE.inQuad, fill: 'forwards' }));
    if (tl.instant) return;
    this.sfx('squelch');
    const body = eater.querySelector<HTMLElement>('.card-inner') ?? eater;
    tl.animate(body, [{ transform: 'none' }, { transform: 'scale(1.2, 1.12)', filter: 'brightness(1.5) drop-shadow(0 0 14px #f2493d)', offset: 0.3 }, { transform: 'scale(0.96, 1.03)', offset: 0.65 }, { transform: 'none' }], { duration: 380, easing: EASE.outCubic });
    this.env.fx.burst(to.cx, to.cy, { color: '#f2493d', count: 16, speed: 2.4 });
  }

  private powerEnv(): PowerEnv {
    const box = (r: { x: number; y: number; w: number; h: number }): Box => ({ x: r.x, y: r.y, w: r.w, h: r.h });
    return {
      tl: this.tl,
      fx: this.env.power,
      view: this.view,
      el: (uid) => this.el(uid),
      at: (uid) => {
        const el = uid ? this.el(uid) : undefined;
        return el ? box(this.centre(el)) : null;
      },
      place: (seat) => {
        const a = this.env.board.anchors(seat);
        const plate = this.env.board.areaFor(seat)?.root.querySelector('.p-id');
        return a && plate ? { lab: box(this.centre(plate)), discard: box(a.discard), deck: box(a.battleDeck), units: box(a.units), cus: box(a.cus), hand: box(a.hand) } : null;
      },
      temp: (el) => this.temp(el),
      shake: (n) => this.shake(n),
      sfx: (n) => this.sfx(n),
    };
  }

  /** Power cards that have already shown their blow landing. */
  private struck = new Set<string>();

  /** A hard white flash on the spot that was hit. */
  private flash(b: { x: number; y: number; w: number; h: number }): void {
    if (this.tl.instant) return;
    const el = this.temp(h('div', { class: 'hit-flash' }));
    Object.assign(el.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
    void this.tl.done(this.tl.animate(el, [{ opacity: 1 }, { opacity: 0.9, offset: 0.35 }, { opacity: 0 }], { duration: 260, fill: 'forwards' })).then(() => {
      el.remove();
      this.temps.delete(el);
    });
  }

  private floatNumber(x: number, y: number, text: string, cls = 'dmg-num', color?: string): void {
    if (this.tl.instant) return;
    const num = this.temp(h('div', { class: cls }, text));
    Object.assign(num.style, { position: 'absolute', left: `${x}px`, top: `${y}px` });
    if (color) num.style.setProperty('--ill', color);
    // Words stay long enough to be read; a number is taken in at a glance.
    if (!cls.startsWith('dmg-num')) {
      this.tl.done(this.tl.animate(num, [{ transform: 'translate(-50%, -50%) scale(0.5)', opacity: 0, easing: EASE.outBack }, { transform: 'translate(-50%, -70%) scale(1.15)', opacity: 1, offset: 0.16 }, { transform: 'translate(-50%, -85%) scale(1.15)', opacity: 1, offset: 0.75 }, { transform: 'translate(-50%, -150%) scale(1)', opacity: 0 }], { duration: 1300, fill: 'forwards' })).then(() => num.remove());
      return;
    }
    this.tl.done(this.tl.animate(num, [{ transform: 'translate(-50%, -50%) scale(0.4)', opacity: 0 }, { transform: 'translate(-50%, -80%) scale(1.4)', opacity: 1, offset: 0.2 }, { transform: 'translate(-50%, -220%) scale(1)', opacity: 0 }], { duration: 1200, easing: EASE.outQuint, fill: 'forwards' })).then(() => num.remove());
  }

  // ---------- narration ----------

  private captionEl: HTMLElement | null = null;

  /** One line by the action box says what is happening, in words. */
  private narrate(e: GameEvent): void {
    const line = this.env.caption?.(e);
    if (!line) return;
    if (!this.captionEl || !this.captionEl.isConnected) {
      this.captionEl = h('div', { class: 'caption-strip', role: 'status', 'aria-live': 'polite' });
      (this.env.captionHost ?? this.env.layer.parentElement)?.prepend(this.captionEl);
    }
    const el = this.captionEl;
    el.textContent = line.text;
    el.classList.toggle('big', line.kind === 'big');
    el.classList.add('show');
    if (!this.tl.instant) this.tl.animate(el, [{ opacity: 0.2, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: DUR.micro, easing: EASE.outCubic });
    clearTimeout(this.captionTimer);
    this.captionTimer = window.setTimeout(() => el.classList.remove('show'), 7000);
  }

  private captionTimer = 0;

  // ---------- helpers ----------

  /** Something still in the air: its place stays empty and the counts one lower until the returned function is called. */
  private pending(place: HTMLElement | null | undefined, ...counts: (HTMLElement | null | undefined)[]): () => void {
    if (this.tl.instant) return () => {};
    const undo: (() => void)[] = [];
    if (place) {
      place.style.visibility = 'hidden';
      undo.push(() => (place.style.visibility = ''));
    }
    for (const el of counts) {
      const text = el?.textContent;
      if (!el || !text) continue;
      el.textContent = text.replace(/\d+/, (n) => String(Math.max(0, Number(n) - 1)));
      undo.push(() => (el.textContent = text));
    }
    return () => undo.forEach((f) => f());
  }

  private claims(e: GameEvent): string[] {
    const u = (x: unknown) => (typeof x === 'string' ? [x] : []);
    switch (e.type) {
      case 'CardPlayed':
      case 'CardDrawn':
      case 'EquipmentAttached':
      case 'EquipmentMoved':
      case 'EquipmentDiscarded':
      case 'UnitFreed':
      case 'UnitDestroyed':
      case 'CardReturnedToHand':
      case 'CardSearched':
      case 'CardTutored':
      case 'CardMilled':
      case 'StackResolved':
        return u(e.uid);
      case 'UnitTrapped':
        return [...u(e.uid), ...u(e.trap)];
      case 'Stacked':
      case 'Unstacked':
        return (e.uids as string[]) ?? [];
      case 'UnitRevived':
        return [String(e.uid)];
      case 'AttackersDeclared':
        return ((e.attacks as { units: string[] }[]) ?? []).flatMap((a) => a.units);
      case 'BlockersAssigned':
        return ((e.blocks as { units: string[] }[]) ?? []).flatMap((b) => b.units ?? []);
      case 'BattleEnded':
        return [...this.env.board.elements()].filter(([, el]) => el.dataset.zone === 'battle').map(([uid]) => uid);
      default:
        return [];
    }
  }

  private ghost(el: HTMLElement, b: Snap): HTMLElement {
    el.style.opacity = '';
    el.classList.add('anim-ghost');
    const w = b.w;
    Object.assign(el.style, { position: 'absolute', left: `${b.cx - w / 2}px`, top: `${b.cy - w / 0.7243 / 2}px`, width: `${w}px`, transform: b.transform || 'none' });
    el.style.setProperty('--w', `${w}px`);
    this.env.layer.appendChild(el);
    return el;
  }

  private el(uid: unknown): HTMLElement | undefined {
    return typeof uid === 'string' ? this.env.board.elements().get(uid) : undefined;
  }

  /** Release a pinned card (or reveal a hidden arrival from an anchor). */
  private release(uid: string, from?: { cx: number; cy: number; w: number }, opts: { flipFace?: boolean; land?: boolean; arc?: number; easing?: string; duration?: number } = {}): Animation | null {
    const el = this.el(uid);
    if (!el) return null;
    const pin = this.pins.get(uid);
    if (pin) {
      this.pins.delete(uid);
      this.pinnedAt.delete(uid);
      pin.play();
      if (opts.flipFace) flipFace(this.tl, el, opts.duration ?? DUR.travel);
      return pin;
    }
    if (this.hidden.has(el)) {
      this.hidden.delete(el);
      el.style.opacity = '';
      if (from) return flipFrom(this.tl, el, { ...from, transform: '' }, { arc: opts.arc, flipFace: opts.flipFace, land: opts.land, easing: opts.easing, duration: opts.duration });
    }
    return null;
  }

  private centre(el: Element): { x: number; y: number; w: number; h: number; cx: number; cy: number } {
    return toStage(el.getBoundingClientRect());
  }

  private sfx(name: Sfx, voice?: Voice): void {
    if (!this.tl.instant || name === 'victory' || name === 'defeat') playSfx(name, voice);
  }

  private shake(strength: number): void {
    const level = settings().shake;
    if (level === 'off' || this.tl.instant) return;
    const k = (level === 'subtle' ? 0.45 : 1) * Math.min(strength, 3);
    const frames = [0, -1, 1, -0.6, 0.6, -0.3, 0].map((f) => ({ transform: `translate(${f * 9 * k}px, ${f * -5 * k}px)` }));
    this.tl.animate(this.env.shakeEl, frames, { duration: 320, easing: 'linear' });
  }

  private temp(el: HTMLElement): HTMLElement {
    this.env.layer.appendChild(el);
    this.temps.add(el);
    return el;
  }

  private async flyTemp(cardId: string | null, deck: 'battle' | 'resource', from: { cx: number; cy: number; w: number }, to: { cx: number; cy: number }, flip: boolean): Promise<void> {
    if (this.tl.instant) return;
    const def = cardId ? this.view.defs[cardId] ?? null : null;
    // Unknown (hidden) card: a face-down card of the right deck.
    const el = createCardEl(null, def ?? ({ deck, name: '', effects: [], text: '' } as any), { size: 'sm' });
    if (!def) el.classList.add('face-down');
    const w = from.w;
    Object.assign(el.style, { position: 'absolute', left: `${to.cx - w / 2}px`, top: `${to.cy - w / 0.7243 / 2}px`, width: `${w}px` });
    el.style.setProperty('--w', `${w}px`);
    this.temp(el);
    const a = flipFrom(this.tl, el, { cx: from.cx, cy: from.cy, w, transform: '' }, { arc: 60, flipFace: flip && !!def, duration: DUR.travel });
    await this.tl.done(a);
    await this.tl.done(this.tl.animate(el, [{ opacity: 1 }, { opacity: 0, transform: 'scale(0.6)' }], { duration: DUR.micro, fill: 'forwards' }));
    el.remove();
    this.temps.delete(el);
  }

  private banner(text: string, sub: string | null, color: string): Promise<void> {
    if (this.tl.instant) return Promise.resolve();
    const el = this.temp(h('div', { class: 'banner', style: { '--banner-color': color } as any }, h('div', { class: 'banner-text' }, text), sub ? h('div', { class: 'banner-sub' }, sub) : null));
    const a = this.tl.animate(el, [
      { transform: 'translateX(-110%) skewX(-12deg)', opacity: 0 },
      { transform: 'translateX(0) skewX(-12deg)', opacity: 1, offset: 0.25 },
      { transform: 'translateX(0) skewX(-12deg)', opacity: 1, offset: 0.7 },
      { transform: 'translateX(110%) skewX(-12deg)', opacity: 0 },
    ], { duration: 1050, easing: EASE.inOutQuart, fill: 'forwards' });
    return this.tl.done(a).then(() => {
      el.remove();
      this.temps.delete(el);
    });
  }

  private aura(el: HTMLElement | undefined, ability: Ability | 'danger' | 'gold'): void {
    if (!el || this.tl.instant || settings().glow === 'off') return;
    const color = ability === 'danger' ? '#ff4d6d' : ability === 'gold' ? '#ffc857' : DIE_COLOR[ability];
    const halo = h('div', { class: 'aura', style: { '--aura': color } as any });
    el.appendChild(halo);
    this.tl.done(this.tl.animate(halo, [{ opacity: 0, transform: 'scale(0.9)' }, { opacity: 1, transform: 'scale(1.06)', offset: 0.35 }, { opacity: 0, transform: 'scale(1.15)' }], { duration: 760, easing: EASE.outCubic, fill: 'forwards' })).then(() => halo.remove());
  }

  private ensureDiceBox(attackId: string): HTMLElement {
    if (this.diceBox) return this.diceBox;
    const col = document.querySelector(`.bf-col[data-attack="${CSS.escape(attackId)}"]`);
    const r = col ? this.centre(col) : { cx: 780, cy: 470 };
    const box = h('div', { class: 'dice-box' }, h('div', { class: 'dice-row top' }), h('div', { class: 'dice-row bottom' }));
    Object.assign(box.style, { left: `${r.cx + 120}px`, top: `${r.cy}px` });
    this.env.layer.appendChild(box);
    this.diceBox = box;
    return box;
  }

  // ---------- the catalogue ----------

  private async step(e: GameEvent): Promise<void> {
    const tl = this.tl;
    const v = this.view;
    if (this.stage) {
      const same = e.attackId === undefined || String(e.attackId) === this.stage.attackId;
      const battleBeat = ['XRolled', 'RollModified', 'AbilityRoll', 'DiceRolled', 'Obliterated', 'Disoriented', 'PsionicWin', 'Rerolled', 'BattleResolved', 'UnitDamaged'].includes(e.type);
      if (!battleBeat || !same) {
        await this.stage.close(e.type === 'UnitDestroyed' ? 500 : 900);
        this.stage = null;
      }
    }
    const anchorsOf = (seat: unknown): Anchors | undefined => (typeof seat === 'number' ? this.start.anchors.get(seat) ?? this.env.board.anchors(seat) ?? undefined : undefined);
    switch (e.type) {
      case 'TurnStarted': {
        const seat = e.seat as Seat;
        this.sfx('phase');
        const area = this.env.board.areaFor(seat)?.root;
        if (area && !tl.instant) tl.animate(area, [{ boxShadow: '0 0 0 0 transparent' }, { boxShadow: '0 0 60px 6px color-mix(in srgb, var(--seat-color) 35%, transparent)' }, { boxShadow: '0 0 0 0 transparent' }], { duration: 900 });
        await this.banner(seat === this.viewer ? 'YOUR TURN' : `${this.env.names(seat).toUpperCase()}'S TURN`, `Turn ${e.turn}`, 'var(--seat-color, #4fd1ff)');
        return;
      }
      case 'PhaseChanged': {
        const now = document.querySelector('.phase.now');
        if (now && !tl.instant) tl.animate(now, [{ transform: 'scale(1)' }, { transform: 'scale(1.12)', offset: 0.4 }, { transform: 'scale(1)' }], { duration: DUR.std * 1.5, easing: EASE.outBack });
        if (e.phase === 'battle' && !e.noAttack && e.seat === v.turn.active && settings().speed !== 'fast') await this.banner('BATTLE', null, '#ff4a4a');
        return;
      }
      case 'CardDrawn': {
        const a = anchorsOf(e.seat);
        if (!a) return;
        const deck = e.deck === 'resource' ? a.resourceDeck : a.battleDeck;
        const from = { cx: deck.cx, cy: deck.cy, w: deck.w };
        this.sfx('draw');
        if (typeof e.uid === 'string' && this.el(e.uid)) {
          const anim = this.release(e.uid, from, { flipFace: true, arc: 90, duration: 520 });
          await tl.wait(160);
          void anim;
        } else {
          // It joins the hand when it gets there
          const hand = this.env.board.areaFor(e.seat as Seat)?.hand;
          const back = [...(hand?.querySelectorAll<HTMLElement>('.hand-back:not(.revealed)') ?? [])].pop();
          const land = this.pending(back, hand?.querySelector<HTMLElement>(':scope > .count'));
          await this.flyTemp(null, e.deck === 'resource' ? 'resource' : 'battle', from, { cx: a.hand.cx, cy: a.hand.cy }, false);
          land();
        }
        return;
      }
      case 'CUEntered': {
        const a = anchorsOf(e.seat);
        const t = CU_OF[String(e.cardId)];
        const group = t ? this.env.board.cuGroupEl(e.seat as Seat, t) : null;
        if (!a || !group) return;
        const g = this.centre(group);
        // It counts from the moment it lands
        const total = group.querySelector<HTMLElement>('.cu-ready');
        const land = this.pending(total?.textContent === '/1' ? group : null, group.querySelector<HTMLElement>('.cu-count'), total);
        await this.flyTemp(String(e.cardId), 'resource', { cx: a.resourceDeck.cx, cy: a.resourceDeck.cy, w: 60 }, { cx: g.cx, cy: g.cy }, true);
        land();
        if (!tl.instant) tl.animate(group, [{ transform: 'scale(1)' }, { transform: 'scale(1.18)', offset: 0.4 }, { transform: 'scale(1)' }], { duration: DUR.std, easing: EASE.outBack });
        this.env.fx.burst(g.cx, g.cy, { color: t ? CU_COLOR[t] : '#fff', count: 10, speed: 2 });
        return;
      }
      case 'CUDepleted': {
        this.sfx('cuDeplete');
        const seat = e.seat as Seat;
        for (const t of ['G', 'B', 'R', 'P'] as CUType[]) {
          const g = this.env.board.cuGroupEl(seat, t);
          const art = g?.querySelector('.cu-art');
          if (art && !tl.instant) tl.animate(art, [{ transform: 'rotate(0)', filter: 'none' }, { transform: 'rotate(90deg)', filter: 'saturate(0.2)', offset: 0.6 }, { transform: 'rotate(0)', filter: 'none' }], { duration: DUR.std * 1.6, easing: EASE.outCubic });
        }
        await tl.wait(DUR.micro);
        return;
      }
      case 'CUDestroyed': {
        const seat = e.seat as Seat;
        const a = anchorsOf(seat);
        for (const id of (e.cardIds as string[]) ?? []) {
          const t = CU_OF[id];
          const g = t ? this.env.board.cuGroupEl(seat, t) : null;
          if (g && a) {
            const r = this.centre(g);
            this.env.fx.shards({ x: r.x, y: r.y, w: 40, h: 40 }, t ? CU_COLOR[t] : '#fff', { x: a.discard.cx, y: a.discard.cy });
          }
        }
        this.advance(this.idx, e);
        await tl.wait(DUR.std);
        return;
      }
      case 'CardPlayed': {
        const uid = String(e.uid);
        const el = this.el(uid);
        const a = anchorsOf(e.seat);
        const mode = settings().showcase;
        const mine = e.seat === this.viewer;
        const held = this.start.before.get(uid);
        const fromHand = held && held.zone === 'hand' ? held : null;
        // Your own card goes straight from your hand (or from where you let it go) to its place.
        const show = !tl.instant && !fromHand && e.cardType !== 'Resource' && (mode === 'on' || (mode === 'opponents' && !mine));
        const color = e.cardType === 'Equipment' ? '#b867ff' : e.cardType === 'BattleUnit' ? '#8be9ff' : '#ffc857';
        const weight = e.cardType === 'BattleUnit' ? 2 : e.cardType === 'Resource' ? 0 : 1;
        if (!el || tl.instant) return void this.release(uid);
        const def = v.defs[String(e.cardId)];
        if (def?.cardType === 'BattleUnit' && (def.isCommander || (sizeOf(def) === 3 && !!def.cost?.W)) && !this.entered.has(uid) && el.closest('.slot')) {
          this.entered.add(uid);
          return this.entrance(uid, String(e.cardId), fromHand ?? (a ? { cx: a.hand.cx, cy: a.hand.cy } : null));
        }
        if (show) {
          const pin = this.pins.get(uid);
          if (pin) {
            pin.cancel();
            this.pins.delete(uid);
            this.pinnedAt.delete(uid);
          }
          el.style.opacity = '0';
          this.hidden.add(el);
          const at = await this.showcase(String(e.cardId), a ? { cx: a.hand.cx, cy: a.hand.cy } : null, !mine);
          if (at) return this.land(uid, at, color, weight);
        }
        if (fromHand) return this.land(uid, fromHand, color, weight);
        await tl.done(this.release(uid, a ? { cx: a.hand.cx, cy: a.hand.cy, w: 80 } : undefined, { flipFace: !mine, land: true, duration: DUR.travel + 80 }));
        return;
      }
      case 'StatModified': {
        if (tl.instant) return;
        // One card changing several strengths is one thing: its lights leave together
        const all = [e];
        for (let k = this.idx + 1; e.source && this.batch[k]?.type === 'StatModified' && this.batch[k]!.source === e.source; k++) all.push(this.batch[k]!);
        if (all.length > 1) {
          this.grouped = this.idx + all.length - 1;
          this.advance(this.grouped, all[all.length - 1]!);
        }
        await this.statsChange(all);
        return;
      }
      case 'Afflicted':
      case 'AfflictionBites':
      case 'Cured': {
        if (tl.instant) return;
        const all = [e];
        for (let k = this.idx + 1; e.type === 'AfflictionBites' && this.batch[k]?.type === e.type; k++) all.push(this.batch[k]!);
        if (all.length > 1) {
          this.grouped = this.idx + all.length - 1;
          this.advance(this.grouped, all[all.length - 1]!);
        }
        return this.sickness(all);
      }
      case 'DamageHealed': {
        const box = this.el(e.uid)?.querySelector('.lf-box[data-ab="physical"]');
        if (!box || tl.instant) return;
        const r = this.centre(box);
        this.sfx('weld');
        this.floatNumber(r.cx, r.cy - r.h, `+${e.amount}`, 'stat-num lasts');
        await tl.wait(420);
        return;
      }
      case 'HatchCracked':
      case 'Faded': {
        if (tl.instant) return;
        await this.markChange(e);
        return;
      }
      case 'UnitDamaged': {
        if (this.seenIn3d(e)) return;
        // A Power that has just struck several units at once: they feel it at once
        if (e.cause === 'effect' && this.struck.has(String(e.source))) return this.wave(e.source, this.idx);
        return this.wound(e);
      }
      case 'SweepDamage': {
        this.sfx('sweep');
        if (!tl.instant && !this.batch.some((x) => x.type === 'StackResolving' && x.uid === e.source)) {
          const flash = this.temp(h('div', { class: 'screen-flash', style: { '--flash': '#ff6a5a' } as any }));
          tl.done(tl.animate(flash, [{ opacity: 0 }, { opacity: 0.35, offset: 0.2 }, { opacity: 0 }], { duration: 600, fill: 'forwards' })).then(() => flash.remove());
          const ring = this.temp(h('div', { class: 'shockwave big', style: { left: '960px', top: '540px', '--glow': '#ff6a5a' } as any }));
          await tl.done(tl.animate(ring, [{ transform: 'translate(-50%, -50%) scale(0.1)', opacity: 1 }, { transform: 'translate(-50%, -50%) scale(9)', opacity: 0 }], { duration: 620, easing: EASE.outCubic, fill: 'forwards' }));
          ring.remove();
        }
        return this.wave(e.source, this.idx + 1);
      }
      case 'UnitRevived': {
        const uid = String(e.uid);
        const a = anchorsOf(e.seat);
        this.sfx('revive');
        const anim = this.release(uid, a ? { cx: a.discard.cx, cy: a.discard.cy, w: 70 } : undefined, { land: true, duration: DUR.travel + 120 });
        await tl.done(anim);
        const el = this.el(uid);
        if (el) {
          const r = this.centre(el);
          this.env.fx.burst(r.cx, r.cy, { color: '#ffc857', count: 30, speed: 2.8, ring: true });
          this.aura(el, 'gold');
        }
        return;
      }
      case 'CardDiscarded': {
        const a = anchorsOf(e.seat);
        if (a) await this.flyTemp(String(e.cardId), 'battle', { cx: a.hand.cx, cy: a.hand.cy, w: 110 }, { cx: a.discard.cx, cy: a.discard.cy }, true);
        return;
      }
      case 'CUFortified': {
        // Burned, and still there
        this.sfx('shield');
        for (const u of (e.uids as string[]) ?? []) {
          const t = CU_OF[v.cards[u]?.cardId ?? ''];
          const g = t ? this.env.board.cuGroupEl(e.seat as Seat, t, true) : null;
          if (!g || tl.instant) continue;
          const r = this.centre(g);
          this.env.fx.burst(r.cx, r.cy, { color: '#ffd36a', count: 14, speed: 2, ring: true });
          tl.animate(g, [{ boxShadow: '0 0 0 3px #ffd36a, 0 0 26px #ffd36a', transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 1100, easing: EASE.outCubic });
          this.floatNumber(r.cx, r.cy - r.h * 0.7, 'SAVED', 'stat-num');
        }
        await tl.wait(700);
        return;
      }
      case 'ResourceFortified': {
        const a = anchorsOf(e.seat);
        this.sfx('shield');
        if (a && !tl.instant) {
          this.env.fx.burst(a.cus.cx, a.cus.cy, { color: '#ffd36a', count: 18, speed: 2, ring: true });
          this.floatNumber(a.cus.cx, a.cus.cy - 20, '🛡', 'shield-num');
        }
        await tl.wait(DUR.std);
        return;
      }
      case 'EquipmentAttached':
      case 'EquipmentMoved': {
        const uid = String(e.uid);
        // Forged on the spot: hammered out at the Titan's anvil (or where the press stood), then thrown to its unit
        const maker = e.via === 'forge' ? this.el(e.source) : undefined;
        const at = maker ? this.centre(maker) : e.via === 'forge' ? anchorsOf(e.seat)?.units : undefined;
        if (at && maker && !tl.instant) {
          this.sfx('clank');
          void this.hurl(e.source, { cx: at.cx, cy: at.cy + 80 });
          await tl.wait(170);
          this.sfx('clank', { pitch: 1.2 });
          this.env.fx.burst(at.cx, at.cy + at.h * 0.15, { color: '#ffb04a', count: 30, speed: 4.4, size: 3, life: 34 });
          await tl.wait(120);
        }
        const anim = this.release(uid, at && { cx: at.cx, cy: at.cy, w: 70 }, at ? { arc: 70, easing: EASE.outCubic } : { easing: EASE.spring });
        await tl.done(anim);
        const def = v.defs[String(e.cardId)];
        const unit = this.el(e.type === 'EquipmentAttached' ? e.unit : e.toUnit);
        if (def?.equip) this.aura(unit, def.equip.ability);
        this.sfx('play');
        return;
      }
      case 'EquipmentDiscarded':
      case 'StackResolved':
      case 'CardReturnedToHand':
      case 'CardSearched':
      case 'CardTutored':
      case 'UnitFreed': {
        if (typeof e.uid !== 'string') return;
        const g = this.ghosts.get(e.uid);
        if (g) {
          this.ghosts.delete(e.uid);
          await tl.done(tl.animate(g, [{ opacity: 1 }, { opacity: 0, transform: 'scale(0.7)' }], { duration: DUR.std, fill: 'forwards' }));
          g.remove();
          return;
        }
        const a = anchorsOf(e.seat);
        await tl.done(this.release(e.uid, a ? { cx: a.battleDeck.cx, cy: a.battleDeck.cy, w: 40 } : undefined, { flipFace: e.type === 'CardSearched' }));
        return;
      }
      case 'CardMilled': {
        const a = anchorsOf(e.seat);
        if (a) await this.flyTemp(String(e.cardId), 'resource', { cx: a.resourceDeck.cx, cy: a.resourceDeck.cy, w: 50 }, { cx: a.discard.cx, cy: a.discard.cy }, true);
        this.release(String(e.uid));
        return;
      }
      case 'Stacked':
      case 'Unstacked': {
        const anims = ((e.uids as string[]) ?? []).map((u) => this.release(u, undefined, { easing: EASE.spring }));
        await Promise.all(anims.map((x) => tl.done(x)));
        for (const u of (e.uids as string[]) ?? []) this.aura(this.el(u), 'gold');
        return;
      }
      case 'AttackersDeclared': {
        const attacks = (e.attacks as { units: string[] }[]) ?? [];
        if (!attacks.length) return;
        this.sfx('play');
        let last: Animation | null = null;
        let i = 0;
        for (const atk of attacks) {
          for (const u of atk.units) {
            const b = this.start.before.get(u);
            const el = this.el(u);
            const delay = i++ * 90;
            if (b && el) setTimeout(() => {
              const r = this.centre(el);
              this.env.fx.stream({ x: b.cx, y: b.cy }, { x: r.cx, y: r.cy }, '#ff6a5a', 12);
            }, tl.dur(delay));
            const pin = this.pins.get(u);
            if (pin) {
              this.pins.delete(u);
              this.pinnedAt.delete(u);
              pin.currentTime = 0;
              if (delay && !tl.instant) setTimeout(() => pin.play(), tl.dur(delay));
              else pin.play();
              last = pin;
            }
          }
        }
        await tl.done(last);
        return;
      }
      case 'BlockersAssigned': {
        const blocks = (e.blocks as { units: string[]; attacker: string }[]) ?? [];
        const anims = blocks.flatMap((b) => (b.units ?? []).map((u) => this.release(u)));
        await Promise.all(anims.map((x) => tl.done(x)));
        for (const b of blocks) {
          const teth = document.querySelector(`.bf-col[data-attack="${CSS.escape(b.attacker)}"] .bf-tether`);
          if (teth && !tl.instant) tl.animate(teth, [{ transform: 'scaleY(0)' }, { transform: 'scaleY(1.15)', offset: 0.7 }, { transform: 'scaleY(1)' }], { duration: DUR.std * 1.4, easing: EASE.outBack });
        }
        return;
      }
      case 'Cannibalized': {
        const src = String(e.source);
        const spell = v.stack.find((s) => s.uid === src);
        await devour(this.powerEnv(), String(e.uid), spell ? spell.target ?? null : src);
        return;
      }
      case 'StackResolving': {
        this.env.resolving?.(String(e.uid));
        if (tl.instant) return;
        if (e.countered) return void (await tl.wait(DUR.std));
        const targets = (e.targets as string[] | null) ?? (e.target ? [String(e.target)] : []);
        if (await castPower(this.powerEnv(), { uid: String(e.uid), cardId: String(e.cardId), seat: e.controller as Seat, targets, ahead: this.batch.slice(this.idx + 1) })) this.struck.add(String(e.uid));
        return;
      }
      case 'UnitTrapped': {
        const uid = String(e.uid);
        const el = this.el(uid);
        this.sfx('trap');
        if (el && !tl.instant) {
          const cage = h('div', { class: 'cage' });
          el.appendChild(cage);
          await tl.done(tl.animate(cage, [{ transform: 'scaleY(0)', opacity: 0 }, { transform: 'scaleY(1)', opacity: 1 }], { duration: DUR.std * 1.6, easing: EASE.outBack, fill: 'forwards' }));
          const r = this.centre(el);
          this.env.fx.burst(r.cx, r.cy, { color: '#9fe3ff', count: 20, speed: 2 });
          await tl.done(this.release(uid, undefined, { duration: DUR.travel + 120 }));
          this.release(String(e.trap));
          cage.remove();
        } else {
          this.release(uid);
          this.release(String(e.trap));
        }
        return;
      }
      case 'TrapFizzled': {
        await tl.wait(DUR.std);
        return;
      }
      case 'UnitsDisabled': {
        for (const u of (e.uids as string[]) ?? []) this.aura(this.el(u), 'danger');
        await tl.wait(DUR.std);
        return;
      }
      case 'RemovedFromBattle': {
        const el = this.el(e.uid);
        if (el && !tl.instant) tl.animate(el, [{ opacity: 1 }, { opacity: 0.4 }, { opacity: 1 }], { duration: DUR.std * 2 });
        await tl.wait(DUR.micro);
        return;
      }
      case 'XRolled':
      case 'RollModified':
      case 'AbilityRoll': {
        const el = this.el(e.uid);
        if (!el || tl.instant) return;
        const r = this.centre(el);
        const die = new Die3D('physical', Number(e.side), v.config.diceVariant, 58);
        const label = e.type === 'XRolled' ? `${String(e.stat ?? '').slice(0, 1).toUpperCase()}${String(e.stat ?? '').slice(1)} X = ${e.value}` : e.type === 'RollModified' ? `${Number(e.delta) > 0 ? '+' : ''}${e.delta} ${String(e.stat ?? '')}` : Number(e.side) === 6 ? 'Obliterate!' : '';
        // The result is only shown once the die has landed.
        const text = h('span', { class: 'mini-roll-text', style: { opacity: '0' } }, label);
        const pop = this.temp(h('div', { class: 'mini-roll', style: { left: `${r.cx}px`, top: `${r.y - 10}px` } }, die.el, label ? text : null));
        await tl.done(die.roll(tl, Number(e.side), 0, 1500));
        if (label) await tl.done(tl.animate(text, [{ opacity: 0, transform: 'scale(1.8)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 320, easing: EASE.outBack, fill: 'forwards' }));
        await tl.wait(700);
        pop.remove();
        this.temps.delete(pop);
        return;
      }
      case 'DiceRolled': {
        const stage = this.openStage(String(e.attackId));
        this.prepareClash(String(e.attackId));
        if (stage && !tl.instant) {
          await tl.wait(DUR.travel);
          // This battle's later events in this batch (up to its result), for step-by-step play.
          const ahead: GameEvent[] = [];
          for (let k = this.idx + 1; k < this.batch.length; k++) {
            const x = this.batch[k]!;
            if (x.attackId !== undefined && String(x.attackId) !== stage.attackId) break;
            ahead.push(x);
            if (x.type === 'BattleResolved') break;
          }
          await stage.playDice(e, ahead, rules.dice[v.config.diceVariant] as any, (ab, face, who) => {
            const die = new Die3D(ab, face, v.config.diceVariant, 84);
            this.dice.set(`${who}:${ab}`, die);
            return {
              el: die.el,
              roll: (delay, duration, dir) => die.roll(tl, face, delay, duration, dir),
              shatter: () => {
                const r = this.centre(die.el);
                this.env.fx.shards({ x: r.x, y: r.y, w: r.w, h: r.h }, DIE_COLOR[ab]);
                void die.shatter(tl);
              },
            };
          }, (n, voice) => this.sfx(n, voice));
          return;
        }
        const box = stage ? null : this.ensureDiceBox(String(e.attackId));
        const att = e.att as Record<string, any>;
        const def = e.def as Record<string, any>;
        const viewerIsAtt = att.seat === this.viewer;
        const fallback = box ? { att: box.querySelector(viewerIsAtt ? '.dice-row.bottom' : '.dice-row.top')!, def: box.querySelector(viewerIsAtt ? '.dice-row.top' : '.dice-row.bottom')! } : null;
        const rows = fallback;
        this.sfx('dice');
        let last: Animation | null = null;
        let i = 0;
        for (const side of ['att', 'def'] as const) {
          const d = side === 'att' ? att : def;
          for (const ab of ['cyber', 'psionic', 'physical'] as const) {
            if (d[ab] === null || d[ab] === undefined) continue;
            const die = new Die3D(ab, d[ab], v.config.diceVariant, stage ? 76 : 58);
            this.dice.set(`${side}:${ab}`, die);
            (stage?.dieSlot(side, ab) ?? rows?.[side])?.appendChild(die.el);
            last = die.roll(tl, d[ab], i++ * 90) ?? last;
          }
        }
        await tl.done(last);
        return;
      }
      case 'Obliterated': {
        if (this.stage?.presented) return;
        this.sfx('obliterate');
        const ab = e.die as Ability;
        const victims = e.by === 'both' ? ['att', 'def'] : e.by === 'att' ? ['def'] : ['att'];
        if (!tl.instant) {
          const flash = this.temp(h('div', { class: 'screen-flash', style: { '--flash': DIE_COLOR[ab] } as any }));
          tl.done(tl.animate(flash, [{ opacity: 0 }, { opacity: 0.55, offset: 0.15 }, { opacity: 0 }], { duration: 520, fill: 'forwards' })).then(() => flash.remove());
          this.shake(1.6);
          const call = this.temp(h('div', { class: 'callout', style: { color: DIE_COLOR[ab] } }, `${ab.toUpperCase()} OBLITERATE`, h('small', null, e.by === 'both' ? 'both dice destroyed' : 'opposing die destroyed')));
          tl.done(tl.animate(call, [{ opacity: 0, transform: 'translate(-50%, -50%) scale(1.6)' }, { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: 0.2 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: 1200, easing: EASE.outQuint, fill: 'forwards' })).then(() => call.remove());
        }
        for (const s of victims) {
          const die = this.dice.get(`${s}:${ab}`);
          if (die) {
            const r = this.centre(die.el);
            this.env.fx.shards({ x: r.x, y: r.y, w: r.w, h: r.h }, DIE_COLOR[ab]);
            void die.shatter(tl);
          }
        }
        await tl.wait(560);
        return;
      }
      case 'Disoriented': {
        if (this.stage?.presented) return;
        this.sfx('disorient');
        if (this.stage) {
          await this.stage.disoriented(e);
          return;
        }
        for (const u of (e.uids as string[]) ?? []) {
          const el = this.el(u);
          if (!el) continue;
          const r = this.centre(el);
          this.env.fx.burst(r.cx, r.cy, { color: '#3ddc5c', count: 14, speed: 1.6, ring: true });
          this.aura(el, 'cyber');
        }
        await tl.wait(DUR.std * 1.5);
        return;
      }
      case 'PsionicWin': {
        await tl.wait(DUR.micro);
        return;
      }
      case 'Rerolled': {
        const die = this.dice.get(`${e.side}:physical`);
        if (die) await tl.done(die.reroll(tl, Number(e.physical)));
        this.sfx('dice');
        return;
      }
      case 'BattleResolved': {
        this.env.onBattle(e);
        // Decided: its odds have nothing more to say
        this.el((e.att as { units: string[] }).units[0]!)?.closest('.bf-col')?.querySelector('.forecast')?.remove();
        const stage = this.openStage(String(e.attackId));
        const in3d = !!this.arena();
        const cost = this.batch.slice(this.idx + 1).filter((x) => x.type === 'UnitDamaged' && x.cause === 'combat' && x.attackId === e.attackId);
        if (stage) {
          await stage.resolved(e, !in3d, (n, voice) => this.sfx(n, voice), cost);
          await tl.wait(500);
          if (in3d && !(await this.playClash(e, stage))) {
            stage.outcome(e, cost);
            await tl.wait(500);
          }
          this.diceBox?.remove();
          this.diceBox = null;
          this.dice.clear();
          return;
        }
        if (in3d && (await this.playClash(e, null))) {
          this.diceBox?.remove();
          this.diceBox = null;
          this.dice.clear();
          return;
        }
        const winners = e.winners as Record<string, 'att' | 'def' | null>;
        const att = e.att as { units: string[] };
        const def = e.def as { units: string[] };
        for (const ab of ['cyber', 'psionic', 'physical'] as const) {
          const w = winners[ab];
          if (w) for (const u of w === 'att' ? att.units : def.units) this.aura(this.el(u), ab);
        }
        await tl.wait(650);
        this.diceBox?.remove();
        this.diceBox = null;
        this.dice.clear();
        return;
      }
      case 'UnitDestroyed': {
        // What one blow kills falls together
        const all = [e];
        if (!tl.instant && !this.seenIn3d(e)) {
          for (let k = this.idx + 1; this.batch[k]?.type === 'UnitDestroyed' && this.batch[k]!.attackId === e.attackId; k++) all.push(this.batch[k]!);
        }
        return this.perish(all, this.idx + all.length - 1);
      }
      case 'UnblockedHit': {
        const a = anchorsOf(e.target);
        if (!a || tl.instant) return;
        if (await this.playStrike(e)) return;
        const units = ((e.units as string[]) ?? []).filter((u) => this.el(u));
        const plate = this.env.board.areaFor(e.target as Seat)?.root.querySelector('.p-id') as HTMLElement | null;
        if (!units.length || !plate) return;
        // Draw back, throw itself at the Lab, stop dead on it, bounce home. No cutaway: the table stays in view.
        const p = this.centre(plate);
        const WIND = 230;
        const DASH = 210;
        const STOP = 100;
        const BACK = 430;
        const all = WIND + DASH + STOP + BACK;
        this.sfx('dash');
        let hit = { x: p.cx, y: p.cy };
        let dir = { x: 0, y: -1 };
        for (const u of units) {
          const el = this.el(u)!;
          const r = this.centre(el);
          // Where its leading edge meets the plate
          const tx = Math.max(p.x + 30, Math.min(p.x + p.w - 30, r.cx));
          const ty = p.cy;
          const d = Math.hypot(tx - r.cx, ty - r.cy) || 1;
          dir = { x: (tx - r.cx) / d, y: (ty - r.cy) / d };
          hit = { x: tx - dir.x * 20, y: ty - dir.y * 20 };
          const reach = Math.max(0, d - r.h * 0.34);
          const lean = Math.max(-24, Math.min(24, dir.x * 26 * (dir.y < 0 ? 1 : -1)));
          const at = (k: number, s: number, rot: number) => `translate(${dir.x * k}px, ${dir.y * k}px) rotate(${rot}deg) scale(${s})`;
          el.classList.add('lunge');
          void tl.done(tl.animate(el, [
            { transform: at(0, 1, 0), easing: EASE.outCubic },
            { transform: at(-46, 1.16, -lean * 0.4), offset: WIND / all, easing: 'cubic-bezier(0.6, 0, 0.9, 0.5)' },
            { transform: at(reach, 0.86, lean), offset: (WIND + DASH) / all, easing: 'linear' },
            { transform: at(reach - 6, 0.88, lean), offset: (WIND + DASH + STOP) / all, easing: EASE.outCubic },
            { transform: at(0, 1, 0) },
          ], { duration: all })).then(() => el.classList.remove('lunge'));
          this.env.power.streak({ x: r.cx, y: r.cy }, { x: tx, y: ty }, tl.dur(WIND), tl.dur(DASH), SEAT_COLORS[e.seat as Seat] ?? '#ff6a5a');
        }
        await tl.wait(WIND + DASH);
        if (tl.instant) return;
        this.env.power.impact(hit, dir, { x: p.x, y: p.y, w: p.w, h: p.h }, Number(e.damage ?? 1));
        this.flash(p);
        // Both stand still on the blow; the recoil, the shake and the lost HP come after it
        tl.animate(plate, [
          { transform: 'none' },
          { transform: `translate(${dir.x * 16}px, ${dir.y * 13}px) rotate(${dir.x * -1.6}deg)`, offset: 0.12 },
          { transform: `translate(${dir.x * -5}px, ${dir.y * -4}px) rotate(${dir.x * 0.5}deg)`, offset: 0.45 },
          { transform: 'none' },
        ], { duration: 420, easing: EASE.outCubic, delay: STOP, fill: 'backwards' });
        await tl.wait(STOP);
        return;
      }
      case 'TurnEnded': {
        await this.lapse();
        return;
      }
      case 'LabDamaged': {
        const seat = e.seat as Seat;
        const amount = Number(e.amount);
        const srcCard = typeof e.source === 'string' ? v.cards[e.source] : undefined;
        const srcDef = srcCard ? v.defs[srcCard.cardId] : undefined;
        const hpA = this.env.board.anchors(seat);
        // An unblocked attack's id is its lead unit: that blow has just been shown
        const prior = this.batch[this.idx - 1];
        const byAttack = prior?.type === 'UnblockedHit' && prior.attackId === e.source;
        if (srcDef && !byAttack && hpA && !tl.instant && !this.struck.has(String(e.source))) {
          await this.hurl(e.source, hpA.hp);
          this.env.power.impact({ x: hpA.hp.cx, y: hpA.hp.cy }, { x: 0, y: 1 }, { x: hpA.hp.x, y: hpA.hp.y, w: hpA.hp.w, h: hpA.hp.h }, amount);
          this.flash(hpA.hp);
          await tl.wait(90);
        }
        this.env.board.setHp(seat, Number(e.hp));
        this.sfx('labHit');
        const a = this.env.board.anchors(seat);
        if (a && !tl.instant) {
          const num = this.temp(h('div', { class: amount >= 3 ? 'dmg-num crit' : 'dmg-num' }, `−${amount}`));
          // Once, on this hit only
          tl.animate(this.env.board.areaFor(seat)!.hp, [{ transform: 'none', color: '#ff8b78' }, { transform: 'scale(1.28)', color: '#ff5a4a', offset: 0.15 }, { transform: 'none', color: '#ffffff' }], { duration: 520, easing: EASE.outCubic });
          // Beside the HP, so both can be read
          Object.assign(num.style, { left: `${a.hp.cx + 120}px`, top: `${a.hp.cy}px` });
          tl.done(tl.animate(num, [{ transform: 'translate(-50%, -50%) scale(0.4)', opacity: 0 }, { transform: 'translate(-50%, -80%) scale(1.5)', opacity: 1, offset: 0.2 }, { transform: 'translate(-50%, -260%) scale(1)', opacity: 0 }], { duration: 1100, easing: EASE.outQuint, fill: 'forwards' })).then(() => num.remove());
          this.env.fx.burst(a.hp.cx, a.hp.cy, { color: '#ff4d6d', count: 14 + amount * 4, speed: 3 });
        }
        if (seat === this.viewer && !tl.instant) {
          const vig = this.temp(h('div', { class: 'vignette' }));
          tl.done(tl.animate(vig, [{ opacity: 0 }, { opacity: Math.min(1, 0.4 + amount * 0.12), offset: 0.2 }, { opacity: 0 }], { duration: 900, fill: 'forwards' })).then(() => vig.remove());
        }
        this.shake(0.5 + amount * 0.35);
        await tl.wait(480);
        return;
      }
      case 'EscapeAttempt': {
        const el = this.el(e.uid);
        if (!el || tl.instant) return;
        const cage = h('div', { class: 'cage' });
        el.appendChild(cage);
        tl.animate(cage, [{ transform: 'scale(1)' }, { transform: 'scale(1.06, 0.96)' }, { transform: 'scale(0.97, 1.04)' }, { transform: 'scale(1)' }], { duration: 480, iterations: 1 });
        const r = this.centre(el);
        const die = new Die3D('physical', Number(e.side), v.config.diceVariant, 40);
        const pop = this.temp(h('div', { class: 'mini-roll', style: { left: `${r.cx}px`, top: `${r.y - 10}px` } }, die.el, h('span', null, `${e.physical} + ${e.value} ${e.freed ? '> ' : '≤ '}${e.threshold}`)));
        await tl.done(die.roll(tl, Number(e.side)));
        if (e.freed) {
          this.env.fx.shards({ x: r.x, y: r.y, w: r.w, h: r.h }, '#9fe3ff');
          this.sfx('trap');
        } else {
          await tl.done(tl.animate(cage, [{ transform: 'scale(1.1)' }, { transform: 'scale(1)' }], { duration: 200, easing: EASE.outBack }));
        }
        await tl.wait(380);
        cage.remove();
        pop.remove();
        this.temps.delete(pop);
        return;
      }
      case 'CardsRevealed': {
        const cards = (e.cards as { uid: string; cardId: string; fits?: boolean }[]) ?? [];
        // The one who chooses sees the same cards laid out in the picker, and nothing before it that could vanish
        if (tl.instant || !cards.length || (e.chosenNext && e.seat === this.viewer)) return;
        const wanted = e.wanted ? String(e.wanted) : '';
        const row = this.temp(h('div', { class: `reveal-row${wanted ? ' searching' : ''}` }));
        const els = cards.slice(0, 6).map((c) => {
          const el = createCardEl(null, v.defs[c.cardId] ?? null, { size: 'md' });
          el.classList.add('face-down');
          el.style.setProperty('--w', '220px');
          el.style.width = '220px';
          row.appendChild(el);
          return el;
        });
        row.prepend(h('div', { class: 'reveal-title' }, `${this.env.names(e.seat)} reveals`));
        for (const el of els) {
          el.classList.remove('face-down');
          flipFace(tl, el, DUR.flip);
        }
        if (wanted) {
          // Looking for something: say which cards count, and long enough to read it
          await tl.wait(DUR.flip + 250);
          els.forEach((el, i) => el.classList.add(cards[i]!.fits ? 'fits' : 'misses'));
          row.append(h('div', { class: 'reveal-note' }, e.chosenNext ? `${this.env.names(e.seat)} may take a ${wanted}` : `No ${wanted} among them. ${cards.length === 1 ? 'It goes' : `All ${cards.length === 2 ? 'two' : 'three'} go`} to the bottom of the deck.`));
          await tl.wait(e.chosenNext ? 1300 : 2600);
        } else await tl.wait(DUR.flip + 1100);
        await tl.done(tl.animate(row, [{ opacity: 1 }, { opacity: 0 }], { duration: DUR.std, fill: 'forwards' }));
        row.remove();
        this.temps.delete(row);
        return;
      }
      case 'BattleEnded': {
        // Units come home and every Lab makes room for them in the same motion (no overlap).
        this.releaseReflow();
        await Promise.all([...this.pins.keys()].filter((u) => this.el(u)?.dataset.zone === 'lab').map((u) => tl.done(this.release(u))));
        return;
      }
      case 'PlayerEliminated': {
        const area = this.env.board.areaFor(e.seat as Seat)?.root;
        if (!area || tl.instant) return;
        // In full colour until it bursts, then the life goes out of the whole area
        const alive = area.animate([{ filter: 'none', opacity: 1 }, { filter: 'none', opacity: 1 }], { duration: 60000 });
        await this.breakLab(area.querySelector<HTMLElement>('.p-id') ?? area);
        alive.cancel();
        await tl.done(tl.animate(area, [{ filter: 'grayscale(0)', opacity: 1 }, { filter: 'grayscale(1)', opacity: 0.35 }], { duration: DUR.travel }));
        return;
      }
      case 'GameOver': {
        const winners = (e.winners as number[]) ?? [];
        const won = this.viewer !== null && winners.includes(this.viewer);
        const lost = this.viewer !== null && !won && !e.draw;
        this.sfx(lost ? 'defeat' : 'victory');
        if (tl.instant) return;
        const main = this.env.board.root;
        if (winners.length) {
          const a = this.env.board.anchors(winners[0]!);
          if (a) {
            main.style.transformOrigin = `${a.area.cx}px ${a.area.cy}px`;
            this.env.fx.burst(a.area.cx, a.area.cy, { color: '#ffc857', count: 70, speed: 6, size: 4, life: 70, ring: true });
            this.env.fx.burst(a.area.cx, a.area.cy, { color: '#8be9ff', count: 50, speed: 4, life: 60 });
          }
          tl.animate(main, [{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }], { duration: 1500, easing: EASE.outQuint, fill: 'forwards' });
        }
        if (lost) tl.animate(main, [{ filter: 'none' }, { filter: 'grayscale(0.85) brightness(0.6)' }], { duration: 1400, fill: 'forwards' });
        await this.finale(e.draw ? 'DRAW' : won ? 'VICTORY' : lost ? 'DEFEAT' : `${winners.map((w) => this.env.names(w)).join(', ')} WINS`, lost ? '#ff4d6d' : '#ffc857', !lost && !e.draw);
        return;
      }
      default:
        return;
    }
  }
}

export function hpSnapshot(view: GameView): Map<Seat, number> {
  return new Map(view.players.map((p) => [p.seat, p.labHP]));
}

export { snap };
