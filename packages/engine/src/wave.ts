/** What attacking together adds (Trangarey Scythe, Hive Regent), worked out before the attack is declared. */
import type { Seat } from '@psi-wars/shared';
import type { EffectSpec } from './types';
import type { GameView } from './view';

/** Trangarey Scythe: Physical gained in an attack by this many units. Fixed once the attack is declared. */
export function packBonus(e: Pick<EffectSpec, 'params'> | undefined | null, attackers: number): number {
  return e ? Math.max(0, Math.floor((attackers - 1) / Math.max(1, Number(e.params.others ?? 1)))) : 0;
}

/** Physical each of these units would gain if exactly they attacked. Units that gain nothing are left out. */
export function waveBonuses(v: Pick<GameView, 'cards' | 'defs' | 'players'>, seat: Seat, attackers: string[]): Record<string, number> {
  const def = (u: string) => v.defs[v.cards[u]!.cardId]!;
  const able = (u: string) => !v.cards[u]!.restrictions?.some((r) => r.kinds.includes('passive'));
  const effect = (u: string, id: string) => (able(u) ? def(u).effects.find((e) => e.effect === id) : undefined);
  const creatures = attackers.filter((u) => def(u).unitType === 'Creature');
  const regents = v.players[seat]!.lab.filter((u) => {
    const e = effect(u, 'SwarmBoost');
    return e && creatures.length >= Number(e.params.min ?? 3);
  }).length;
  const out: Record<string, number> = {};
  for (const u of attackers) {
    const n = packBonus(effect(u, 'WidthBonus'), attackers.length) + (def(u).unitType === 'Creature' ? regents : 0);
    if (n) out[u] = n;
  }
  return out;
}
