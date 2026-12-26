import { ABILITIES, PROTOCOL_VERSION, type GameEvent, type Seat } from '@psi-wars/shared';
import { fadeOf, hatchOf } from './mods';
import { baseValue, eaten, isX, unitStrength, equipmentBonus } from './stats';
import { staticBonus } from './mods';
import type { BattleState, CardDef, CardInstance, GameConfig, GameResult, GameState, PromptKind, StackItem, TurnEffect } from './types';

export type CardInstanceView = Omit<CardInstance, never>;

export interface PlayerView {
  seat: Seat;
  name: string;
  labHP: number;
  eliminated: boolean;
  handCount: number;
  /** Full hand for the viewer only; null for everyone else. */
  hand: string[] | null;
  /** Cards in this hand that the viewer has seen revealed (they stay face up for the viewer). */
  revealedHand?: { uid: string; cardId: string }[];
  battleDeckCount: number;
  resourceDeckCount: number;
  discard: string[];
  lab: string[];
  cus: string[];
  trapped: string[];
}

export interface PromptView {
  seat: Seat;
  kind: PromptKind;
  label: string;
  /** Present only for the prompt's owner. */
  options?: (string | null)[];
  info?: Record<string, unknown>;
  allowed?: 'traps' | 'powers';
}

export interface GameView {
  protocol: number;
  viewer: Seat | null;
  config: Pick<GameConfig, 'startingHP' | 'diceVariant'>;
  turn: GameState['turn'];
  phase: GameState['phase'];
  step: GameState['step'];
  players: PlayerView[];
  /** Only cards the viewer may see. Hidden cards are never sent, not even their uids. */
  cards: Record<string, CardInstanceView>;
  battle: BattleState | null;
  stack: StackItem[];
  turnEffects: TurnEffect[];
  prompt: PromptView | null;
  result: GameResult | null;
  commandCount: number;
  defs: Record<string, CardDef>;
  /**
   * Current strengths of every unit in play, computed by the engine (base + Equipment +
   * modifiers + Commander auras while attacking). 'X' = an X value not yet rolled this turn.
   */
  unitStats: Record<string, UnitStats>;
}

export interface UnitStats {
  cyber: number | 'X';
  psionic: number | 'X';
  physical: number | 'X';
  attacking: boolean;
  /** Bonuses already waiting on an unrolled X (Equipment, auras, modifiers): shown as "X+1". */
  xBonus?: Partial<Record<'cyber' | 'psionic' | 'physical', number>>;
  /** The part of each strength that will not last: rolls, boosts, Stack bonuses. */
  temp?: Partial<Record<'cyber' | 'psionic' | 'physical', number>>;
  /** Damage taken this turn, already taken off `physical` and not counted in `temp`. */
  damage?: number;
  /** Hatch N: battles it must survive, and how many of them are left. */
  hatch?: { of: number; left: number };
  /** The part of `damage` that will not heal at end of turn. */
  wound?: number;
  /** Malware and Leech: how much each has eaten, already taken off the strength and not counted in `temp`. */
  sick?: Partial<Record<'malware' | 'leech', number>>;
  /** Fade: the names of the cards that can no longer block it. */
  fade?: string[];
}

export function unitStatsFor(s: GameState): Record<string, UnitStats> {
  const attacking = new Set((s.battle?.attacks ?? []).filter((a) => a.status === 'pending').flatMap((a) => a.units));
  const out: Record<string, UnitStats> = {};
  for (const p of s.players) {
    for (const uid of [...p.lab, ...p.trapped]) {
      const att = attacking.has(uid);
      const st = { attacking: att } as UnitStats;
      for (const ab of ABILITIES) {
        if (isX(s, uid, ab) && baseValue(s, uid, ab) === null) {
          st[ab] = 'X';
          const bonus = unitStrength(s, uid, ab, att); // the unrolled X counts as 0 here, so this is the bonus
          if (bonus) (st.xBonus ??= {})[ab] = bonus;
        } else {
          const now = unitStrength(s, uid, ab, att);
          const c = s.cards[uid]!;
          const own = c.stackPartner ? 0 : staticBonus(s, uid, ab); // "while Stacked" bonuses end with the Stack
          const lasting = Math.max(0, (baseValue(s, uid, ab) ?? 0) + equipmentBonus(s, uid, ab) + (c.permMods?.[ab] ?? 0) + own - eaten(s, uid, ab));
          st[ab] = now;
          const hurt = ab === 'physical' ? c.damage ?? 0 : 0;
          if (hurt) st.damage = hurt;
          if (hurt && c.wound) st.wound = c.wound;
          if (now + hurt !== lasting) (st.temp ??= {})[ab] = now + hurt - lasting;
        }
      }
      const egg = hatchOf(s, uid);
      if (egg) st.hatch = egg;
      const sick = s.cards[uid]!.sick;
      if (sick) st.sick = { ...(sick.malware !== undefined ? { malware: eaten(s, uid, 'cyber') } : {}), ...(sick.leech !== undefined ? { leech: eaten(s, uid, 'psionic') } : {}) };
      const fade = fadeOf(s.cards[uid]!);
      if (fade.length) st.fade = fade.map((id) => s.defs[id]!.name);
      out[uid] = st;
    }
  }
  return out;
}

const PUBLIC_ZONES = new Set(['lab', 'cus', 'trapped', 'discard', 'attached', 'stack']);

/**
 * Per-seat filtered view (build prompt §4.2): own hand in full, other hands as counts,
 * deck order never. `viewer` null = spectator (public information only).
 */
export function viewFor(s: GameState, viewer: Seat | null): GameView {
  const cards: Record<string, CardInstanceView> = {};
  for (const c of Object.values(s.cards)) {
    if (PUBLIC_ZONES.has(c.zone) || (c.zone === 'hand' && c.owner === viewer)) cards[c.uid] = structuredClone(c);
  }
  let prompt: PromptView | null = null;
  if (s.prompt) {
    const p = s.prompt;
    prompt = { seat: p.seat, kind: p.kind, label: p.label };
    if (p.allowed) prompt.allowed = p.allowed;
    if (p.seat === viewer) {
      if (p.options) prompt.options = [...p.options];
      if (p.info) prompt.info = structuredClone(p.info);
      // Choices drawn from hidden zones (search, tutor) become visible to the chooser only.
      for (const o of p.options ?? []) {
        const c = o ? s.cards[o] : undefined;
        if (c) cards[c.uid] = structuredClone(c);
      }
    } else if (p.kind === 'priority' && p.info) {
      prompt.info = { point: p.info.point, stack: p.info.stack };
    }
  }
  return {
    protocol: PROTOCOL_VERSION,
    viewer,
    config: { startingHP: s.config.startingHP, diceVariant: s.config.diceVariant },
    turn: { ...s.turn },
    phase: s.phase,
    step: s.step,
    players: s.players.map((p) => ({
      seat: p.seat,
      name: p.name,
      labHP: p.labHP,
      eliminated: p.eliminated,
      handCount: p.hand.length,
      hand: p.seat === viewer ? [...p.hand] : null,
      revealedHand: p.seat === viewer ? [] : p.hand.filter((u) => viewer !== null && s.cards[u]!.revealedTo?.includes(viewer)).map((u) => ({ uid: u, cardId: s.cards[u]!.cardId })),
      battleDeckCount: p.battleDeck.length,
      resourceDeckCount: p.resourceDeck.length,
      discard: [...p.discard],
      lab: [...p.lab],
      cus: [...p.cus],
      trapped: [...p.trapped],
    })),
    cards,
    battle: s.battle ? structuredClone(s.battle) : null,
    stack: s.stack.map((x) => ({ ...x })),
    turnEffects: structuredClone(s.turnEffects),
    prompt,
    result: s.result ? structuredClone(s.result) : null,
    commandCount: s.commandCount,
    defs: s.defs,
    unitStats: unitStatsFor(s),
  };
}

/** Filter an event stream for one seat: private events are replaced by their redacted form. */
export function filterEvents(events: GameEvent[], viewer: Seat | null): GameEvent[] {
  const out: GameEvent[] = [];
  for (const ev of events) {
    let e: GameEvent | undefined = ev;
    if (ev.to && (viewer === null || !ev.to.includes(viewer))) e = ev.redacted;
    if (!e) continue;
    const { to: _to, redacted: _r, ...rest } = e;
    out.push(rest as GameEvent);
  }
  return out;
}
