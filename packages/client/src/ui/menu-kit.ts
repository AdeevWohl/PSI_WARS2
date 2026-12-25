/** Shared parts of every menu: the living backdrop, deck covers and picker, segmented switches, screen headers. */
import type { CardDef } from '@psi-wars/engine';
import { artUrl, hasArt } from '../assets';
import { playSfx } from '../audio';
import { currentDefs, type StoredDeck } from '../data';
import { playableDecks } from '../decks';
import { createCardEl } from '../render/card';
import { cropFor } from '../render/crops';
import { settings, speedFactor } from '../settings';
import { h } from './dom';

// ---------- backdrop ----------

/** The painting, a few drifting motes and a slow answer to the mouse. `clear` shows it off; `soft` steps back behind content. */
export function backdrop(look: 'clear' | 'soft' = 'soft'): HTMLElement {
  const canvas = h('canvas', { class: 'scene-motes', width: '960', height: '540', 'aria-hidden': 'true' });
  const el = h('div', { class: `scene ${look}`, 'aria-hidden': 'true' }, h('div', { class: 'menu-bg' }), canvas, h('div', { class: 'scene-shade' }));
  if (speedFactor() === 0) return el;
  const g = canvas.getContext('2d')!;
  const motes = Array.from({ length: settings().particles === 'full' ? 46 : settings().particles === 'reduced' ? 18 : 0 }, () => ({ x: Math.random() * 960, y: Math.random() * 540, r: 0.5 + Math.random() * 1.5, v: 3 + Math.random() * 9, a: Math.random() * 6, warm: Math.random() < 0.3 }));
  let [tx, ty, x, y, last] = [0, 0, 0, 0, 0];
  const onMove = (e: PointerEvent) => {
    tx = (e.clientX / innerWidth) * 2 - 1;
    ty = (e.clientY / innerHeight) * 2 - 1;
  };
  const frame = (t: number) => {
    if (!el.isConnected) return void removeEventListener('pointermove', onMove);
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (t - (last || t)) / 1000);
    last = t;
    if (Math.abs(tx - x) + Math.abs(ty - y) > 0.002) {
      x += (tx - x) * 0.07;
      y += (ty - y) * 0.07;
      const host = el.parentElement!;
      host.style.setProperty('--px', x.toFixed(3));
      host.style.setProperty('--py', y.toFixed(3));
    }
    g.clearRect(0, 0, 960, 540);
    for (const m of motes) {
      m.y -= m.v * dt;
      m.a += dt;
      if (m.y < -4) [m.x, m.y] = [Math.random() * 960, 544];
      g.globalAlpha = 0.25 + 0.3 * Math.sin(m.a * 1.3);
      g.fillStyle = m.warm ? '#ffcf8a' : '#a9dcff';
      g.beginPath();
      g.arc(m.x + Math.sin(m.a) * 6 - x * 7, m.y - y * 5, m.r, 0, 7);
      g.fill();
    }
  };
  addEventListener('pointermove', onMove);
  requestAnimationFrame(frame);
  return el;
}

/** A tick when the pointer reaches a button, a click when it is pressed. Not on the table: the game has its own sounds. */
export function menuSounds(stage: HTMLElement): void {
  let over: Element | null = null;
  const button = (e: Event) => {
    const t = e.target as Element | null;
    return t?.closest('.game-screen, .replay-host') ? null : (t?.closest('button:not(:disabled)') ?? null);
  };
  stage.addEventListener('pointerover', (e) => {
    const b = button(e);
    if (b === over) return;
    over = b;
    if (b && e.pointerType === 'mouse') playSfx('click', { pitch: 1.7, gain: 0.16 });
  });
  stage.addEventListener('pointerdown', (e) => {
    if (button(e)) playSfx('click', { pitch: 0.85, gain: 0.7 });
  });
}

/** Back button and title, the same on every screen below the home screen. */
export function screenHead(title: string, sub: string | null, onBack: () => void): HTMLElement {
  return h('header', { class: 'mk-head' },
    h('button', { class: 'mk-back', 'aria-label': 'Back', title: 'Back (Esc)', onclick: onBack }, '‹'),
    h('div', null, h('h2', null, title), sub ? h('p', null, sub) : null));
}

/** One choice out of a few, all visible at once. */
export function segmented<T extends string | number>(opts: { value: T; label: string; title?: string }[], value: T, on: (v: T) => void, label: string): HTMLElement {
  const el = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label });
  const draw = (now: T) => el.replaceChildren(...opts.map((o) => h('button', { class: o.value === now ? 'on' : '', role: 'radio', 'aria-checked': String(o.value === now), title: o.title, onclick: () => { if (o.value !== now) { draw(o.value); on(o.value); } } }, o.label)));
  draw(value);
  return el;
}

// ---------- decks ----------

const STARTERS: Record<string, { cover: string; line: string }> = {
  'v04-robot-control': { cover: 'BU_DC', line: 'Jam their best unit, guard with steadied dice, win late.' },
  'v04-robot-industrial': { cover: 'BU_FT', line: 'Build gear cheaply and forge heavy machines.' },
  'v04-creature-swarm': { cover: 'BU_HR', line: 'Many small bodies that hurt you even when they die.' },
  'v04-creature-evolution': { cover: 'BU_AA', line: 'Mutate your creatures until nothing can stand up to them.' },
  'v04-mixed-integration': { cover: 'BU_CE', line: 'Stack cyborgs with robots and creatures for combined strength.' },
  'creature-commander': { cover: 'BU_SC', line: 'Older list: psionic creatures behind Siana Commander.' },
  'robot-commander': { cover: 'BU_AD', line: 'Older list: robots and cyborgs behind Davileam Commander.' },
};
const TINT: Record<string, string> = { Robot: '#45d6c4', Creature: '#ff7d55', Cyborg: '#b58cff' };

export interface DeckLook {
  cover: CardDef;
  tint: string;
  line: string;
  /** Up to three cards that show what the deck is about, the cover first. */
  keys: CardDef[];
}

/** A deck's face: chosen by hand for the starter decks, its strongest units for the player's own. */
export function deckLook(deck: StoredDeck): DeckLook {
  const defs = currentDefs();
  const cards = Object.entries(deck.battle).flatMap(([id, n]) => (defs[id] ? [{ def: defs[id]!, n }] : []));
  const units = cards.filter((c) => c.def.cardType === 'BattleUnit');
  const power = (d: CardDef) => (d.isCommander ? 2 : 0) + Object.values(d.stats ?? {}).reduce<number>((n, v) => n + (typeof v === 'number' ? v : 2), 0);
  const byPower = (units.length ? units : cards).map((c) => c.def).filter((d) => hasArt(d.art)).sort((a, b) => power(b) - power(a));
  const starter = STARTERS[deck.id];
  const cover = (starter && defs[starter.cover]) || byPower[0] || Object.values(defs)[0]!;
  const count = new Map<string, number>();
  for (const { def, n } of units) count.set(def.unitType!, (count.get(def.unitType!) ?? 0) + n);
  const kinds = [...count].sort((a, b) => b[1] - a[1]);
  return {
    cover,
    tint: TINT[kinds[0]?.[0] ?? ''] ?? '#6aa9ff',
    line: starter?.line ?? `Your deck: ${kinds.map(([k, n]) => `${n} ${k}${n === 1 ? '' : 's'}`).join(', ') || 'no units'}.`,
    keys: [cover, ...byPower.filter((d) => d !== cover && deck.battle[d.id])].slice(0, 3),
  };
}

/** The picture of a card without its printed frame. */
export function coverArt(def: CardDef): HTMLElement {
  const url = artUrl(def.art, 'lg');
  const framed = cropFor(def.art, (def.artSource ?? '').startsWith('ai:')).bottom !== 1;
  return h('span', { class: `cover${framed ? ' framed' : ''}`, 'aria-hidden': 'true', style: url ? { backgroundImage: `url("${url}")` } : {} });
}

/** A deck as a picture. Without a deck: "Surprise me". */
export function deckTile(deck: StoredDeck | null, opts: { hint?: string; selected?: boolean; onclick?: () => void; onpreview?: () => void } = {}): HTMLElement {
  const look = deck ? deckLook(deck) : null;
  return h('button', { class: `deck-tile${deck ? '' : ' mystery'}${opts.selected ? ' selected' : ''}`, style: { '--tint': look?.tint ?? '#8b97ad' } as never, 'aria-label': `${deck?.name ?? 'Surprise me'}. ${look?.line ?? ''} ${opts.hint ?? ''}`, onclick: opts.onclick, onpointerenter: opts.onpreview, onfocus: opts.onpreview },
    look ? coverArt(look.cover) : h('span', { class: 'cover', 'aria-hidden': 'true' }, '?'),
    h('span', { class: 'dt-text' },
      h('b', null, deck?.name ?? 'Surprise me'),
      h('small', null, look?.line ?? 'A random deck, revealed when the battle starts.')),
    opts.hint ? h('span', { class: 'dt-hint' }, opts.hint) : null);
}

/** Cards of a deck side by side, for show. */
export function keyCards(deck: StoredDeck): HTMLElement[] {
  return deckLook(deck).keys.map((d) => createCardEl(null, d, { size: 'md' }));
}

/** Fetch the covers of every deck ahead of time, so that no picture arrives late. */
export function warmCovers(): void {
  for (const d of playableDecks()) void loadCover(d);
}
const loadCover = (d: StoredDeck): Promise<void> => {
  const im = new Image();
  im.src = artUrl(deckLook(d).cover.art, 'lg') ?? '';
  return im.decode().catch(() => undefined);
};

/** Pick a deck from pictures; pointing at one shows its key cards. Resolves to undefined when closed. */
export function pickDeck(host: HTMLElement, current: StoredDeck | null, opts: { title: string; random?: boolean }): Promise<StoredDeck | null | undefined> {
  return new Promise((resolve) => {
    const done = (v: StoredDeck | null | undefined) => {
      document.removeEventListener('keydown', onKey, true);
      el.remove();
      resolve(v);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      done(undefined);
    };
    const about = h('div', { class: 'pick-about' });
    const preview = (d: StoredDeck | null) => {
      if (about.dataset.id === (d?.id ?? '')) return;
      about.dataset.id = d?.id ?? '';
      const size = (list: Record<string, number>) => Object.values(list).reduce((a, b) => a + b, 0);
      about.replaceChildren(
        h('div', { class: 'pick-words' }, h('h3', null, d?.name ?? 'Surprise me'), h('p', null, d ? deckLook(d).line : 'A random deck, revealed when the battle starts.'),
          d ? h('small', null, `${size(d.battle)} battle cards · ${size(d.resource)} resource cards${d.starter ? '' : ' · built by you'}`) : null),
        h('div', { class: 'pick-cards' }, ...(d ? keyCards(d) : [])));
    };
    const tiles = [...playableDecks(), ...(opts.random ? [null] : [])];
    const el = h('div', { class: 'pick-back', role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title, onclick: (e: Event) => { if (e.target === el) done(undefined); } },
      h('div', { class: 'pick' },
        screenHead(opts.title, null, () => done(undefined)),
        h('div', { class: 'pick-grid' }, ...tiles.map((d) => deckTile(d, { selected: d?.id === current?.id, onclick: () => done(d), onpreview: () => preview(d) }))),
        about));
    preview(current);
    host.append(el);
    document.addEventListener('keydown', onKey, true);
    requestAnimationFrame(() => el.querySelector<HTMLElement>('.deck-tile.selected')?.focus({ preventScroll: true }));
  });
}

// ---------- versus ----------

/** Who is about to fight whom, shown while the art loads. */
export async function versus(host: HTMLElement, seats: { name: string; deck: StoredDeck; color: string }[]): Promise<{ progress: (done: number, total: number) => void; shown: Promise<void> }> {
  await Promise.race([Promise.all(seats.map((s) => loadCover(s.deck))), new Promise((r) => setTimeout(r, 900))]);
  const fill = h('i');
  const el = h('div', { class: 'versus', role: 'status', 'aria-label': seats.map((s) => `${s.name}: ${s.deck.name}`).join(' versus '), style: { '--n': String(seats.length) } as never },
    ...seats.map((s, i) => h('div', { class: 'vs-side', style: { '--i': String(i), '--seat-color': s.color, '--from': i < seats.length / 2 ? '-60px' : '60px' } as never },
      coverArt(deckLook(s.deck).cover), h('div', { class: 'vs-name' }, h('b', null, s.name), h('span', null, s.deck.name)))),
    h('div', { class: 'vs-mark' }, 'VS'),
    h('div', { class: 'vs-load' }, fill));
  host.append(el);
  const quick = speedFactor() === 0;
  return {
    progress: (d, t) => (fill.style.transform = `scaleX(${t ? d / t : 1})`),
    shown: new Promise((r) => {
      setTimeout(r, quick ? 250 : 1900);
      el.addEventListener('click', () => r());
    }),
  };
}
