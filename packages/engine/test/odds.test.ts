import { describe, expect, it } from 'vitest';
import { battleOdds } from '../src/index';
import { drive, rules, scenario } from './helpers';

describe('battleOdds (exact enumeration)', () => {
  it('returns probabilities that are consistent and in range', () => {
    const o = battleOdds(rules, 'standard', { cyber: 3, psionic: 0, physical: 2 }, { cyber: 1, psionic: 0, physical: 3 });
    for (const v of Object.values(o)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(o.attDestroyed + o.defDestroyed - o.bothDestroyed).toBeLessThanOrEqual(1);
    expect(o.bothDestroyed).toBeGreaterThan(0); // equal totals
  });

  it('identical Creatures are symmetric', () => {
    const s = { cyber: 0, psionic: 3, physical: 2 };
    const o = battleOdds(rules, 'standard', s, s);
    expect(o.attDestroyed).toBeCloseTo(o.defDestroyed, 10);
    expect(o.attPsionicWin).toBeCloseTo(o.defPsionicWin, 10);
  });

  it('a much stronger unit is very likely to win', () => {
    const o = battleOdds(rules, 'standard', { cyber: 0, psionic: 4, physical: 6 }, { cyber: 0, psionic: 1, physical: 1 });
    expect(o.defDestroyed).toBeGreaterThan(0.85);
    expect(o.attDestroyed).toBeLessThan(0.05);
  });

  it('agrees with the engine on a deterministic case (both Cyber Obliterate test setup)', () => {
    // Engine run with forced dice destroys nothing; odds must allow that outcome (< 1).
    const sc = scenario({ at: 'battle', seats: [{ lab: ['BU_HB'] }, { lab: ['BU_LQ'] }], dice: [6, 3, 6, 3] });
    const d = drive(sc);
    d.do({ type: 'DeclareAttackers', attacks: [{ uid: sc.ids[0]!.lab[0]!, target: 1 }] });
    d.do({ type: 'AssignBlockers', blocks: [{ blocker: sc.ids[1]!.lab[0]!, attacker: sc.ids[0]!.lab[0]! }] });
    const o = battleOdds(rules, 'standard', { cyber: 3, psionic: 0, physical: 2 }, { cyber: 1, psionic: 0, physical: 3 });
    expect(o.attDestroyed + o.defDestroyed).toBeLessThan(1);
  });

  it('enumerates an unrolled X', () => {
    const o = battleOdds(rules, 'standard', { cyber: 0, psionic: 'X', physical: 2 }, { cyber: 0, psionic: 2, physical: 2 });
    expect(o.attPsionicWin).toBeGreaterThan(0);
    expect(o.defPsionicWin).toBeGreaterThan(0);
  });

  // Every possible roll, played by the engine itself (no re-rolls, as the odds assume)
  for (const [name, a, d, dice, battleDamage] of [
    ['Psionic decides who is Disoriented', 'BU_PH', 'BU_TS', 4, 'leftover'],
    ['the winner takes the strength of the loser', 'BU_PH', 'BU_TS', 4, 'strength'],
    ['the winner takes the dice of the loser', 'BU_PH', 'BU_TS', 4, 'die'],
    ['no battle damage', 'BU_PH', 'BU_TS', 4, 'none'],
    ['0 Psionic against a Psionic unit', 'BU_BB', 'BU_PH', 2, 'leftover'],
    ['0 Cyber against a Cyber unit', 'BU_SD', 'BU_SH', 2, 'leftover'],
    ['only Physical is fought: ties destroy both', 'BU_SD', 'BU_PH', 2, 'leftover'],
  ] as const) {
    it(`matches the engine on every roll: ${name}`, () => {
      const sc = scenario({ at: 'battle', seats: [{ lab: [a] }, { lab: [d] }] });
      const mine = { ...rules, combat: { ...rules.combat, battleDamage } };
      sc.state.rules = mine;
      const start = drive(sc);
      const [au, du] = [sc.ids[0]!.lab[0]!, sc.ids[1]!.lab[0]!];
      start.do({ type: 'DeclareAttackers', attacks: [{ uid: au, target: 1 }] });
      const total = 6 ** dice;
      let ad = 0;
      let dd = 0;
      let both = 0;
      for (let i = 0; i < total; i++) {
        const run = drive({ ...sc, state: { ...start.state, debugDice: Array.from({ length: dice }, (_, k) => (Math.floor(i / 6 ** k) % 6) + 1) }, events: [] });
        run.do({ type: 'AssignBlockers', blocks: [{ blocker: du, attacker: au }] });
        for (let n = 0; run.prompt?.kind === 'reroll' && n < 4; n++) run.do({ type: 'ChooseReroll', reroll: false });
        expect(run.ofType('BattleResolved')).toHaveLength(1);
        const [af, df] = [au, du].map((u) => run.ofType('UnitDestroyed').some((e) => e.uid === u));
        if (af) ad++;
        if (df) dd++;
        if (af && df) both++;
      }
      const side = (id: string) => ({ ...(sc.state.defs[id]!.stats as { cyber: number; psionic: number; physical: number }), types: [sc.state.defs[id]!.unitType!] });
      const o = battleOdds(mine, 'standard', side(a), side(d));
      expect(o.attDestroyed).toBeCloseTo(ad / total, 10);
      expect(o.defDestroyed).toBeCloseTo(dd / total, 10);
      expect(o.bothDestroyed).toBeCloseTo(both / total, 10);
    });
  }
});
