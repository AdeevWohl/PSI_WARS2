/**
 * Fast balance arena: every pairing of the chosen decks, spread over all processor cores.
 *
 *   npx esbuild tools/sim/arena.ts --bundle --platform=node --format=esm --outfile=<tmp>/arena.mjs
 *   node <tmp>/arena.mjs --games 200 [--ai normal|hard] [--decks a,b,c] [--focus deck] [--data path] [--first '{"noAttack":true}'] [--hp 20] [--damage leftover|die|none] [--seed s] [--json out.json]
 *
 * --focus plays only the pairings of one deck, for testing a change to its cards.
 *
 * Seats alternate, so going first is shared evenly. Seeds are fixed, so a run can be repeated exactly.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { applyCommand, buildDefs, chooseCommand, createGame, getLegalView, seedRng, viewFor, type AiLevel, type GameEvent, type RulesData } from '../../packages/engine/src/index';
import type { Seat } from '../../packages/shared/src/index';

const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
type Row = Record<string, number>;
interface Out { games: { a: number; b: number; win: number | null; first: number; turns: number; reason: string; hp: number }[]; cards: Record<string, Row>; mech: Record<string, Row>; errors: string[] }
interface Job { a: number; b: number; seed: string }

function play(jobs: Job[], names: string[], data: string, ai: AiLevel, first: string, hp: number, damage: string): Out {
  const defs = buildDefs(read(data));
  const rules = read('data/rules.json') as RulesData;
  if (damage) rules.combat = { ...rules.combat, battleDamage: damage as 'leftover' };
  // --first: try other rules for going first (setup.firstTurn; skipDraw overrides firstPlayerSkipsBattleDraw)
  if (first) { const { skipDraw, ...ft } = JSON.parse(first); rules.setup.firstTurn = ft; if (skipDraw !== undefined) rules.setup.firstPlayerSkipsBattleDraw = skipDraw; }
  const decks = names.map((n) => read(`data/decks/${n}.json`));
  const out: Out = { games: [], cards: {}, mech: {}, errors: [] };
  const inc = (m: Record<string, Row>, k: string, f: string, n = 1) => { const r = (m[k] ??= {}); r[f] = (r[f] ?? 0) + n; };
  for (const job of jobs) {
    try {
      const line = [job.a, job.b];
      const g = createGame({ defs, rules, seed: job.seed, autoPassNoPlay: true, maxTurns: 120, startingHP: hp || undefined, players: line.map((d, k) => ({ name: `P${k}`, deck: decks[d] })) });
      let state = g.state;
      const rngs = line.map((_, k) => seedRng(`${job.seed}:ai${k}`));
      const played = [new Set<string>(), new Set<string>()];
      const drawn = [new Set<string>(), new Set<string>()];
      let turn = 1;
      const see = (evs: GameEvent[]) => {
        for (const e of evs as (GameEvent & Record<string, any>)[]) {
          const id = String(e.cardId ?? '');
          if (e.type === 'CardPlayed') { played[Number(e.seat)]!.add(id); inc(out.cards, id, 'played'); }
          else if (e.type === 'UnitDestroyed') inc(out.cards, id, 'deaths');
          else if (e.type === 'TurnStarted') turn = Number(e.turn);
          else if (e.type === 'LabDamaged' && turn <= 2) inc(out.mech, `Lab damage on turn ${turn}`, 'n', Number(e.amount));
          else if (e.type === 'StatModified') inc(out.mech, `${e.label} (${e.kind})`, 'n');
          else if (e.type === 'UnblockedHit') { for (const u of e.units as string[]) { const c = state.cards[u]?.cardId; if (c) inc(out.cards, c, 'lab', Number(e.damage) / (e.units as string[]).length); } }
          else if (e.type === 'BattleResolved') {
            for (const [m, t] of [[e.att, e.def], [e.def, e.att]]) for (const u of m.units as string[]) {
              const c = state.cards[u]?.cardId;
              if (!c) continue;
              inc(out.cards, c, 'fights');
              if (t.destroyed) inc(out.cards, c, 'kills');
              if (m.destroyed) inc(out.cards, c, 'lost');
            }
          } else inc(out.mech, e.type, 'n');
        }
      };
      see(g.events);
      let guard = 0;
      while (!state.result) {
        if (++guard > 30000) throw new Error('soft-lock');
        const seat = state.prompt!.seat as Seat;
        const r = applyCommand(state, seat, chooseCommand(ai, viewFor(state, seat), getLegalView(state, seat)!, rules, rngs[seat]!));
        if (!r.ok) throw new Error(`rejected (${state.prompt?.kind}): ${r.error}`);
        state = r.state;
        see(r.events);
      }
      const res = state.result;
      const win = res.draw || !res.winners.length ? null : res.winners[0]!;
      for (const seat of [0, 1]) {
        for (const c of Object.values(state.cards)) if (c.owner === seat && !state.players[seat]!.battleDeck.includes(c.uid)) drawn[seat]!.add(c.cardId);
        for (const id of drawn[seat]!) { inc(out.cards, id, 'drawnG'); if (win === seat) inc(out.cards, id, 'drawnW'); }
        for (const id of played[seat]!) { inc(out.cards, id, 'playedG'); if (win === seat) inc(out.cards, id, 'playedW'); }
      }
      out.games.push({ a: job.a, b: job.b, win, first: state.turn.firstPlayer, turns: state.turn.number, reason: String(res.reason), hp: win === null ? 0 : state.players[win]!.labHP });
    } catch (err) { out.errors.push(`${job.seed}: ${(err as Error).message}`); }
  }
  return out;
}

if (!isMainThread) {
  const w = workerData as { jobs: Job[]; names: string[]; data: string; ai: AiLevel; first: string; hp: number; damage: string };
  parentPort!.postMessage(play(w.jobs, w.names, w.data, w.ai, w.first, w.hp, w.damage));
} else {
  const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1]! : d; };
  const N = Number(arg('games', '100'));
  const names = arg('decks', 'v04-robot-control,v04-robot-industrial,v04-creature-swarm,v04-creature-evolution,v04-mixed-integration').split(',');
  const seed = arg('seed', 'arena');
  const focus = arg('focus', '');
  const jobs: Job[] = [];
  for (let g = 0; g < N; g++) for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) if (!focus || names[i] === focus || names[j] === focus) jobs.push(g % 2 ? { a: j, b: i, seed: `${seed}:${i}-${j}:${g}` } : { a: i, b: j, seed: `${seed}:${i}-${j}:${g}` });
  const cores = Math.max(1, Math.min(Number(arg('cores', '0')) || cpus().length - 4, jobs.length));
  const t0 = Date.now();
  const parts = await Promise.all(Array.from({ length: cores }, (_, k) => new Promise<Out>((ok, no) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { jobs: jobs.filter((_, i) => i % cores === k), names, data: arg('data', 'data/cards.json'), ai: arg('ai', 'normal'), first: arg('first', ''), hp: Number(arg('hp', '0')), damage: arg('damage', '') } });
    w.on('message', ok); w.on('error', no);
  })));
  const defs = buildDefs(read(arg('data', 'data/cards.json')));
  const games = parts.flatMap((p) => p.games);
  const errors = parts.flatMap((p) => p.errors);
  const merge = (k: 'cards' | 'mech') => { const o: Record<string, Row> = {}; for (const p of parts) for (const [id, r] of Object.entries(p[k])) for (const [f, n] of Object.entries(r)) { o[id] ??= {}; o[id]![f] = (o[id]![f] ?? 0) + n; } return o; };
  const cards = merge('cards');
  const mech = merge('mech');
  const pc = (a = 0, b = 0) => (b ? ((a / b) * 100).toFixed(1) : '-').padStart(5);
  const short = names.map((n) => n.replace(/^v0\d-/, ''));
  const turns = games.map((g) => g.turns).sort((a, b) => a - b);
  const reasons: Record<string, number> = {};
  for (const g of games) reasons[g.reason] = (reasons[g.reason] ?? 0) + 1;
  const L: string[] = [`${games.length} games, ${errors.length} errors, ${Math.round((Date.now() - t0) / 1000)} s on ${cores} cores; first player ${pc(games.filter((g) => g.win !== null && g.win === g.first).length, games.length)}%, turns median ${turns[turns.length >> 1]}, 90% under ${turns[Math.floor(turns.length * 0.9)]}; ends: ${JSON.stringify(reasons)}`];
  L.push(...errors.slice(0, 6));
  L.push('', ''.padEnd(22) + short.map((s) => s.slice(0, 11).padStart(12)).join('') + '     ALL');
  const wins = (i: number, j: number) => games.reduce((t, g) => { const s = g.a === i && g.b === j ? 0 : g.a === j && g.b === i ? 1 : -1; if (s < 0) return t; return [t[0]! + (g.win === s ? 1 : g.win === null ? 0.5 : 0), t[1]! + 1]; }, [0, 0]);
  short.forEach((s, i) => {
    let w = 0; let n = 0;
    const cols = short.map((_, j) => { if (i === j) return ''.padStart(12); const [a, b] = wins(i, j); w += a!; n += b!; return pc(a, b).padStart(12); });
    L.push(s.padEnd(22) + cols.join('') + `   ${pc(w, n)}`);
  });
  L.push('', 'card                       drawn-win% played-win% played/g  kill% lost%  lab/play');
  const rows = Object.entries(cards).filter(([id, r]) => defs[id]?.deck === 'battle' && (r.drawnG ?? 0) > 0).sort((a, b) => (b[1].drawnW ?? 0) / b[1].drawnG! - (a[1].drawnW ?? 0) / a[1].drawnG!);
  for (const [id, r] of rows) L.push(`${id.padEnd(7)}${defs[id]!.name.slice(0, 20).padEnd(21)}${pc(r.drawnW, r.drawnG)}      ${pc(r.playedW, r.playedG)}      ${((r.played ?? 0) / games.length).toFixed(2)}   ${pc(r.kills, r.fights)} ${pc(r.lost, r.fights)}  ${r.played ? ((r.lab ?? 0) / r.played).toFixed(2) : '-'}`);
  if (process.argv.includes('--mech')) { L.push(''); for (const [k, r] of Object.entries(mech).sort((a, b) => (b[1].n ?? 0) - (a[1].n ?? 0))) L.push(`${((r.n ?? 0) / games.length).toFixed(2).padStart(8)} ${k}`); }
  console.log(L.join('\n'));
  if (arg('json', '')) writeFileSync(arg('json', ''), JSON.stringify({ names, games, cards, mech }));
}
