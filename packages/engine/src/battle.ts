import type { Command } from '@psi-wars/shared';
import { ABILITIES } from '@psi-wars/shared';
import { applyObliteration, dieBonus, face, diePhysicalPlus, dieReroll, newRoll, numericValue, rollSide } from './dice';
import { fighterStrength, fighterUnits, isDisabled, unitStrength } from './stats';
import { totalCost } from './payment';
import { card, defOf, emit, moveCard, noAttacksYet, player, turnOrderFrom } from './state';
import { ask, push, pushSeq, register } from './tasks';
import { checkVictory, damageLab } from './victory';
import { openWindow } from './windows';
import { othersFrom } from './plays';
import type { Ability, Attack, Ctx, DieRoll, GameState, Resolution, Seat, SideDice, Task } from './types';
import { afterAttackDeclared, afterEngagement, beforeDiceStep, endOfBattle, snapshotFighters } from './v04';
import { hasEffect, hooks, isRestricted, markUsed, usedThisTurn } from './mods';

// ---------- eligibility ----------

/** One uid per fighter: ready, untrapped, not disabled; both units of an attacking stack must be ready (§A8). */
export function eligibleAttackers(s: GameState, seat: Seat): string[] {
  const ft = s.rules.setup.firstTurn ?? {};
  if (noAttacksYet(s)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const uid of player(s, seat).lab) {
    if (seen.has(uid)) continue;
    const units = fighterUnits(s, uid);
    units.forEach((u) => seen.add(u));
    // Scrap Hulk has no engine: it only attacks while equipped or carried in a Stack.
    const stuck = units.length === 1 && !card(s, uid).equipment && defOf(s, uid).effects.some((x) => x.effect === 'DeadWeight');
    if (!stuck && units.every((u) => !(ft.newUnitsWait && card(s, u).enteredThisTurn) && !card(s, u).depleted && !isDisabled(s, u) && !isRestricted(s, u, 'attack'))) out.push(uid);
  }
  return out;
}

/** v0.4.1: defenders must be ready (both members of a Stack); trapped units are not in the Lab; disabled units cannot defend. */
export function eligibleBlockers(s: GameState, seat: Seat): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const attacking = new Set((s.battle?.attacks ?? []).flatMap((a) => a.units));
  for (const uid of player(s, seat).lab) {
    if (seen.has(uid)) continue;
    const units = fighterUnits(s, uid);
    units.forEach((u) => seen.add(u));
    if (units.some((u) => attacking.has(u))) continue;
    if (units.every((u) => !card(s, u).depleted && !isDisabled(s, u) && !isRestricted(s, u, 'defend'))) out.push(uid);
  }
  return out;
}

export function attacksAgainst(s: GameState, seat: Seat): Attack[] {
  return (s.battle?.attacks ?? []).filter((a) => a.status === 'pending' && a.target === seat);
}

// ---------- phase skeleton ----------

register('battle', (ctx) => {
  const s = ctx.s;
  s.phase = 'battle';
  s.step = null;
  emit(ctx, { type: 'PhaseChanged', phase: 'battle', seat: s.turn.active, ...(noAttacksYet(s) ? { noAttack: true } : {}) });
  if (checkVictory(ctx)) return;
  s.battle = { attacker: s.turn.active, attacks: [], current: null };
  pushSeq(ctx, [
    { k: 'declareAttackers' },
    { k: 'afterAttackers' },
    { k: 'declareBlockersAll' },
    { k: 'afterBlockers' },
    { k: 'powerWindow' },
    { k: 'cyborgStep' },
    { k: 'determination' },
    { k: 'endBattle' },
  ]);
});

function setStep(ctx: Ctx, step: GameState['step']): void {
  ctx.s.step = step;
  emit(ctx, { type: 'StepChanged', step, seat: ctx.s.turn.active });
}

register('declareAttackers', (ctx, t) => {
  const s = ctx.s;
  const b = s.battle!;
  const seat = b.attacker;
  const a = t.answer as Command | undefined;
  if (!a) {
    setStep(ctx, 'declareAttackers');
    const hasTargets = turnOrderFrom(s, seat).length > 1;
    if (eligibleAttackers(s, seat).length === 0 || !hasTargets) {
      emit(ctx, { type: 'AttackersDeclared', seat, attacks: [] });
      return;
    }
    ask(ctx, { seat, kind: 'declareAttackers', label: 'Declare attackers', resume: { k: 'declareAttackers' } });
    return;
  }
  if (a.type !== 'DeclareAttackers') return;
  for (const d of a.attacks) {
    const units = fighterUnits(s, d.uid);
    // v0.4.1: attacking does not deplete; each unit fights in only one engagement per Battle phase.
    b.attacks.push({ id: d.uid, seat, units, target: d.target, blockers: [], status: 'pending' });
  }
  emit(ctx, { type: 'AttackersDeclared', seat, attacks: b.attacks.map((x) => ({ id: x.id, units: x.units, target: x.target })) });
  // Change Request 1: "When this unit attacks" abilities, in declaration order.
  const onAttack: Task[] = [];
  for (const atk of b.attacks) {
    for (const u of atk.units) {
      for (const e of defOf(s, u).effects) {
        if (e.trigger === 'OnAttack') onAttack.push({ k: 'effect', effect: e.effect, controller: seat, source: u, params: e.params, opponent: atk.target });
      }
    }
  }
  if (onAttack.length) pushSeq(ctx, onAttack);
  afterAttackDeclared(ctx);
});

register('afterAttackers', (ctx) => {
  const s = ctx.s;
  if (s.battle!.attacks.length > 0) openWindow(ctx, 'afterAttackersDeclared', 'traps', othersFrom(s, s.turn.active));
});

register('declareBlockersAll', (ctx) => {
  const s = ctx.s;
  const b = s.battle!;
  const targets = new Set(b.attacks.filter((a) => a.status === 'pending').map((a) => a.target));
  if (targets.size === 0) return;
  setStep(ctx, 'declareBlockers');
  // House rule B: only the attacked player blocks. Defenders declare in turn order.
  const defenders = turnOrderFrom(s, b.attacker).filter((x) => targets.has(x));
  pushSeq(ctx, defenders.map((seat) => ({ k: 'declareBlockers', seat })));
});

register('declareBlockers', (ctx, t) => {
  const s = ctx.s;
  const seat: Seat = t.seat;
  const a = t.answer as Command | undefined;
  if (!a) {
    if (attacksAgainst(s, seat).length === 0 || eligibleBlockers(s, seat).length === 0) {
      emit(ctx, { type: 'BlockersAssigned', seat, blocks: [] });
      return;
    }
    ask(ctx, { seat, kind: 'declareBlockers', label: 'Assign blockers', resume: { k: 'declareBlockers', seat } });
    return;
  }
  if (a.type !== 'AssignBlockers') return;
  for (const blk of a.blocks) {
    const atk = s.battle!.attacks.find((x) => x.id === blk.attacker)!;
    atk.blockers = fighterUnits(s, blk.blocker);
  }
  emit(ctx, { type: 'BlockersAssigned', seat, blocks: a.blocks.map((x) => ({ blocker: x.blocker, attacker: x.attacker, units: fighterUnits(s, x.blocker) })) });
});

/** Q&A change 6: the Power-card window always happens, even with no attackers. */
register('powerWindow', (ctx) => {
  const s = ctx.s;
  setStep(ctx, 'power');
  openWindow(ctx, 'battlePower', 'powers', turnOrderFrom(s, s.turn.active));
});

// ---------- step 4: Cyborg abilities ----------

register('cyborgStep', (ctx) => {
  const s = ctx.s;
  const pending = s.battle!.attacks.filter((a) => a.status === 'pending');
  if (pending.length === 0) return;
  setStep(ctx, 'cyborg');
  const tasks: Task[] = [];
  for (const a of pending) {
    for (const u of a.units) {
      for (const e of defOf(s, u).effects) {
        if (e.trigger === 'CyborgStep' && (e.params.whenAttacking ?? true)) tasks.push({ k: 'cyborgAbility', uid: u, attackId: a.id, params: e.params });
      }
    }
  }
  pushSeq(ctx, tasks);
});

register('cyborgAbility', (ctx, t) => {
  const s = ctx.s;
  const atk = s.battle?.attacks.find((a) => a.id === t.attackId);
  if (!atk || atk.status !== 'pending' || !atk.units.includes(t.uid)) return;
  const a = t.answer as Command | undefined;
  if (!a && t.params.optional !== false) {
    ask(ctx, { seat: atk.seat, kind: 'optionalRoll', label: `${defOf(s, t.uid).name}: roll for attack?`, info: { uid: t.uid, attackId: atk.id }, resume: t });
    return;
  }
  if (a && a.type === 'UseAbility' && !a.use) {
    emit(ctx, { type: 'AbilityDeclined', uid: t.uid });
    return;
  }
  const side = rollSide(ctx);
  emit(ctx, { type: 'AbilityRoll', uid: t.uid, cardId: card(s, t.uid).cardId, die: 'physical', side });
  if (side === 6) {
    const opp = player(s, atk.target);
    const top = opp.resourceDeck[0];
    if (top) {
      moveCard(ctx, top, 'discard');
      emit(ctx, { type: 'CardMilled', seat: atk.target, uid: top, cardId: card(s, top).cardId, source: t.uid });
    }
  }
});

// ---------- step 5: determination ----------

register('determination', (ctx) => {
  const s = ctx.s;
  if (!s.battle!.attacks.some((a) => a.status === 'pending')) return;
  setStep(ctx, 'determination');
  pushSeq(ctx, [{ k: 'nextBattle' }, { k: 'unblockedAll' }]);
});

function pendingBlocked(s: GameState): Attack[] {
  return s.battle!.attacks.filter((a) => a.status === 'pending' && a.blockers.length > 0 && a.units.length > 0 && !player(s, a.target).eliminated);
}

/** The attacker chooses the order in which blocked battles resolve. */
register('nextBattle', (ctx, t) => {
  const s = ctx.s;
  const remaining = pendingBlocked(s);
  if (remaining.length === 0) return;
  const a = t.answer as Command | undefined;
  let id: string | undefined;
  if (remaining.length === 1) id = remaining[0]!.id;
  else if (a && a.type === 'ChooseFromList' && a.choice) id = a.choice;
  else {
    ask(ctx, { seat: s.battle!.attacker, kind: 'battleOrder', label: 'Choose the next battle to resolve', options: remaining.map((x) => x.id), resume: { k: 'nextBattle' } });
    return;
  }
  push(ctx, { k: 'nextBattle' });
  s.battle!.current = freshResolution(id);
  push(ctx, { k: 'fight', attackId: id, stage: 'optional' });
});

function freshResolution(attackId: string): Resolution {
  return {
    attackId,
    optional: {},
    att: null,
    def: null,
    occurs: null,
    rerollsLeft: { att: 0, def: 0 },
    disoriented: { att: false, def: false },
    winners: { cyber: null, psionic: null, physical: null },
    destroyed: { att: false, def: false },
  };
}

/** Optional "may roll to modify" decisions, chosen before any roll (§A8 stage a). Returns true if it asked. */
function askOptionalRolls(ctx: Ctx, units: string[], optional: Record<string, boolean>, resume: Task): boolean {
  const s = ctx.s;
  for (const u of units) {
    if (optional[u] !== undefined) continue;
    const e = defOf(s, u).effects.find((x) => x.trigger === 'ModifyRoll');
    if (!e) continue;
    if (e.params.optional === false) {
      optional[u] = true;
      continue;
    }
    ask(ctx, { seat: card(s, u).owner, kind: 'optionalRoll', label: `${defOf(s, u).name}: ${defOf(s, u).text}`, info: { uid: u }, resume: { ...resume, unit: u } });
    return true;
  }
  return false;
}

/** v0.4: the ability rolls this fighter needs now: unrolled X values, then chosen printed ability rolls. */
function abilityRollTasks(s: GameState, units: string[], optional: Record<string, boolean>, attackId: string | null): Task[] {
  const out: Task[] = [];
  for (const u of units) {
    const c = card(s, u);
    for (const e of defOf(s, u).effects) if (e.trigger === 'RollX' && c.xValue === null) out.push({ k: 'abilityRoll', uid: u, purpose: 'x', attackId });
  }
  for (const u of units) if (optional[u] && defOf(s, u).effects.some((x) => x.trigger === 'ModifyRoll')) out.push({ k: 'abilityRoll', uid: u, purpose: 'modify', attackId });
  return out;
}

function strengths(s: GameState, units: string[], attacking: boolean): Record<Ability, number> {
  const out = { cyber: 0, psionic: 0, physical: 0 };
  for (const ab of ABILITIES) out[ab] = fighterStrength(s, units, ab, attacking);
  return out;
}

function physTotal(s: GameState, str: Record<Ability, number>, d: SideDice, includeObliteration = true): number {
  const physDie = includeObliteration ? dieBonus(s, 'physical', d.physical) : d.physical ? face(s, 'physical', d.physical.side).bonus : 0;
  return str.physical + physDie + diePhysicalPlus(s, 'cyber', d.cyber) + diePhysicalPlus(s, 'psionic', d.psionic);
}

register('fight', (ctx, t) => {
  const s = ctx.s;
  const b = s.battle!;
  const atk = b.attacks.find((a) => a.id === t.attackId)!;
  const r = b.current!;
  const answer = t.answer as Command | undefined;
  const attackerSeat = atk.seat;
  const defenderSeat = atk.target;
  const self: Task = { k: 'fight', attackId: t.attackId, stage: t.stage };

  // Units may have left the battle (trap, disable) — a vanished side ends the fight.
  if (atk.status !== 'pending' || atk.units.length === 0) {
    b.current = null;
    return;
  }
  if (atk.blockers.length === 0) {
    b.current = null; // became unblocked; handled with the unblocked attackers
    return;
  }

  switch (t.stage) {
    case 'optional': {
      if (answer && answer.type === 'UseAbility' && t.unit) r.optional[t.unit] = answer.use;
      if (askOptionalRolls(ctx, [...atk.units, ...atk.blockers], r.optional, self)) return;
      push(ctx, { ...self, stage: 'rolls' });
      return;
    }
    case 'rolls': {
      // v0.4: X rolls and chosen printed ability rolls are ability rolls (Lock-On can choose the face).
      snapshotFighters(s, atk, r);
      push(ctx, { ...self, stage: 'before' });
      pushSeq(ctx, abilityRollTasks(s, [...atk.units, ...atk.blockers], r.optional, atk.id));
      return;
    }
    case 'before': {
      if (beforeDiceStep(ctx, atk, r, { ...self, key: t.key, answer: t.answer })) return;
      push(ctx, { ...self, stage: 'dice' });
      return;
    }
    case 'dice': {
      const sa = strengths(s, atk.units, true);
      const sd = strengths(s, atk.blockers, false);
      // A Cyber/Psionic battle happens only if both sides have >= 1 (X counts as >= 1, and is rolled by now).
      r.occurs = { cyber: sa.cyber >= 1 && sd.cyber >= 1, psionic: sa.psionic >= 1 && sd.psionic >= 1 };
      // Zero-strength rule (B2): a side with 0 against >= 1, of a listed unit type, is instantly Disoriented.
      const combat = s.rules.combat ?? {};
      const zeroRule = combat.zeroStrengthDisorients ?? { psionic: ['Creature', 'Cyborg'], cyber: ['Robot', 'Cyborg'] };
      const autoLoser: Partial<Record<'cyber' | 'psionic', 'att' | 'def'>> = {};
      for (const ab of ['cyber', 'psionic'] as const) {
        const types = zeroRule[ab] ?? [];
        const isType = (units: string[]) => units.some((u) => types.includes(defOf(s, u).unitType ?? ''));
        if (sa[ab] === 0 && sd[ab] >= 1 && isType(atk.units)) autoLoser[ab] = 'att';
        else if (sd[ab] === 0 && sa[ab] >= 1 && isType(atk.blockers)) autoLoser[ab] = 'def';
      }
      // v0.4 Calibrate: a decided die is a fixed +2 with no icons (side 0); no random number is consumed.
      const cal = new Set(r.calibrated ?? []);
      const locked = new Set(r.locked ?? []);
      const die = (side: 'att' | 'def', ab: Ability): DieRoll => (ab === 'physical' && locked.has(side) ? { side: 1, obliterated: false, history: [1] } : cal.has(`${side}:${ab}`) ? { side: 0, obliterated: false, history: [0] } : newRoll(rollSide(ctx)));
      const roll = (side: 'att' | 'def', ab: 'cyber' | 'psionic') => (r.occurs![ab] ? die(side, ab) : null);
      const att: SideDice = { cyber: roll('att', 'cyber'), psionic: roll('att', 'psionic'), physical: die('att', 'physical') };
      const def: SideDice = { cyber: roll('def', 'cyber'), psionic: roll('def', 'psionic'), physical: die('def', 'physical') };
      r.att = att;
      r.def = def;
      emit(ctx, {
        type: 'DiceRolled', attackId: atk.id,
        att: { seat: attackerSeat, cyber: att.cyber?.side ?? null, psionic: att.psionic?.side ?? null, physical: att.physical.side, str: sa },
        def: { seat: defenderSeat, cyber: def.cyber?.side ?? null, psionic: def.psionic?.side ?? null, physical: def.physical.side, str: sd },
      });
      for (const ab of ['cyber', 'psionic'] as const) {
        const o = applyObliteration(s, ab, att[ab], def[ab]);
        if (o !== 'none') emit(ctx, { type: 'Obliterated', attackId: atk.id, die: ab, by: o });
      }
      // Vegian Cyber Shield: once per turn, ignore an opponent's Obliterate on this unit's Cyber die.
      for (const [side, dice, units] of [['att', att, atk.units], ['def', def, atk.blockers]] as const) {
        if (!dice.cyber?.obliterated) continue;
        const holder = units.find((u) => { const eq = card(s, u).equipment; return !!eq && hasEffect(s, eq, 'IgnoreObliterate') && !usedThisTurn(s, `vcs:${eq}`); });
        if (!holder) continue;
        const eq = card(s, holder).equipment!;
        markUsed(s, `vcs:${eq}`, eq);
        dice.cyber.obliterated = false;
        emit(ctx, { type: 'ObliterateIgnored', attackId: atk.id, side, uid: holder, equipment: eq, cardId: card(s, eq).cardId });
      }
      const psionicDisorients = combat.psionicLossDisorients ?? true;
      for (const ab of ['cyber', 'psionic'] as const) {
        let ta: number;
        let td: number;
        let auto = false;
        if (autoLoser[ab]) {
          auto = true;
          ta = sa[ab];
          td = sd[ab];
        } else {
          if (!r.occurs[ab]) continue;
          ta = sa[ab] + dieBonus(s, ab, att[ab]);
          td = sd[ab] + dieBonus(s, ab, def[ab]);
          if (ta === td) continue;
        }
        const winner = autoLoser[ab] ? (autoLoser[ab] === 'att' ? 'def' : 'att') : ta > td ? 'att' : 'def';
        const loser = winner === 'att' ? 'def' : 'att';
        r.winners[ab] = winner;
        if (ab === 'psionic') emit(ctx, { type: 'PsionicWin', attackId: atk.id, side: winner, totals: { att: ta, def: td }, auto });
        if (ab === 'cyber' || psionicDisorients || auto) {
          r.disoriented[loser] = true;
          const units = loser === 'att' ? atk.units : atk.blockers;
          for (const u of units) card(s, u).disoriented = true;
          emit(ctx, { type: 'Disoriented', attackId: atk.id, side: loser, uids: units, totals: { att: ta, def: td }, ability: ab, auto });
        }
      }
      // A calibrated Physical die has no numeric face and is never re-rolled.
      r.rerollsLeft = {
        att: att.physical.side === 0 || locked.has('att') ? 0 : (dieReroll(s, 'cyber', att.cyber) ? 1 : 0) + (dieReroll(s, 'psionic', att.psionic) ? 1 : 0),
        def: def.physical.side === 0 || locked.has('def') ? 0 : (dieReroll(s, 'cyber', def.cyber) ? 1 : 0) + (dieReroll(s, 'psionic', def.psionic) ? 1 : 0),
      };
      push(ctx, { ...self, stage: 'rerollAtt' });
      return;
    }
    case 'rerollAtt':
    case 'rerollDef': {
      // RULING A8-d: optional, asked of the player (attacker decides first), never auto-chosen.
      const side = t.stage === 'rerollAtt' ? 'att' : 'def';
      const seat = side === 'att' ? attackerSeat : defenderSeat;
      const dice = side === 'att' ? r.att! : r.def!;
      if (answer && answer.type === 'ChooseReroll') {
        if (answer.reroll) {
          const newSide = rollSide(ctx);
          dice.physical.side = newSide;
          dice.physical.history.push(newSide);
          r.rerollsLeft[side]--;
          emit(ctx, { type: 'Rerolled', attackId: atk.id, side, seat, physical: newSide });
        } else {
          r.rerollsLeft[side] = 0;
        }
      }
      if (r.rerollsLeft[side] > 0) {
        const sa = strengths(s, atk.units, true);
        const sd = strengths(s, atk.blockers, false);
        const mine = side === 'att' ? physTotal(s, sa, r.att!, false) : physTotal(s, sd, r.def!, false);
        const theirs = side === 'att' ? physTotal(s, sd, r.def!, false) : physTotal(s, sa, r.att!, false);
        ask(ctx, {
          seat, kind: 'reroll', label: 'Re-roll your Physical die?',
          info: { attackId: atk.id, yourTotal: mine, theirTotal: theirs, yourDie: dice.physical.side, rerollsLeft: r.rerollsLeft[side] },
          resume: self,
        });
        return;
      }
      push(ctx, { ...self, stage: side === 'att' ? 'rerollDef' : 'physical' });
      return;
    }
    case 'physical': {
      const att = r.att!;
      const def = r.def!;
      const o = applyObliteration(s, 'physical', att.physical, def.physical);
      if (o !== 'none') emit(ctx, { type: 'Obliterated', attackId: atk.id, die: 'physical', by: o });
      const sa = strengths(s, atk.units, true);
      const sd = strengths(s, atk.blockers, false);
      const ta = physTotal(s, sa, att);
      const td = physTotal(s, sd, def);
      if (ta !== td) r.winners.physical = ta > td ? 'att' : 'def';
      const left = battleDamage(s, atk, r, { att: ta, def: td }, { att: sa.physical, def: sd.physical });
      r.destroyed = { att: left.att === 0, def: left.def === 0 };
      const side = (units: string[], str: Record<Ability, number>, d: SideDice, physicalTotal: number, dis: boolean, destroyed: boolean) => ({
        units,
        cyber: d.cyber ? { strength: str.cyber, die: d.cyber.side, obliterated: d.cyber.obliterated, total: str.cyber + dieBonus(s, 'cyber', d.cyber) } : null,
        psionic: d.psionic ? { strength: str.psionic, die: d.psionic.side, obliterated: d.psionic.obliterated, total: str.psionic + dieBonus(s, 'psionic', d.psionic) } : null,
        physical: {
          strength: str.physical,
          die: d.physical.side,
          history: d.physical.history,
          obliterated: d.physical.obliterated,
          side5: diePhysicalPlus(s, 'cyber', d.cyber) + diePhysicalPlus(s, 'psionic', d.psionic),
          total: physicalTotal,
        },
        disoriented: dis,
        destroyed,
      });
      emit(ctx, {
        type: 'BattleResolved', attackId: atk.id,
        att: { seat: attackerSeat, ...side(atk.units, sa, att, ta, r.disoriented.att, r.destroyed.att) },
        def: { seat: defenderSeat, ...side(atk.blockers, sd, def, td, r.disoriented.def, r.destroyed.def) },
        winners: r.winners,
        // What a side that lives is about to lose (the owner of a Stack still has to say where)
        hurt: { att: left.att ? fighterStrength(s, atk.units, 'physical', false) - left.att : 0, def: left.def ? fighterStrength(s, atk.blockers, 'physical', false) - left.def : 0 },
      });
      const attUnits = [...atk.units];
      const defUnits = [...atk.blockers];
      if (r.destroyed.def) destroyFighter(ctx, defUnits, atk.id);
      if (r.destroyed.att) destroyFighter(ctx, attUnits, atk.id);
      atk.status = 'resolved';
      push(ctx, { k: 'fightTriggers', attackId: atk.id, attUnits, defUnits, attackerSeat, defenderSeat, winners: r.winners, destroyed: r.destroyed, snap: r.snap ?? {} });
      for (const w of ['def', 'att'] as const) {
        if (left[w]) push(ctx, { k: 'wearDown', units: w === 'att' ? attUnits : defUnits, left: left[w], foes: w === 'att' ? defUnits : attUnits, attackId: atk.id });
      }
      b.current = null;
      return;
    }
  }
});

/**
 * What each side has left after the Physical battle: null = not hit, 0 = destroyed.
 * A side that is not Disoriented hits for its whole Physical total (strength and dice). The other side's own
 * total takes that hit first, so it is left with the difference, and never with more than it had: a tie leaves nothing.
 */
function battleDamage(s: GameState, atk: Attack, r: Resolution, total: { att: number; def: number }, strength: { att: number; def: number }): { att: number | null; def: number | null } {
  const mode = s.rules.combat?.battleDamage ?? 'leftover';
  const after = (me: 'att' | 'def'): number | null => {
    const foe = me === 'att' ? 'def' : 'att';
    if (r.disoriented[foe]) return null;
    const margin = total[me] - total[foe];
    if (mode === 'none') return margin < 0 ? 0 : null;
    if (margin <= 0) return 0;
    const had = fighterStrength(s, me === 'att' ? atk.units : atk.blockers, 'physical', false);
    if (mode === 'strength') return strength[foe] ? Math.max(0, had - strength[foe]) : null;
    if (mode === 'die') return Math.max(0, had - (total[foe] - strength[foe]));
    return Math.max(1, Math.min(had, margin));
  };
  return { att: after('att'), def: after('def') };
}

/**
 * A fighter that lives keeps this much Physical until end of turn. For a Stack, its owner picks which card takes the damage first:
 * as much as it has, and the rest goes to the other card. A card at 0 lives as long as the Stack holds (damage.ts, between.settle).
 * Fester: a wound from such a unit (or its Stack) does not heal when the turn ends.
 */
register('wearDown', (ctx, t) => {
  const s = ctx.s;
  const units = (t.units as string[]).filter((u) => s.cards[u]?.zone === 'lab');
  const foes = t.foes as string[];
  const had = Object.fromEntries(units.map((u) => [u, unitStrength(s, u, 'physical', false)]));
  const damage = units.reduce((n, u) => n + had[u]!, 0) - Number(t.left);
  if (damage <= 0) return;
  const spread = (first: string): Record<string, number> => {
    let left = damage;
    return Object.fromEntries([first, ...units.filter((u) => u !== first)].map((u) => {
      const take = Math.min(left, had[u]!);
      left -= take;
      return [u, take];
    }));
  };
  let first = units[0]!;
  if (units.length > 1 && units.every((u) => had[u]! > 0)) {
    const a = t.answer as Command | undefined;
    if (a?.type === 'ChooseFromList' && a.choice && units.includes(a.choice)) first = a.choice;
    else {
      // Whoever is left at 0 is lost if the Stack comes apart: better the cheaper one, best neither
      const worth = (u: string) => totalCost(defOf(s, u).cost) + 1;
      const score = (f: string) => units.reduce((n, u) => n - (spread(f)[u] === had[u] ? worth(u) : 0), 0);
      const options = [...units].sort((x, y) => score(y) - score(x));
      return ask(ctx, {
        seat: card(s, first).owner, kind: 'chooseCard', label: `${damage} damage to your Stack: Which card takes it first?`, options,
        info: { zone: 'lab', scores: Object.fromEntries(units.map((u) => [u, score(u)])), spread: Object.fromEntries(units.map((u) => [u, spread(u)])), text: 'It takes as much as it can, the other card takes the rest. A card at 0 Physical lives as long as the Stack holds. All of it heals at the end of the turn.' },
        resume: { k: 'wearDown', units, left: t.left, foes, attackId: t.attackId },
      });
    }
  }
  const festers = foes.some((u) => hasEffect(s, u, 'Fester'));
  const share = spread(first);
  for (const u of units) {
    const take = share[u]!;
    if (take <= 0) continue;
    const c = card(s, u);
    c.tempMods.physical -= take;
    c.damage = (c.damage ?? 0) + take;
    if (festers) c.wound = (c.wound ?? 0) + take;
    emit(ctx, { type: 'UnitDamaged', uid: u, cardId: c.cardId, seat: c.owner, amount: take, physicalBefore: had[u]!, physicalAfter: had[u]! - take, source: foes[0]!, cause: 'combat', lethal: false, attackId: t.attackId, ...(festers ? { festers } : {}) });
  }
});

function destroyFighter(ctx: Ctx, units: string[], attackId: string): void {
  const s = ctx.s;
  for (const u of units) {
    const c = s.cards[u];
    if (!c || (c.zone !== 'lab' && c.zone !== 'trapped')) continue;
    hooks.destroyed?.(ctx, u, 'combat');
    moveCard(ctx, u, 'discard');
    emit(ctx, { type: 'UnitDestroyed', uid: u, cardId: c.cardId, seat: c.owner, attackId });
  }
}

/** "On win" / "on destroy" abilities, then the victory check (§C3 pseudocode). */
register('fightTriggers', (ctx, t) => {
  const s = ctx.s;
  const tasks: Task[] = [];
  const sideUnits = (side: 'att' | 'def'): string[] => (side === 'att' ? t.attUnits : t.defUnits);
  const oppOf = (side: 'att' | 'def'): Seat => (side === 'att' ? t.defenderSeat : t.attackerSeat);
  const triggerFor: Record<Ability, string> = { cyber: 'OnCyberWin', psionic: 'OnPsionicWin', physical: 'OnPhysicalWin' };
  for (const ab of ABILITIES) {
    const w = t.winners[ab] as 'att' | 'def' | null;
    if (!w) continue;
    for (const u of sideUnits(w)) {
      for (const e of defOf(s, u).effects) {
        if (e.trigger === triggerFor[ab]) tasks.push({ k: 'effect', effect: e.effect, controller: card(s, u).owner, source: u, params: e.params, opponent: oppOf(w) });
      }
    }
  }
  for (const side of ['att', 'def'] as const) {
    const killedOther = side === 'att' ? t.destroyed.def : t.destroyed.att;
    if (!killedOther) continue;
    for (const u of sideUnits(side)) {
      for (const e of defOf(s, u).effects) {
        // House rule E: "Opponent" = the player whose unit was destroyed.
        if (e.trigger === 'OnDestroyEnemyUnit') tasks.push({ k: 'effect', effect: e.effect, controller: card(s, u).owner, source: u, params: e.params, opponent: oppOf(side) });
      }
    }
  }
  tasks.push(...afterEngagement(ctx, t));
  tasks.push({ k: 'victoryCheck' });
  pushSeq(ctx, tasks);
});

register('victoryCheck', (ctx) => {
  checkVictory(ctx);
});

// ---------- stage e: unblocked attackers ----------

register('unblockedAll', (ctx) => {
  const s = ctx.s;
  const list = s.battle!.attacks.filter((a) => a.status === 'pending' && a.blockers.length === 0 && a.units.length > 0);
  pushSeq(ctx, list.map((a) => ({ k: 'unblocked', attackId: a.id, stage: 'optional' })));
});

register('unblocked', (ctx, t) => {
  const s = ctx.s;
  const b = s.battle!;
  const atk = b.attacks.find((a) => a.id === t.attackId)!;
  if (atk.status !== 'pending' || atk.units.length === 0) return;
  if (player(s, atk.target).eliminated) {
    atk.status = 'cancelled';
    return;
  }
  const answer = t.answer as Command | undefined;
  const optional: Record<string, boolean> = t.optional ?? {};
  if (t.stage !== 'hit') {
    if (answer && answer.type === 'UseAbility' && t.unit) optional[t.unit] = answer.use;
    if (askOptionalRolls(ctx, atk.units, optional, { k: 'unblocked', attackId: atk.id, optional })) return;
    // X is rolled once per turn when first needed, including for unblocked Lab damage (no Lock-On here).
    push(ctx, { k: 'unblocked', attackId: atk.id, optional, stage: 'hit' });
    pushSeq(ctx, abilityRollTasks(s, atk.units, optional, null));
    return;
  }
  // §A8 e: damage = current Physical strength (base + Equipment + Stack + Commander + modifiers). No dice.
  const dmg = Math.max(0, fighterStrength(s, atk.units, 'physical', true));
  atk.status = 'resolved';
  emit(ctx, { type: 'UnblockedHit', attackId: atk.id, seat: atk.seat, target: atk.target, units: atk.units, damage: dmg });
  damageLab(ctx, atk.target, dmg, atk.id);
  checkVictory(ctx);
});

register('endBattle', (ctx) => {
  const s = ctx.s;
  endOfBattle(ctx);
  const b = s.battle;
  if (b) {
    // v0.4.1: no automatic replenishment of surviving attackers — readiness only changes by
    // Replenish or explicit effects (combat never depleted them).
    void b;
  }
  // Disoriented ends (RULING A8-c). Stacks stay together until the damage has healed (endTurn).
  for (const c of Object.values(s.cards)) c.disoriented = false;
  s.battle = null;
  s.step = null;
  emit(ctx, { type: 'BattleEnded', seat: s.turn.active });
});
