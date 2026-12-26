/** Setting up a game on this device: every seat is a deck picture, a name and a player type. */
import { artUrl, preload } from '../assets';
import { currentDefs, rules, type StoredDeck } from '../data';
import { playableDecks } from '../decks';
import { SEAT_COLORS } from '../render/board';
import { settings } from '../settings';
import { h } from './dom';
import { backdrop, deckTile, pickDeck, screenHead, segmented, versus } from './menu-kit';

export type SeatKindChoice = 'human' | 'easy' | 'normal' | 'hard';

export interface LocalSeat {
  kind: SeatKindChoice;
  name: string;
  deck: StoredDeck;
}

export interface LocalConfig {
  seats: LocalSeat[];
  startingHP: number;
  diceVariant: 'standard' | 'noModifier';
}

/** A seat while choosing: no deck means a random one. */
interface Draft {
  kind: SeatKindChoice;
  name: string;
  deck: StoredDeck | null;
}
type Preset = 'vsai' | 'hotseat';

const LEVELS: { value: SeatKindChoice; label: string; title: string }[] = [
  { value: 'easy', label: 'Easy', title: 'Makes mistakes: good for learning' },
  { value: 'normal', label: 'Normal', title: 'Plays sensibly' },
  { value: 'hard', label: 'Hard', title: 'Plans its battles and its cards' },
];
const PERSON = { value: 'human' as SeatKindChoice, label: 'Person', title: 'Someone at this device' };

// ---------- the last line-up ----------

const KEY = 'psiwars.lastGame';
type Saved = { seats: { kind: SeatKindChoice; name: string; deck: string | null }[]; startingHP: number; diceVariant: LocalConfig['diceVariant']; version?: number };

function recall(preset: Preset): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(`${KEY}.${preset}`) ?? 'null') as Saved | null;
    // Saved while 15 was the default Lab HP: move on to the new one.
    if (s && !s.version && s.startingHP === 15) s.startingHP = rules.setup.startingHP.default;
    return s && Array.isArray(s.seats) && s.seats.length >= 2 && s.seats.length <= 4 ? s : null;
  } catch {
    return null;
  }
}
function remember(preset: Preset, cfg: { seats: Draft[]; startingHP: number; diceVariant: LocalConfig['diceVariant'] }): void {
  try {
    localStorage.setItem(`${KEY}.${preset}`, JSON.stringify({ ...cfg, version: 2, seats: cfg.seats.map((s) => ({ ...s, deck: s.deck?.id ?? null })) }));
  } catch {
    /* storage full or blocked */
  }
}

function draftFor(preset: Preset): { seats: Draft[]; startingHP: number; diceVariant: LocalConfig['diceVariant'] } {
  const decks = playableDecks();
  const saved = recall(preset);
  if (saved) return { ...saved, seats: saved.seats.map((s, i) => ({ ...s, deck: s.deck === null && s.kind !== 'human' ? null : (decks.find((d) => d.id === s.deck) ?? decks[i % decks.length]!) })) };
  return {
    seats: preset === 'vsai'
      ? [{ kind: 'human', name: 'You', deck: decks[0]! }, { kind: 'normal', name: 'Computer', deck: null }]
      : [{ kind: 'human', name: 'Player 1', deck: decks[0]! }, { kind: 'human', name: 'Player 2', deck: decks[1]! }],
    startingHP: settings().startingHP ?? rules.setup.startingHP.default,
    diceVariant: settings().diceVariant,
  };
}

/** The deck the player used last (the home screen is dressed with it). */
export const lastDeck = (): StoredDeck => draftFor('vsai').seats[0]!.deck ?? playableDecks()[0]!;

const levelOf = (k: SeatKindChoice) => LEVELS.find((l) => l.value === k)?.label ?? '';

/** "Creature Swarm against Computer (Normal)", or null before the first game. */
export function lastGameLabel(): string | null {
  if (!recall('vsai')) return null;
  const [me, ...rest] = draftFor('vsai').seats;
  return `${me!.deck?.name ?? 'Random deck'} against ${rest.map((s) => (s.deck ? `${s.deck.name} (${levelOf(s.kind)})` : `a surprise (${levelOf(s.kind)})`)).join(', ')}`;
}

/** Show who fights whom, load the art they need, then begin. */
async function begin(host: HTMLElement, draft: ReturnType<typeof draftFor>, onStart: (cfg: LocalConfig) => void): Promise<void> {
  const decks = playableDecks();
  const pool = decks.filter((d) => !draft.seats.some((s) => s.deck?.id === d.id));
  const seats: LocalSeat[] = draft.seats.map((s, i) => ({
    kind: s.kind,
    name: s.name.trim() || (s.kind === 'human' ? `Player ${i + 1}` : 'Computer'),
    deck: s.deck ?? pool.splice(Math.floor(Math.random() * pool.length), 1)[0] ?? decks[Math.floor(Math.random() * decks.length)]!,
  }));
  const intro = await versus(host, seats.map((s, i) => ({ name: s.kind === 'human' ? s.name : `${s.name} (${levelOf(s.kind)})`, deck: s.deck, color: SEAT_COLORS[i]! })));
  const defs = currentDefs();
  const urls = new Set<string>([artUrl('backs/battle', 'sm')!, artUrl('backs/resource', 'sm')!]);
  for (const s of seats) for (const id of [...Object.keys(s.deck.battle), ...Object.keys(s.deck.resource)]) for (const sz of ['sm', 'md'] as const) { const u = artUrl(defs[id]?.art, sz); if (u) urls.add(u); }
  await Promise.all([preload([...urls], intro.progress), intro.shown]);
  if (host.isConnected) onStart({ seats, startingHP: draft.startingHP, diceVariant: draft.diceVariant });
}

/** The same line-up as last time, straight away. */
export const playLast = (host: HTMLElement, onStart: (cfg: LocalConfig) => void): Promise<void> => begin(host, draftFor('vsai'), onStart);

/**
 * One setup screen for every game on this device: 2–4 seats, each a person or a computer player, in any mix.
 * "vsai" starts as you against one computer; "hotseat" as two people sharing the device.
 */
export function localSetup(preset: Preset, onStart: (cfg: LocalConfig) => void, onBack: () => void): HTMLElement {
  const draft = draftFor(preset);
  const seats = draft.seats;
  const row = h('div', { class: 'seats' });
  const note = h('p', { class: 'setup-note', role: 'status' });
  const hp = h('b', { class: 'step-n' });
  const setHp = (n: number) => {
    draft.startingHP = Math.max(10, Math.min(20, n));
    hp.textContent = String(draft.startingHP);
  };
  setHp(draft.startingHP);

  const seatCard = (s: Draft, i: number): HTMLElement => {
    const you = preset === 'vsai' && i === 0;
    const choose = async () => {
      const d = await pickDeck(screen, s.deck, { title: you ? 'Choose your deck' : `Deck for ${s.name || 'this seat'}`, random: s.kind !== 'human' });
      if (d === undefined) return;
      s.deck = d;
      draw();
    };
    return h('div', { class: 'seat rise', style: { '--seat-color': SEAT_COLORS[i], '--i': String(i) } as never },
      h('div', { class: 'seat-top' },
        h('input', { class: 'seat-name-in', value: s.name, maxlength: '20', 'aria-label': `Seat ${i + 1} name`, oninput: (e: Event) => (s.name = (e.target as HTMLInputElement).value) }),
        seats.length > 2 && !you ? h('button', { class: 'seat-x', 'aria-label': `Remove ${s.name}`, title: 'Remove this player', onclick: () => { seats.splice(i, 1); draw(); } }, '✕') : null),
      deckTile(s.deck, { hint: 'Change deck', onclick: () => void choose() }),
      you ? h('div', { class: 'seat-you' }, 'This is you') : segmented(preset === 'hotseat' ? [PERSON, ...LEVELS] : LEVELS, s.kind, (k) => {
        const was = s.kind;
        s.kind = k;
        if ((was === 'human') !== (k === 'human')) {
          s.name = k === 'human' ? `Player ${i + 1}` : 'Computer';
          s.deck ??= playableDecks()[i % playableDecks().length]!;
        }
        draw();
      }, `${s.name}: player type`));
  };

  const draw = () => {
    row.style.setProperty('--n', String(seats.length));
    row.replaceChildren(
      ...seats.flatMap((s, i) => [...(i ? [h('div', { class: 'seats-vs', 'aria-hidden': 'true' }, 'vs')] : []), seatCard(s, i)]),
      ...(seats.length < 4 ? [h('button', { class: 'seat-add rise', style: { '--i': String(seats.length) } as never, onclick: () => { seats.push({ kind: 'normal', name: 'Computer', deck: null }); draw(); } }, h('b', null, '+'), h('span', null, 'Add a player'))] : []));
    const people = seats.filter((s) => s.kind === 'human').length;
    // With one person and two seats, exactly one seat is a computer (in either place).
    const foe = LEVELS.find((l) => seats.some((s) => s.kind === l.value));
    note.textContent =
      people === 0 ? 'All seats are computers: you will watch them play.'
      : people > 1 ? `${people} people share this device. A curtain hides the screen whenever play passes between them.`
      : seats.length > 2 ? 'Free-for-all: each of your attackers picks which opponent it attacks. Last player standing wins.'
      : `${foe!.label}: ${foe!.title.toLowerCase()}.`;
  };

  const start = h('button', { class: 'btn primary go', onclick: () => {
    start.setAttribute('disabled', '');
    remember(preset, draft);
    void begin(screen, draft, onStart);
  } }, 'Start battle');

  const screen = h('div', { class: 'screen setup-screen' },
    backdrop('soft'),
    h('div', { class: 'mk-page' },
      screenHead(preset === 'vsai' ? 'Play against the computer' : 'Game on this device', preset === 'vsai' ? 'Click a deck to change it.' : 'Two to four seats, each a person or a computer. Click a deck to change it.', onBack),
      row,
      h('footer', { class: 'mk-foot' },
        h('div', { class: 'opt' }, h('span', null, 'Lab HP'), h('div', { class: 'stepper' }, h('button', { 'aria-label': 'Less Lab HP', onclick: () => setHp(draft.startingHP - 1) }, '−'), hp, h('button', { 'aria-label': 'More Lab HP', onclick: () => setHp(draft.startingHP + 1) }, '+'))),
        h('div', { class: 'opt' }, h('span', null, 'Dice'), segmented([{ value: 'standard', label: 'Standard' }, { value: 'noModifier', label: 'No modifiers', title: 'Each die simply adds 1 to 6' }], draft.diceVariant, (v) => (draft.diceVariant = v), 'Dice')),
        note, start)));
  draw();
  requestAnimationFrame(() => start.focus({ preventScroll: true }));
  return screen;
}
