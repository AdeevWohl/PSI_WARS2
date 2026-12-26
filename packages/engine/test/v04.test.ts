// v0.4 card set: payment solver, Power timing, Calibrate, Lock-On, Mutate, Feast, Cannibalize, Swarm Caller.
import { describe, expect, it } from 'vitest';
import { canAfford, chooseCommand, enumeratePayments, getLegalActions, getLegalView, seedRng, viewFor, type Cost } from '../src/index';
import { defsV04, drive, rules, scenario } from './helpers';

const sc4 = (o: Parameters<typeof scenario>[0]) => scenario({ ...o, defs: defsV04 });
const cost = (c: Partial<Cost>): Cost => ({ G: 0, B: 0, R: 0, P: 0, W: 0, ...c });

/** Seat 0 attacks with its first unit; seat 1 blocks with its first unit. */
const blocked = (sc: ReturnType<typeof scenario>) => {
  const d = drive(sc);
  const a = sc.ids[0]!.lab[0]!;
  d.do({ type: 'DeclareAttackers', attacks: [{ uid: a, target: 1 }] });
  d.do({ type: 'AssignBlockers', blocks: [{ blocker: sc.ids[1]!.lab[0]!, attacker: a }] });
  return d;
};

describe('v0.4 payment solver', () => {
  it('Mixed R/P 2 can be paid RR, RP or PP', () => {
    const s = sc4({ seats: [{ cus: { R: 2, P: 2 } }, {}] }).state;
    const ways = new Set(enumeratePayments(s, 0, cost({ choice: [['R', 'P'], ['R', 'P']] })).map((p) => [...p.choice!].sort().join('')));
    expect(ways).toEqual(new Set(['RR', 'PR', 'PP']));
  });

  it('burn pool and mixed depletion are independent; one CU never pays twice', () => {
    const c = cost({ W: 1, burnPool: ['R', 'P'], choice: [['B', 'G']] });
    expect(canAfford(sc4({ seats: [{ cus: { R: 1, B: 1 } }, {}] }).state, 0, c)).toBe(true);
    expect(canAfford(sc4({ seats: [{ cus: { R: 1, R: 1 } as any }, {}] }).state, 0, c)).toBe(false);
    expect(canAfford(sc4({ seats: [{ cus: { B: 2 } }, {}] }).state, 0, c)).toBe(false); // B cannot be burned
    // Burn R/P 1 + Mixed R/P 1 needs two different red/purple CUs.
    const both = cost({ W: 1, burnPool: ['R', 'P'], choice: [['R', 'P']] });
    expect(canAfford(sc4({ seats: [{ cus: { R: 1 } }, {}] }).state, 0, both)).toBe(false);
    expect(canAfford(sc4({ seats: [{ cus: { R: 1, P: 1 } }, {}] }).state, 0, both)).toBe(true);
  });

  it('Burn Any (Equipment Mechanic) may destroy a CU of any type', () => {
    const s = sc4({ seats: [{ cus: { B: 1 } }, {}] }).state;
    expect(canAfford(s, 0, defsV04.PW_EM!.cost!)).toBe(true);
  });
});

describe('v0.4 Power timing', () => {
  it('Creation Powers only in your own Creation phase; Reactive Powers also respond', () => {
    const sc = sc4({ at: 'creation', seats: [{ hand: ['PW_EH'], cus: { G: 1 } }, {}] });
    const d = drive(sc);
    d.expectPrompt('main', 0);
    expect(getLegalActions(d.state, 0)!.plays.map((p) => p.cardId)).toContain('PW_EH');
    // In the opponent's attack: Grankor (Pulse) yes, Robo Refurb (Operation) no.
    const sc2 = sc4({ at: 'battle', autoPassNoPlay: true, seats: [{ lab: ['BU_BB'] }, { hand: ['TR_GSF', 'PW_RR'], cus: { G: 2, P: 2, R: 1 }, discard: ['BU_SD'] }] });
    const d2 = drive(sc2);
    d2.do({ type: 'DeclareAttackers', attacks: [{ uid: sc2.ids[0]!.lab[0]!, target: 1 }] });
    d2.expectPrompt('priority', 1);
    const ids = getLegalActions(d2.state, 1)!.plays.map((p) => p.cardId);
    expect(ids).toContain('TR_GSF');
    expect(ids).not.toContain('PW_RR');
  });
});

describe('v0.4 Calibrate and Lock-On', () => {
  it('Vector Sentinel may Calibrate its Physical die on defence: fixed +2, no die rolled', () => {
    // Rupture Brute 0/0/2 attacks Vector Sentinel 2/0/2. Dice: attacker Physical only.
    const sc = sc4({ at: 'battle', seats: [{ lab: ['BU_BB'] }, { lab: ['BU_VS'] }], dice: [3] });
    const d = blocked(sc);
    d.expectPrompt('decide', 1);
    expect(d.prompt!.options).toContain('yes');
    d.do({ type: 'ChooseFromList', choice: 'yes' });
    const rolled = d.last('DiceRolled');
    expect(rolled.def.physical).toBe(0);
    expect(d.ofType('Calibrated')).toHaveLength(1);
  });

  it('Lock-On: the defender pays G1 to choose the face of the attacker’s X roll', () => {
    // Shadow Assassin 0/X/2 attacks Therabot Seeker 2/0/1 (Lock-On G1).
    const sc = sc4({ at: 'battle', seats: [{ lab: ['BU_SA'] }, { lab: ['BU_TB'], cus: { G: 1 } }], dice: [1, 1] });
    const d = blocked(sc);
    d.expectPrompt('decide', 1);
    expect(d.prompt!.info!.lockOn).toBe(true);
    d.do({ type: 'ChooseFromList', choice: 'face:3' });
    const x = d.last('XRolled');
    expect(x).toMatchObject({ side: 3, value: 3, locked: true });
    expect(d.ofType('LockOn')).toHaveLength(1);
    expect(d.ofType('CUDepleted').some((e) => e.seat === 1 && e.forUid === sc.ids[1]!.lab[0])).toBe(true);
  });

  it('Lock-On is not offered without the cost, nor for unblocked attacks', () => {
    const sc = sc4({ at: 'battle', seats: [{ lab: ['BU_SA'] }, { lab: ['BU_TB'] }], dice: [2, 1, 1] });
    const d = blocked(sc);
    expect(d.ofType('LockOn')).toHaveLength(0);
    expect(d.last('XRolled')).toMatchObject({ side: 2 });
  });
});

describe('v0.4 Mutate and Feast', () => {
  it('Chitin Weaver hardens when neither side is destroyed, and keeps it after Cleanup', () => {
    // Chitin Weaver 0/1/2 attacks Third I 1/3/2 with equal dice: it loses Psionic, Physical ties.
    const sc = sc4({ at: 'battle', seats: [{ lab: ['BU_CW'] }, { lab: ['BU_TI'] }], dice: [1, 1, 1, 1] });
    const d = blocked(sc);
    const cw = sc.ids[0]!.lab[0]!;
    d.passUntil(['main']);
    expect(d.state.cards[cw]!.permMods).toMatchObject({ psionic: 0, physical: 1 });
    expect(d.state.cards[cw]!.modLog!.some((m) => m.kind === 'mutation')).toBe(true);
  });

  it('an unblocked attack does not mutate', () => {
    const sc = sc4({ at: 'battle', seats: [{ lab: ['BU_CW'] }, {}] });
    const d = drive(sc);
    d.do({ type: 'DeclareAttackers', attacks: [{ uid: sc.ids[0]!.lab[0]!, target: 1 }] });
    expect(d.ofType('StatModified').filter((e) => e.kind === 'mutation')).toHaveLength(0);
  });

  it('Marrow Parasite feasts: only when it destroys a unit, and that is not Mutate', () => {
    // Physical 1 (+2 on a 6) against Scout Drone 2/0/1
    const win = blocked(sc4({ at: 'battle', seats: [{ lab: ['BU_LS'] }, { lab: ['BU_SD'] }], dice: [6, 1] }));
    win.passUntil(['main']);
    expect(win.ofType('UnitDestroyed')).toHaveLength(1);
    expect(win.ofType('StatModified').filter((e) => e.kind === 'feast')).toHaveLength(1);
    expect(win.ofType('StatModified').filter((e) => e.kind === 'mutation')).toHaveLength(0);
    const tie = blocked(sc4({ at: 'battle', seats: [{ lab: ['BU_LS'] }, { lab: ['BU_SD'] }], dice: [1, 1] }));
    tie.passUntil(['main']);
    if (!tie.ofType('UnitDestroyed').length) expect(tie.ofType('StatModified')).toHaveLength(0);
  });

  it('every card that says a growth keyword lists it, and none still says Mutation', () => {
    for (const c of Object.values(defsV04)) {
      expect(c.text ?? '', c.id).not.toMatch(/Mutation/);
      for (const k of ['Mutate', 'Defy', 'Harden', 'Hatch', 'Inherit', 'Fade', 'Feast', 'Fester']) if ((c.text ?? '').includes(`${k}`)) expect(c.keywords ?? [], `${c.id} ${k}`).toContain(k);
    }
  });
});

describe('v0.4 Swarm Caller', () => {
  const call = (battleDeck: string[]) => {
    const sc = sc4({ at: 'creation', seats: [{ hand: ['BU_SC2'], cus: { B: 1, R: 1 }, battleDeck }, {}] });
    const d = drive(sc);
    d.do({ type: 'PlayCard', uid: sc.ids[0]!.hand[0]! });
    if (d.prompt!.kind === 'priority') d.passUntil(['chooseCard', 'main']);
    return { d, deck: sc.ids[0]!.battleDeck };
  };

  it('offers the revealed Creatures with total cost 1, shows all three, creates the one chosen for free', () => {
    const { d, deck } = call(['BU_ML', 'BU_SD', 'BU_CW', 'BU_HB']);
    d.expectPrompt('chooseCard', 0);
    expect(d.prompt!.options).toEqual([deck[0], null]);
    const shown = (d.prompt!.info as { revealed: { uid: string; fits: boolean }[] }).revealed;
    expect(shown.map((x) => [x.uid, x.fits])).toEqual([[deck[0], true], [deck[1], false], [deck[2], false]]);
    expect(d.ofType('CardsRevealed')[0]).toMatchObject({ chosenNext: true });
    d.do({ type: 'ChooseFromList', choice: deck[0]! });
    d.passUntil(['main']);
    expect(d.state.cards[deck[0]!]!.zone).toBe('lab');
    expect(d.state.players[0]!.battleDeck).toEqual([deck[3], deck[1], deck[2]]);
  });

  it('may take none: all three go to the bottom', () => {
    const { d, deck } = call(['BU_ML', 'BU_SD', 'BU_CW', 'BU_HB']);
    d.do({ type: 'ChooseFromList', choice: null });
    d.passUntil(['main']);
    expect(d.state.players[0]!.battleDeck).toEqual([deck[3], deck[0], deck[1], deck[2]]);
  });

  it('with nothing to take it does not ask, and says so', () => {
    const { d, deck } = call(['BU_SD', 'BU_CW', 'BU_SD', 'BU_ML']);
    d.expectPrompt('main', 0);
    expect(d.ofType('CardsRevealed')[0]).toMatchObject({ chosenNext: false, wanted: 'Creature with total cost 1' });
    expect(d.state.players[0]!.battleDeck).toEqual([deck[3], deck[0], deck[1], deck[2]]);
  });
});

describe('v0.4 Cannibalize', () => {
  it('Cannibalistic Instinct transfers permanent Physical (with permanent buffs, without temporary ones)', () => {
    const sc = sc4({ at: 'creation', seats: [{ lab: ['BU_BB', 'BU_PH'], hand: ['PW_CI'], cus: { R: 1 } }, {}] });
    const [brute, hatch] = sc.ids[0]!.lab as [string, string];
    sc.state.cards[hatch]!.permMods = { cyber: 0, psionic: 0, physical: 2 };
    sc.state.cards[hatch]!.tempMods = { cyber: 0, psionic: 0, physical: 5 };
    const d = drive(sc);
    d.do({ type: 'PlayCard', uid: sc.ids[0]!.hand[0]!, target: brute });
    d.expectPrompt('chooseCard', 0);
    d.do({ type: 'ChooseFromList', choice: hatch });
    d.passUntil(['main']);
    expect(d.state.cards[hatch]!.zone).toBe('discard');
    expect(d.state.cards[brute]!.tempMods.physical).toBe(4); // printed 2 + permanent 2
    expect(d.ofType('Cannibalized')[0]).toMatchObject({ permanentPhysical: 4 });
  });
});

describe('v0.4 Carrion Foundress', () => {
  it('after destroying a unit in Physical combat it creates a Creature from hand of no greater total cost, free of depletion', () => {
    // Foundress 0/2/3 attacks Scout Drone 2/0/1 (cost 1); hand: Mind Leech (B1, total 1).
    const sc = sc4({ at: 'battle', seats: [{ lab: ['BU_CF'], hand: ['BU_ML'] }, { lab: ['BU_SD'] }], dice: [3, 1] });
    const d = blocked(sc);
    d.expectPrompt('chooseCard', 0);
    const hatch = sc.ids[0]!.hand[0]!;
    expect(d.prompt!.options).toContain(hatch);
    d.do({ type: 'ChooseFromList', choice: hatch });
    expect(d.state.cards[hatch]!.zone).toBe('lab');
    expect(d.ofType('FeedingTriggered')[0]).toMatchObject({ limit: 1 });
  });
});

describe('v0.4.1 Battle Unit readiness', () => {
  it('attacking and defending do not deplete; Cleanup does not ready; Replenish does', () => {
    // Psi Hatchling 0/2/2 attacks Psi Hatchling: it wins on Physical but is Disoriented, so both live.
    const sc = sc4({ at: 'battle', seats: [{ lab: ['BU_PH', { id: 'BU_SD', depleted: true }] }, { lab: ['BU_PH'] }], dice: [2, 4, 4, 2] });
    const [att, tired] = sc.ids[0]!.lab as [string, string];
    const def = sc.ids[1]!.lab[0]!;
    const d = drive(sc);
    d.do({ type: 'DeclareAttackers', attacks: [{ uid: att, target: 1 }] });
    expect(d.state.cards[att]!.depleted).toBe(false);
    d.do({ type: 'AssignBlockers', blocks: [{ blocker: def, attacker: att }] });
    d.passUntil(['main']); // battle, Cleanup, then the opponent's turn begins (their Replenish)
    expect(d.state.cards[att]!.depleted).toBe(false);
    expect(d.state.cards[def]!.depleted).toBe(false);
    expect(d.state.cards[tired]!.depleted).toBe(true); // not readied by Cleanup or the opponent's Replenish
    d.passUntil(['declareAttackers']);
    d.do({ type: 'DeclareAttackers', attacks: [] });
    d.passUntil(['main']); // our turn again: our Replenish readies it
    expect(d.state.turn.active).toBe(0);
    expect(d.state.cards[tired]!.depleted).toBe(false);
  });

  it('depleted units cannot attack, defend or join Stacks', () => {
    const sc = sc4({ at: 'battle', seats: [{ lab: ['BU_PH', { id: 'BU_BB', depleted: true }, 'BU_PI2'] }, { lab: [{ id: 'BU_PH', depleted: true }, 'BU_SD'] }] });
    const [ph, bb, pi] = sc.ids[0]!.lab as [string, string, string];
    const la = getLegalActions(sc.state, 0)!;
    expect(la.attack!.eligible).not.toContain(bb);
    expect(la.stacks.some((x) => x.a === bb || x.b === bb)).toBe(false);
    expect(la.stacks.some((x) => (x.a === pi && x.b === ph) || (x.b === pi && x.a === ph))).toBe(true);
    const d = drive(sc);
    d.do({ type: 'DeclareAttackers', attacks: [{ uid: ph, target: 1 }] });
    d.expectPrompt('declareBlockers', 1);
    expect(getLegalActions(d.state, 1)!.block!.blockers).toEqual([sc.ids[1]!.lab[1]]);
  });

  it('a unit fights in one engagement only: an attacker cannot also block, a blocker cannot block twice', () => {
    const sc = sc4({ at: 'battle', seats: [{ lab: ['BU_PH', 'BU_BB'] }, { lab: ['BU_SD'] }] });
    const [a1, a2] = sc.ids[0]!.lab as [string, string];
    const d = drive(sc);
    d.do({ type: 'DeclareAttackers', attacks: [{ uid: a1, target: 1 }, { uid: a2, target: 1 }] });
    const sd = sc.ids[1]!.lab[0]!;
    expect(d.tryDo({ type: 'AssignBlockers', blocks: [{ blocker: sd, attacker: a1 }, { blocker: sd, attacker: a2 }] }).ok).toBe(false);
  });

  it('Parasitic Snare depletes a declared defender: it leaves the fight and the attacker is unblocked', () => {
    const sc = sc4({ at: 'battle', autoPassNoPlay: true, seats: [{ lab: ['BU_BB'], hand: ['PW_PS'], cus: { B: 1, R: 1 } }, { lab: ['BU_SD'], hp: 15 }] });
    const att = sc.ids[0]!.lab[0]!;
    const sd = sc.ids[1]!.lab[0]!;
    const d = drive(sc);
    d.do({ type: 'DeclareAttackers', attacks: [{ uid: att, target: 1 }] });
    d.do({ type: 'AssignBlockers', blocks: [{ blocker: sd, attacker: att }] });
    d.expectPrompt('priority', 0); // Power window
    d.do({ type: 'PlayCard', uid: sc.ids[0]!.hand[0]!, target: sd });
    d.passUntil(['main']);
    expect(d.ofType('UnitDepleted').some((e) => e.uid === sd)).toBe(true);
    expect(d.ofType('RemovedFromBattle').some((e) => e.uid === sd && e.reason === 'depleted')).toBe(true);
    expect(d.last('UnblockedHit')).toMatchObject({ attackId: att, damage: 2 });
    expect(d.state.players[1]!.labHP).toBe(13);
  });

  it('depleting one Stack member breaks the Stack; the ready partner keeps fighting', () => {
    // Attacking Stack: Patchwork Initiate (Cyborg 1/1/1) + Rupture Brute (0/0/2). Snare hits the Initiate.
    const sc = sc4({ at: 'battle', autoPassNoPlay: true, seats: [{ lab: ['BU_PI2', 'BU_BB'] }, { hand: ['PW_PS'], cus: { B: 1, R: 1 } }] });
    const [pi, bb] = sc.ids[0]!.lab as [string, string];
    const d = drive(sc);
    d.do({ type: 'Stack', a: pi, b: bb });
    d.do({ type: 'DeclareAttackers', attacks: [{ uid: pi, target: 1 }] });
    d.expectPrompt('priority', 1);
    d.do({ type: 'PlayCard', uid: sc.ids[1]!.hand[0]!, target: pi });
    d.passUntil(['main']);
    expect(d.ofType('Unstacked').some((e) => e.reason === 'depleted')).toBe(true);
    const hit = d.last('UnblockedHit');
    expect(hit.units).toEqual([bb]);
    expect(hit.damage).toBe(2);
  });

  it('a depleted unit keeps its passive abilities (Hydra Bot stays +1 Cyber while equipped)', () => {
    const sc = sc4({ seats: [{ lab: [{ id: 'BU_HB', equip: 'EQ_CO', depleted: true }] }, {}] });
    const hb = sc.ids[0]!.lab[0]!;
    // printed 2 + Cyber Onslaught 1 + Hydra Bot's own +1 while equipped
    expect(viewFor(sc.state, 0).unitStats[hb]!.cyber).toBe(4);
  });
});

describe('v0.4.1 AI and depletion costs', () => {
  const aiCmd = (s: ReturnType<typeof scenario>['state']) => chooseCommand('normal', viewFor(s, 0), getLegalView(s, 0)!, rules, seedRng('ai'));
  it('does not deplete its only blocker for Fabricator Drone when enemy attackers are ready', () => {
    const sc = sc4({ at: 'creation', seats: [{ lab: ['BU_FD'], hand: ['EQ_SH'], cus: { P: 1 } }, { lab: ['BU_BB', 'BU_BB'] }] });
    expect(aiCmd(sc.state).type).not.toBe('Activate');
  });
  it('uses Fabricator Drone when it can spare the body', () => {
    const sc = sc4({ at: 'creation', seats: [{ lab: ['BU_FD', 'BU_BB', 'BU_BB'], hand: ['EQ_SH'], cus: { P: 1 } }, { lab: ['BU_PH'] }] });
    expect(aiCmd(sc.state)).toMatchObject({ type: 'Activate', ability: 'FabricatorDiscount' });
  });
});

describe('revealed cards stay face up for the players who saw them', () => {
  it('Nomis Analyzer: the controller keeps seeing the opponent hand; the opponent view is unchanged; moving the card forgets it', () => {
    const sc = sc4({ at: 'creation', seats: [{ hand: ['BU_NA'], cus: { G: 2, P: 1 } }, { hand: ['PW_OS', 'BU_PH'] }, { hand: ['BU_SD'] }] });
    const d = drive(sc);
    d.do({ type: 'PlayCard', uid: sc.ids[0]!.hand[0]! });
    const [os, ph] = sc.ids[1]!.hand as [string, string];
    const mine = viewFor(d.state, 0).players[1]!.revealedHand!.map((x) => x.uid).sort();
    expect(mine).toEqual([os, ph].sort());
    expect(viewFor(d.state, 2).players[1]!.revealedHand).toEqual([]); // a third player saw nothing
    // Once the card leaves the hand, the memory is cleared.
    d.state.cards[os]!.zone = 'discard';
    d.state.players[1]!.hand = [ph];
    d.state.players[1]!.discard.push(os);
    expect(viewFor(d.state, 0).players[1]!.revealedHand!.map((x) => x.uid)).toEqual([ph]);
  });
});
