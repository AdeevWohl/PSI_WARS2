// v0.5 rebalance: the reworked abilities.
import { describe, expect, it } from 'vitest';
import { createGame, getLegalActions, viewFor, waveBonuses } from '../src/index';
import { eligibleAttackers } from '../src/battle';
import { lessOne } from '../src/payment';
import { defsV04, drive, robotDeck, rules, scenario } from './helpers';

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

describe('Battle damage', () => {
  const at = (d: ReturnType<typeof drive>, u: string) => viewFor(d.state, 0).unitStats[u]!;
  /** Fights, and stops while the turn is still going: the window after the battles. */
  const fought = (sc: ReturnType<typeof scenario>) => {
    const d = drive(sc);
    const a = sc.ids[0]!.lab[0]!;
    d.do({ type: 'DeclareAttackers', attacks: [{ uid: a, target: 1 }] });
    d.passUntil(['declareBlockers']);
    d.do({ type: 'AssignBlockers', blocks: [{ blocker: sc.ids[1]!.lab[0]!, attacker: a }] });
    while (!d.last('BattleResolved')) d.do({ type: 'Pass' });
    d.expectPrompt('priority');
    return d;
  };
  // Warend Reaper and Chitin Weaver are both 0/1/3: the dice decide everything
  const pair = (dice: number[], over: Partial<Parameters<typeof scenario>[0]> = {}) => {
    const sc = sc5({ at: 'battle', autoPassNoPlay: false, seats: [{ lab: ['BU_WR'] }, { lab: ['BU_CW'] }], dice, ...over });
    return { sc, a: sc.ids[0]!.lab[0]!, b: sc.ids[1]!.lab[0]! };
  };
  it('the winner is left with the difference, and heals when the turn ends', () => {
    const { sc, a, b } = pair([2, 2, 2, 4]); // 3+2 against 3+3
    const d = fought(sc);
    expect(d.state.cards[a]!.zone).toBe('discard');
    expect(at(d, b)).toMatchObject({ physical: 1, damage: 2 });
    d.passUntil(['main']);
    expect(at(d, b).physical).toBe(3);
    expect(at(d, b).damage).toBeUndefined();
  });
  it('a Disoriented unit that wins on Physical lives, with the difference, and so does its enemy', () => {
    const { sc, a, b } = pair([2, 5, 4, 2]); // mind 3 against 5; body 3+4 against 3+2
    const d = fought(sc);
    expect(d.last('BattleResolved')!.att.disoriented).toBe(true);
    expect(at(d, a)).toMatchObject({ physical: 2, damage: 1 });
    expect(at(d, b)).toMatchObject({ physical: 4 }); // unhurt, and both lived: Harden
    expect(d.ofType('UnitDestroyed')).toHaveLength(0);
  });
  it('equal totals destroy both', () => {
    const { sc, a, b } = pair([2, 2, 2, 2]);
    const d = fought(sc);
    expect([a, b].map((u) => d.state.cards[u]!.zone)).toEqual(['discard', 'discard']);
  });
  it('an enemy it Disoriented deals no damage, and alone is destroyed by a tie', () => {
    for (const mine of [2, 4]) {
      const { sc, a, b } = pair([4, mine, 2, 2]);
      const d = fought(sc);
      expect(d.state.cards[b]!.zone).toBe('discard');
      expect(at(d, a).physical).toBe(3);
      expect(d.ofType('UnitDamaged')).toHaveLength(0);
    }
  });
  it('dice never heal: a hurt unit that wins easily keeps the damage it had', () => {
    const { sc, b } = pair([], { seats: [{ lab: ['BU_JPA'] }, { lab: ['BU_CW'] }], dice: [2, 1, 2, 5] });
    sc.state.cards[b]!.tempMods.physical = -1;
    sc.state.cards[b]!.damage = 1;
    const d = fought(sc);
    expect(at(d, b)).toMatchObject({ physical: 2, damage: 1 });
    expect(d.ofType('UnitDamaged')).toHaveLength(0);
  });
  it('a Stack takes the damage together, on the card its owner picks first', () => {
    // Patchwork Initiate 1/1/1 with Chitin Weaver 0/1/3 blocks Tricapia Guardian 3/0/4
    const sc = sc5({ at: 'battle', autoPassNoPlay: false, seats: [{ lab: ['BU_TG'] }, { lab: ['BU_CW', 'BU_PI2'] }], dice: [2, 1, 2, 4] });
    const [cw, pi] = sc.ids[1]!.lab as [string, string];
    sc.state.cards[cw]!.stackPartner = pi;
    sc.state.cards[pi]!.stackPartner = cw;
    const d = drive(sc);
    d.do({ type: 'DeclareAttackers', attacks: [{ uid: sc.ids[0]!.lab[0]!, target: 1 }] });
    d.passUntil(['declareBlockers']);
    d.do({ type: 'AssignBlockers', blocks: [{ blocker: cw, attacker: sc.ids[0]!.lab[0]! }] });
    while (!d.last('BattleResolved')) d.do({ type: 'Pass' });
    d.expectPrompt('chooseCard', 1);
    d.do({ type: 'ChooseFromList', choice: cw });
    expect(d.ofType('UnitDamaged')[0]).toMatchObject({ uid: cw });
    const br = d.last('BattleResolved')!;
    // 3 and 1 (+1 while Stacked) before the fight; what is left is the difference between the totals
    expect(d.ofType('UnitDamaged').reduce((n, e) => n + e.amount, 0)).toBe(5 - (br.def.physical.total - br.att.physical.total));
    expect(d.state.cards[pi]!.zone).toBe('lab');
  });
  it('a Power can finish off the wounded winner before it heals', () => {
    const { sc, a } = pair([2, 4, 2, 2], { seats: [{ lab: ['BU_WR'] }, { lab: ['BU_CW'], hand: ['PW_BP'], cus: { G: 2, B: 2, R: 2 } }] });
    const d = fought(sc);
    while (d.prompt!.seat !== 1) d.do({ type: 'Pass' });
    expect(at(d, a).physical).toBe(1);
    const play = getLegalActions(d.state, 1)!.plays!.find((p) => p.cardId === 'PW_BP')!;
    expect(play.targets).toContain(a);
    d.do({ type: 'PlayCard', uid: play.uid, target: a, payment: play.suggested } as never);
    d.passUntil(['main']);
    expect(d.state.cards[a]!.zone).toBe('discard');
  });
  it('Fester: the wound outlives the turn, but never takes the last point', () => {
    // Carrion Sprinter 0/2/1 loses to Warend Reaper 0/1/3 on Physical; its mind is stronger, so nothing dies
    const wound = (lent: number) => {
      const sc = sc5({ at: 'battle', autoPassNoPlay: false, seats: [{ lab: ['BU_CS'] }, { lab: ['BU_WR'] }], dice: [2, 4, 2, 2] });
      const wr = sc.ids[1]!.lab[0]!;
      sc.state.cards[wr]!.tempMods.physical = lent;
      const d = fought(sc);
      return { d, wr };
    };
    const { d, wr } = wound(0); // 1+3 against 3+2: 1 left
    expect(d.last('UnitDamaged')).toMatchObject({ uid: wr, amount: 2, festers: true });
    d.passUntil(['main']);
    expect(at(d, wr)).toMatchObject({ physical: 1, damage: 2, wound: 2 });
    const more = wound(1); // 4 for the turn, 2 left: healed of the loan, still down 2
    more.d.passUntil(['main']);
    expect(at(more.d, more.wr)).toMatchObject({ physical: 1, damage: 2, wound: 2 });
    const lent = wound(0);
    lent.d.state.cards[lent.wr]!.wound = 5;
    lent.d.passUntil(['main']);
    expect(at(lent.d, lent.wr).physical).toBe(1);
  });
});

describe('Creatures', () => {
  it('Hatch 2: two survived battles, then +2/+2 for good, once', () => {
    // 0/2/2 against Jingwa 0/3/1, equal dice: it wins on Physical but is Disoriented, so both survive.
    const fight = (survived: number) => {
      const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_PH'] }, { lab: ['BU_JPA'] }], dice: [2, 2, 2, 2] });
      const ph = sc.ids[0]!.lab[0]!;
      if (survived) sc.state.cards[ph]!.flags = { hatch: survived };
      expect(viewFor(sc.state, 1).unitStats[ph]!.hatch).toEqual({ of: 2, left: 2 - survived });
      const d = blocked(sc);
      d.passUntil(['main']);
      return { d, c: d.state.cards[ph]!, eggs: viewFor(d.state, 1).unitStats[ph]!.hatch };
    };
    const first = fight(0);
    expect(first.c.permMods).toBeUndefined();
    expect(first.eggs).toEqual({ of: 2, left: 1 });
    expect(first.d.last('HatchCracked')).toMatchObject({ left: 1, of: 2 });
    const second = fight(1);
    expect(second.c.permMods).toMatchObject({ psionic: 2, physical: 2 });
    expect(second.eggs).toEqual({ of: 2, left: 0 });
    const third = fight(2);
    expect(third.c.permMods).toBeUndefined();
    expect(third.d.ofType('HatchCracked')).toHaveLength(0);
  });
  it('Defy: +1 Psionic only after surviving Disoriented', () => {
    // Morphic Adept 0/1/2 against Jingwa 0/3/1 (stronger mind), then against Rupture Brute 0/0/2 (no mind).
    const mind = (foe: string) => {
      const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_MA'] }, { lab: [foe] }], dice: [2, 2, 2, 2] });
      const d = blocked(sc);
      while (d.prompt.kind !== 'main') {
        if (d.prompt.kind === 'decide') d.do({ type: 'ChooseFromList', choice: null });
        else d.passUntil(['decide', 'main']);
      }
      expect(d.state.cards[sc.ids[0]!.lab[0]!]!.zone).toBe('lab');
      return d.ofType('StatModified').filter((e) => String(e.label).endsWith('Defy'));
    };
    expect(mind('BU_JPA')).toMatchObject([{ stat: 'psionic', amount: 1, kind: 'mutation' }]);
    expect(mind('BU_BB')).toHaveLength(0);
  });
  it('Harden: not when the enemy is destroyed', () => {
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_CW'] }, { lab: ['BU_SL'] }], dice: [3, 1] });
    const d = blocked(sc);
    d.passUntil(['main']);
    expect(d.ofType('UnitDestroyed')).toHaveLength(1);
    expect(d.ofType('StatModified').filter((e) => e.kind === 'mutation')).toHaveLength(0);
  });
  it('Inherit passes on what was gained from mutating and feasting, and nothing else', () => {
    const die = (log: { stat: string; amount: number; kind: string }[]) => {
      // Marrow Parasite dies to Tricapia Guardian 3/0/4
      const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_LS', 'BU_PH', 'BU_TS', 'BU_SD'] }, { lab: ['BU_TG'] }], dice: [1, 5, 5, 5] });
      const lab = sc.ids[0]!.lab;
      sc.state.cards[lab[0]!]!.modLog = log.map((m) => ({ ...m, source: null, label: 'test' })) as never;
      const d = blocked(sc);
      while (d.prompt.kind !== 'main' && !(d.prompt.kind === 'decide' && d.prompt.label.includes('Inherit'))) {
        if (d.prompt.kind === 'decide') d.do({ type: 'ChooseFromList', choice: null });
        else d.passUntil(['decide', 'main']);
      }
      expect(d.state.cards[lab[0]!]!.zone).toBe('discard');
      return { d, lab };
    };
    const { d, lab } = die([{ stat: 'physical', amount: 1, kind: 'feast' }, { stat: 'physical', amount: 1, kind: 'mutation' }, { stat: 'psionic', amount: 1, kind: 'mutation' }, { stat: 'physical', amount: 2, kind: 'reanimated' }]);
    expect(d.prompt.options).toEqual([lab[1], lab[2]]); // Creatures only
    d.do({ type: 'ChooseFromList', choice: lab[2]! });
    expect(d.state.cards[lab[2]!]!.permMods).toMatchObject({ physical: 2, psionic: 1 });
    expect(die([]).d.prompt.kind).toBe('main'); // nothing grown, nothing asked
  });
  it('Fade: a card that blocks it and fails to stop it can never block it again', () => {
    // Shadow Assassin 0/X/1 (X = 4, a stronger mind) attacks Jingwa 0/3/1, which wins on Physical but is Disoriented
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_SA'] }, { lab: ['BU_JPA'] }], dice: [4, 2, 1, 2, 4] });
    const d = blocked(sc);
    d.passUntil(['main']);
    const sa = sc.ids[0]!.lab[0]!;
    expect(d.state.cards[sa]!.zone).toBe('lab');
    expect(d.last('Faded')).toMatchObject({ uid: sa, from: ['BU_JPA'] });
    expect(viewFor(d.state, 1).unitStats[sa]!.fade).toEqual(['Jingwa Psi Avenger']);

    // It knows two names: no copy of either can block it, alone or in a Stack. Every other card can, whatever its size.
    const next = sc5({ at: 'battle', seats: [{ lab: ['BU_SA', 'BU_TS'] }, { lab: ['BU_SD', 'BU_SD', 'BU_HB', 'BU_WR', 'BU_PI2', 'BU_BB'] }] });
    const [again, ts] = next.ids[0]!.lab as [string, string];
    const foe = next.ids[1]!.lab;
    next.state.cards[again]!.flags = { fade: 'BU_SD BU_BB' };
    next.state.cards[foe[4]!]!.stackPartner = foe[5]!;
    next.state.cards[foe[5]!]!.stackPartner = foe[4]!;
    const e = drive(next);
    e.do({ type: 'DeclareAttackers', attacks: [again, ts].map((uid) => ({ uid, target: 1 })) });
    const no = getLegalActions(e.state, 1)!.block!.forbidden!;
    const lane = e.state.battle!.attacks.find((x) => x.units.includes(again))!.id;
    expect(no.every((f) => f.attacker === lane)).toBe(true);
    const names = new Set(no.map((f) => f.blocker));
    expect([foe[0], foe[1]].every((u) => names.has(u!))).toBe(true);
    expect(names.has(foe[4]!) || names.has(foe[5]!)).toBe(true);
    expect(names.has(foe[2]!) || names.has(foe[3]!)).toBe(false);
  });
  it('blocking teaches nothing about slipping past blockers', () => {
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_JPA'] }, { lab: ['BU_SA'] }], dice: [4, 2, 4, 2, 1] });
    const d = blocked(sc);
    while (d.prompt.kind !== 'main') {
      if (d.prompt.kind === 'decide') d.do({ type: 'ChooseFromList', choice: d.prompt.options!.find((o) => o)! });
      else d.passUntil(['decide', 'main']);
    }
    expect(d.state.cards[sc.ids[1]!.lab[0]!]!.zone).toBe('lab');
    expect(d.ofType('Faded')).toHaveLength(0);
  });
  it('Rupture Brute deals 1 damage to what destroyed it', () => {
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_BB'] }, { lab: ['BU_VC'] }], dice: [1, 4] });
    const d = blocked(sc);
    d.passUntil(['main']);
    expect(d.ofType('UnitDamaged').some((e) => e.uid === sc.ids[1]!.lab[0] && e.amount === 1)).toBe(true);
  });
  it('Forced Evolution makes a Creature mutate at once, the way you choose', () => {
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
  it('Trangarey Scythe gains +1 for each other attacker, without a maximum', () => {
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_TS', ...Array.from({ length: 9 }, () => 'BU_SL')] }, { hp: 40 }] });
    const lab = sc.ids[0]!.lab;
    // The plan shown while picking attackers is what the attack then gives
    expect(waveBonuses(viewFor(sc.state, 0), 0, lab.slice(0, 4))).toEqual({ [lab[0]!]: 3 });
    const d = drive(sc);
    d.do({ type: 'DeclareAttackers', attacks: lab.map((uid) => ({ uid, target: 1 as const })) });
    expect(d.ofType('StatModified').find((e) => e.uid === lab[0])).toMatchObject({ amount: 9, kind: 'battle' });
  });
  it('Hive Regent strengthens every attacking Creature, from three attackers on', () => {
    const boosted = (n: number) => {
      const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_HR', 'BU_SL', 'BU_ML', 'BU_BB', 'BU_SH2'] }, { hp: 40 }] });
      const lab = sc.ids[0]!.lab;
      const picks = lab.slice(5 - n);
      const plan = waveBonuses(viewFor(sc.state, 0), 0, picks);
      const d = drive(sc);
      d.do({ type: 'DeclareAttackers', attacks: picks.map((uid) => ({ uid, target: 1 as const })) });
      const got = d.ofType('StatModified').map((e) => e.uid);
      expect(Object.keys(plan).sort()).toEqual([...got].sort());
      return got.length;
    };
    expect(boosted(5)).toBe(4); // four Creatures, not the Robot
    expect(boosted(3)).toBe(0); // two Creatures and a Robot
  });
  it('Spore Larvae can all feed the same Creature', () => {
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_SL', 'BU_SL', 'BU_WR'] }, { lab: ['BU_XP', 'BU_XP'] }], dice: Array.from({ length: 12 }, () => 2) });
    const [a, b, reaper] = sc.ids[0]!.lab as [string, string, string];
    const d = drive(sc);
    d.do({ type: 'DeclareAttackers', attacks: [a, b].map((uid) => ({ uid, target: 1 as const })) });
    d.do({ type: 'AssignBlockers', blocks: [a, b].map((attacker, i) => ({ attacker, blocker: sc.ids[1]!.lab[i]! })) });
    for (let i = 0; i < 12 && d.prompt; i++) {
      if (d.prompt.kind === 'decide' && d.prompt.options?.includes(reaper)) d.do({ type: 'ChooseFromList', choice: reaper });
      else if (d.prompt.kind === 'battleOrder') d.do({ type: 'ChooseFromList', choice: d.prompt.options![0]! });
      else if (d.prompt.kind === 'main') break;
      else d.passUntil(['decide', 'battleOrder', 'main']);
    }
    expect(d.ofType('StatModified').filter((e) => e.uid === reaper)).toHaveLength(2);
  });
  it('Carrion Sprinter grows for every Creature that dies', () => {
    const sc = sc5({ at: 'battle', seats: [{ lab: ['BU_CS', 'BU_ML', 'BU_ML', 'BU_ML'] }, { lab: ['BU_XP', 'BU_XP', 'BU_XP'] }], dice: Array.from({ length: 20 }, () => 2) });
    const [cs, ...leeches] = sc.ids[0]!.lab as [string, ...string[]];
    const d = drive(sc);
    d.do({ type: 'DeclareAttackers', attacks: leeches.map((uid) => ({ uid, target: 1 as const })) });
    d.do({ type: 'AssignBlockers', blocks: leeches.map((attacker, i) => ({ attacker, blocker: sc.ids[1]!.lab[i]! })) });
    for (let i = 0; i < 20 && d.prompt; i++) {
      if (d.prompt.kind === 'main') break;
      if (d.prompt.kind === 'battleOrder') d.do({ type: 'ChooseFromList', choice: d.prompt.options![0]! });
      else if (d.prompt.kind === 'decide') d.do({ type: 'ChooseFromList', choice: null });
      else d.passUntil(['decide', 'battleOrder', 'main']);
    }
    expect(d.ofType('StatModified').filter((e) => e.uid === cs)).toHaveLength(3);
  });
  it('Apex Aberration has no maximum', () => {
    const sc = sc5({ at: 'creation', seats: [{ lab: Array.from({ length: 5 }, () => 'BU_CW'), hand: ['BU_AA'], cus: { B: 3, R: 3 } }, {}] });
    for (const u of sc.ids[0]!.lab) sc.state.cards[u]!.modLog = [{ stat: 'physical', amount: 1, kind: sc.ids[0]!.lab.indexOf(u) % 2 ? 'feast' : 'mutation', source: u, label: 'test' }] as never;
    const d = drive(sc);
    d.do({ type: 'PlayCard', uid: sc.ids[0]!.hand[0]! });
    d.passUntil(['main', 'decide']);
    expect(d.ofType('StatModified').find((e) => e.kind === 'permanent')).toMatchObject({ amount: 5 });
  });
});

describe('Robots', () => {
  it('Fabricator Drone makes a one-light Equipment free, and takes any light off a dearer one', () => {
    const c = { G: 0, B: 0, R: 0, P: 0, W: 0 };
    expect(lessOne({ ...c, G: 1 })).toMatchObject(c); // Cyber Onslaught
    expect(lessOne({ ...c, G: 1, P: 1 })).toMatchObject({ ...c, choice: [['G', 'P']] }); // Vegian Cyber Shield: pay either
    expect(lessOne({ ...c, W: 1, choice: [['R', 'P'], ['R', 'P']] })).toMatchObject({ ...c, W: 1, choice: [['R', 'P']] }); // Kranthard Armour keeps its burn
    const sc = sc5({ at: 'creation', seats: [{ lab: ['BU_FD', 'BU_HB'], hand: ['EQ_SH'], cus: { P: 1 } }, {}] });
    const d = drive(sc);
    d.do({ type: 'Activate', uid: sc.ids[0]!.lab[0]!, ability: 'FabricatorDiscount' });
    d.do({ type: 'PlayCard', uid: sc.ids[0]!.hand[0]!, target: sc.ids[0]!.lab[1]! });
    expect(d.state.cards[sc.ids[0]!.lab[1]!]!.equipment).toBe(sc.ids[0]!.hand[0]);
    expect(d.ofType('CUDepleted')).toHaveLength(0);
  });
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
    sc.state.cards[sc.ids[0]!.lab[0]!]!.flags = { hatch: 1 };
    const d = blocked(sc);
    d.passUntil(['main']);
    const s = viewFor(d.state, 0).unitStats[sc.ids[0]!.lab[0]!]!;
    expect(s).toMatchObject({ psionic: 4, physical: 4 });
    expect(s.temp).toBeUndefined();
  });
});

describe('ways to soften going first (switches in rules.json)', () => {
  const start = (firstTurn?: NonNullable<typeof rules.setup.firstTurn>) => {
    const s = createGame({
      defs: defsV04, rules: { ...rules, setup: { ...rules.setup, firstTurn } }, seed: 'ft', autoPassNoPlay: true,
      players: [0, 1].map((i) => ({ name: `P${i}`, deck: robotDeck })),
    }).state;
    const first = s.turn.firstPlayer;
    return { s, a: s.players[first]!, b: s.players[1 - first]! };
  };
  it('off: both start with the same', () => {
    const { a, b } = start({});
    expect([a.hand.length, b.hand.length, b.cus.length]).toEqual([rules.setup.startingHandSize, rules.setup.startingHandSize, 0]);
  });
  it('the other player can start with an extra card or Creation Unit', () => {
    const one = start({ othersExtraCards: 1 });
    expect([one.a.hand.length, one.b.hand.length]).toEqual([rules.setup.startingHandSize, rules.setup.startingHandSize + 1]);
    expect(start({ othersExtraCreationUnits: 1 }).b.cus).toHaveLength(1);
  });
  it('as set in rules.json: no attack on turn 1, one extra card for the other player', () => {
    expect(rules.setup.firstTurn).toMatchObject({ noAttack: true, othersExtraCards: 1 });
    const { s } = start(rules.setup.firstTurn);
    expect(s.prompt).toMatchObject({ kind: 'main', seat: s.turn.firstPlayer, info: { noAttack: true } });
    // With a unit ready, the turn still passes without asking for attackers.
    const sc = sc5({ at: 'creation', turnNumber: 1, seats: [{ lab: ['BU_WR'] }, {}] });
    const d = drive(sc);
    d.do({ type: 'AdvancePhase' });
    d.expectPrompt('main', 1);
    expect(d.prompt!.info).toBeUndefined();
  });
  it('nobody attacks on turn 1, or a new unit waits a turn', () => {
    const attackers = (firstTurn: object, turnNumber: number, fresh: boolean) => {
      const sc = sc5({ at: 'battle', turnNumber: 5, seats: [{ lab: ['BU_WR'] }, {}] });
      sc.state.turn.number = turnNumber;
      sc.state.rules = { ...rules, setup: { ...rules.setup, firstTurn } };
      sc.state.cards[sc.ids[0]!.lab[0]!]!.enteredThisTurn = fresh;
      return eligibleAttackers(sc.state, 0).length;
    };
    expect([attackers({}, 1, true), attackers({ noAttack: true }, 1, true), attackers({ noAttack: true }, 2, true)]).toEqual([1, 0, 1]);
    expect([attackers({ newUnitsWait: true }, 5, true), attackers({ newUnitsWait: true }, 5, false)]).toEqual([0, 1]);
  });
});
