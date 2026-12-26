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
  it('only a strength that is there can be eaten: Mind Leech does nothing to a Robot', () => {
    expect(duel('BU_ML', 'BU_HB', [2, 2, 2, 2, 2]).d.ofType('Afflicted')).toHaveLength(0);
    for (const foe of ['BU_CF', 'BU_AS']) expect(duel('BU_ML', foe, [2, 2, 2, 2, 2]).d.last('Afflicted'), foe).toMatchObject({ affliction: 'leech' });
  });
  const turnOf = (lab: string[], sick: { malware?: number; leech?: number }, more: Partial<Opts['seats'][number]> = {}) => {
    const sc = sc6({ at: 'cleanup', active: 1, seats: [{ lab, battleDeck: ['BU_SD', 'BU_SD', 'BU_SD'], ...more }, { lab: ['BU_SD'] }] });
    const u = sc.ids[0]!.lab[0]!;
    return { sc, u, start: () => { const d = drive(sc); sicken(sc, u, sick); d.passUntil(['main']); while (d.state.turn.active !== 0) { d.do({ type: 'AdvancePhase' }); d.passUntil(['main']); } return d; } };
  };
  it('stops at 0, for a Cyborg too', () => {
    for (const [id, stat, kind, floor] of [['BU_ML', 'psionic', 'leech', 0], ['BU_CE', 'psionic', 'leech', 0], ['BU_HB', 'cyber', 'malware', 0]] as const) {
      const { u, start } = turnOf([id], { [kind]: 5 });
      expect(at(start(), u)[stat], id).toBe(floor);
    }
  });
  it('Reboot is an ability of a few units: the medic is depleted, and one Robot or Cyborg has everything back', () => {
    const sc = sc6({ at: 'creation', seats: [{ lab: ['BU_HB', 'BU_CE', 'BU_AA', 'BU_AW'] }, {}] });
    const [hb, ce, aa, aw] = sc.ids[0]!.lab as [string, string, string, string];
    sicken(sc, hb, { malware: 2 });
    sicken(sc, ce, { malware: 1, leech: 1 });
    sicken(sc, aa, { leech: 1 });
    const d = drive(sc);
    expect(at(d, hb).cyber).toBe(0);
    expect(getLegalActions(d.state, 0)!.activations!.map((x) => [x.uid, x.ability])).toEqual([[aw, 'Reboot']]);
    d.do({ type: 'Activate', uid: aw, ability: 'Reboot' });
    expect([...d.prompt!.options!].sort()).toEqual([hb, ce].sort()); // not the Creature
    d.do({ type: 'ChooseFromList', choice: hb });
    expect(d.last('Cured')).toMatchObject({ uid: hb, reason: 'reboot', source: aw, afflictions: ['malware'], back: { cyber: 2 } });
    expect([d.state.cards[aw]!.depleted, d.state.cards[hb]!.depleted]).toEqual([true, false]);
    expect(at(d, hb).cyber).toBe(2);
    expect(at(d, hb).sick).toBeUndefined();
    expect(getLegalActions(d.state, 0)!.activations ?? []).toEqual([]);
  });
  it('mutating cures nothing', () => {
    const sc = sc6({ at: 'battle', autoPassNoPlay: false, seats: [{ lab: ['BU_WR'] }, { lab: ['BU_CW'] }], dice: [2, 5, 4, 2] });
    const cw = sc.ids[1]!.lab[0]!;
    sicken(sc, cw, { leech: 0 });
    const { d } = fight(sc);
    expect(d.last('StatModified')).toMatchObject({ uid: cw, kind: 'mutation' });
    expect(d.ofType('Cured')).toHaveLength(0);
    expect(d.state.cards[cw]!.sick).toEqual({ leech: 0 });
  });
  it('Purge cures any unit, and each affliction makes it stronger for the turn', () => {
    for (const [id, sick, wound, gain] of [['BU_CW', { leech: 1 }, 1, 4], ['BU_HB', { malware: 1 }, 0, 3], ['BU_CE', undefined, 0, 2]] as const) {
      const sc = sc6({ at: 'battle', autoPassNoPlay: false, seats: [{ lab: [id], hand: ['PW_PG'], cus: { R: 1 } }, {}] });
      const u = sc.ids[0]!.lab[0]!;
      const c = sc.state.cards[u]!;
      if (sick) c.sick = { ...sick };
      if (wound) { c.wound = c.damage = wound; c.tempMods.physical = -wound; }
      const d = drive(sc);
      const base = defsV04[id]!.stats!;
      d.do({ type: 'DeclareAttackers', attacks: [{ uid: u, target: 1 }] });
      while (!(d.prompt!.kind === 'priority' && d.prompt!.seat === 0)) d.do({ type: 'Pass' });
      d.do({ type: 'PlayCard', uid: sc.ids[0]!.hand[0]!, target: u });
      while (!d.ofType('StatModified').length) d.do({ type: 'Pass' });
      expect(at(d, u), id).toMatchObject({ cyber: base.cyber, psionic: base.psionic, physical: Number(base.physical) + gain });
      expect(d.ofType('Cured')).toHaveLength(sick ? 1 : 0);
    }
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
  it('a sick unit is worth as much to a Cannibal as a healthy one', () => {
    const sc = sc6({ at: 'creation', seats: [{ hand: ['BU_WR'], lab: ['BU_CF'], cus: { B: 1, R: 2 } }, {}] });
    sicken(sc, sc.ids[0]!.lab[0]!, { leech: 1 });
    const d = drive(sc);
    d.do({ type: 'PlayCard', uid: sc.ids[0]!.hand[0]! });
    while (d.prompt?.kind !== 'main') {
      if (d.prompt!.kind === 'priority') d.do({ type: 'Pass' });
      else d.do({ type: 'ChooseFromList', choice: d.prompt!.options!.find((o) => o) as string });
    }
    expect(at(d, sc.ids[0]!.hand[0]!).physical).toBe(3 + 1);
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
  const stacked = (mine: string[], foe: string, dice: number[], hand: string[] = [], theirs: string[] = []) => {
    const sc = sc6({ at: 'battle', autoPassNoPlay: false, seats: [{ lab: mine, hand, cus: { G: 3, B: 3, R: 3, P: 3 } }, { lab: [foe], hand: theirs, cus: { G: 3, B: 3, R: 3, P: 3 } }], dice });
    const [x, y] = sc.ids[0]!.lab as [string, string];
    sc.state.cards[x]!.stackPartner = y;
    sc.state.cards[y]!.stackPartner = x;
    return { ...fight(sc), x, y, sc };
  };
  const zones = (d: D, ...us: string[]) => us.map((u) => d.state.cards[u]!.zone);
  const phys = (d: D, ...us: string[]) => us.map((u) => at(d, u).physical);
  /** Patchwork Initiate 1/1/2 (Stacked) and Brood Carrier 0/1/1 against Mind Leech 0/2/1: minds tied, 3+1 against 1+2, so 1 of 3 Physical is left. */
  const pair = (...more: [string[]?, string[]?]) => stacked(['BU_PI2', 'BU_BC2'], 'BU_ML', [2, 1, 2, 2], ...more);

  it('its owner picks which card takes it first; the rest goes to the other', () => {
    for (const pick of [0, 1]) {
      const { d, b, x, y } = pair();
      expect(zones(d, b)).toEqual(['discard']);
      d.expectPrompt('chooseCard', 0);
      const p = d.prompt!;
      expect(p.options!.length).toBe(2);
      expect(p.info!.spread).toEqual({ [x]: { [x]: 2, [y]: 0 }, [y]: { [y]: 1, [x]: 1 } });
      d.do({ type: 'ChooseFromList', choice: [x, y][pick]! });
      expect(phys(d, x, y)).toEqual(pick ? [1, 0] : [0, 1]);
      expect(zones(d, x, y)).toEqual(['lab', 'lab']);
    }
  });
  it('stays together until the damage has healed, so a card at 0 lives', () => {
    const { d, x, y } = pair();
    d.do({ type: 'ChooseFromList', choice: x });
    while (d.state.phase !== 'cleanup') d.do({ type: 'Pass' });
    expect(d.state.cards[x]!.stackPartner).toBe(y);
    expect(phys(d, x, y)).toEqual([0, 1]);
    d.passUntil(['main']);
    expect(d.state.cards[x]!.stackPartner).toBeNull();
    expect(d.last('Unstacked')).toMatchObject({ uids: [x, y], reason: 'endOfTurn' });
    expect(zones(d, x, y)).toEqual(['lab', 'lab']);
    expect(phys(d, x, y)).toEqual([1, 1]);
  });
  /** Relay Chimera 1/1/1 (+1 Psionic) and Brood Carrier 0/1/1: minds tied, 2+2 against 1+2, so one point of damage. */
  const even = (...more: [string[]?, string[]?]) => stacked(['BU_RC', 'BU_BC2'], 'BU_ML', [2, 2, 3, 2], ...more);
  it('a card at 0 dies when the Stack comes apart before the damage has healed', () => {
    // Grankor Stasis Field takes the partner away
    for (const pick of [0, 1]) {
      const { d, x, y, sc } = even([], ['TR_GSF']);
      const [weak, other] = pick ? [y, x] : [x, y];
      d.do({ type: 'ChooseFromList', choice: weak });
      while (d.prompt!.seat !== 1) d.do({ type: 'Pass' });
      d.do({ type: 'PlayCard', uid: sc.ids[1]!.hand[0]!, target: other });
      while (!d.last('Unstacked')) d.do({ type: 'Pass' });
      expect(zones(d, weak, other)).toEqual(['discard', 'lab']);
      expect(d.last('UnitDestroyed')).toMatchObject({ uid: weak, cause: 'separated' });
    }
  });
  it('a card that still has Physical lives on alone', () => {
    const { d, x, y, sc } = even([], ['TR_GSF']);
    d.do({ type: 'ChooseFromList', choice: x });
    while (d.prompt!.seat !== 1) d.do({ type: 'Pass' });
    d.do({ type: 'PlayCard', uid: sc.ids[1]!.hand[0]!, target: x });
    while (!d.last('Unstacked')) d.do({ type: 'Pass' });
    expect(zones(d, y)).toEqual(['lab']);
    // The one that is taken away was at 0 itself: nothing is left to hold
    expect(zones(d, x)).toEqual(['discard']);
  });
});
