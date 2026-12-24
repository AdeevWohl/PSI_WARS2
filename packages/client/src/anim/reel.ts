/**
 * What the board shows while a batch of events plays.
 *
 * The engine hands over the finished state at once. Drawn as is, it gives the ending away (the loser is already
 * in the discard pile) and sends units home before they have fought. A Reel holds back whatever has not happened
 * yet: `at(i)` is the finished state with events after `i` undone, as far as the table shows them.
 * Purely presentation: `at(Infinity)` is the engine's own view, untouched.
 */
import type { GameEvent, Seat } from '@psi-wars/shared';
import type { Attack, GameView, StackItem } from '@psi-wars/engine';

type Ev = GameEvent & Record<string, any>;

/** Events that change what the table shows (anything else plays over the same board). */
const CUTS = new Set([
  'AttackersDeclared', 'BlockersAssigned', 'RemovedFromBattle', 'BattleResolved', 'UnblockedHit', 'BattleEnded',
  'UnitDestroyed', 'UnitTrapped', 'CardReturnedToHand', 'CardRemoved', 'CardPlayed', 'StackResolved', 'CardDiscarded', 'CardMilled',
  'Disoriented', 'UnitDamaged', 'XRolled', 'StatModified', 'LabDamaged', 'PlayerEliminated', 'PhaseChanged', 'StepChanged', 'TurnStarted',
  'Restricted', 'UnitsDisabled', 'UnitDepleted', 'EquipmentAttached',
]);
const LEAVES = new Set(['UnitDestroyed', 'CardReturnedToHand', 'UnitTrapped', 'CardRemoved']);

export class Reel {
  private ev: Ev[];
  /** Units that leave play in this batch: when. */
  private leave = new Map<string, number>();
  /** Cards on their way to the discard pile some other way: when they get there. */
  private arrive = new Map<string, number>();
  /** Power cards waiting to resolve: from when, until when. */
  private stack: { item: StackItem; from: number; to: number }[] = [];
  private ended: number;
  /** The last Power to resolve: what it does to a unit shows once it has struck. */
  private resolves = -1;

  constructor(private prev: GameView, readonly final: GameView, events: GameEvent[]) {
    this.ev = events as Ev[];
    const first = (f: (e: Ev) => boolean) => {
      const i = this.ev.findIndex(f);
      return i < 0 ? Infinity : i;
    };
    this.ended = first((e) => e.type === 'BattleEnded');
    this.ev.forEach((e, i) => {
      if (e.type === 'StackResolving') this.resolves = i;
    });
    const inPlay = new Set(final.players.flatMap((p) => p.lab));
    for (const p of prev.players) {
      for (const u of p.lab) {
        if (inPlay.has(u)) continue;
        const i = first((e) => LEAVES.has(e.type) && e.uid === u);
        if (i < Infinity) this.leave.set(u, i);
      }
    }
    this.ev.forEach((e, i) => {
      if ((e.type === 'CardDiscarded' || e.type === 'CardMilled') && typeof e.uid === 'string') this.arrive.set(e.uid, i);
    });
    const until = (uid: string, from: number) => {
      const done = first((e) => (e.type === 'StackResolved' && e.uid === uid) || (e.type === 'UnitTrapped' && e.trap === uid));
      if (done < Infinity || final.stack.some((s) => s.uid === uid)) return done;
      const res = first((e) => e.type === 'StackResolving' && e.uid === uid);
      return res < Infinity ? res + 1 : from;
    };
    for (const item of prev.stack) this.stack.push({ item, from: -1, to: until(item.uid, -1) });
    this.ev.forEach((e, i) => {
      if (e.type === 'CardPlayed' && e.onStack) this.stack.push({ item: final.stack.find((s) => s.uid === e.uid) ?? { uid: e.uid, controller: e.seat as Seat, target: e.target ?? null }, from: i, to: until(e.uid, i) });
    });
  }

  /** Does the table look different once the events in (from, to] have happened? */
  cut(from: number, to: number): boolean {
    if (to >= this.ev.length) return true;
    for (let i = from + 1; i <= to; i++) if (CUTS.has(this.ev[i]?.type ?? '')) return true;
    return false;
  }

  /** The battlefield after event i, rebuilt from the declarations. */
  private battle(i: number): GameView['battle'] {
    const { prev, final, ev } = this;
    if (i >= this.ended) return null;
    let attacks: Attack[] = (prev.battle?.attacks ?? []).map((a) => ({ ...a, units: [...a.units], blockers: [...a.blockers] }));
    for (let k = 0; k <= Math.min(i, ev.length - 1); k++) {
      const e = ev[k]!;
      if (e.type === 'AttackersDeclared') attacks = (e.attacks as { id: string; units: string[]; target: Seat }[]).map((a) => ({ id: a.id, seat: e.seat as Seat, units: [...a.units], target: a.target, blockers: [], status: 'pending' }));
      else if (e.type === 'BlockersAssigned') {
        for (const b of e.blocks as { attacker: string; units: string[] }[]) {
          const a = attacks.find((x) => x.id === b.attacker);
          if (a) a.blockers = [...b.units];
        }
      } else if (e.type === 'RemovedFromBattle') {
        for (const a of attacks) {
          a.units = a.units.filter((u) => u !== e.uid);
          a.blockers = a.blockers.filter((u) => u !== e.uid);
        }
      } else if ((e.type === 'BattleResolved' || e.type === 'UnblockedHit') && k < i) {
        const a = attacks.find((x) => x.id === e.attackId);
        if (a) a.status = 'resolved';
      }
    }
    if (!attacks.length) return final.battle && { ...final.battle, attacks: [] };
    const base = final.battle ?? prev.battle;
    return { ...(base ?? { attacker: attacks[0]!.seat }), attacks, current: base?.current ?? null } as GameView['battle'];
  }

  at(i: number): GameView {
    const { prev, final, ev } = this;
    if (i >= ev.length) return final;
    const past = (f: (e: Ev) => boolean) => ev.some((e, k) => k <= i && f(e));
    const cards = { ...final.cards };
    const unitStats = { ...final.unitStats };
    const held = new Set<string>();
    const keep = (u: string) => {
      const c = prev.cards[u];
      if (!c) return;
      held.add(u);
      cards[u] = c;
    };
    for (const [u, k] of this.leave) {
      if (k <= i) continue;
      keep(u);
      const eq = prev.cards[u]?.equipment;
      if (eq) keep(eq);
      if (prev.unitStats[u]) unitStats[u] = prev.unitStats[u]!;
    }
    for (const [u, k] of this.arrive) if (k > i) held.add(u);
    const stack: StackItem[] = [];
    for (const s of this.stack) {
      const card = final.cards[s.item.uid] ?? prev.cards[s.item.uid];
      if (i < s.to) held.add(s.item.uid);
      if (i < s.from || i >= s.to || !card) continue;
      cards[s.item.uid] = card;
      stack.push(s.item);
    }

    if (i <= this.resolves) {
      for (const u of prev.players.flatMap((p) => p.lab)) {
        if (prev.cards[u]) cards[u] = prev.cards[u]!;
        if (prev.unitStats[u]) unitStats[u] = prev.unitStats[u]!;
      }
    }

    const battle = this.battle(i);
    // Strengths and Disoriented marks change when we see why
    const fighting = new Set((battle?.attacks ?? []).flatMap((a) => [...a.units, ...a.blockers]));
    for (const u of new Set([...fighting, ...Object.keys(final.unitStats)])) {
      const was = prev.unitStats[u];
      const later = (e: Ev) => (e.type === 'UnitDamaged' || e.type === 'XRolled' || e.type === 'StatModified') && e.uid === u;
      const waits = ev.some((e, k) => k > i && later(e)) || (fighting.has(u) && this.ended < Infinity && !past(later));
      // A fighter that dies later in this batch, or whose battle has not ended yet, is replayed from its old strengths too.
      // So is one still to fight, and any strength changed before the Power it belongs to resolves or the turn that lends it ends.
      const fight = battle?.attacks.find((x) => x.units.includes(u) || x.blockers.includes(u))?.id;
      const replay = waits || i < (this.leave.get(u) ?? -1) || (fighting.has(u) && this.ended < Infinity && i < this.ended)
        || (!!fight && ev.some((e, k) => k > i && e.type === 'BattleResolved' && e.attackId === fight))
        || (past(later) && (i <= this.resolves || ev.some((e, k) => k > i && e.type === 'TurnEnded')));
      if (was && replay) {
        const st = { ...was, ...(was.temp ? { temp: { ...was.temp } } : {}) };
        const lent = (ab: 'cyber', n: number) => ((st.temp ??= {})[ab] = (st.temp[ab] ?? 0) + n);
        for (let k = 0; k <= i; k++) {
          const e = ev[k]!;
          if (e.type === 'XRolled' && e.uid === u && typeof e.value === 'number') st[e.stat as 'cyber'] = Number(e.total ?? e.value + Number(was.xBonus?.[e.stat as 'cyber'] ?? 0));
          if (e.type === 'UnitDamaged' && e.uid === u) {
            if (typeof st.physical === 'number') st.damage = (st.damage ?? 0) + Math.max(0, st.physical - Number(e.physicalAfter));
            st.physical = Number(e.physicalAfter);
          }
          if (e.type === 'StatModified' && e.uid === u) {
            const ab = e.stat as 'cyber';
            const v = st[ab];
            if (typeof v !== 'number') continue;
            const n = Math.max(0, v + Number(e.amount));
            if (!['mutation', 'permanent', 'reanimated'].includes(String(e.kind))) lent(ab, n - v);
            st[ab] = n;
          }
        }
        unitStats[u] = st;
      }
      const c = cards[u];
      const dis = i < this.ended && (!!prev.cards[u]?.disoriented || past((e) => e.type === 'Disoriented' && (e.uids as string[])?.includes(u)));
      if (c && ev.some((e) => e.type === 'Disoriented' && (e.uids as string[])?.includes(u)) && c.disoriented !== dis) cards[u] = { ...c, disoriented: dis };
    }

    const last = (type: string) => {
      for (let k = i; k >= 0; k--) if (ev[k]?.type === type) return ev[k]!;
      return null;
    };
    const players = final.players.map((p) => {
      const was = prev.players[p.seat]!;
      const lab = [...was.lab.filter((u) => held.has(u) || p.lab.includes(u)), ...p.lab.filter((u) => !was.lab.includes(u))];
      let hp = ev.some((e) => e.type === 'LabDamaged' && e.seat === p.seat) ? was.labHP : p.labHP;
      for (let k = 0; k <= i; k++) if (ev[k]!.type === 'LabDamaged' && ev[k]!.seat === p.seat) hp = Number(ev[k]!.hp);
      const out = p.eliminated && !was.eliminated ? past((e) => e.type === 'PlayerEliminated' && e.seat === p.seat) : p.eliminated;
      return { ...p, lab, discard: p.discard.filter((u) => !held.has(u) || was.discard.includes(u)), trapped: p.trapped.filter((u) => !held.has(u)), labHP: hp, eliminated: out };
    });
    const turn = last('TurnStarted');
    const phase = last('PhaseChanged');
    const step = last('StepChanged');
    const turns = ev.some((e) => e.type === 'TurnStarted');
    return {
      ...final, cards, unitStats, players, stack, battle,
      turn: turns && !turn ? prev.turn : final.turn,
      phase: phase ? (phase.phase as GameView['phase']) : ev.some((e) => e.type === 'PhaseChanged') ? prev.phase : final.phase,
      step: step ? (step.step as GameView['step']) : ev.some((e) => e.type === 'StepChanged') ? prev.step : final.step,
    };
  }
}
