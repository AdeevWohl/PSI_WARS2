import type { Command, GameEvent, Plan, Seat } from '@psi-wars/shared';
import type { GameView, LegalView } from '@psi-wars/engine';

export type SeatKind = 'local' | 'remote' | 'ai';

export interface SeatInfo {
  seat: Seat;
  name: string;
  kind: SeatKind;
  aiLevel?: 'easy' | 'normal' | 'hard';
}

export interface Update {
  /** Events since the last update, unfiltered for local sources (filter per viewer before display). */
  events: GameEvent[];
}

/**
 * What the UI talks to. Implemented by LocalGame (hot-seat / vs AI: engine in the browser)
 * and later by RemoteGame (server-authoritative over WebSocket). The UI only ever sees
 * filtered views and legal-action lists — never the raw state.
 */
export interface GameSource {
  readonly seats: SeatInfo[];
  view(viewer: Seat | null): GameView;
  legal(seat: Seat): LegalView | null;
  send(seat: Seat, cmd: Command): Promise<{ ok: true } | { ok: false; error: string }>;
  onUpdate(cb: (u: Update) => void): () => void;
  /** Events filtered for a viewer (redacts private information). */
  eventsFor(events: GameEvent[], viewer: Seat | null): GameEvent[];
  /** Online: this screen now shows the question at command count `n` (its countdown starts here). */
  shown?(n: number): void;
  /** Online: ask for more time to respond. */
  hold?(n: number): void;
  /** Online: what I am picking, and what the others are. */
  sharePlan?(plan: Plan): void;
  onPlan?(cb: (seat: Seat, plan: Plan) => void): () => void;
  /** Server-enforced countdown (online games), in local clock ms. */
  deadline?(): { seat: Seat; kind: string; at: number } | null;
  /** Full replayable log (seed + commands + card data), for export. Online: only after the game ends. */
  exportLog?(): unknown | Promise<unknown>;
  dispose(): void;
}
