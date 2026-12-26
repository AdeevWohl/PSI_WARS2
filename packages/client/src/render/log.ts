/** Turns engine events into battle-log lines. Only ever fed per-seat filtered events. */
import type { GameEvent, Seat } from '@psi-wars/shared';
import type { CardDef, GameView } from '@psi-wars/engine';
import { AFFLICTION, type Affliction } from './card';

export type Verbosity = 'brief' | 'normal' | 'full';

/** Remembers uid -> cardId for public cards so later events can name them. */
export class Namer {
  private ids = new Map<string, string>();
  constructor(private defs: () => Record<string, CardDef>) {}
  learn(view: GameView): void {
    for (const c of Object.values(view.cards)) this.ids.set(c.uid, c.cardId);
  }
  learnEvent(e: GameEvent): void {
    if (typeof e.uid === 'string' && typeof e.cardId === 'string') this.ids.set(e.uid, e.cardId);
    if (Array.isArray(e.cards)) for (const c of e.cards as { uid: string; cardId: string }[]) this.ids.set(c.uid, c.cardId);
  }
  name(uid: unknown): string {
    if (typeof uid !== 'string') return 'a card';
    const id = this.ids.get(uid);
    return (id && this.defs()[id]?.name) || 'a card';
  }
  cardName(cardId: unknown): string {
    return (typeof cardId === 'string' && this.defs()[cardId]?.name) || 'a card';
  }
}

const PHASE: Record<string, string> = { replenish: 'Replenish', draw: 'Draw', creation: 'Creation', battle: 'Battle', cleanup: 'Cleanup' };

export interface LogLine {
  text: string;
  kind?: 'turn' | 'big';
}

export function eventLine(e: GameEvent, names: (s: unknown) => string, n: Namer, viewer: Seat | null, verbosity: Verbosity): LogLine | null {
  const who = (s: unknown) => (s === viewer ? 'You' : names(s));
  const lab = (s: unknown) => (s === viewer ? 'your Lab' : `${names(s)}'s Lab`);
  const full = verbosity === 'full';
  const brief = verbosity === 'brief';
  switch (e.type) {
    case 'GameStarted':
      return { text: 'Game started.', kind: 'big' };
    case 'FirstPlayerRoll':
      return brief ? null : { text: `First-player roll: ${(e.rolls as any[]).map((r) => `${names(r.seat)} ${r.value}`).join(', ')}` };
    case 'FirstPlayerChosen': {
      const extra = Number(e.extraCards ?? 0);
      const evened = [e.noAttack ? 'nobody can attack on the first turn' : '', extra ? `everyone else starts with ${extra} extra card${extra === 1 ? '' : 's'}` : ''].filter(Boolean).join(', and ');
      return { text: `${who(e.seat)} go${e.seat === viewer ? '' : 'es'} first.${evened ? ` To make up for it, ${evened}.` : ''}`, kind: 'big' };
    }
    case 'TurnStarted':
      return { text: `Turn ${e.turn} — ${names(e.seat)}`, kind: 'turn' };
    case 'PhaseChanged':
      return full ? { text: `${PHASE[e.phase as string] ?? e.phase} phase` } : null;
    case 'CardDrawn':
      if (e.deck === 'resource') return { text: `${who(e.seat)} drew ${n.cardName(e.cardId)}.` };
      if (brief) return null;
      return { text: e.cardId ? `${who(e.seat)} drew ${n.cardName(e.cardId)}.` : `${who(e.seat)} drew a card.` };
    case 'DrawSkipped':
      return brief ? null : { text: `${who(e.seat)} skip${e.seat === viewer ? '' : 's'} the first Battle-Deck draw.` };
    case 'CUEntered':
      return brief ? null : { text: `${n.cardName(e.cardId)} entered ${e.seat === viewer ? 'your' : names(e.seat) + "'s"} Lab${e.via === 'oracle' ? ' (Creation Oracle)' : ''}.` };
    case 'CardPlayed':
      return { text: `${who(e.seat)} played ${n.cardName(e.cardId)}${e.target ? ` on ${String(e.target).startsWith('lab:') ? lab(Number(String(e.target).slice(4))) : n.name(e.target)}` : ''}.`, kind: 'big' };
    case 'CUDestroyed':
      return brief ? null : { text: `${who(e.seat)} destroyed ${(e.uids as string[]).length} Creation Unit(s) to pay.` };
    case 'EquipmentMoved':
      return { text: `${who(e.seat)} moved ${n.cardName(e.cardId)} to ${n.name(e.toUnit)}.` };
    case 'EquipmentAttached':
      // Played from hand, the "played" line says it already
      return e.via === 'forge' ? { text: `${n.name(e.source as string)} forges a ${n.name(e.uid as string)} for ${n.name(e.unit as string)}.` } : null;
    case 'EquipmentDiscarded':
      return { text: `${n.cardName(e.cardId)} was discarded${e.reason === 'unitLeftPlay' ? ' with its unit' : ''}.` };
    case 'Stacked':
      return { text: `${who(e.seat)} stacked ${n.name((e.uids as string[])[0])} and ${n.name((e.uids as string[])[1])}.` };
    case 'AttackersDeclared': {
      const a = e.attacks as { id: string; units: string[]; target: number }[];
      if (!a.length) return { text: `${who(e.seat)} declare${e.seat === viewer ? '' : 's'} no attack.` };
      return { text: `${who(e.seat)} attack${e.seat === viewer ? '' : 's'}: ${a.map((x) => `${x.units.map((u) => n.name(u)).join(' + ')} → ${names(x.target)}`).join('; ')}.`, kind: 'big' };
    }
    case 'BlockersAssigned': {
      const b = e.blocks as { blocker: string; attacker: string }[];
      if (!b.length) return { text: `${who(e.seat)} ${e.seat === viewer ? "don't" : "doesn't"} block.` };
      return { text: `${who(e.seat)} block${e.seat === viewer ? '' : 's'}: ${b.map((x) => `${n.name(x.blocker)} blocks ${n.name(x.attacker)}`).join('; ')}.` };
    }
    case 'UnitTrapped':
      return { text: `${n.cardName(e.cardId)} was trapped!`, kind: 'big' };
    case 'TrapFizzled':
      return { text: `A Power fizzled: its target was no longer legal.` };
    case 'UnitsDisabled':
      return { text: `${(e.uids as string[]).length} unit(s) cannot attack or defend this turn.` };
    case 'RemovedFromBattle':
      return { text: `${n.name(e.uid)} was removed from the battle.` };
    case 'AbilityRoll':
      return { text: `${n.cardName(e.cardId)} rolled ${e.side === 6 ? 'Obliterate' : e.side}.` };
    case 'CardMilled':
      return { text: `${n.cardName(e.cardId)} was destroyed from the top of ${names(e.seat)}'s Resource Deck.` };
    case 'XRolled':
      return { text: `${n.cardName(e.cardId)}: X = ${e.value}.` };
    case 'RollModified':
      return { text: `${n.cardName(e.cardId)} rolled ${e.value}: ${Number(e.delta) > 0 ? '+' : ''}${e.delta} Physical.` };
    case 'Obliterated':
      return { text: `${String(e.die).toUpperCase()} OBLITERATE — ${e.by === 'both' ? 'both dice destroyed' : e.by === 'att' ? "defender's die destroyed" : "attacker's die destroyed"}.`, kind: 'big' };
    case 'Disoriented':
      return { text: `${(e.uids as string[]).map((u) => n.name(u)).join(' + ')} ${((e.uids as string[]).length > 1) ? 'are' : 'is'} Disoriented${e.auto ? ` (no ${e.ability === 'psionic' ? 'Psionic' : 'Cyber'} to fight with)` : e.ability === 'psionic' ? ' (lost the Psionic battle)' : e.ability === 'cyber' ? ' (lost the Cyber battle)' : ''}.` };
    case 'PsionicWin':
      return full ? { text: `Psionic win for the ${e.side === 'att' ? 'attacker' : 'defender'}.` } : null;
    case 'Rerolled':
      return { text: `${who(e.seat)} re-rolled the Physical die: ${e.physical}.` };
    case 'BattleResolved': {
      const a = e.att as any;
      const d = e.def as any;
      return { text: `Battle: ${a.units.map((u: string) => n.name(u)).join(' + ')} ${a.physical.total} vs ${d.units.map((u: string) => n.name(u)).join(' + ')} ${d.physical.total}${a.physical.total === d.physical.total ? ', a tie' : ''}.` };
    }
    case 'UnitDestroyed':
      if (e.cause === 'separated') return { text: `${n.cardName(e.cardId)} had 0 Physical left, and falls without its Stack.`, kind: 'big' };
      return { text: `${n.cardName(e.cardId)} was destroyed.`, kind: 'big' };
    case 'UnblockedHit':
      return null;
    case 'LabDamaged':
      return { text: `${e.seat === viewer ? 'Your' : names(e.seat) + "'s"} Lab takes ${e.amount} damage (${e.hp} HP left).`, kind: 'big' };
    case 'CardsRevealed':
      return { text: `${who(e.seat)} reveal${e.seat === viewer ? '' : 's'} ${(e.cards as { cardId: string }[]).map((c) => n.cardName(c.cardId)).join(', ') || 'an empty hand'}${e.wholeHand ? ' (whole hand)' : ''}.`, kind: 'big' };
    case 'CardReturnedToHand':
      return { text: `${who(e.seat)} returned ${n.cardName(e.cardId)} to hand.` };
    case 'CardSearched':
      return { text: e.cardId ? `${who(e.seat)} searched for ${n.cardName(e.cardId)}.` : `${who(e.seat)} searched their deck.` };
    case 'CardTutored':
      return { text: e.cardId ? `${who(e.seat)} put ${n.cardName(e.cardId)} on top of the deck.` : `${who(e.seat)} put a card on top of their deck.` };
    case 'DeckShuffled':
      return full ? { text: `${who(e.seat)} shuffled.` } : null;
    case 'EscapeAttempt':
      return { text: `${n.cardName(e.cardId)} tries to escape: ${e.physical} + ${e.value} ${e.freed ? `> ${e.threshold} — freed!` : `≤ ${e.threshold} — still trapped.`}` };
    case 'UnitFreed':
      return e.reason === 'trapperEliminated' ? { text: `${n.cardName(e.cardId)} is freed.` } : null;
    case 'OracleKept':
      return brief ? null : { text: `${who(e.seat)} kept the Creation Oracle.` };
    case 'PlayerEliminated':
      return { text: `${names(e.seat)} is out (${e.reason === 'labDestroyed' ? 'Lab destroyed' : e.reason === 'noBattleUnits' ? 'no Battle Units left' : String(e.reason)}).`, kind: 'big' };
    case 'GameOver':
      return { text: (e.draw ? 'The game is a draw.' : `${(e.winners as number[]).map(names).join(', ')} win${(e.winners as number[]).length === 1 && e.winners !== viewer ? 's' : ''}!`), kind: 'big' };
    case 'UnitDamaged':
      if (e.cause === 'combat') return { text: `${n.cardName(e.cardId)} takes ${e.amount} damage in the fight: ${e.physicalAfter} Physical left${e.festers ? '. The wound festers and will not heal' : ' this turn'}.`, kind: 'big' };
      return { text: e.lethal ? `${n.cardName(e.cardId)} takes ${e.amount} damage — destroyed.` : `${n.cardName(e.cardId)} takes ${e.amount} damage — ${e.physicalAfter} Physical left this turn.`, kind: 'big' };
    case 'SweepDamage':
      return { text: `${n.name(e.source)} hits ${(e.uids as string[]).length} unit${(e.uids as string[]).length === 1 ? '' : 's'} for ${e.amount} damage.` };
    case 'CardDiscarded':
      return { text: `${who(e.seat)} discard${e.seat === viewer ? '' : 's'} ${n.cardName(e.cardId)}.`, kind: 'big' };
    case 'UnitRevived': {
      const m = (e.mods ?? {}) as { cyber?: number; psionic?: number; physical?: number }; // none: it returns as printed
      const parts = (['physical', 'cyber', 'psionic'] as const).filter((k) => m[k]).map((k) => `${m[k]! > 0 ? '+' : ''}${m[k]} ${k[0]!.toUpperCase()}${k.slice(1)}`);
      return { text: `${who(e.seat)} brought ${n.cardName(e.cardId)} back into play${parts.length ? ` (${parts.join(', ')})` : ''}.`, kind: 'big' };
    }
    case 'ResourceFortified':
      return { text: `${who(e.seat)} fortified a Creation Unit.` };
    case 'CUFortified':
      return { text: `${e.seat === viewer ? 'Your' : `${names(e.seat)}'s`} fortified Creation Unit is saved: only spent for the turn, not destroyed.`, kind: 'big' };
    case 'DeckEmpty':
      return full ? { text: `${who(e.seat)} could not draw: deck empty.` } : null;
    // ---- v0.4 ----
    case 'StatModified':
      if (e.kind === 'mutation' || e.kind === 'feast') {
        const name = n.name(e.uid as string);
        const cause = String(e.label ?? '').split(':')[0]!; // another card made it grow: say which
        const word = String(e.label ?? '').split(': ').pop()!;
        const did = e.kind === 'feast' ? 'feasts' : ({ Defy: 'defies', Harden: 'hardens', Hatch: 'hatches', Inherit: 'inherits' } as Record<string, string>)[word] ?? 'mutates';
        return { text: `${name} ${did}: ${Number(e.amount) > 0 ? '+' : ''}${e.amount} permanent ${String(e.stat).replace(/^./, (c) => c.toUpperCase())}${cause && cause !== name ? ` (${cause})` : ''}.` };
      }
      return { text: `${n.name(e.uid as string)}: ${Number(e.amount) > 0 ? '+' : ''}${e.amount} ${e.stat}${e.kind === 'reanimated' ? ' (Reanimated, permanent)' : e.kind === 'permanent' ? ' (permanent)' : e.kind === 'stack' ? ' (until the Stack separates)' : ' (this turn)'} — ${e.label}.` };
    case 'HatchCracked':
      return e.left ? { text: `${n.name(e.uid as string)}'s shell cracks: ${e.left} more blocked ${e.left === 1 ? 'battle' : 'battles'} to survive.` } : null; // the strength it gains says it hatched
    case 'Faded':
      return { text: `${n.name(e.uid as string)} fades: ${(e.from as string[]).map((id) => n.cardName(id)).join(' and ')} can never block it again.` };
    case 'LockOn':
      return { text: `${n.name(e.uid as string)} uses Lock-On: ${n.name(e.target as string)}'s ${e.die === 'physical' ? 'Physical die is fixed on face 1 (+1)' : `ability roll is set to face ${e.side}`}.` };
    case 'Calibrated':
      return { text: `${n.name(e.uid as string)}: ${e.side === 'att' ? 'attacker' : 'defender'} Calibrates the ${e.die} die (fixed +2).` };
    case 'ProtocolSet':
      return { text: `${n.name(e.uid as string)} Protocol: ${e.mode} — ${e.text}` };
    case 'Cannibalized':
      return { text: `${n.name(e.uid as string)} is Cannibalized (permanent Physical ${e.permanentPhysical}).` };
    case 'FeedingTriggered':
      return { text: `Carrion Foundress feeds: may create a Creature with total cost ≤ ${e.limit}.` };
    case 'Countered':
      return { text: `${n.name(e.uid as string)} is cancelled by ${n.name(e.by as string)}.` };
    case 'DamagePrevented':
      return { text: `${e.amount} damage to ${n.name(e.uid as string)} is prevented.` };
    case 'Afflicted': {
      const by = e.source && e.source !== e.uid ? `${n.name(e.source as string)} gives ${n.name(e.uid as string)}` : `${n.name(e.uid as string)} catches`;
      return { text: `${by} ${AFFLICTION[e.affliction as 'leech'].name}: −1 ${e.affliction === 'malware' ? 'Cyber' : 'Psionic'} ${e.amount ? 'now, and again ' : ''}at the start of each of its owner’s turns.`, kind: 'big' };
    }
    case 'AfflictionBites':
      return { text: `${AFFLICTION[e.affliction as 'leech'].name} eats 1 ${e.stat === 'cyber' ? 'Cyber' : 'Psionic'} of ${n.name(e.uid as string)}.` };
    case 'Cured': {
      const gone = (e.afflictions as Affliction[]).map((k) => AFFLICTION[k].name).join(' and ');
      const back = Object.entries(e.back as Record<string, number>).filter(([, v]) => v).map(([k, v]) => `+${v} ${k.replace(/^./, (c) => c.toUpperCase())}`).join(', ');
      return { text: `${n.name(e.uid as string)} ${e.reason === 'reboot' ? 'reboots' : e.reason === 'purged' ? 'is purged' : 'is repaired'}: ${gone} gone${back ? `, ${back} back` : ''}.`, kind: 'big' };
    }
    case 'DamageHealed':
      return { text: `${n.name(e.uid as string)} is repaired: ${e.amount} damage gone.` };
    case 'AbilityActivated':
      return e.ability === 'Reboot' ? null : { text: `${n.name(e.uid as string)} activates its ability.` };
    case 'ObliterateIgnored':
      return { text: `Vegian Cyber Shield ignores the Obliterate on ${n.name(e.uid as string)}'s Cyber die.` };
    case 'UnitLinked':
      return { text: `${n.name(e.uid as string)} links to ${n.name(e.linkTo as string)}.` };
    case 'HandLooked':
      return { text: Array.isArray(e.cards) ? `You see their hand: ${(e.cards as { cardId: string }[]).map((c) => names(c.cardId)).join(', ') || 'empty'}.` : 'Their hand was looked at.' };
    case 'UnitJammed':
      return { text: `${n.name(e.uid as string)} is Signal-Jammed this turn.` };
    default:
      return null;
  }
}
