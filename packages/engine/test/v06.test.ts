// v0.6: afflictions (Malware, Leech, Fester) and their cures, Forge, damage shared by a Stack.
import { describe, expect, it } from 'vitest';
import { getLegalActions, viewFor } from '../src/index';
import { defsV04, drive, scenario } from './helpers';

type Opts = Parameters<typeof scenario>[0];
const sc6 = (o: Opts) => scenario({ ...o, defs: defsV04 });
type D = ReturnType<typeof drive>;
const at = (d: D, u: string) => viewFor(d.state, 0).unitStats[u]!;
/** Seat 0's first unit attacks, seat 1's first unit blocks; stops in the window after the battles. */
const fight = (sc: ReturnType<typeof scenario>) => {
  const d = drive(sc);
  const [a, b] = [sc.ids[0]!.lab[0]!, sc.ids[1]!.lab[0]!];
  d.do({ type: 'DeclareAttackers', attacks: [{ uid: a, target: 1 }] });
  d.passUntil(['declareBlockers']);
  d.do({ type: 'AssignBlockers', blocks: [{ blocker: b, attacker: a }] });
  while (!d.last('BattleResolved')) d.do({ type: 'Pass' });
  return { d, a, b };
};
const duel = (mine: string, foe: string, dice: number[], over: Partial<Opts> = {}) => fight(sc6({ at: 'battle', autoPassNoPlay: false, seats: [{ lab: [mine] }, { lab: [foe] }], dice, ...over }));
const sicken = (sc: ReturnType<typeof scenario>, uid: string, sick: { malware?: number; leech?: number }) => void (sc.state.cards[uid]!.sick = sick);

describe('Malware and Leech', () => {
  it('Signal Mite infects whoever fights it, even when it dies; the unit loses 1 Cyber at the start of each of its owner\'s turns', () => {
    const { d, a, b } = duel('BU_SM', 'BU_HB', [2, 2, 2, 2]); // Cyber 4 against 4, Physical 3 against 4
    expect(d.state.cards[a]!.zone).toBe('discard');
    expect(d.last('Afflicted')).toMatchObject({ uid: b, affliction: 'malware', amount: 0, source: a });
    expect(at(d, b)).toMatchObject({ cyber: 2, sick: { malware: 0 } });
    d.passUntil(['main']); // their turn has begun
    expect(d.state.turn.active).toBe(1);
    expect(d.last('AfflictionBites')).toMatchObject({ uid: b, stat: 'cyber', lost: 1, left: 1 });
    expect(at(d, b).cyber).toBe(1);
  });
  it('fighting it is enough: a carrier that is Disoriented and destroyed still infects', () => {
    const { d, a, b } = duel('BU_SM', 'BU_HB', [2, 2, 4, 2]);
    expect(d.last('BattleResolved')!.att.disoriented).toBe(true);
    expect(d.state.cards[a]!.zone).toBe('discard');
    expect(d.last('Afflicted')).toMatchObject({ uid: b, affliction: 'malware' });
  });
  it('only a strength that is there can be eaten: Mind Leech does nothing to a Robot, or to a Cyborg with 1 Psionic', () => {
    for (const foe of ['BU_HB', 'BU_AS']) expect(duel('BU_ML', foe, [2, 2, 2, 2, 2]).d.ofType('Afflicted'), foe).toHaveLength(0);
    expect(duel('BU_ML', 'BU_CF', [2, 2, 2, 2]).d.last('Afflicted')).toMatchObject({ affliction: 'leech' });
  });
  const turnOf = (lab: string[], sick: { malware?: number; leech?: number }, more: Partial<Opts['seats'][number]> = {}) => {
    const sc = sc6({ at: 'cleanup', active: 1, seats: [{ lab, battleDeck: ['BU_SD', 'BU_SD', 'BU_SD'], ...more }, { lab: ['BU_SD'] }] });
    const u = sc.ids[0]!.lab[0]!;
    return { sc, u, start: () => { const d = drive(sc); sicken(sc, u, sick); d.passUntil(['main']); while (d.state.turn.active !== 0) { d.do({ type: 'AdvancePhase' }); d.passUntil(['main']); } return d; } };
  };
  it('stops at 0, and at 1 for a Cyborg', () => {
    for (const [id, stat, kind, floor] of [['BU_ML', 'psionic', 'leech', 0], ['BU_CE', 'psionic', 'leech', 1], ['BU_HB', 'cyber', 'malware', 0]] as const) {
      const { u, start } = turnOf([id], { [kind]: 5 });
      expect(at(start(), u)[stat], id).toBe(floor);
    }
  });
  it('Reboot: the unit is depleted and has everything back', () => {
    const sc = sc6({ at: 'creation', seats: [{ lab: ['BU_HB', 'BU_AA'] }, {}] });
    const [hb, aa] = sc.ids[0]!.lab as [string, string];
    sicken(sc, hb, { malware: 2 });
    sicken(sc, aa, { leech: 1 });
    const d = drive(sc);
    expect(at(d, hb).cyber).toBe(0);
    // A Creature has no switch
    expect(getLegalActions(d.state, 0)!.activations!.map((x) => [x.uid, x.ability])).toEqual([[hb, 'Reboot']]);
    d.do({ type: 'Activate', uid: hb, ability: 'Reboot' });
    expect(d.last('Cured')).toMatchObject({ uid: hb, reason: 'reboot', afflictions: ['malware'], back: { cyber: 2 } });
    expect(d.state.cards[hb]!.depleted).toBe(true);
    expect(at(d, hb).cyber).toBe(2);
    expect(at(d, hb).sick).toBeUndefined();
  });
  it('a Creature that mutates sheds what ails it, Fester included', () => {
    // Mind 1+4 against 1+2 for the weaker body: both live, and Chitin Weaver Hardens
    const sc = sc6({ at: 'battle', autoPassNoPlay: false, seats: [{ lab: ['BU_WR'] }, { lab: ['BU_CW'] }], dice: [2, 5, 4, 2] });
    const cw = sc.ids[1]!.lab[0]!;
    sicken(sc, cw, { leech: 0 });
    const { d } = fight(sc);
    expect(d.last('StatModified')).toMatchObject({ uid: cw, kind: 'mutation' });
    expect(d.last('Cured')).toMatchObject({ uid: cw, reason: 'mutated', afflictions: ['leech'] });
    expect(d.state.cards[cw]!.sick).toBeUndefined();
  });
  it('leaves with the card: a unit that comes back is healthy', () => {
    const { d, a } = (() => {
      const sc = sc6({ at: 'battle', autoPassNoPlay: false, seats: [{ lab: ['BU_CW'] }, { lab: ['BU_LQ'] }], dice: [2, 5] });
      sicken(sc, sc.ids[0]!.lab[0]!, { leech: 0 });
      return fight(sc);
    })();
    expect(d.state.cards[a]!.zone).toBe('discard');
    expect(d.state.cards[a]!.sick).toBeUndefined();
  });
  it('Warend Reaper gains +1 for each affliction on what it eats', () => {
    const sc = sc6({ at: 'creation', seats: [{ hand: ['BU_WR'], lab: ['BU_CF'], cus: { B: 1, R: 2 } }, {}] });
    sicken(sc, sc.ids[0]!.lab[0]!, { leech: 1 });
    const d = drive(sc);
    d.do({ type: 'PlayCard', uid: sc.ids[0]!.hand[0]! });
    while (d.prompt?.kind !== 'main') {
      if (d.prompt!.kind === 'priority') d.do({ type: 'Pass' });
      else d.do({ type: 'ChooseFromList', choice: d.prompt!.options!.find((o) => o) as string });
    }
    expect(d.last('Cannibalized')).toMatchObject({ sick: 1 });
    expect(at(d, sc.ids[0]!.hand[0]!).physical).toBe(3 + 2);
  });
  it('Neural Grip: 1 Psionic at once from an enemy; one of your own also goes berserk', () => {
    for (const own of [false, true]) {
      const sc = sc6({ at: 'battle', autoPassNoPlay: true, seats: [{ lab: ['BU_CW'], hand: ['PW_NG'], cus: { B: 1 } }, { lab: ['BU_CF'] }], dice: [2, 2, 2, 2] });
      const t = sc.ids[own ? 0 : 1]!.lab[0]!;
      const d = drive(sc);
      d.do({ type: 'DeclareAttackers', attacks: [{ uid: sc.ids[0]!.lab[0]!, target: 1 }] });
      d.passUntil(['declareBlockers', 'priority']);
      if (d.prompt!.kind === 'declareBlockers') d.do({ type: 'AssignBlockers', blocks: [] });
      d.expectPrompt('priority', 0);
      d.do({ type: 'PlayCard', uid: sc.ids[0]!.hand[0]!, target: t });
      expect(d.last('Afflicted')).toMatchObject({ uid: t, affliction: 'leech', amount: 1 });
      expect(d.ofType('StatModified').filter((e) => e.stat === 'physical' && e.amount === 2)).toHaveLength(own ? 1 : 0);
    }
  });
  it('Signal Jam infects, Repair Circuit cures and heals', () => {
    const sc = sc6({ at: 'battle', autoPassNoPlay: false, seats: [{ lab: ['BU_HB'], hand: ['PW_RC'], cus: { G: 2, P: 2 } }, { lab: ['BU_CW'] }], dice: [2, 2, 2, 1] });
    const hb = sc.ids[0]!.lab[0]!;
    sicken(sc, hb, { malware: 1 });
    sc.state.cards[hb]!.damage = 1;
    sc.state.cards[hb]!.tempMods.physical = -1;
    const d = drive(sc);
    d.do({ type: 'DeclareAttackers', attacks: [{ uid: hb, target: 1 }] });
    d.passUntil(['declareBlockers', 'priority']);
    while (!(d.prompt!.kind === 'priority' && d.prompt!.seat === 0)) d.prompt!.kind === 'declareBlockers' ? d.do({ type: 'AssignBlockers', blocks: [] }) : d.do({ type: 'Pass' });
    d.do({ type: 'PlayCard', uid: sc.ids[0]!.hand[0]!, target: hb });
    while (!d.last('Cured')) d.do({ type: 'Pass' });
    expect(d.last('DamageHealed')).toMatchObject({ uid: hb, amount: 1 });
    expect(at(d, hb)).toMatchObject({ cyber: 2, physical: 2 });
    expect(at(d, hb).damage).toBeUndefined();
  });
});

describe('Forge', () => {
  it('Foundry Titan makes a Servo Harness once a turn, for G/P 2', () => {
    const sc = sc6({ at: 'creation', seats: [{ lab: ['BU_FT', 'BU_HB'], cus: { G: 2, P: 2 } }, {}] });
    const [ft, hb] = sc.ids[0]!.lab as [string, string];
    const d = drive(sc);
    d.do({ type: 'Activate', uid: ft, ability: 'Forge' });
    d.expectPrompt('chooseCard', 0);
    const was = at(d, hb).physical as number;
    d.do({ type: 'ChooseFromList', choice: hb });
    const eq = d.last('EquipmentAttached')!;
    expect(eq).toMatchObject({ cardId: 'EQ_SH', unit: hb, via: 'forge' });
    expect(d.state.cards[hb]!.equipment).toBe(eq.uid);
    expect(at(d, hb).physical).toBeGreaterThan(was);
    expect(d.state.players[0]!.cus.filter((u) => d.state.cards[u]!.depleted)).toHaveLength(2);
    expect((getLegalActions(d.state, 0)!.activations ?? []).filter((x) => x.ability === 'Forge')).toHaveLength(0);
  });
  it('Stamping Press makes up to two', () => {
    const sc = sc6({ at: 'creation', seats: [{ lab: ['BU_HB', 'BU_SD', 'BU_TB'], hand: ['PW_SR'], cus: { G: 2 } }, {}] });
    const [hb, , tb] = sc.ids[0]!.lab as [string, string, string];
    const d = drive(sc);
    d.do({ type: 'PlayCard', uid: sc.ids[0]!.hand[0]! });
    while (d.prompt!.kind === 'priority') d.do({ type: 'Pass' });
    d.do({ type: 'ChooseFromList', choice: hb });
    expect(d.prompt!.options).toContain(null);
    expect(d.prompt!.options).not.toContain(hb);
    d.do({ type: 'ChooseFromList', choice: tb });
    expect(d.ofType('EquipmentAttached').map((e) => e.unit)).toEqual([hb, tb]);
    d.expectPrompt('main');
  });
});

describe('Damage on a Stack', () => {
  const stacked = (mine: string[], foe: string, dice: number[]) => {
    const sc = sc6({ at: 'battle', autoPassNoPlay: false, seats: [{ lab: mine }, { lab: [foe] }], dice });
    const [x, y] = sc.ids[0]!.lab as [string, string];
    sc.state.cards[x]!.stackPartner = y;
    sc.state.cards[y]!.stackPartner = x;
    return { ...fight(sc), x, y };
  };
  it('1/1/1 with 0/1/1, mind tied, body won by 1: the enemy dies, the pair keeps 1 Physical between them, nobody else dies', () => {
    // Against Mind Leech 0/2/1: Psionic 2+2 against 2+2, Physical 2+2 against 1+2
    const { d, b, x, y } = stacked(['BU_PI2', 'BU_BC2'], 'BU_ML', [2, 2, 2, 2]);
    expect(d.last('BattleResolved')!.att.disoriented || d.last('BattleResolved')!.def.disoriented).toBeFalsy();
    expect(d.state.cards[b]!.zone).toBe('discard');
    expect([x, y].map((u) => d.state.cards[u]!.zone)).toEqual(['lab', 'lab']);
    expect(d.ofType('UnitDamaged').map((e) => e.amount)).toEqual([1]);
    expect((at(d, x).physical as number) + (at(d, y).physical as number)).toBe(1);
    d.passUntil(['main']);
    expect([x, y].map((u) => at(d, u).physical)).toEqual([1, 1]);
  });
  it('every point goes to whichever card is stronger at that moment', () => {
    // Alloy Symbiont 1/1/3 with Warend Reaper 0/1/3 against Carrion Foundress 0/2/3: 6+2 against 3+3
    const { d, x, y } = stacked(['BU_AS', 'BU_WR'], 'BU_CF', [2, 2, 2, 4]);
    expect([at(d, x).physical, at(d, y).physical]).toEqual([1, 1]);
  });
});
