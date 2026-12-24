/**
 * Skill against deck choice: the same pairings with players of different strength.
 *
 *   npx tsx tools/sim/skill.ts --games 200 --pairs swarm:control,... --levels normal:normal,hard:normal
 *
 * Levels: easy, normal, hard (the game's own computer players) and `search`, which exists only here. It tries each
 * sensible move, plays out possible futures with the unseen cards shuffled (it never looks at them), and keeps the
 * move that turns out best. It stands in for a strong human; it is a lower bound on how well the game can be played.
 */
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { applyCommand, buildDefs, chooseCommand, createGame, getLegalView, randInt, seedRng, shuffleInPlace, viewFor, type AiLevel, type GameState, type RulesData } from '../../packages/engine/src/index';
import type { Command, Seat } from '../../packages/shared/src/index';

type Level = AiLevel | 'search' | `search@${string}`;
/** `search@attack` looks ahead only when attacking and plays like normal otherwise: how much is good attacking worth? */
const PART: Record<string, string> = { main: 'build', declareAttackers: 'attack', declareBlockers: 'block', priority: 'tricks' };
interface Job { decks: [string, string]; levels: [Level, Level]; key: string; seed: string }
interface Done { key: string; win: number; ms: number }
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const TURNS_AHEAD = Number(process.env.AHEAD ?? 2);
const FIRST = 5;
const SECOND = 10;

/** The same table with everything `me` cannot see dealt again at random. */
function reshuffle(s: GameState, me: Seat, seed: string): GameState {
  const t: GameState = { ...s, cards: { ...s.cards }, players: s.players.map((p) => ({ ...p, hand: [...p.hand], battleDeck: [...p.battleDeck], resourceDeck: [...p.resourceDeck] })), rng: seedRng(seed) };
  const rng = seedRng(`${seed}:deal`);
  for (const p of t.players) {
    shuffleInPlace(rng, p.resourceDeck);
    if (p.seat === me) { shuffleInPlace(rng, p.battleDeck); continue; }
    const battleHand = p.hand.filter((u) => t.cards[u]!.zone === 'hand' && t.defs[t.cards[u]!.cardId]!.deck === 'battle');
    const pool = [...battleHand, ...p.battleDeck];
    shuffleInPlace(rng, pool);
    const now = pool.splice(0, battleHand.length);
    p.hand = [...p.hand.filter((u) => !battleHand.includes(u)), ...now];
    p.battleDeck = pool;
    for (const u of now) t.cards[u] = { ...t.cards[u]!, zone: 'hand' };
    for (const u of pool) t.cards[u] = { ...t.cards[u]!, zone: 'battleDeck' };
  }
  return t;
}

/** 0 to 1: how good the table looks for `me`. */
function worth(s: GameState, me: Seat): number {
  if (s.result) return s.result.draw || !s.result.winners.length ? 0.5 : s.result.winners.includes(me) ? 1 : 0;
  const v = viewFor(s, me);
  const side = (seat: number) => {
    const p = s.players[seat]!;
    let n = p.labHP * 0.16 + p.hand.length * 0.3 + p.cus.length * 0.22;
    for (const u of p.lab) {
      const st = v.unitStats[u];
      const x = (a: unknown) => (typeof a === 'number' ? a : a === null || a === undefined ? 0 : 2.5);
      if (st) n += 0.35 + (x(st.cyber) + x(st.psionic)) * 0.1 + x(st.physical) * 0.16;
    }
    return n - (p.labHP <= 4 ? (5 - p.labHP) * 0.25 : 0);
  };
  return 0.05 + 0.9 / (1 + Math.exp(-(side(me) - side(1 - me)) * 0.8));
}

function moves(s: GameState, me: Seat, rules: RulesData, seed: string): Command[] {
  const la = getLegalView(s, me)!;
  const view = viewFor(s, me);
  const out = new Map<string, Command>();
  const add = (c: Command) => out.set(JSON.stringify(c), c);
  add(chooseCommand('hard', view, la, rules, seedRng(`${seed}:h`)));
  add(chooseCommand('normal', view, la, rules, seedRng(`${seed}:n`)));
  const targets = (t?: string[] | null) => (t?.length ? t.slice(0, 5) : [undefined]);
  for (const p of la.plays) for (const target of targets(p.targets)) add({ type: 'PlayCard', uid: p.uid, ...(target !== undefined ? { target } : {}), ...(p.suggested ? { payment: p.suggested } : {}) } as Command);
  if (la.canPass) add({ type: 'Pass' });
  if (la.canAdvance) add({ type: 'AdvancePhase' });
  if (la.canUseAbility) { add({ type: 'UseAbility', use: true }); add({ type: 'UseAbility', use: false }); }
  if (la.canReroll) { add({ type: 'ChooseReroll', reroll: true }); add({ type: 'ChooseReroll', reroll: false }); }
  for (const c of la.choices ?? []) add({ type: 'ChooseFromList', choice: c });
  if (la.attack) {
    const all = la.attack.eligible.filter((u) => { const p = s.cards[u]!.stackPartner; return !p || u < p; });
    const target = la.attack.targets[0]!;
    const go = (us: string[]) => add({ type: 'DeclareAttackers', attacks: us.map((uid) => ({ uid, target })) } as Command);
    go([]); go(all);
    if (all.length > 1) for (const u of all.slice(0, 6)) { go([u]); if (all.length > 2) go(all.filter((x) => x !== u)); }
  }
  if (la.block) {
    add({ type: 'AssignBlockers', blocks: [] });
    const rng = seedRng(`${seed}:b`);
    for (const attacker of la.block.attackers.slice(0, 5)) for (const blocker of la.block.blockers.slice(0, 5)) add({ type: 'AssignBlockers', blocks: [{ attacker, blocker }] });
    for (let k = 0; k < 6 && la.block.attackers.length > 1 && la.block.blockers.length > 1; k++) {
      const free = [...la.block.blockers];
      const blocks = la.block.attackers.flatMap((attacker) => (free.length && randInt(rng, 4) ? [{ attacker, blocker: free.splice(randInt(rng, free.length), 1)[0]! }] : []));
      add({ type: 'AssignBlockers', blocks });
    }
  }
  return [...out.values()];
}

function search(s: GameState, me: Seat, rules: RulesData, seed: string): Command {
  const options = moves(s, me, rules, seed);
  const usual = options[0]!;
  if (options.length < 2) return usual;
  const tally = options.map((cmd) => ({ cmd, sum: 0, n: 0, legal: true }));
  const future = (o: (typeof tally)[number], k: number) => {
    let r = applyCommand(reshuffle(s, me, `${seed}:${k}`), me, o.cmd);
    if (!r.ok) { o.legal = false; return; }
    let t = r.state;
    const rngs = [seedRng(`${seed}:${k}:0`), seedRng(`${seed}:${k}:1`)];
    const end = s.turn.number + TURNS_AHEAD;
    for (let g = 0; !t.result && t.turn.number < end && g < 1500; g++) {
      const seat = t.prompt!.seat;
      r = applyCommand(t, seat, chooseCommand('normal', viewFor(t, seat), getLegalView(t, seat)!, rules, rngs[seat]!));
      if (!r.ok) break;
      t = r.state;
    }
    o.sum += worth(t, me);
    o.n++;
  };
  for (const o of tally) for (let k = 0; k < FIRST && o.legal; k++) future(o, k);
  const rank = () => tally.filter((o) => o.legal && o.n).sort((a, b) => b.sum / b.n - a.sum / a.n);
  for (const o of rank().slice(0, 3)) for (let k = FIRST; k < FIRST + SECOND; k++) future(o, k);
  return rank().slice(0, 3)[0]?.cmd ?? usual;
}

function play(jobs: Job[], report: (d: Done) => void): void {
  const defs = buildDefs(read('data/cards.json'));
  const rules = read('data/rules.json') as RulesData;
  for (const job of jobs) {
    const t0 = Date.now();
    let state = createGame({ defs, rules, seed: job.seed, autoPassNoPlay: true, maxTurns: 120, startingHP: 15, players: job.decks.map((d, k) => ({ name: `P${k}`, deck: read(`data/decks/${d}.json`) })) }).state;
    const rngs = [0, 1].map((k) => seedRng(`${job.seed}:ai${k}`));
    for (let g = 0; !state.result; g++) {
      if (g > 30000) throw new Error('soft-lock');
      const seat = state.prompt!.seat as Seat;
      const level = job.levels[seat]!;
      const looks = level === 'search' || (level.startsWith('search@') && level.slice(7) === (PART[state.prompt!.kind] ?? 'choices'));
      const cmd = looks ? search(state, seat, rules, `${job.seed}:${g}`) : chooseCommand(level.startsWith('search') ? 'normal' : level as AiLevel, viewFor(state, seat), getLegalView(state, seat)!, rules, rngs[seat]!);
      const r = applyCommand(state, seat, cmd);
      if (!r.ok) throw new Error(`rejected: ${r.error}`);
      state = r.state;
    }
    const w = state.result!;
    report({ key: job.key, win: w.draw || !w.winners.length ? 0.5 : w.winners[0]!, ms: Date.now() - t0 });
  }
}

if (!isMainThread) {
  play(workerData as Job[], (d) => parentPort!.postMessage(d));
} else {
  const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1]! : d; };
  const DECKS: Record<string, string> = { control: 'v04-robot-control', industrial: 'v04-robot-industrial', swarm: 'v04-creature-swarm', evolution: 'v04-creature-evolution', mixed: 'v04-mixed-integration' };
  const N = Number(arg('games', '100'));
  const every = Object.keys(DECKS);
  const pairs = arg('pairs', every.flatMap((a) => every.map((b) => `${a}:${b}`)).join(',')).split(',');
  const jobs: Job[] = [];
  // The first of each pair is the player whose win rate is shown; seats alternate.
  for (let g = 0; g < N; g++) for (const pair of pairs) for (const lv of arg('levels', 'normal:normal').split(',')) {
    const [a, b] = pair.split(':').map((x) => DECKS[x]!) as [string, string];
    const [x, y] = lv.split(':') as [Level, Level];
    const flip = g % 2 === 1;
    jobs.push({ decks: flip ? [b, a] : [a, b], levels: flip ? [y, x] : [x, y], key: `${pair}|${lv}|${flip ? 1 : 0}`, seed: `skill:${arg('seed', 's')}:${pair}:${g}` });
  }
  const cores = Math.max(1, Math.min(Number(arg('cores', '0')) || cpus().length - 4, jobs.length));
  const t0 = Date.now();
  const limit = Number(arg('minutes', '9')) * 60000;
  const sum: Record<string, { w: number; n: number }> = {};
  let ms = 0;
  let done = 0;
  const workers: Worker[] = [];
  const finish = Promise.all(Array.from({ length: cores }, (_, k) => new Promise<void>((ok, no) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: jobs.filter((_, i) => i % cores === k) });
    workers.push(w);
    w.on('message', (d: Done) => {
      const [pair, lv, flip] = d.key.split('|');
      const r = (sum[`${pair}|${lv}`] ??= { w: 0, n: 0 });
      r.w += d.win === 0.5 ? 0.5 : d.win === Number(flip) ? 1 : 0;
      r.n++; ms += d.ms; done++;
    });
    w.on('error', no); w.on('exit', () => ok());
  })));
  await Promise.race([finish, new Promise((ok) => setTimeout(ok, limit).unref?.())]);
  for (const w of workers) void w.terminate();
  console.log(`${done}/${jobs.length} games, ${Math.round((Date.now() - t0) / 1000)} s on ${cores} cores, ${Math.round(ms / Math.max(1, done))} ms per game`);
  for (const lv of arg('levels', 'normal:normal').split(',')) {
    let w = 0; let n = 0;
    console.log(`\n${lv}`);
    for (const p of pairs) { const r = sum[`${p}|${lv}`]; if (!r) continue; w += r.w; n += r.n; console.log(`  ${p.padEnd(24)}${((r.w / r.n) * 100).toFixed(1).padStart(5)}%  ±${(100 * Math.sqrt(0.25 / r.n)).toFixed(0)}  (${r.n})`); }
    console.log(`  ${'all'.padEnd(24)}${((w / n) * 100).toFixed(1).padStart(6)}%`);
  }
  process.exit(0);
}
