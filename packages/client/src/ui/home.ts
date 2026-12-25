/** Title and home screen. One thing to do stands out (Play); online and decks come second; everything else is a quiet row. */
import type { StoredDeck } from '../data';
import { settings, updateSettings } from '../settings';
import { h } from './dom';
import { showFontBar } from './font-picker';
import { backdrop, coverArt, deckLook, keyCards, warmCovers } from './menu-kit';

export function titleScreen(onContinue: () => void): HTMLElement {
  const go = () => {
    document.removeEventListener('keydown', go);
    onContinue();
  };
  document.addEventListener('keydown', go);
  return h('div', { class: 'screen title-screen', onclick: go },
    backdrop('clear'),
    h('div', { class: 'title-inner' },
      h('h1', { class: 'title-name' }, 'PSI WARS'),
      h('p', { class: 'title-tag' }, 'Rules for Planetary Domination'),
      h('button', { class: 'title-go', onclick: go }, 'Press any key')));
}

export interface HomeActions {
  play: () => void;
  online: () => void;
  decks: () => void;
  hotseat: () => void;
  learn: () => void;
  demo: () => void;
  settings: () => void;
  /** The last game's line-up, if there was one: start it again at once. */
  again?: { label: string; onClick: () => void };
}

export function homeScreen(deck: StoredDeck, newPlayer: boolean, a: HomeActions, footer: (HTMLElement | null)[]): HTMLElement {
  const look = deckLook(deck);
  setTimeout(warmCovers, 600);
  const mute = h('button', { class: 'home-icon' });
  const drawMute = () => {
    const on = settings().volMaster > 0;
    mute.textContent = on ? '🔊' : '🔇';
    mute.title = on ? 'Sound is on' : 'Sound is off';
    mute.setAttribute('aria-label', mute.title);
  };
  mute.addEventListener('click', () => {
    updateSettings({ volMaster: settings().volMaster > 0 ? 0 : 0.8 });
    drawMute();
  });
  drawMute();
  const i = (n: number) => ({ '--i': String(n) }) as never;
  const small = (label: string, onclick: () => void, n: number, extra = '') => h('button', { class: `home-link rise ${extra}`, style: i(n), onclick }, label);
  return h('div', { class: 'screen home-screen' },
    backdrop('clear'),
    h('div', { class: 'home-fan', 'aria-hidden': 'true' }, ...keyCards(deck).map((c, k) => h('div', { class: 'fan-card', style: { '--k': String(k) } as never }, h('div', { class: 'fan-bob' }, c)))),
    h('nav', { class: 'home-col', 'aria-label': 'Main menu' },
      h('div', { class: 'home-title rise', style: i(0) }, h('h1', null, 'PSI WARS'), h('p', null, 'Rules for Planetary Domination')),
      h('button', { class: 'home-play rise', style: { '--i': '1', '--tint': look.tint } as never, onclick: a.play },
        coverArt(look.cover),
        h('span', { class: 'hp-label' }, 'Play'),
        h('span', { class: 'hp-sub' }, 'Against 1–3 computer players')),
      a.again ? h('button', { class: 'home-again rise', style: i(2), onclick: a.again.onClick }, h('span', null, a.again.label), h('b', null, 'Play again ›')) : null,
      h('div', { class: 'home-second' },
        h('button', { class: 'home-tile rise', style: i(3), onclick: a.online }, h('b', null, 'Play a friend'), h('span', null, 'Online, with a room code')),
        h('button', { class: 'home-tile rise', style: i(4), onclick: a.decks }, h('b', null, 'Decks'), h('span', null, 'Build and edit your own'))),
      h('div', { class: 'home-links' },
        small(newPlayer ? 'New? Learn to play' : 'How to play', a.learn, 5, newPlayer ? 'hint' : ''),
        small('Same device', a.hotseat, 6),
        small('3D battle demo', a.demo, 7),
        small('Settings', a.settings, 8)),
      ...footer),
    h('div', { class: 'home-corner' }, h('button', { class: 'home-icon', title: 'Compare fonts', 'aria-label': 'Compare fonts', onclick: () => showFontBar() }, 'Aa'), mute));
}
