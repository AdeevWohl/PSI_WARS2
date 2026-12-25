/**
 * The card reader: press and hold any card, in a list or on the table, and it opens large with its full
 * rules text. Letting go closes it, and the press never counts as picking the card. Right-click opens it
 * too and leaves it open until the next click.
 */
import type { CardDef, UnitStats } from '@psi-wars/engine';
import { h } from './dom';
import { readerParts } from './preview';

export interface Readable {
  def: CardDef;
  stats?: UnitStats;
}

interface Source {
  /** The card at the spot that was pressed, or null when there is nothing to read there. */
  read(target: Element): Readable | null;
  /** Cards that can be dragged: moving off closes the reader and the drag carries on. */
  drags?: boolean;
  /** Right-click is already used for something else here. */
  noRightClick?: boolean;
}

const HOLD_MS = 330;
// Movement (px) that turns a press into a scroll or a drag instead of a hold.
const STILL = 10;

const sources = new WeakMap<Element, Source>();
let press: { x: number; y: number; at: number; id: number; timer: number; src: Source } | null = null;
let open: { el: HTMLElement; pinned: boolean } | null = null;

/** Make an element open the reader when it is held. */
export function readable<T extends HTMLElement>(el: T, src: Source): T {
  sources.set(el, src);
  return el;
}

export function closeReader(): void {
  open?.el.remove();
  open = null;
}

export function openReader(r: Readable, pinned = true): void {
  closeReader();
  const { card, text } = readerParts(r.def, 470, r.stats);
  const el = h('div', { class: `card-reader${pinned ? ' pinned' : ''}`, role: 'dialog', 'aria-label': r.def.name },
    h('div', { class: 'preview near show' }, card, text),
    h('p', { class: 'reader-hint' }, pinned ? 'Click anywhere to close' : 'Let go to close'));
  (document.getElementById('stage') ?? document.body).append(el);
  open = { el, pinned };
}

function sourceAt(target: EventTarget | null): { src: Source; card: Readable } | null {
  for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
    const src = sources.get(el);
    if (!src) continue;
    const card = src.read(target as Element);
    return card && { src, card };
  }
  return null;
}

function drop(): void {
  if (press) clearTimeout(press.timer);
  press = null;
}

/** The click that ends a hold belongs to the reader, not to the card under it. */
function swallowClick(): void {
  const stop = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', stop, true), 200);
}

window.addEventListener('pointerdown', (e) => {
  drop();
  if (open || e.button !== 0) return;
  const at = sourceAt(e.target);
  if (!at) return;
  const p = { x: e.clientX, y: e.clientY, at: e.timeStamp, id: e.pointerId, src: at.src, timer: 0 };
  // When the page was busy, a release may still be waiting its turn: let it in before deciding this is a hold
  p.timer = window.setTimeout(() => { p.timer = window.setTimeout(() => openReader(at.card, false), 0); }, HOLD_MS);
  press = p;
}, true);

window.addEventListener('pointermove', (e) => {
  if (!press || e.pointerId !== press.id || Math.hypot(e.clientX - press.x, e.clientY - press.y) < STILL) return;
  if (open && !press.src.drags) return;
  closeReader();
  drop();
}, true);

for (const type of ['pointerup', 'pointercancel'] as const) {
  window.addEventListener(type, (e) => {
    if (!press || e.pointerId !== press.id) return;
    // By the time of the press and release themselves, so a slow frame never turns a click into a hold
    const held = e.timeStamp - press.at >= HOLD_MS;
    drop();
    if (!open || open.pinned) return;
    closeReader();
    if (held) swallowClick();
  }, true);
}

// While a finger holds a card open, the list under it must not start to scroll.
window.addEventListener('touchmove', (e) => {
  if (open && !open.pinned && e.cancelable) e.preventDefault();
}, { capture: true, passive: false });

window.addEventListener('contextmenu', (e) => {
  if (open) {
    e.preventDefault();
    if (open.pinned) closeReader();
    return;
  }
  const at = sourceAt(e.target);
  if (!at || at.src.noRightClick) return;
  e.preventDefault();
  drop();
  openReader(at.card);
}, true);

window.addEventListener('click', (e) => {
  if (!open?.pinned) return;
  e.stopPropagation();
  e.preventDefault();
  closeReader();
}, true);

window.addEventListener('keydown', (e) => {
  if (!open) return;
  if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
    e.stopImmediatePropagation();
    e.preventDefault();
    closeReader();
  }
}, true);
window.addEventListener('blur', () => { drop(); if (open && !open.pinned) closeReader(); });
