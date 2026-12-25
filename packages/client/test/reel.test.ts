/** Playback never shows what has not happened yet, and always ends on the engine's own state. */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GameEvent } from '@psi-wars/shared';
import { applyCommand, buildDefs, chooseCommand, createGame, filterEvents, getLegalView, seedRng, viewFor, type GameView, type RulesData } from '@psi-wars/engine';
import { Reel } from '../src/anim/reel';

const ROOT = resolve(__dirname, '..', '..', '..');
const read = (p: string) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const defs = buildDefs(read('data/cards.json'));
const rules: RulesData = read('data/rules.json');
const cfg = read('data/tutorial.json');
const deck = (id: string) => ({ id, ...read(`data/decks/${id}.json`) });
type Ev = GameEvent & Record<string, any>;

/** Play a whole game between computers, handing over every batch as player 0 sees it. */
function play(seed: string, players: number, each: (prev: GameView, next: GameView, events: Ev[]) => void): void {
  const decks = [deck(cfg.playerDeck), deck(cfg.aiDeck)];
  let { state } = createGame({ defs, rules, seed, autoPassNoPlay: true, maxTurns: 80, players: Array.from({ length: players }, (_, i) => ({ name: `P${i}`, deck: decks[i % 2]! })) });
  const rng = seedRng(seed);
  for (let n = 0; !state.result && n < 4000; n++) {
    const seat = state.prompt!.seat;
    const r = applyCommand(state, seat, chooseCommand('normal', viewFor(state, seat), getLegalView(state, seat)!, rules, rng));
    if (!r.ok) throw new Error(r.error);
    each(viewFor(state, 0), viewFor(r.state, 0), filterEvents(r.events, 0) as Ev[]);
    state = r.state;
  }
}

describe('battle playback', () => {
  for (const [players, games] of [[2, 12], [3, 3], [4, 3]] as const) {
    it(`keeps results back until they happen (${games} games, ${players} players)`, () => {
      let deaths = 0;
      let entered = 0;
      let blocks = 0;
      let casts = 0;
      let changes = 0;
      for (let g = 0; g < games; g++) play(`reel-${players}-${g}`, players, (prev, final, events) => {
        const reel = new Reel(prev, final, events);
        expect(reel.at(events.length)).toBe(final);
        const ended = events.findIndex((e) => e.type === 'BattleEnded');
        // Before anything has happened the table is the one the player was looking at
        const first = reel.at(-1);
        for (const p of first.players) {
          const was = prev.players[p.seat]!;
          const label = `seat ${p.seat} before ${events.map((e) => e.type).join(',')}`;
          expect([...p.cus].sort(), label).toEqual([...was.cus].sort());
          expect([p.battleDeckCount, p.resourceDeckCount], label).toEqual([was.battleDeckCount, was.resourceDeckCount]);
          expect([...p.discard].sort().filter((u) => !was.discard.includes(u)), label).toEqual(p.seat ? [] : [...p.discard].filter((u) => !was.discard.includes(u) && was.hand!.includes(u)));
          for (const u of was.cus) expect(first.cards[u]!.depleted, label).toBe(prev.cards[u]!.depleted);
          if (p.seat) {
            expect(p.handCount, label).toBe(was.handCount);
            expect([...p.lab].sort(), label).toEqual([...was.lab].sort());
          } else expect(p.hand!.filter((u) => !was.hand!.includes(u)), label).toEqual([]);
          for (const u of was.lab) if (prev.unitStats[u] && p.lab.includes(u)) expect(first.unitStats[u], label).toEqual(prev.unitStats[u]);
        }
        for (let i = -1; i < events.length; i++) {
          const v = reel.at(i);
          for (const p of v.players) {
            for (const u of p.lab) {
              expect(v.cards[u], `${u} in play has a card`).toBeDefined();
              expect(p.discard.includes(u), `${u} in two places`).toBe(false);
            }
          }
          for (const s of v.stack) expect(v.cards[s.uid]).toBeDefined();
        }
        events.forEach((e, i) => {
          if (e.type === 'UnitDestroyed' && prev.players[e.seat as number]!.lab.includes(e.uid)) {
            deaths++;
            const before = reel.at(i - 1).players[e.seat as number]!;
            expect(before.lab).toContain(e.uid);
            expect(before.discard).not.toContain(e.uid);
            expect(reel.at(i).players[e.seat as number]!.lab).not.toContain(e.uid);
          }
          if (e.type === 'CUEntered') {
            entered++;
            const [was, now] = [reel.at(i - 1).players[e.seat as number]!, reel.at(i).players[e.seat as number]!];
            expect(was.cus).not.toContain(e.uid);
            expect(now.cus).toContain(e.uid);
            expect(now.resourceDeckCount).toBe(was.resourceDeckCount - 1);
          }
          if (e.type === 'CardDrawn') {
            const [was, now] = [reel.at(i - 1).players[e.seat as number]!, reel.at(i).players[e.seat as number]!];
            expect(now.handCount).toBe(was.handCount + 1);
          }
          if (e.type === 'StackResolving') {
            // What a Power does to a unit is not given away while it is still on its way
            const v = reel.at(i);
            for (const u of prev.players.flatMap((p) => p.lab)) {
              if (!v.players.some((p) => p.lab.includes(u))) continue;
              casts++;
              expect(v.cards[u]!.depleted).toBe(prev.cards[u]!.depleted);
              expect(v.cards[u]!.restrictions ?? []).toEqual(prev.cards[u]!.restrictions ?? []);
              expect(v.unitStats[u]).toEqual(prev.unitStats[u]);
            }
          }
          if (e.type === 'BlockersAssigned' && e.blocks.length) {
            // Blockers stand on the battlefield from the moment they are declared
            blocks++;
            const shown = reel.at(i).battle!.attacks.flatMap((a) => a.blockers);
            for (const b of e.blocks) for (const u of b.units) expect(shown).toContain(u);
          }
          if (e.type === 'BattleResolved' && (ended < 0 || i < ended)) expect(reel.at(i).battle).not.toBeNull();
          if (e.type === 'StatModified' && i > 0) {
            // A changed strength shows the moment it changes, and says whether it lasts
            const was = reel.at(i - 1).unitStats[e.uid]?.[e.stat as 'physical'];
            const now = reel.at(i).unitStats[e.uid];
            if (typeof was === 'number' && now && prev.unitStats[e.uid]) {
              changes++;
              expect(now[e.stat as 'physical']).toBe(Math.max(0, was + Number(e.amount)));
            }
          }
        });
      });
      expect(deaths).toBeGreaterThan(5);
      expect(entered).toBeGreaterThan(5);
      expect(blocks).toBeGreaterThan(5);
      expect(casts).toBeGreaterThan(5);
      expect(changes).toBeGreaterThan(5);
    });
  }
});
