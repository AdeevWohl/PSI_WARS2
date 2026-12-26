/**
 * Afflictions: Malware (eats Cyber), Leech (eats Psionic) and Fester (a wound that does not heal, see battle.ts).
 *
 * A unit catches Malware or Leech only if it has some of that strength. From then on it loses 1 at the start of each of
 * its owner's turns, down to 0 (a Cyborg: down to 1), for as long as it is in play. Ways out: Robots and Cyborgs Reboot (v04.ts), a Creature
 * that mutates sheds them (mods.ts, addMod), a Cannibal gains from them (v04.ts, cannibalize), and Repair Circuit.
 */
import type { Seat } from '@psi-wars/shared';
import { SICKNESS, SICKNESSES, type Sickness } from './mods';
import { card, emit, player } from './state';
import { edible } from './stats';
import { register } from './tasks';
import type { Ctx, GameState } from './types';

const food = (s: GameState, uid: string, kind: Sickness): number => edible(s, uid, SICKNESS[kind]);

export function canCatch(s: GameState, uid: string, kind: Sickness): boolean {
  const c = s.cards[uid];
  return !!c && c.zone === 'lab' && c.sick?.[kind] === undefined && food(s, uid, kind) > 0;
}

/** Give a unit Malware or Leech. `now`: it loses this much at once. */
export function afflict(ctx: Ctx, uid: string, kind: Sickness, source: string | null, now = 0): boolean {
  const s = ctx.s;
  if (!canCatch(s, uid, kind)) return false;
  const c = card(s, uid);
  c.sick = { ...c.sick, [kind]: Math.min(now, food(s, uid, kind)) };
  emit(ctx, { type: 'Afflicted', uid, cardId: c.cardId, seat: c.owner, affliction: kind, amount: c.sick[kind], source, sourceCardId: source ? s.cards[source]?.cardId ?? null : null });
  return true;
}

register('afflictions', (ctx) => {
  const s = ctx.s;
  const seat: Seat = s.turn.active;
  for (const uid of [...player(s, seat).lab, ...player(s, seat).trapped]) {
    const c = card(s, uid);
    for (const kind of SICKNESSES) {
      const lost = c.sick?.[kind];
      if (lost === undefined || lost >= food(s, uid, kind)) continue;
      c.sick![kind] = lost + 1;
      emit(ctx, { type: 'AfflictionBites', uid, cardId: c.cardId, seat, affliction: kind, stat: SICKNESS[kind], amount: 1, lost: lost + 1, left: food(s, uid, kind) - lost - 1 });
    }
  }
});
