/** Online: Host / Join screens and the room lobby (§4.1). */
import { isRoomCode, normalizeRoomCode, type DeckPayload, type LobbyState, type RoomConfig } from '@psi-wars/shared';
import { artUrl, preload } from '../assets';
import { currentDefs, starterDecks, type StoredDeck } from '../data';
import type { RemoteGame } from '../net/remote';
import { SEAT_COLORS } from '../render/board';
import { playableDecks } from '../decks';
import { activeBalance } from '../balance';
import { h, toast } from './dom';
import { backdrop, coverArt, deckLook, deckTile, pickDeck, screenHead, segmented } from './menu-kit';

export function deckPayload(d: StoredDeck): DeckPayload {
  return { name: d.name, battle: d.battle, resource: d.resource };
}

function savedName(): string {
  try {
    return localStorage.getItem('psiwars.name') ?? '';
  } catch {
    return '';
  }
}
function saveName(n: string): void {
  try {
    localStorage.setItem('psiwars.name', n);
  } catch {
    /* ignore */
  }
}

/** Online: your name and deck, then either open a room or enter a friend's code. */
export function onlineEntry(prefill: string, startDeck: StoredDeck, onGo: (code: string | null, name: string, deck: StoredDeck) => void, onBack: () => void): HTMLElement {
  let deck = startDeck;
  const name = h('input', { class: 'text-input big', value: savedName(), placeholder: 'Your nickname', maxlength: '20', 'aria-label': 'Nickname' });
  const code = h('input', { class: 'text-input code-input', value: prefill, placeholder: '······', maxlength: '6', 'aria-label': 'Room code', autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false' });
  const go = (joining: boolean) => {
    const n = name.value.trim() || 'Player';
    saveName(n);
    if (!joining) return onGo(null, n, deck);
    const c = normalizeRoomCode(code.value);
    if (!isRoomCode(c)) return toast('Room codes are 6 letters and digits (no 0, O, 1, I or L).', 'warn');
    onGo(c, n, deck);
  };
  const join = h('button', { class: 'btn primary', onclick: () => go(true) }, 'Join');
  const ready = () => {
    code.value = normalizeRoomCode(code.value);
    join.toggleAttribute('disabled', !isRoomCode(code.value));
  };
  code.addEventListener('input', ready);
  code.addEventListener('keydown', (e) => e.key === 'Enter' && go(true));
  ready();
  const pic = h('div', { class: 'online-deck' });
  const draw = () => pic.replaceChildren(deckTile(deck, { hint: 'Change deck', onclick: () => void pickDeck(screen, deck, { title: 'Choose your deck' }).then((d) => { if (d) { deck = d; draw(); } }) }));
  draw();
  const screen = h('div', { class: 'screen setup-screen' },
    backdrop('soft'),
    h('div', { class: 'mk-page narrow' },
      screenHead('Play a friend', 'One of you opens a room and shares the code. No accounts needed.', onBack),
      h('div', { class: 'online' },
        h('div', { class: 'online-me rise', style: { '--i': '0' } as never }, pic, h('label', null, h('span', null, 'Nickname'), name)),
        h('div', { class: 'online-ways' },
          h('section', { class: 'way rise', style: { '--i': '1' } as never }, h('h3', null, 'Open a room'), h('p', null, 'You get a code and a link to send. Room for up to four players, computers included.'), h('button', { class: 'btn primary', onclick: () => go(false) }, 'Create room')),
          h('section', { class: 'way rise', style: { '--i': '2' } as never }, h('h3', null, 'Join a room'), h('p', null, 'Type the six characters your friend sent you.'), h('div', { class: 'join-row' }, code, join))))));
  requestAnimationFrame(() => (prefill || !name.value ? name : code).focus({ preventScroll: true }));
  return screen;
}

export class LobbyScreen {
  readonly el: HTMLElement;
  private body = h('div', { class: 'lobby-body' });
  private status = h('div', { class: 'conn-status' });
  private preloaded = false;
  private progress = h('div', { class: 'progress' }, h('div', { class: 'progress-fill' }));
  private progressLabel = h('div', { class: 'dim', style: 'font-size:12px;min-height:16px' });

  constructor(private game: RemoteGame, private onLeave: () => void) {
    this.el = h('div', { class: 'screen lobby-screen' },
      backdrop('soft'),
      h('div', { class: 'lobby-panel panel' }, this.status, this.body, h('div', { class: 'lobby-preload' }, this.progress, this.progressLabel)));
    this.render();
    void this.preloadArt();
  }

  /** Preload every enabled card's art while people gather, so nothing pops in mid-game (§5.2). */
  private async preloadArt(): Promise<void> {
    if (this.preloaded) return;
    this.preloaded = true;
    const defs = currentDefs();
    const urls: string[] = [artUrl('backs/battle', 'sm')!, artUrl('backs/resource', 'sm')!];
    for (const d of Object.values(defs)) if (d.enabled) for (const s of ['sm', 'md'] as const) { const u = artUrl(d.art, s); if (u) urls.push(u); }
    await preload(urls, (n, t) => {
      (this.progress.firstChild as HTMLElement).style.transform = `scaleX(${t ? n / t : 1})`;
      this.progressLabel.textContent = n < t ? `Preparing card art… ${n} / ${t}` : 'Card art ready.';
    });
  }

  setStatus(s: string): void {
    this.status.textContent = s === 'open' ? '' : s === 'reconnecting' ? 'Connection lost — reconnecting…' : s === 'connecting' ? 'Connecting…' : 'Disconnected';
    this.status.classList.toggle('bad', s !== 'open');
  }

  private balanceRow(lobby: LobbyState, host: boolean): HTMLElement {
    return balanceRowFor(lobby, host, this.game);
  }

  render(): void {
    const g = this.game;
    const lobby: LobbyState | null = g.lobby;
    const code = g.code;
    const link = `${location.origin}${location.pathname}?room=${code}`;
    const copy = (text: string, what: string) => {
      void navigator.clipboard?.writeText(text).then(() => toast(`${what} copied`), () => toast(text));
    };
    if (!lobby) {
      this.body.replaceChildren(h('h2', { class: 'h-display' }, `Room ${code}`), h('p', { class: 'dim' }, 'Connecting to the room…'), h('div', { class: 'row' }, h('button', { class: 'btn', onclick: this.onLeave }, 'Leave')));
      return;
    }
    const host = g.isHost;
    const me = g.mySeat;
    const filled = lobby.seats.every((s) => s.kind !== 'open');
    const seatRows = lobby.seats.map((s) => {
      const mine = s.seat === me;
      const right: Node[] = [];
      if (s.kind === 'open') {
        if (host) for (const lv of ['easy', 'normal', 'hard'] as const) right.push(h('button', { class: 'btn small', onclick: () => g.lobbyAction({ t: 'seatAi', seat: s.seat, level: lv }) }, `+ ${lv[0]!.toUpperCase()}${lv.slice(1)} AI`));
        // The last open seat can be removed again (never below 2 players).
        if (host && s.seat === lobby.seats.length - 1 && lobby.seats.length > 2) right.push(h('button', { class: 'btn small ghost', 'aria-label': `Remove seat ${s.seat + 1}`, title: 'Remove this seat', onclick: () => g.lobbyAction({ t: 'config', config: { seats: lobby.seats.length - 1 } }) }, '✕'));
        else if (me !== null) right.push(h('button', { class: 'btn small', onclick: () => g.lobbyAction({ t: 'takeSeat', seat: s.seat }) }, 'Sit here'));
      } else if (s.kind === 'ai' && host) right.push(h('button', { class: 'btn small ghost', onclick: () => g.lobbyAction({ t: 'seatAi', seat: s.seat, level: null }) }, 'Remove'));
      else if (s.kind === 'human' && host && !mine) right.push(h('button', { class: 'btn small ghost', onclick: () => g.lobbyAction({ t: 'kick', seat: s.seat }) }, 'Kick'));
      return h('div', { class: `lobby-seat${mine ? ' mine' : ''}`, style: { '--seat-color': SEAT_COLORS[s.seat] } as any },
        thumb(s.deckName, s.kind === 'open'),
        h('div', { class: 'seat-info' },
          h('div', { class: 'seat-name' }, s.kind === 'open' ? h('span', { class: 'faint' }, 'Open seat') : s.name, mine ? h('span', { class: 'tag' }, 'you') : null, s.isHost ? h('span', { class: 'tag host' }, 'host') : null),
          h('div', { class: 'seat-sub dim' }, s.kind === 'ai' ? `Computer · ${s.aiLevel} · ${s.deckName ?? ''}` : s.kind === 'human' ? `${s.deckName ?? 'no deck'} · ${s.connected ? (s.ready ? 'ready' : 'not ready') : 'offline'}` : '')),
        h('div', { class: 'seat-actions' }, ...right));
    });

    const cfg = lobby.config;
    const setCfg = (patch: Partial<RoomConfig>) => g.lobbyAction({ t: 'config', config: patch });
    const sel = (value: string | number, opts: [string | number, string][], on: (v: string) => void, disabled: boolean) =>
      h('select', { class: 'text-input small', disabled: disabled ? true : undefined, onchange: (e: Event) => on((e.target as HTMLSelectElement).value) }, ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(v) === String(value) ? true : undefined }, l)));
    const settings = h('div', { class: 'lobby-settings' },
      h('h3', null, host ? 'Room settings (you are the host)' : 'Room settings'),
      row('Players', host ? segmented([2, 3, 4].map((n) => ({ value: n, label: String(n) })), cfg.seats, (n) => setCfg({ seats: n }), 'Players') : h('div', { class: 'dim' }, String(cfg.seats))),
      row('Starting Lab HP', sel(cfg.startingHP, Array.from({ length: 11 }, (_, k) => [10 + k, String(10 + k)] as [number, string]), (v) => setCfg({ startingHP: Number(v) }), !host)),
      row('Dice', sel(cfg.diceVariant, [['standard', 'Standard'], ['noModifier', 'No modifier dice']], (v) => setCfg({ diceVariant: v as RoomConfig['diceVariant'] }), !host)),
      row('Time to respond with a Power', sel(cfg.trapWindowSec, Array.from({ length: 11 }, (_, k) => [k, `${k} s`] as [number, string]), (v) => setCfg({ trapWindowSec: Number(v) }), !host)),
      row('Fast windows', h('input', { type: 'checkbox', class: 'toggle', checked: cfg.fastWindows ? true : undefined, disabled: host ? undefined : true, onchange: (e: Event) => setCfg({ fastWindows: (e.target as HTMLInputElement).checked }) }), 'Skips players who cannot play anything — faster, but a pause then reveals that someone holds a Power.'),
      row('Turn timer', sel(cfg.turnTimerSec, [[0, 'Off'], [30, '30 s'], [60, '60 s'], [120, '120 s']], (v) => setCfg({ turnTimerSec: Number(v) }), !host)),
      this.balanceRow(lobby, host),
    );

    const mySeat = me !== null ? lobby.seats[me] : undefined;
    const decks = playableDecks();
    const now = decks.find((d) => d.name === mySeat?.deckName) ?? decks[0]!;
    const myDeck = h('div', { class: 'lobby-deck' }, deckTile(now, { hint: 'Change deck', onclick: () => void pickDeck(this.el, now, { title: 'Choose your deck' }).then((d) => { if (d) g.lobbyAction({ t: 'setDeck', deck: deckPayload(d) }); }) }));
    const mine = mySeat
      ? h('div', { class: 'lobby-me' },
          h('h3', null, 'You'),
          row('Nickname', h('input', { class: 'text-input small', value: mySeat.name, maxlength: '20', onchange: (e: Event) => g.lobbyAction({ t: 'setName', name: (e.target as HTMLInputElement).value }) })),
myDeck,
          host ? null : h('button', { class: `btn${mySeat.ready ? '' : ' primary'}`, onclick: () => g.lobbyAction({ t: 'ready', ready: !mySeat.ready }) }, mySeat.ready ? 'Not ready' : "I'm ready"))
      : h('div', { class: 'lobby-me' }, h('h3', null, 'Watching'), h('p', { class: 'dim' }, 'All seats are taken; you are a spectator.'));

    this.body.replaceChildren(
      h('div', { class: 'lobby-head' },
        h('div', null, h('div', { class: 'dim', style: 'font-size:13px;letter-spacing:.2em' }, 'ROOM CODE'), h('div', { class: 'room-code', 'aria-label': `Room code ${code.split('').join(' ')}` }, code)),
        h('div', { class: 'lobby-share' },
          h('button', { class: 'btn', onclick: () => copy(link, 'Invite link') }, 'Copy invite link'),
          h('button', { class: 'btn ghost', onclick: () => copy(code, 'Code') }, 'Copy code'))),
      h('div', { class: 'lobby-grid' },
        h('div', { class: 'lobby-seats' }, h('h3', null, `Players (${lobby.seats.filter((s) => s.kind !== 'open').length}/${lobby.seats.length})`), ...seatRows,
          host && lobby.phase !== 'game' && lobby.seats.length < 4
            ? h('button', { class: 'btn ghost add-seat', onclick: () => g.lobbyAction({ t: 'config', config: { seats: lobby.seats.length + 1 } }) }, `+ Add a seat (up to 4) — for another friend or a computer player`)
            : null),
        h('div', null, mine, settings)),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: this.onLeave }, 'Leave room'),
        host
          ? h('button', { class: 'btn primary', disabled: filled ? undefined : true, title: filled ? '' : 'Fill every seat with a player or the computer', onclick: () => g.lobbyAction({ t: 'start' }) }, filled ? 'Start game' : 'Waiting for players…')
          : h('div', { class: 'dim' }, 'The host starts the game.')),
    );
  }
}

function balanceRowFor(lobby: LobbyState, host: boolean, g: RemoteGame): HTMLElement {
  const b = lobby.balance ?? null;
  const mine = activeBalance();
  const details = b ? h('div', { class: 'lobby-balance-changes dim' }, ...b.changes.slice(0, 8).map((c) => h('div', null, c)), b.changes.length > 8 ? h('div', null, `…and ${b.changes.length - 8} more`) : null) : null;
  let control: HTMLElement;
  if (host && lobby.phase !== 'game') {
    const opts: [string, string][] = [['std', 'Standard cards']];
    if (mine) opts.push(['mine', `My balance: ${mine.name}`]);
    const current = b ? (mine && b.name === mine.name ? 'mine' : 'other') : 'std';
    if (current === 'other') opts.push(['other', `${b!.name}`]);
    control = h('select', { class: 'text-input small', onchange: (e: Event) => {
      const v = (e.target as HTMLSelectElement).value;
      if (v === 'std') g.lobbyAction({ t: 'setBalance', balance: null });
      else if (v === 'mine' && mine) g.lobbyAction({ t: 'setBalance', balance: mine });
    } }, ...opts.map(([v, l]) => h('option', { value: v, selected: v === current ? true : undefined }, l)));
  } else control = h('div', { class: b ? 'tag' : 'dim' }, b ? b.name : 'Standard cards');
  const hint = b ? `${b.cards} card${b.cards === 1 ? '' : 's'} changed for everyone in this room.` : host && !mine ? 'Make a balance in the developer card editor to playtest it here.' : undefined;
  return h('div', null, row('Card balance', control, hint), details);
}

/** The deck a player brings, as a small picture. */
function thumb(deckName: string | null | undefined, open: boolean): HTMLElement {
  const deck = open ? undefined : playableDecks().find((d) => d.name === deckName);
  return h('span', { class: 'seat-thumb' }, deck ? coverArt(deckLook(deck).cover) : h('span', { class: 'cover' }, open ? '+' : '?'));
}

function row(label: string, control: HTMLElement, hint?: string): HTMLElement {
  const target = control.matches('input, select, textarea') ? control : control.querySelector('input, select, textarea');
  if (target && !target.getAttribute('aria-label')) target.setAttribute('aria-label', label);
  return h('div', { class: 'set-row' }, h('label', { class: 'set-label' }, label, hint ? h('span', { class: 'set-hint' }, hint) : null), control);
}
