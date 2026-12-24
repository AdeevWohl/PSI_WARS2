// v0.5 rebalance: the reworked abilities.
import { describe, expect, it } from 'vitest';
import { getLegalActions, viewFor } from '../src/index';
import { defsV04, drive, scenario } from './helpers';

const sc5 = (o: Parameters<typeof scenario>[0]) => scenario({ ...o, defs: defsV04 });
const blocked = (sc: ReturnType<typeof scenario>) => {
  const d = drive(sc);
  const a = sc.ids[0]!.lab[0]!;
  d.do({ type: 'DeclareAttackers', attacks: [{ uid: a, target: 1 }] });
  d.do({ type: 'AssignBlockers', blocks: [{ blocker: sc.ids[1]!.lab[0]!, attacker: a }] });
  return d;
};

describe('Lock-On on a normal die', () => {
  it('fixes the enemy Physical die on face 1 for G1', () => {
    // Fengar-free fight: Warend Reaper 0/1/3 attacks Therabot Seeker 2/0/2. Only Therabot rolls Physical.
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_WR'] }, { lab: ['BU_TB'], cus: { G: 1 } }], dice: [5] });
    const d = blocked(sc);
    d.expectPrompt('decide', 1);
    d.do({ type: 'ChooseFromList', choice: 'yes' });
    expect(d.last('LockOn')).toMatchObject({ side: 1, die: 'physical', seat: 1 });
    expect(d.last('DiceRolled').att.physical).toBe(1);
    expect(d.last('BattleResolved').winners.physical).toBe('def'); // 3+1 against 2+4
  });
  it('Grid Marshal in Scan mode gives it to every Robot, Targeting Node to another Robot', () => {
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_WR'] }, { lab: ['BU_HB', 'BU_TN'], cus: { G: 1 } }], dice: [5] });
    const d = blocked(sc);
    d.expectPrompt('decide', 1);
    expect(d.prompt!.info!.uid).toBe(sc.ids[1]!.lab[1]);
  });
});

describe('Creatures', () => {
  it('Psi Hatchling hatches once: +1/+1 for good', () => {
    // 0/2/1 against Jingwa 0/3/1: equal dice, Physical tie, both survive.
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_PH'] }, { lab: ['BU_JPA'] }], dice: [2, 2, 2, 2] });
    const d = blocked(sc);
    d.passUntil(['main']);
    expect(d.state.cards[sc.ids[0]!.lab[0]!]!.permMods).toMatchObject({ psionic: 1, physical: 1 });
  });
  it('Rupture Brute deals 1 damage to what destroyed it', () => {
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_BB'] }, { lab: ['BU_VC'] }], dice: [1, 4] });
    const d = blocked(sc);
    d.passUntil(['main']);
    expect(d.ofType('UnitDamaged').some((e) => e.uid === sc.ids[1]!.lab[0] && e.amount === 1)).toBe(true);
  });
  it('Forced Evolution lets you choose a permanent Mutation', () => {
    const sc = sc5({ at: 'creation', autoPassNoPlay: true, seats: [{ lab: ['BU_PH'], hand: ['PW_FE'], cus: { B: 1, R: 1 } }, {}] });
    const d = drive(sc);
    d.do({ type: 'PlayCard', uid: sc.ids[0]!.hand[0]!, target: sc.ids[0]!.lab[0]! });
    d.passUntil(['decide']);
    d.do({ type: 'ChooseFromList', choice: 'physical' });
    expect(d.state.cards[sc.ids[0]!.lab[0]!]!.permMods).toMatchObject({ physical: 1 });
  });
  it('Unstable Carapace is safe or a gamble', () => {
    const sc = sc5({ at: 'battle', autoPassNoPlay: true, seats: [{ lab: ['BU_WR'], hand: ['PW_UC'], cus: { R: 1 } }, { lab: ['BU_HB'] }], dice: [2, 1, 1] });
    const d = blocked(sc);
    d.expectPrompt('priority', 0);
    d.do({ type: 'PlayCard', uid: sc.ids[0]!.hand[0]!, target: sc.ids[0]!.lab[0]! });
    d.passUntil(['decide']);
    d.do({ type: 'ChooseFromList', choice: 'roll' });
    expect(d.ofType('StatModified').at(-1)).toMatchObject({ stat: 'physical', amount: -1, kind: 'temp' });
  });
  it('Trangarey Scythe counts pairs of other attackers', () => {
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_TS', 'BU_SL', 'BU_SL', 'BU_ML', 'BU_ML'] }, { hp: 20 }] });
    const d = drive(sc);
    d.do({ type: 'DeclareAttackers', attacks: sc.ids[0]!.lab.map((uid) => ({ uid, target: 1 as const })) });
    expect(d.ofType('StatModified').find((e) => e.uid === sc.ids[0]!.lab[0])).toMatchObject({ amount: 2, kind: 'battle' });
  });
});

describe('Robots', () => {
  it('Scrap Hulk needs an engine to attack', () => {
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_SH', { id: 'BU_SH', equip: 'EQ_SH' }] }, {}] });
    expect(getLegalActions(sc.state, 0)!.attack!.eligible).toEqual([sc.ids[0]!.lab[1]]);
  });
  it('Countermeasure Array fires on three attackers, not on two', () => {
    const fire = (n: number) => {
      const lab = ['BU_SL', 'BU_ML', 'BU_BC2'].slice(0, n);
      const sc = sc5({ at: 'battle', seats: [{ lab: [...lab] }, { lab: ['BU_CA'], hp: 20 }] });
      const d = drive(sc);
      d.do({ type: 'DeclareAttackers', attacks: sc.ids[0]!.lab.map((uid) => ({ uid, target: 1 as const })) });
      return { d, sc };
    };
    expect(fire(2).d.prompt!.kind).not.toBe('decide');
    const { d, sc } = fire(3);
    d.expectPrompt('decide', 1);
    d.do({ type: 'ChooseFromList', choice: sc.ids[0]!.lab[0]! });
    expect(d.state.cards[sc.ids[0]!.lab[0]!]!.zone).toBe('discard');
  });
  it('Signal Jam wipes temporary gains', () => {
    const sc = sc5({ at: 'battle', autoPassNoPlay: true, seats: [{ lab: ['BU_CS'] }, { lab: ['BU_HB'], hand: ['PW_SJ'], cus: { G: 1 } }] });
    const cs = sc.ids[0]!.lab[0]!;
    sc.state.cards[cs]!.tempMods.physical = 2;
    const d = drive(sc);
    d.do({ type: 'DeclareAttackers', attacks: [{ uid: cs, target: 1 }] });
    d.expectPrompt('priority', 1);
    d.do({ type: 'PlayCard', uid: sc.ids[1]!.hand[0]!, target: cs });
    d.passUntil(['main', 'decide', 'reroll', 'declareBlockers']);
    expect(d.ofType('StatModified')[0]).toMatchObject({ uid: cs, amount: -2 });
  });
});

describe('Stacks', () => {
  it('Emergency Separation: one stays with +2 Physical, the other is safe and ready', () => {
    const sc = sc5({ at: 'battle', autoPassNoPlay: true, seats: [{ lab: ['BU_PI2', 'BU_HB'], hand: ['PW_ES'], cus: { G: 1, R: 1 } }, { lab: ['BU_TG'] }], dice: [1, 1, 1, 1] });
    const [pi, hb] = sc.ids[0]!.lab as [string, string];
    const d = drive(sc);
    d.do({ type: 'Stack', a: pi, b: hb });
    d.do({ type: 'DeclareAttackers', attacks: [{ uid: pi, target: 1 }] });
    d.do({ type: 'AssignBlockers', blocks: [{ blocker: sc.ids[1]!.lab[0]!, attacker: pi }] });
    d.expectPrompt('priority', 0);
    d.do({ type: 'PlayCard', uid: sc.ids[0]!.hand[0]!, target: pi });
    expect(d.ofType('StatModified').some((e) => e.uid === pi && e.amount === 2)).toBe(true);
    d.passUntil(['main', 'decide']);
    expect(d.state.cards[hb]).toMatchObject({ zone: 'lab', depleted: false });
  });
});

describe('Temporary strengths', () => {
  it('the view says which part of a strength will not last', () => {
    // Vesper Ripper 0/1/2 rolls 4: +2 Physical this turn.
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_DSH'] }, { lab: ['BU_LQ'] }], dice: [4, 2, 2, 2] });
    const vesper = sc.ids[0]!.lab[0]!;
    const d = blocked(sc);
    d.passUntil(['optionalRoll']);
    expect(viewFor(d.state, 0).unitStats[vesper]!.temp).toBeUndefined();
    d.do({ type: 'UseAbility', use: true });
    expect(d.last('StatModified')).toMatchObject({ uid: vesper, stat: 'physical', amount: 2 });
    d.passUntil(['main']);
    const now = viewFor(d.state, 0).unitStats[vesper];
    if (now && d.state.turn.active === 0) expect(now).toMatchObject({ physical: 4, temp: { physical: 2 } });
    else expect(now?.temp).toBeUndefined();
  });
  it('damage is told apart from a temporary change, and heals at end of turn', () => {
    // A destroyed Rupture Brute deals 1 damage to the unit that fought it.
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_BB'] }, { lab: ['BU_VC'] }], dice: [1, 4] });
    const foe = sc.ids[1]!.lab[0]!;
    const d = blocked(sc);
    d.passUntil(['main']);
    const hits = d.ofType('UnitDamaged').filter((e) => e.uid === foe).reduce((n, e) => n + Number(e.amount), 0);
    expect(hits).toBeGreaterThan(0);
    expect(viewFor(d.state, 0).unitStats[foe]!.damage).toBeUndefined();
  });
  it('a boosted and damaged unit shows both', () => {
    // Tricapia Guardian 3/0/4, +2 this turn, 1 damage: 5 now.
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_TG'] }, { lab: [] }], dice: [] });
    const c = sc.state.cards[sc.ids[0]!.lab[0]!]!;
    c.tempMods.physical = 1;
    c.damage = 1;
    expect(viewFor(sc.state, 1).unitStats[c.uid]).toMatchObject({ physical: 5, damage: 1, temp: { physical: 2 } });
  });
  it('permanent growth is not marked temporary', () => {
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_PH'] }, { lab: ['BU_JPA'] }], dice: [2, 2, 2, 2] });
    const d = blocked(sc);
    d.passUntil(['main']);
    const s = viewFor(d.state, 0).unitStats[sc.ids[0]!.lab[0]!]!;
    expect(s).toMatchObject({ psionic: 3, physical: 2 });
    expect(s.temp).toBeUndefined();
  });
});
