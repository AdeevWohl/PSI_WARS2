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
  'CUEntered', 'CUDepleted', 'CUFortified', 'CUDestroyed', 'Replenished', 'ResourceFortified',
  'CardDrawn', 'CardSearched', 'CardsRevealed', 'HandLooked', 'EquipmentMoved', 'EquipmentDiscarded', 'UnitRevived',
  'ProtocolSet', 'Stacked', 'Unstacked', 'UnitJammed', 'RestrictionEnded', 'HatchCracked', 'Faded',
  'Afflicted', 'AfflictionBites', 'Cured', 'DamageHealed',
]);
const CHANGES = new Set(['UnitDamaged', 'XRolled', 'StatModified', 'HatchCracked', 'Faded', 'Afflicted', 'AfflictionBites', 'Cured', 'DamageHealed']);
/** What happens is seen first, and only then is it gone from the table. */
export const SEEN_FIRST = new Set(['UnitDestroyed', 'CUDestroyed']);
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
        const i = Math.min(first((e) => LEAVES.has(e.type) && e.uid === u), this.falls(p.seat));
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

  /** When a player falls (everything of theirs goes with them). */
  private falls(seat: Seat): number {
    const i = this.ev.findIndex((e) => e.type === 'PlayerEliminated' && e.seat === seat);
    return i < 0 ? Infinity : i;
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

  /** What an event does to the strength a unit gets from its Equipment. */
  private gearChange(e: Ev, unit: string): { ability: 'cyber'; bonus: number } | null {
    const sign = e.type === 'EquipmentMoved' ? Number(e.toUnit === unit) - Number(e.fromUnit === unit)
      : e.type === 'EquipmentAttached' ? Number(e.unit === unit)
        : e.type === 'EquipmentDiscarded' ? -Number(this.prev.cards[unit]?.equipment === e.uid) : 0;
    const equip = sign ? this.final.defs[String(e.cardId)]?.equip : undefined;
    return equip ? { ability: equip.ability as 'cyber', bonus: equip.bonus * sign } : null;
  }

  /**
   * Play the events after `i` backwards over the finished state: cards not drawn yet go back to their deck, costs
   * not paid yet are still there, units not created yet are not on the table, Equipment hangs where it hung.
   */
  private rewind(i: number, cards: Record<string, any>, unitStats: GameView['unitStats'], held: Set<string>) {
    const { prev, final, ev } = this;
    const seats = final.players.map((p) => ({
      /** Not in play yet. */
      absent: new Set<string>(),
      /** Still in the discard pile. */
      buried: new Set<string>(),
      shown: { cus: [...p.cus], hand: p.hand && [...p.hand], handCount: p.handCount, revealedHand: p.revealedHand, battleDeckCount: p.battleDeckCount, resourceDeckCount: p.resourceDeckCount },
    }));
    const set = (u: unknown, change: Record<string, unknown>) => {
      const c = cards[String(u)];
      // A card already shown as it was needs no undoing
      if (c && c !== prev.cards[String(u)]) cards[String(u)] = { ...c, ...change };
    };
    const old = (u: unknown) => {
      const st = prev.unitStats[String(u)];
      if (st) unitStats[String(u)] = st;
    };
    const mine = (seat: Seat, u: unknown) => !!prev.players[seat]?.hand?.includes(String(u));
    for (let k = ev.length - 1; k > i; k--) {
      const e = ev[k]!;
      const p = typeof e.seat === 'number' ? seats[e.seat] : undefined;
      const was = typeof e.seat === 'number' ? prev.players[e.seat] : undefined;
      if (e.type === 'PlayerEliminated' && p && was) {
        const { cus, hand, handCount, revealedHand, battleDeckCount, resourceDeckCount } = was;
        p.shown = { cus: [...cus], hand, handCount, revealedHand, battleDeckCount, resourceDeckCount };
        p.buried = new Set(was.discard);
        for (const u of [...cus, ...was.discard, ...(hand ?? [])]) if (prev.cards[u]) cards[u] = prev.cards[u];
      }
      const uid = typeof e.uid === 'string' ? e.uid : null;
      // Who has fallen by the end is shown as they last stood
      if (p && was && this.falls(e.seat as Seat) === Infinity) {
        const s = p.shown;
        const leaveHand = () => {
          s.handCount--;
          s.hand = s.hand && s.hand.filter((u) => u !== uid);
          s.revealedHand = s.revealedHand?.filter((c) => c.uid !== uid);
        };
        switch (e.type) {
          case 'CUEntered':
            s.cus = s.cus.filter((u) => u !== uid);
            s.resourceDeckCount++;
            break;
          case 'CUDestroyed':
            for (const u of (e.uids as string[]) ?? []) {
              const c = prev.cards[u] ?? final.cards[u];
              if (!c) continue;
              s.cus.push(u);
              held.add(u);
              cards[u] = { ...c, depleted: e.reason === 'ability' && !!c.depleted };
            }
            break;
          case 'CardDrawn':
            leaveHand();
            if (e.deck === 'resource') s.resourceDeckCount++;
            else s.battleDeckCount++;
            break;
          case 'CardSearched':
            leaveHand();
            s.battleDeckCount++;
            break;
          case 'CardReturnedToHand':
            leaveHand();
            if (uid && was.discard.includes(uid)) p.buried.add(uid);
            break;
          case 'CardMilled':
            s.resourceDeckCount++;
            break;
          case 'CardDiscarded':
            s.handCount++;
            if (uid && s.hand && mine(e.seat as Seat, uid)) s.hand = was.hand!.filter((u) => u === uid || s.hand!.includes(u)).concat(s.hand.filter((u) => !was.hand!.includes(u)));
            break;
          case 'UnitRevived':
          case 'CardRemoved':
            if (uid && was.discard.includes(uid)) p.buried.add(uid);
            if (uid && e.type === 'UnitRevived') p.absent.add(uid);
            break;
          case 'CardPlayed':
            // Your own card is on its way from the moment you let it go
            if (!uid || mine(e.seat as Seat, uid)) break;
            if (was.discard.includes(uid)) p.buried.add(uid);
            else if (e.via === 'swarmCall') s.battleDeckCount++;
            else s.handCount++;
            if (e.cardType === 'BattleUnit' && !was.lab.includes(uid)) p.absent.add(uid);
            if (e.cardType === 'Resource') held.add(uid);
            if (e.cardType === 'Equipment') set(e.target, { equipment: null });
            break;
        }
      }
      switch (e.type) {
        case 'CUDepleted':
        case 'CUFortified':
          for (const u of (e.uids as string[]) ?? []) set(u, { depleted: false });
          break;
        case 'UnitDepleted':
          set(uid, { depleted: false });
          break;
        case 'Replenished':
          for (const u of (e.uids as string[]) ?? []) set(u, { depleted: true });
          break;
        case 'ResourceFortified':
          set(e.cu, { equipment: null });
          break;
        case 'CardsRevealed':
        case 'HandLooked': {
          const of = Number(e.type === 'HandLooked' ? e.of : e.seat);
          if (seats[of]) seats[of]!.shown.revealedHand = prev.players[of]?.revealedHand;
          break;
        }
        case 'EquipmentAttached':
          old(e.unit);
          // Played from a hand it is on its way since it was played
          if (!(ev[k - 1]?.type === 'CardPlayed' && ev[k - 1]!.uid === uid)) set(e.unit, { equipment: null });
          break;
        case 'EquipmentMoved':
          old(e.toUnit);
          old(e.fromUnit);
          set(e.toUnit, { equipment: null });
          set(e.fromUnit, { equipment: uid });
          break;
        case 'EquipmentDiscarded': {
          // Its unit stays in play (a unit that leaves takes its Equipment along)
          const host = uid && prev.cards[uid]?.attachedTo;
          if (!host || !final.players.some((x) => x.lab.includes(host))) break;
          old(host);
          set(host, { equipment: uid });
          cards[uid] = prev.cards[uid];
          held.add(uid);
          break;
        }
        case 'ProtocolSet':
          old(uid);
          set(uid, { protocol: (prev.cards[uid ?? ''] as { protocol?: string } | undefined)?.protocol ?? null });
          break;
        case 'Restricted':
        case 'RestrictionEnded':
          set(uid, { restrictions: (prev.cards[uid ?? ''] as { restrictions?: unknown } | undefined)?.restrictions });
          break;
        case 'Stacked':
          for (const u of (e.uids as string[]) ?? []) set(u, { stackPartner: null });
          break;
        case 'Unstacked': {
          const [a, b] = (e.uids as string[]) ?? [];
          if (a && b) {
            set(a, { stackPartner: b });
            set(b, { stackPartner: a });
          }
          break;
        }
      }
    }
    return seats;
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

    const seats = this.rewind(i, cards, unitStats, held);

    const battle = this.battle(i);
    // Strengths and Disoriented marks change when we see why
    const fighting = new Set((battle?.attacks ?? []).flatMap((a) => [...a.units, ...a.blockers]));
    for (const u of new Set([...fighting, ...Object.keys(final.unitStats)])) {
      const was = prev.unitStats[u];
      const later = (e: Ev) => CHANGES.has(e.type) && e.uid === u;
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
          const worn = this.gearChange(e, u);
          if (worn && typeof st[worn.ability] === 'number') (st[worn.ability] as number) += worn.bonus;
          if (e.type === 'XRolled' && e.uid === u && typeof e.value === 'number') st[e.stat as 'cyber'] = Number(e.total ?? e.value + Number(was.xBonus?.[e.stat as 'cyber'] ?? 0));
          if (e.type === 'UnitDamaged' && e.uid === u) {
            if (typeof st.physical === 'number') st.damage = (st.damage ?? 0) + Math.max(0, st.physical - Number(e.physicalAfter));
            st.physical = Number(e.physicalAfter);
            if (e.festers) st.wound = (st.wound ?? 0) + Number(e.amount);
          }
          const add = (ab: 'cyber' | 'psionic' | 'physical', n: number) => {
            if (typeof st[ab] === 'number') st[ab] = Math.max(0, st[ab] + n);
          };
          if (e.uid === u && (e.type === 'Afflicted' || e.type === 'AfflictionBites')) {
            const kind = e.affliction as 'malware';
            add(kind === 'malware' ? 'cyber' : 'psionic', -Number(e.amount));
            st.sick = { ...st.sick, [kind]: (st.sick?.[kind] ?? 0) + Number(e.amount) };
          }
          if (e.uid === u && (e.type === 'Cured' || e.type === 'DamageHealed')) {
            const back = (e.type === 'Cured' ? e.back : { physical: e.amount }) as Partial<Record<'cyber' | 'psionic' | 'physical', number>>;
            for (const ab of ['cyber', 'psionic', 'physical'] as const) add(ab, back[ab] ?? 0);
            if (back.physical) st.damage = Math.max(0, (st.damage ?? 0) - back.physical) || undefined;
            if (e.type === 'Cured') delete st.sick, delete st.wound;
          }
          if (e.type === 'HatchCracked' && e.uid === u) st.hatch = { of: Number(e.of), left: Number(e.left) };
          if (e.type === 'Faded' && e.uid === u) st.fade = [...(st.fade ?? []), ...(e.from as string[]).map((id) => this.final.defs[id]?.name ?? id)];
          if (e.type === 'StatModified' && e.uid === u) {
            const ab = e.stat as 'cyber';
            const v = st[ab];
            if (typeof v !== 'number') continue;
            const n = Math.max(0, v + Number(e.amount));
            if (!['mutation', 'feast', 'permanent', 'reanimated'].includes(String(e.kind))) lent(ab, n - v);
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
      const z = seats[p.seat]!;
      const lab = [...was.lab.filter((u) => held.has(u) || p.lab.includes(u)), ...p.lab.filter((u) => !was.lab.includes(u) && !z.absent.has(u))];
      for (const u of lab) {
        // Nobody stands in a Stack alone
        const mate = cards[u]?.stackPartner;
        if (mate && cards[mate]?.stackPartner !== u) cards[u] = { ...cards[u]!, stackPartner: null };
      }
      let hp = ev.some((e) => e.type === 'LabDamaged' && e.seat === p.seat) ? was.labHP : p.labHP;
      for (let k = 0; k <= i; k++) if (ev[k]!.type === 'LabDamaged' && ev[k]!.seat === p.seat) hp = Number(ev[k]!.hp);
      const out = p.eliminated && !was.eliminated ? past((e) => e.type === 'PlayerEliminated' && e.seat === p.seat) : p.eliminated;
      const discard = [...was.discard.filter((u) => p.discard.includes(u) || z.buried.has(u)), ...p.discard.filter((u) => !was.discard.includes(u) && !held.has(u))];
      return { ...p, ...z.shown, lab, discard, trapped: p.trapped.filter((u) => !held.has(u)), labHP: hp, eliminated: out };
    });
    const turn = last('TurnStarted');
    const phase = last('PhaseChanged');
    const step = last('StepChanged');
    const turns = ev.some((e) => e.type === 'TurnStarted');
    return {
      ...final, cards, unitStats, players, stack, battle,
      turnEffects: i <= this.resolves || ev.some((e, k) => k > i && (e.type === 'UnitsDisabled' || e.type === 'UnitJammed')) ? prev.turnEffects : final.turnEffects,
      turn: turns && !turn ? prev.turn : final.turn,
      phase: phase ? (phase.phase as GameView['phase']) : ev.some((e) => e.type === 'PhaseChanged') ? prev.phase : final.phase,
      step: step ? (step.step as GameView['step']) : ev.some((e) => e.type === 'StepChanged') ? prev.step : final.step,
    };
  }
}
