import type { Command, GameEvent, Plan, Seat } from '@psi-wars/shared';
import { battleOdds, chooseCommand, seedRng, waveBonuses, type BattleOdds, type GameView, type LegalView, type RngState } from '@psi-wars/engine';
import { artUrl } from '../assets';
import { Fx } from '../anim/fx';
import { PowerFx } from '../anim/power-fx';
import { Presenter, type BatchStart } from '../anim/present';
import { EASE, Timeline } from '../anim/timeline';
import { flipFrom, toStage } from '../anim/flip';
import { Reel, SEEN_FIRST } from '../anim/reel';
import { rules } from '../data';
import { Board, SEAT_COLORS, type CardCtx } from '../render/board';
import { renderBreakdown } from '../render/breakdown';
import { createCardEl, updateOverlays } from '../render/card';
import { eventLine, Namer } from '../render/log';
import { onSettings, settings, speedFactor } from '../settings';
import type { Arena } from '../battle3d/arena';
import type { GameSource } from '../game/source';
import { Controller } from './controller';
import { choicePanel, splitLeft, type TableChoice } from './choice-panel';
import { DragManager } from './drag';
import { OddsHud, sideOf } from './odds-hud';
import { Aim, type AimKind } from './arrows';
import { h, svg, toast, whose } from './dom';
import { cardChoice, cardList, openModal } from './modals';
import { readable } from './reader';
import { Preview } from './preview';
import { rulesReference } from './rules';
import type { Tutorial } from './tutorial';

const RETICLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.5v6M12 16.5v6M1.5 12h6M16.5 12h6" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2.4"/></svg>';
const PHASES = ['replenish', 'draw', 'creation', 'battle', 'cleanup'] as const;
const PHASE_LABEL = { replenish: 'Replenish', draw: 'Draw', creation: 'Create', battle: 'Battle', cleanup: 'Cleanup' };
const STEP_LABEL: Record<string, string> = { declareAttackers: 'attackers', declareBlockers: 'blockers', power: 'Power cards', cyborg: 'Cyborg abilities', determination: 'dice' };

export interface GameScreenOpts {
  onExit: () => void;
  onRematch?: () => void;
  openSettings?: (host: HTMLElement) => void;
  /** Seed for the computer players' choices (the tutorial uses a fixed one). */
  aiSeed?: string;
  /** Guided-game overlay, fed the current state after every settled render. */
  tutorial?: Tutorial;
  /** Whose perspective to draw (replays); default: the first local seat, else the public view. */
  viewer?: Seat | null;
  /** Replays: no Concede, no actions. */
  readOnly?: boolean;
}

/**
 * The game screen.
 * - Presentation: each batch of engine events is played on the animation timeline against a
 *   board already rendered in its final state (see anim/present.ts). Click or Space
 *   fast-forwards; batches queue, so input is never blocked.
 * - Hot-seat: the board is drawn for `viewer`; when a decision passes to a different local
 *   human, a curtain hides everything (after the current player has seen the results).
 */
export class GameScreen {
  readonly el: HTMLElement;
  private board: Board;
  private controller: Controller;
  private preview = new Preview();
  private namer: Namer;
  private viewer: Seat | null;
  private curtainFor: Seat | null = null;
  /** The main button's wording as last drawn (a new one slides in). */
  private mainLabel = '';
  private turnBox = h('div', { class: 'turn-box' });
  private promptBox = h('div', { class: 'prompt-box', 'aria-live': 'polite' });
  /** What to do now: the only panel always on screen. */
  private dock = h('aside', { class: 'dock' }, h('div', { class: 'dock-panel' }, this.turnBox, this.promptBox));
  private breakdownHost = h('div');
  private logEl = h('div', { class: 'log', role: 'log', 'aria-label': 'Battle log' });
  /** Last battle and log: there when asked for. */
  private history = h('aside', { class: 'history panel', 'aria-label': 'History' }, this.breakdownHost, this.logEl);
  private historyBtn = h('button', { class: 'btn small ghost history-btn', title: 'Battle log and last battle (H)', 'aria-expanded': 'false', onclick: () => this.toggleHistory() }, 'History');
  private odds = new OddsHud(() => this.markOdds());
  private oddsBtn = h('button', { class: 'btn small ghost odds-btn', title: 'Battle odds: who would win? (O)', 'aria-expanded': 'false', onclick: () => this.toggleOdds() }, 'Odds');
  private layer = h('div', { class: 'anim-layer', 'aria-hidden': 'true' });
  private tethers = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private aim = new Aim();
  /** From the card waiting to resolve to what it is aimed at. */
  private pending = new Aim();
  private resolving: string | null = null;
  private events: GameEvent[] = [];
  private lastBattle: GameEvent | null = null;
  private lastStruck = 0;
  private battleShown: GameEvent | null = null;
  private logCap: number | null = null;
  private unsub: () => void;
  private unsubSettings: () => void;
  private unsubPlans: () => void;
  private resultsShown = false;
  private keyHandler = (e: KeyboardEvent) => this.onKey(e);
  private tl = new Timeline();
  private fx = new Fx();
  private power = new PowerFx(this.tl);
  private presenter: Presenter;
  private drag: DragManager;
  /** Updates waiting to be played, each with the table as it stood then (later ones must not show early). */
  private queue: { events: GameEvent[]; view: GameView }[] = [];
  private now: GameView | null = null;
  private playing = false;
  private dirty = false;
  private timer: { key: string; deadline: number; id: number; els: HTMLElement[] } | null = null;
  private aiTimer = 0;
  /** The batch being played: the table shows only what has happened so far. */
  private reel: Reel | null = null;
  private shown = -1;
  /** Strengths as the table shows them at the event now playing. */
  private statsNow: GameView['unitStats'] | null = null;

  /** Bring the table up to event `i` (true if anything on it may have changed). */
  private stageTo(i: number, test = false): boolean {
    if (!this.reel?.cut(this.shown, i)) return false;
    if (test) return true;
    this.shown = i;
    const now = this.reel.at(i);
    this.statsNow = now.unitStats;
    this.drawTable(now);
    return true;
  }

  private drawTable(view: GameView): void {
    this.board.render(view);
    this.decorateExtras(view);
    this.renderSide(view, null);
  }
  private aiKey = '';
  private aiRng: RngState = seedRng(`ai-${Math.random()}`);

  constructor(private source: GameSource, initialEvents: GameEvent[], private opts: GameScreenOpts) {
    this.namer = new Namer(() => this.source.view(null).defs);
    const firstLocal = source.seats.find((s) => s.kind === 'local');
    this.viewer = opts.viewer !== undefined ? opts.viewer : firstLocal?.seat ?? null;
    this.board = new Board({
      decorate: (el, ctx) => this.controller.decorate(el, ctx),
      click: (ctx, ev) => {
        if (this.drag.consumeClick()) return;
        if (this.odds.picking && ['lab', 'battle', 'hand', 'equip'].includes(ctx.zone)) return this.odds.take(ctx.uid, ctx.owner === (this.viewer ?? 0));
        // A click while an animation is finishing skips it AND still counts as the choice.
        if (this.playing) {
          // The press before this click has just skipped one moment: leave it at that
          if (performance.now() - this.hurried < 800) return;
          this.deferredClick = { ctx, ev };
          this.tl.skip();
          return;
        }
        // Already handled by the press that skipped an animation.
        if (this.replayed && this.replayed.uid === ctx.uid && performance.now() - this.replayed.at < 800) return;
        void this.controller.click(ctx, ev);
      },
      hover: (ctx, el) => this.hover(ctx, el),
      openDiscard: (seat) => this.openDiscard(seat),
      tentativeBlocks: () => this.pickedBlocks(),
      tentativeAttacks: () => this.pickedAttacks(),
      considered: () => !!this.watching(),
      socket: (uid) => !this.drag.consumeClick() && this.controller.socket(uid),
      blocking: () => this.controller.blocking(),
      forecast: (a, b) => this.forecastBar(a, b),
      note: () => this.controller.note() ?? this.watchNote(),
      alwaysChips: () => settings().alwaysChips,
    });
    this.tethers.classList.add('tether-layer');
    const menuBtn = h('button', { class: 'btn small ghost game-menu-btn', 'aria-label': 'Game menu', onclick: () => this.openMenu() }, '☰ Menu');
    this.el = h('div', { class: 'game-screen' }, this.board.root, this.dock, h('div', { class: 'corner' }, this.oddsBtn, this.historyBtn, menuBtn), this.history, this.odds.el, this.tethers, this.fx.canvas, this.power.canvas, this.layer, this.pending.el, this.aim.el, this.preview.el);
    const bg = artUrl('ui/menu-bg', '1920');
    if (bg) this.el.style.setProperty('--menu-bg', `url(${bg})`);
    this.controller = new Controller(this.el, (cmd) => this.send(cmd), () => this.refreshMoving(), (s) => this.nameOf(s));
    this.drag = new DragManager(this.el, this.board, this.controller, this.tl, {
      aim: (from, x, y, target, kind) => this.drawAim(from, x, y, target, kind),
      done: () => this.aim.hide(),
      peek: (uid, over) => this.peek(uid, over),
      odds: (a, b) => this.dropOdds(a, b),
      busy: () => this.busy,
    });
    this.presenter = new Presenter({
      board: this.board,
      tl: this.tl,
      fx: this.fx,
      power: this.power,
      layer: this.layer,
      shakeEl: this.el,
      names: (s) => this.nameOf(s),
      stats: () => this.statsNow,
      onEvent: (i) => this.revealUpTo(i),
      stage: (i) => this.stageTo(i),
      onBattle: (ev) => this.showBattle(ev),
      caption: (ev) => {
        this.namer.learnEvent(ev);
        return eventLine(ev, (s) => this.nameOf(s), this.namer, this.lastView?.viewer ?? null, 'normal');
      },
      captionHost: this.dock,
      resolving: (uid) => {
        this.resolving = uid;
        this.pending.hide();
      },
      arena: () => this.arena,
    });
    if (opts.aiSeed) this.aiRng = seedRng(opts.aiSeed);
    if (opts.tutorial) this.el.append(opts.tutorial.el);
    this.events.push(...initialEvents);
    this.unsub = source.onUpdate((u) => {
      this.queue.push({ events: u.events, view: source.view(this.curtainFor !== null ? null : this.viewer) });
      void this.pump();
    });
    this.unsubPlans = source.onPlan?.((seat, plan) => {
      this.watch = { seat, plan };
      if (!this.playing) this.refreshMoving();
    }) ?? (() => {});
    this.unsubSettings = onSettings(() => this.applyLocalSettings());
    this.applyLocalSettings();
    document.addEventListener('keydown', this.keyHandler);
    // A press skips what is showing, twice in a row everything (capture: the press does nothing else).
    this.el.addEventListener('pointerdown', (e) => {
      if (this.playing && this.tl.busy) {
        // Skipping redraws the board, and the browser drops a click whose card moved between
        // press and release; so the press that skips also counts as the click on that card.
        const card = (e.target as Element).closest('.card') as (HTMLElement & { __ctx?: CardCtx }) | null;
        const pick = !!card?.__ctx && !this.drag.active && !this.el.querySelector('.battle-stage');
        if (pick) this.deferredClick = { ctx: card.__ctx!, ev: e as unknown as MouseEvent };
        this.hurry(pick);
        e.stopPropagation();
        e.preventDefault();
      }
    }, true);
    this.el.addEventListener('pointerdown', (e) => (e.target as Element).closest('.card') && this.holdOpen());
    // Hold any face-up card on the table to read it. (A press while something is playing skips it instead.)
    readable(this.el, {
      drags: true,
      read: (target) => {
        const uid = (target.closest('.card') as HTMLElement | null)?.dataset.uid;
        if (!uid || this.curtainFor !== null || (this.playing && this.tl.busy)) return null;
        const view = this.tableView();
        const def = view.defs[view.cards[uid]?.cardId ?? ''];
        return def ? { def, stats: view.unitStats[uid] } : null;
      },
    });
    // The card under the pointer, and its zoomed copy, lean toward it with a moving shine.
    this.el.addEventListener('pointermove', (e) => {
      const card = (e.target as Element).closest('.card') as HTMLElement | null;
      if (!card || this.drag.active) return;
      const r = card.getBoundingClientRect();
      const fx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      const fy = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      this.preview.tilt({ x: fx, y: fy });
      if (!card.closest('.hand.fan')) return;
      card.style.setProperty('--ry', `${((fx - 0.5) * 18).toFixed(1)}deg`);
      card.style.setProperty('--rx', `${((0.5 - fy) * 14).toFixed(1)}deg`);
      card.style.setProperty('--mx', `${(fx * 100).toFixed(0)}%`);
      card.style.setProperty('--my', `${(fy * 100).toFixed(0)}%`);
    });
    // Click-to-block: the picked unit's arrow follows the pointer to the attacker it will meet.
    this.el.addEventListener('pointermove', (e) => {
      if (this.drag.active) return;
      const uid = this.controller.aiming;
      const from = uid ? this.board.elements().get(uid) : undefined;
      if (!from || e.pointerType === 'touch') {
        if (this.aim.on) this.aim.hide();
        return;
      }
      // Over the panel that lists the choices there is nothing to aim at
      if ((e.target as Element).closest('.pick-panel, .dock')) return this.aim.hide();
      const over = (e.target as Element).closest(this.controller.aimingKind === 'attack' ? '.area.can-attack' : '.card.target, .socket.open') as HTMLElement | null;
      this.drawAim(from, e.clientX, e.clientY, over, this.controller.aimingKind);
    });
    // A staged spell can target a Lab: click anywhere on that player's area (not on a card).
    this.el.addEventListener('click', (e) => {
      const st = this.controller.staged();
      const t = e.target as Element;
      if (t.closest('.card, button, .spell-stage')) return;
      const area = t.closest('.area') as HTMLElement | null;
      if (!st) return void (area && !this.playing && !this.drag.consumeClick() && this.controller.attackSeat(Number(area.dataset.seat)));
      const key = area ? `lab:${area.dataset.seat}` : '';
      if (area && st.play.targets?.includes(key)) this.controller.chooseTarget(key);
    });
    queueMicrotask(() => this.refresh());
  }

  // ---------- spell staging (Change Request 1) ----------

  private spellStage: HTMLElement | null = null;

  /**
   * A targeted Power card waits large at the right of the battlefield: hover a target to aim
   * (red lightning), click to lock it in, then Confirm — or Cancel back to aiming / to the hand.
   */
  private renderSpellStage(view: GameView): void {
    const st = this.curtainFor === null ? this.controller.staged() : null;
    for (const p of view.players) {
      const area = this.board.areaFor(p.seat)?.root;
      if (!area) continue;
      const key = `lab:${p.seat}`;
      const isT = !!st && !!st.play.targets?.includes(key);
      area.classList.toggle('lab-target', isT && !st!.chosen);
      area.classList.toggle('lab-locked', !!st && st.chosen === key);
    }
    this.el.classList.toggle('spell-mode', !!st);
    if (!st) {
      const old = this.spellStage;
      this.spellStage = null;
      if (old) {
        if (this.tl.instant) old.remove();
        else this.tl.done(this.tl.animate(old, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(60px) scale(0.6)' }], { duration: 200, easing: EASE.inQuad, fill: 'forwards' })).then(() => old.remove());
      }
      return;
    }
    const key = `${st.play.uid}:${st.chosen ?? ''}`;
    if (this.spellStage?.dataset.key === key) return;
    const wasOpen = !!this.spellStage;
    this.spellStage?.remove();
    const def = view.defs[st.play.cardId]!;
    const card = createCardEl(null, def, { size: 'lg' });
    updateOverlays(card, def);
    card.style.setProperty('--w', '250px');
    const tName = st.chosen ? (st.chosen.startsWith('lab:') ? `${whose(this.nameOf(Number(st.chosen.slice(4))))} Lab` : view.defs[view.cards[st.chosen]!.cardId]?.name ?? 'that unit') : null;
    const actions = st.chosen
      ? [h('button', { class: 'btn primary', onclick: () => this.controller.confirmSpell() }, '⚡ Confirm'), h('button', { class: 'btn', onclick: () => this.controller.unchoose() }, 'Cancel')]
      : [h('button', { class: 'btn', onclick: () => this.controller.cancel() }, 'Cancel — back to hand')];
    const stage = h('div', { class: `spell-stage${st.chosen ? ' locked' : ''}`, dataset: { key } },
      h('div', { class: 'ss-card' }, card),
      h('div', { class: 'ss-text' }, st.chosen ? `Target: ${tName}` : 'Hover to aim · click a target'),
      h('div', { class: 'ss-actions' }, ...actions));
    this.el.appendChild(stage);
    this.spellStage = stage;
    if (!wasOpen && !this.tl.instant) {
      const src = this.el.querySelector(`.hand .card[data-uid="${CSS.escape(st.play.uid)}"]`);
      const sr = this.board.dropped?.uid === st.play.uid ? this.board.dropped.from : src ? toStage(src.getBoundingClientRect()) : null;
      const dr = toStage(stage.getBoundingClientRect());
      const dx = sr ? sr.cx - dr.cx : 0;
      const dy = sr ? sr.cy - dr.cy : 300;
      this.tl.animate(stage, [{ transform: `translate(${dx}px, ${dy}px) scale(0.66)`, opacity: 0.85 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: EASE.outQuint });
    } else if (!this.tl.instant) {
      this.tl.animate(stage, [{ transform: 'scale(1.04)' }, { transform: 'none' }], { duration: 180, easing: EASE.outCubic });
    }
  }

  // ---------- who to attack (3-4 players) ----------

  /** Every opponent wears a button to be attacked with; the one you chose is framed and says so. */
  private markTargets(view: GameView): void {
    const at = this.curtainFor === null ? this.controller.aimAt() : null;
    const sent = [...this.controller.tentativeAttacks().values()];
    for (const p of view.players) {
      const area = this.board.areaFor(p.seat)?.root;
      if (!area) continue;
      const can = !!at?.seats.includes(p.seat);
      const on = can && at!.chosen === p.seat && !at!.waiting;
      area.classList.toggle('can-attack', can);
      area.classList.toggle('attack-target', on);
      area.classList.toggle('asking', can && (at!.waiting || at!.chosen === null));
      let tag = area.querySelector<HTMLElement>(':scope > .atk-tag');
      if (!can) {
        tag?.remove();
        continue;
      }
      if (!tag) area.append((tag = h('button', { class: 'atk-tag', onclick: () => !this.playing && this.controller.attackSeat(p.seat) }, svg(RETICLE), h('span'), h('b'))));
      const n = sent.filter((s) => s === p.seat).length;
      tag.querySelector('span')!.textContent = `${on ? 'Attacking' : 'Attack'} ${p.name}`;
      tag.querySelector('b')!.textContent = n ? String(n) : '';
      tag.setAttribute('aria-pressed', String(on));
      tag.title = n ? `${n} of your units ${n === 1 ? 'goes' : 'go'} there` : '';
    }
  }

  // ---------- choices on the table ----------

  private choiceEl: HTMLElement | null = null;

  /** Moving Equipment or picking a unit: the options light up on the table, the panel spells them out. */
  private renderChoice(view: GameView): void {
    const c = this.curtainFor === null ? this.controller.choice() : null;
    this.el.classList.toggle('choosing', !!c);
    const key = c ? `${view.commandCount}:${c.title}:${c.picked ?? ''}` : '';
    if ((this.choiceEl?.dataset.key ?? '') === key) return;
    const old = this.choiceEl;
    this.choiceEl = null;
    old?.remove();
    if (!this.controller.aiming) this.aim.hide();
    this.showSplit(view, c, null);
    if (!c) return;
    const panel = choicePanel(view, c, {
      pick: (uid) => this.controller.pick(uid),
      point: (uid) => {
        for (const el of this.board.elements().values()) el.classList.toggle('pointed', !!uid && el.dataset.uid === uid);
        this.showSplit(view, c, uid);
      },
    });
    panel.dataset.key = key;
    this.el.appendChild(panel);
    this.choiceEl = panel;
    if (!old && !this.tl.instant) this.tl.animate(panel, [{ opacity: 0, transform: 'translateX(40px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: EASE.outQuint });
  }

  /** A hurt Stack: each card says what it loses if it is picked; pointing at one shows what that means for both. */
  private showSplit(view: GameView, c: TableChoice | null, first: string | null): void {
    for (const [uid, el] of this.board.elements()) {
      if (!c?.spread?.[uid]) {
        el.querySelector(':scope > .split-tag')?.remove();
        continue;
      }
      const { take, left } = splitLeft(view, c.spread, first ?? uid, uid);
      let tag = el.querySelector<HTMLElement>(':scope > .split-tag');
      if (!tag) el.append((tag = h('span', { class: 'split-tag' })));
      tag.replaceChildren(h('b', null, take ? `−${take}` : 'Unhurt'), h('small', null, first ? `${left} Physical left` : 'if you pick it'));
      tag.classList.toggle('none', !take);
    }
  }

  /** True while a batch of events is still animating. */
  get busy(): boolean {
    return this.playing || this.queue.length > 0;
  }

  destroy(): void {
    if (this.timer) clearInterval(this.timer.id);
    clearTimeout(this.aiTimer);
    clearTimeout(this.hoverTimer);
    this.unsub();
    this.unsubPlans();
    clearTimeout(this.watchTimer);
    this.unsubSettings();
    this.tl.skip();
    this.presenter.finish();
    this.fx.clear();
    this.power.clear();
    this.controller.dispose();
    this.drag.dispose();
    document.removeEventListener('keydown', this.keyHandler);
    this.el.remove();
  }

  private arena: Arena | null = null;
  private arenaAsked = false;
  /** Fetch the 3D battlefield in the background; battles use the flat version until it is ready. */
  private loadArena(): void {
    if (this.arenaAsked || !settings().battles3d || speedFactor() === 0) return;
    this.arenaAsked = true;
    setTimeout(() => {
      import('../battle3d/arena').then((m) => m.Arena.get()).then((a) => (this.arena = a), (e) => console.warn('3D battles could not load:', e));
    }, 1200);
  }

  private applyLocalSettings(): void {
    const s = settings();
    this.loadArena();
    this.preview.enabled = s.zoomOnHover;
    this.el.classList.toggle('zoom', s.zoomOnHover);
    this.preview.size = s.zoomSize;
    this.el.classList.toggle('still', speedFactor() === 0 || matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (!this.playing) this.render();
  }

  private nameOf(seat: unknown): string {
    if (typeof seat !== 'number') return '?';
    return this.source.seats[seat]?.name ?? `Player ${seat + 1}`;
  }

  private async send(cmd: Command): Promise<boolean> {
    if (this.viewer === null) return false;
    const r = await this.source.send(this.viewer, cmd);
    if (!r.ok) toast(`Not allowed: ${r.error}`, 'error');
    return r.ok;
  }

  // ---------- presentation queue ----------

  private deferredClick: { ctx: CardCtx; ev: MouseEvent } | null = null;
  private replayed: { uid: string; at: number } | null = null;

  private async pump(): Promise<void> {
    if (this.playing) return;
    this.playing = true;
    // The table holds still while something is being played out
    this.el.classList.add('busy');
    this.pending.hide();
    this.resolving = null;
    // A card being played takes its zoom with it
    if (this.preview.el.classList.contains('from-hand')) {
      clearTimeout(this.hoverTimer);
      this.preview.hide();
    }
    try {
      while (this.queue.length) {
        const { events, view } = this.queue.shift()!;
        this.now = view;
        await this.present(events);
      }
    } finally {
      this.playing = false;
      this.reel = null;
      this.now = null;
      this.tl.settle();
      this.el.classList.remove('busy');
    }
    this.refresh();
    if (this.drag.holding) this.drag.flyBack();
    const d = this.deferredClick;
    this.deferredClick = null;
    if (d && d.ctx.uid) {
      // Re-find the card's current context (the board was re-rendered).
      const el = this.board.elements().get(d.ctx.uid) as (HTMLElement & { __ctx?: CardCtx }) | undefined;
      if (el?.__ctx) {
        this.replayed = { uid: d.ctx.uid, at: performance.now() };
        void this.controller.click(el.__ctx, d.ev);
      }
    }
  }

  private async present(batch: GameEvent[]): Promise<void> {
    const viewer = this.curtainFor !== null ? null : this.viewer;
    const before = this.source.eventsFor(this.events, viewer).length;
    this.events.push(...batch);
    if (this.curtainFor !== null) {
      this.render();
      return;
    }
    const visible = this.source.eventsFor(batch, viewer);
    const prevView = this.lastView;
    const start: BatchStart = {
      before: this.board.snapshot(),
      anchors: new Map(this.source.seats.map((s) => [s.seat, this.board.anchors(s.seat)!] as const).filter(([, a]) => !!a)),
      hp: new Map(prevView ? prevView.players.map((p) => [p.seat, p.labHP] as const) : []),
    };
    for (const [seat, hp] of start.hp) this.board.hpOverride.set(seat, hp);
    this.logCap = before;
    this.logCapBase = before;
    this.battleShown = this.lastBattle;
    const final = this.viewNow(viewer);
    if (prevView && prevView.viewer === final.viewer && !this.tl.instant && visible.length) {
      this.statsNow = prevView.unitStats;
      this.reel = new Reel(prevView, final, visible);
      // The first event is already happening; a death is shown before the card goes
      this.shown = SEEN_FIRST.has(visible[0]!.type) ? -1 : 0;
    }
    this.render();
    const played = this.presenter.play(visible, start, this.lastView!, viewer);
    if (this.drag.holding && this.board.elementFor(this.drag.holding)?.dataset.zone !== 'hand') this.drag.release();
    await played;
    this.statsNow = null;
    this.reel = null;
    this.logCap = null;
    this.logCapBase = null;
    this.battleShown = null;
    this.render();
  }

  /** Reveal log lines in step with the animation: event i of the batch is now playing. */
  private revealUpTo(i: number): void {
    if (this.logCapBase === null) return;
    this.logCap = this.logCapBase + i + 1;
    this.renderLog();
  }

  private logCapBase: number | null = null;

  private showBattle(ev: GameEvent): void {
    this.battleShown = ev;
    this.renderBreakdown(true);
  }

  // ---------- perspective / curtain ----------

  /** After a choice of yours (not an engine event): cards glide to where they now stand. */
  private refreshMoving(): void {
    if (this.playing || this.tl.instant) return this.refresh();
    const before = this.board.snapshot();
    this.refresh();
    if (this.playing) return;
    for (const [uid, el] of this.board.elements()) {
      const b = before.get(uid);
      if (b && ['lab', 'battle', 'equip'].includes(el.dataset.zone ?? '') && ['lab', 'battle', 'equip'].includes(b.zone ?? '')) flipFrom(this.tl, el, b, { duration: 300, easing: EASE.outQuint });
    }
    if (!this.controller.aiming) this.aim.hide();
    // A dropped attacker is in line now, a dropped spell is up on its stand; a unit still being paid for waits
    const held = this.drag.holding;
    if (held && (this.board.elementFor(held)?.dataset.zone !== 'hand' || this.controller.staged())) this.drag.release();
  }

  /** Decide perspective / curtain, then render. Deferred while a batch is playing. */
  private refresh(): void {
    if (this.playing) {
      this.dirty = true;
      return;
    }
    this.dirty = false;
    const pub = this.source.view(null);
    if (pub.result) {
      this.el.querySelector('.curtain')?.remove();
      this.curtainFor = null;
      this.render();
      if (!this.resultsShown) {
        this.resultsShown = true;
        this.showResults(pub);
      }
      return;
    }
    const p = pub.prompt;
    const owner = p && this.source.seats[p.seat]?.kind === 'local' ? p.seat : null;
    const locals = this.source.seats.filter((s) => s.kind === 'local').length;
    if (owner !== null && owner !== this.viewer) {
      if (locals > 1) {
        if (this.curtainFor !== owner) this.showCurtain(owner);
        else this.render();
        return;
      }
      this.viewer = owner;
    }
    if (this.curtainFor !== null && (owner === null || owner === this.viewer)) {
      this.el.querySelector('.curtain')?.remove();
      this.curtainFor = null;
    }
    this.render();
  }

  private showCurtain(seat: Seat): void {
    this.curtainFor = seat;
    this.preview.hide();
    this.render();
    this.el.querySelector('.curtain')?.remove();
    const logo = artUrl('ui/logo', 'md');
    const btn = h('button', { class: 'btn primary', style: 'font-size:20px;padding:14px 34px' }, `I am ${this.nameOf(seat)} — show my hand`);
    const curtain = h(
      'div',
      { class: 'curtain', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Pass to ${this.nameOf(seat)}` },
      h('div', { class: 'inner' }, logo ? h('img', { class: 'logo', src: logo, alt: '' }) : null, h('h1', { style: { color: SEAT_COLORS[seat] } }, `Pass to ${this.nameOf(seat)}`), h('p', null, 'Hidden information: only the named player should look at the screen.'), btn),
    );
    btn.addEventListener('click', () => {
      curtain.remove();
      this.curtainFor = null;
      const p = this.source.view(null).prompt;
      this.viewer = p && this.source.seats[p.seat]?.kind === 'local' ? p.seat : seat;
      this.refresh();
    });
    this.el.appendChild(curtain);
    requestAnimationFrame(() => btn.focus({ preventScroll: true }));
  }

  // ---------- rendering ----------

  private lastView: GameView | null = null;

  /** The game as the table shows it right now: never ahead of what is still being played out. */
  private tableView(): GameView {
    return this.reel ? this.reel.at(this.shown) : this.planned(this.lastView ?? this.source.view(this.viewer));
  }

  /** While attackers are being picked, each shows the strength it will have if exactly these attack. */
  private planned(view: GameView): GameView {
    const picked = [...this.pickedAttacks().keys()].flatMap((u) => [u, view.cards[u]?.stackPartner ?? u]);
    const seat = view.cards[picked[0] ?? '']?.owner;
    if (seat === undefined) return view;
    const unitStats = { ...view.unitStats };
    for (const [u, n] of Object.entries(waveBonuses(view, seat, [...new Set(picked)]))) {
      const st = unitStats[u];
      if (st && st.physical !== 'X') unitStats[u] = { ...st, physical: st.physical + n, temp: { ...st.temp, physical: (st.temp?.physical ?? 0) + n } };
    }
    return { ...view, unitStats };
  }

  /** The table after the update now playing, or the newest one. */
  private viewNow(viewer: Seat | null): GameView {
    return this.now && this.now.viewer === viewer ? this.now : this.source.view(viewer);
  }

  render(): void {
    const curtained = this.curtainFor !== null;
    const viewer = curtained ? null : this.viewer;
    const view = this.viewNow(viewer);
    this.lastView = view;
    this.namer.learn(view);
    // Decisions wait until the animations showing how we got here have finished (a re-roll
    // prompt must not cover the dice it is about).
    const legal: LegalView | null = !curtained && !this.playing && viewer !== null && view.prompt?.seat === viewer ? this.inOrder(view, this.source.legal(viewer)) : null;
    this.controller.sync(view, curtained ? null : legal);
    const shown = this.reel ? this.reel.at(this.shown) : this.planned(view);
    this.board.render(shown);
    this.decorateExtras(shown);
    this.renderSpellStage(view);
    this.markTargets(view);
    this.renderChoice(view);
    this.renderSide(shown, legal);
    this.board.root.toggleAttribute('inert', curtained);
    this.syncTimer(view, legal);
    this.tellServer(view, legal);
    this.maybeRunAi();
    if (this.opts.tutorial && !this.playing && !curtained && viewer !== null) {
      this.opts.tutorial.update({ view, legal, events: this.source.eventsFor(this.events, viewer), me: viewer });
    }
  }

  // ---------- online: when my countdown starts, and what everyone is picking ----------

  /** The question on screen now, and since when: a press meant for the animation before it must not answer it. */
  private asked = { key: '', at: 0, told: 0 };
  private heldOpen = '';

  private tellServer(view: GameView, legal: LegalView | null): void {
    const key = legal ? `${view.commandCount}:${legal.prompt.kind}` : '';
    const now = performance.now();
    if (key !== this.asked.key) this.asked = { key, at: now, told: 0 };
    if (!legal) return;
    // The countdown to respond starts when the question is really on this screen. (Asked again if that got lost.)
    if (legal.prompt.kind === 'priority' && this.source.shown && !this.source.deadline?.() && now - this.asked.told > 2000) {
      this.asked.told = now || 1;
      this.source.shown(view.commandCount);
      setTimeout(() => this.asked.key === key && !this.playing && this.tellServer(view, this.controller.legal), 2100);
    }
    this.sharePicks(view, legal);
  }

  /** Too soon after the question appeared to be an answer to it? */
  private tooSoon(): boolean {
    const since = performance.now() - this.asked.at;
    return since < (this.controller.legal?.prompt.kind === 'priority' ? 550 : performance.now() - this.hurried < 900 ? 400 : 0);
  }

  /** Looking at a card while the countdown runs stops it from running out under your hands (once per window). */
  private holdOpen(): void {
    const la = this.controller.legal;
    if (!la || la.prompt.kind !== 'priority' || this.heldOpen === this.asked.key || !this.source.hold || !this.source.deadline?.()) return;
    this.heldOpen = this.asked.key;
    this.source.hold(this.lastView!.commandCount);
  }

  private sharedPicks = '';
  private sharePicks(view: GameView, legal: LegalView): void {
    const k = legal.prompt.kind;
    if (!this.source.sharePlan || (k !== 'declareAttackers' && k !== 'declareBlockers')) return;
    const plan: Plan = { n: view.commandCount, attacks: [...this.controller.tentativeAttacks()], blocks: [...this.controller.tentativeBlocks()], held: k === 'declareBlockers' ? this.controller.aiming : null };
    const key = JSON.stringify(plan);
    if (key === this.sharedPicks) return;
    this.sharedPicks = key;
    this.source.sharePlan(plan);
  }

  /** What another player is picking at this moment (attackers or blockers they have not confirmed). */
  private watch: { seat: Seat; plan: Plan } | null = null;
  private watchTimer = 0;
  private watching(): Plan | null {
    const v = this.lastView;
    const w = this.watch;
    return w && v && !this.reel && v.commandCount === w.plan.n && v.prompt?.seat === w.seat && w.seat !== v.viewer ? w.plan : null;
  }

  private pickedAttacks(): Map<string, Seat> {
    const w = this.watching();
    return w ? new Map(w.attacks.filter(([u]) => this.lastView!.cards[u]?.zone === 'lab')) : this.controller.tentativeAttacks();
  }

  private pickedBlocks(): Map<string, string> {
    const w = this.watching();
    return w ? new Map(w.blocks.filter(([, u]) => this.lastView!.cards[u]?.zone === 'lab')) : this.controller.tentativeBlocks();
  }

  /** Is somebody else choosing attackers or blockers right now? */
  private chooser(): { seat: Seat; what: 'attackers' | 'blockers' } | null {
    const p = this.playing ? null : this.lastView?.prompt;
    if (!p || p.seat === this.lastView!.viewer || this.lastView!.result) return null;
    return p.kind === 'declareAttackers' ? { seat: p.seat, what: 'attackers' } : p.kind === 'declareBlockers' ? { seat: p.seat, what: 'blockers' } : null;
  }

  private watchNote(): { title: string; text: string } | null {
    const c = this.chooser();
    return c?.what === 'attackers' ? { title: `${this.nameOf(c.seat)} is choosing attackers`, text: 'You see each one as it is picked. Nothing is final until they confirm.' } : null;
  }

  private orderKey = '';
  /** Battles are fought left to right, in the order the attackers were lined up: nobody is asked again. */
  private inOrder(view: GameView, legal: LegalView | null): LegalView | null {
    if (legal?.prompt.kind !== 'battleOrder') return legal;
    const key = `${view.commandCount}:${legal.seat}`;
    const next = legal.prompt.options?.find((o) => o !== null);
    if (!next) return legal;
    if (key !== this.orderKey) {
      this.orderKey = key;
      queueMicrotask(() => void this.send({ type: 'ChooseFromList', choice: next }));
    }
    return null;
  }

  /** Online: show the server's countdown (response window / turn timer); the server acts on expiry. */
  private syncServerTimer(legal: LegalView | null): void {
    const d = this.source.deadline!();
    const key = d && legal && d.seat === legal.seat ? `${d.kind}:${d.at}` : '';
    if (!key) {
      if (this.timer) clearInterval(this.timer.id);
      this.timer = null;
      return;
    }
    if (this.timer?.key === key) {
      for (const el of this.timer.els) if (!el.isConnected) this.promptBox.append(el);
      return;
    }
    if (this.timer) clearInterval(this.timer.id);
    const total = Math.max(1, d!.at - Date.now());
    const bar = h('div', { class: 'timer-bar' }, h('div', { class: 'timer-fill' }));
    const label = h('div', { class: 'timer-label' });
    this.promptBox.append(bar, label);
    const tick = () => {
      const left = Math.max(0, d!.at - Date.now());
      (bar.firstChild as HTMLElement).style.transform = `scaleX(${left / total})`;
      label.textContent = d!.kind === 'response' ? `Response window ${Math.ceil(left / 1000)} s` : `${Math.ceil(left / 1000)} s`;
    };
    this.timer = { key, deadline: d!.at, id: window.setInterval(tick, 200), els: [bar, label] };
    tick();
  }

  /**
   * Computer seats in local games act after the animation queue settles, with a short
   * delay (scaled by the animation speed) so a human can follow (spec C5).
   */
  private maybeRunAi(): void {
    if (this.playing) return;
    const pub = this.source.view(null);
    const p = pub.prompt;
    const seat = p ? this.source.seats[p.seat] : undefined;
    if (!p || pub.result || seat?.kind !== 'ai') return;
    const key = `${pub.commandCount}:${p.seat}:${p.kind}`;
    if (key === this.aiKey) return;
    this.aiKey = key;
    clearTimeout(this.aiTimer);
    const base = p.kind === 'priority' ? 260 : p.kind === 'main' ? 650 : 480;
    this.aiTimer = window.setTimeout(() => {
      const legal = this.source.legal(p.seat);
      const current = () => this.source.view(null).commandCount === pub.commandCount;
      if (!legal || !current()) return;
      const next = p.kind === 'battleOrder' ? legal.prompt.options?.find((o) => o !== null) : null;
      const cmd: Command = next ? { type: 'ChooseFromList', choice: next } : chooseCommand(seat.aiLevel ?? 'normal', this.source.view(p.seat), legal, rules, this.aiRng);
      this.showPicks(p.seat, pub.commandCount, cmd, () => {
        if (current()) void this.source.send(p.seat, cmd).then((r) => {
          if (!r.ok) console.warn('AI command rejected', r.error, cmd);
        });
      });
    }, Math.round(base * speedFactor()));
  }

  /** A computer player lines up its attackers or blockers one by one, as a person would, then confirms. */
  private showPicks(seat: Seat, n: number, cmd: Command, done: () => void): void {
    const attacks = cmd.type === 'DeclareAttackers' ? cmd.attacks.map((a): [string, Seat] => [a.uid, a.target]) : [];
    const blocks = cmd.type === 'AssignBlockers' ? cmd.blocks.map((b): [string, string] => [b.attacker, b.blocker]) : [];
    const count = attacks.length + blocks.length;
    if (!count || !speedFactor()) return done();
    const gap = Math.min(420, 1500 / count) * speedFactor();
    let i = 0;
    const step = () => {
      if (this.source.view(null).commandCount !== n) return;
      if (i === count) return done();
      i++;
      this.watch = { seat, plan: { n, attacks: attacks.slice(0, i), blocks: blocks.slice(0, i), held: null } };
      this.refreshMoving();
      this.watchTimer = window.setTimeout(step, i === count ? gap + 260 * speedFactor() : gap);
    };
    step();
  }

  /**
   * Optional turn timer (house rule J, off by default). In local games each decision gets
   * the configured time; on expiry its default answer is applied. Online, the server owns it.
   */
  private syncTimer(view: GameView, legal: LegalView | null): void {
    if (this.source.deadline) return this.syncServerTimer(legal);
    const secs = settings().turnTimer;
    const key = legal ? `${view.commandCount}:${legal.prompt.kind}:${legal.seat}` : '';
    if (!secs || !legal || this.source.seats[legal.seat]?.kind !== 'local') {
      if (this.timer) clearInterval(this.timer.id);
      this.timer = null;
      return;
    }
    if (this.timer?.key === key) {
      for (const el of this.timer.els) if (!el.isConnected) this.promptBox.append(el);
      return;
    }
    if (this.timer) clearInterval(this.timer.id);
    const deadline = Date.now() + secs * 1000;
    const bar = h('div', { class: 'timer-bar' }, h('div', { class: 'timer-fill' }));
    const label = h('div', { class: 'timer-label' });
    this.promptBox.append(bar, label);
    const tick = () => {
      const left = Math.max(0, deadline - Date.now());
      (bar.firstChild as HTMLElement).style.transform = `scaleX(${left / (secs * 1000)})`;
      label.textContent = `${Math.ceil(left / 1000)} s`;
      if (left <= 0 && this.timer?.key === key) {
        clearInterval(this.timer.id);
        this.timer = null;
        const cmd = this.controller.timeoutDefault();
        if (cmd) {
          toast('Time is up — the default choice was made.', 'warn');
          void this.send(cmd);
        }
      }
    };
    this.timer = { key, deadline, id: window.setInterval(tick, 250), els: [bar, label] };
    tick();
  }

  // ---------- battle planning: arrows, forecasts, incoming damage ----------

  private drawAim(from: HTMLElement, x: number, y: number, target: HTMLElement | null, kind: AimKind): void {
    const a = toStage(from.getBoundingClientRect());
    let to = toStage(new DOMRect(x, y, 0, 0));
    let tip: Node | string | null = null;
    if (target?.matches('.card, .socket')) {
      const uid = target.dataset.uid!;
      const lane = target.closest('.bf-col');
      const card = kind === 'block' ? (lane?.querySelector('.bf-cell .card.unit') as HTMLElement | null) ?? target : target;
      to = toStage(card.getBoundingClientRect());
      const me = from.dataset.uid!;
      if (kind === 'block' && this.lastView) {
        const atk = this.lastView.battle?.attacks.find((k) => k.units.includes(uid));
        const pair = (u: string) => { const p = this.lastView!.cards[u]?.stackPartner; return p ? [u, p] : [u]; };
        if (atk) tip = this.forecastBar(atk.units, pair(me));
      } else if (kind === 'stack') tip = h('span', { class: 'fc-note' }, 'Fight as one');
      else if (kind === 'odds') tip = this.versus(me, uid);
    } else if (target?.classList.contains('area') && kind === 'attack') {
      const seat = Number(target.dataset.seat);
      if (seat !== this.viewer) {
        tip = h('span', { class: 'fc-note big' }, `Attack ${this.nameOf(seat)}`);
        this.aim.el.style.setProperty('--aim-c', SEAT_COLORS[seat]!);
      }
    }
    if (!target) this.aim.el.style.removeProperty('--aim-c');
    this.aim.show({ x: a.cx, y: a.cy }, { x: to.cx, y: to.cy }, target ? kind : 'free', !!target, tip);
  }

  private oddsMemo = new Map<string, BattleOdds>();
  private laneOdds(att: string[], def: string[]): BattleOdds | null {
    const view = this.lastView;
    if (!view) return null;
    const a = sideOf(view, att);
    const d = sideOf(view, def);
    const key = JSON.stringify([a, d, view.config.diceVariant]);
    let o = this.oddsMemo.get(key);
    if (!o) this.oddsMemo.set(key, (o = battleOdds(rules, view.config.diceVariant, a, d)));
    return o;
  }

  /** "62% destroys it / 21% is destroyed" from the viewer's side, as a small meter between the two units. */
  private forecastBar(att: string[], def: string[], minePlaysFirst = false): Node | null {
    const o = this.laneOdds(att, def);
    const view = this.lastView;
    if (!o || !view) return null;
    const mineAttacks = minePlaysFirst || view.cards[att[0]!]?.owner === view.viewer;
    const good = Math.round((mineAttacks ? o.defDestroyed : o.attDestroyed) * 100);
    const bad = Math.round((mineAttacks ? o.attDestroyed : o.defDestroyed) * 100);
    const both = Math.round(o.bothDestroyed * 100);
    return h('div', { class: 'forecast', title: `Chance the other unit is destroyed: about ${good}%. Chance yours is destroyed: about ${bad}%. ${both ? `Both at once: about ${both}%, included in each. ` : ''}Cards and abilities can change this.` },
      h('span', { class: 'fc-good' }, `${good}%`),
      h('span', { class: 'fc-bar', 'aria-hidden': 'true' }, h('i', { class: 'g', style: { width: `${good - both}%` } }), h('i', { class: 't', style: { left: `${good - both}%`, width: `${both}%` } }), h('i', { class: 'b', style: { width: `${bad - both}%` } })),
      h('span', { class: 'fc-bad' }, `${bad}%`));
  }

  // ---------- what if these two fought? ----------

  private pairOf(uid: string): string[] {
    const p = this.lastView?.cards[uid]?.stackPartner;
    return p ? [uid, p] : [uid];
  }

  /** The odds of one unit against another, from my side, whoever would attack. */
  private versus(a: string, b: string): Node | null {
    const v = this.lastView;
    if (!v) return null;
    const mine = v.cards[a]?.owner === v.viewer || v.cards[b]?.owner !== v.viewer;
    return this.forecastBar(this.pairOf(mine ? a : b), this.pairOf(mine ? b : a), true);
  }

  private peekTip = h('div', { class: 'peek-tip', 'aria-hidden': 'true' });
  /** Carrying a unit across an enemy one: how a fight between them would go. */
  private peek(uid: string, over: HTMLElement | null): void {
    const bar = over && this.versus(uid, over.dataset.uid!);
    if (!over || !bar) return this.peekTip.remove();
    if (this.peekTip.dataset.key === `${uid}:${over.dataset.uid}` && this.peekTip.isConnected) return;
    this.peekTip.dataset.key = `${uid}:${over.dataset.uid}`;
    const r = toStage(over.getBoundingClientRect());
    this.peekTip.replaceChildren(h('small', null, 'If they fight'), bar);
    this.peekTip.style.left = `${r.cx}px`;
    this.peekTip.style.top = `${r.cy + r.h / 2 + 8}px`;
    this.el.append(this.peekTip);
  }

  private dropOdds(a: string, b: string): void {
    const v = this.tableView();
    const mine = v.cards[a]?.owner === (v.viewer ?? 0) || v.cards[b]?.owner !== (v.viewer ?? 0);
    this.openOdds(() => this.odds.pair(v, mine ? a : b, mine ? b : a));
  }

  private openOdds(show: () => void): void {
    if (this.history.classList.contains('open')) this.toggleHistory();
    this.preview.hide();
    show();
  }

  private toggleOdds(): void {
    if (this.odds.open) this.odds.close();
    else this.openOdds(() => this.odds.show(this.tableView(), true));
  }

  /** On the table: which units are in the calculator, and that clicks go there. */
  private markOdds(): void {
    this.oddsBtn.classList.toggle('active', this.odds.open);
    this.oddsBtn.setAttribute('aria-expanded', String(this.odds.open));
    this.el.classList.toggle('odds-picking', this.odds.picking);
    for (const [uid, el] of this.board.elements()) {
      const side = this.odds.sideWith(uid);
      el.classList.toggle('odds-a', side === 0);
      el.classList.toggle('odds-b', side === 1);
    }
  }

  /** On each Lab: how much is on its way if nothing else is blocked. */
  private showIncoming(view: GameView): void {
    const sum = new Map<Seat, { n: number; x: boolean }>();
    const add = (seat: Seat, uids: string[]) => {
      const s = sum.get(seat) ?? { n: 0, x: false };
      for (const u of uids) {
        const p = view.unitStats[u]?.physical;
        if (p === 'X') s.x = true;
        else s.n += Math.max(0, Number(p ?? 0));
      }
      sum.set(seat, s);
    };
    const blocks = this.pickedBlocks();
    for (const a of view.battle?.attacks ?? []) if (a.status === 'pending' && !a.blockers.length && !blocks.has(a.id)) add(a.target, a.units.filter((u) => view.cards[u]?.zone === 'lab'));
    for (const [u, seat] of this.pickedAttacks()) {
      const p = view.cards[u]?.stackPartner;
      add(seat, p ? [u, p] : [u]);
    }
    for (const p of view.players) {
      const area = this.board.areaFor(p.seat);
      if (!area) continue;
      const wrap = area.root.querySelector('.hp-wrap')!;
      wrap.querySelector('.hp-in')?.remove();
      const s = sum.get(p.seat);
      const left = s ? Math.max(0, p.labHP - s.n) : p.labHP;
      area.hpBar.parentElement!.style.setProperty('--after', String(left / view.config.startingHP));
      area.root.classList.toggle('threat', !!s && (s.n > 0 || s.x));
      area.root.classList.toggle('lethal', !!s && s.n >= p.labHP);
      if (s && (s.n || s.x)) wrap.append(h('span', { class: 'hp-in', title: 'Damage on its way if nobody blocks' }, `−${s.x ? (s.n ? `${s.n}+X` : 'X') : s.n}`));
    }
  }

  /** Commander halos + tethers to the units receiving the bonus; danger rim on likely losers. */
  private decorateExtras(view: GameView): void {
    // The next card to resolve points at its target
    const top = [...view.stack].reverse().find((it) => it.target && it.uid !== this.resolving);
    const from = top && this.board.elementFor(top.uid);
    const lab = top?.target?.startsWith('lab:') ? this.board.areaFor(Number(top.target.slice(4)))?.root.querySelector('.p-id') : null;
    const to = top && (lab ?? this.board.elementFor(top.target!));
    if (from && to) {
      const a = toStage(from.getBoundingClientRect());
      const b = toStage(to.getBoundingClientRect());
      // From edge to edge, so neither card is covered
      const edge = (r: typeof a, to: typeof a) => {
        const dx = to.cx - r.cx;
        const dy = to.cy - r.cy;
        const k = Math.min(1, r.w / 2 / (Math.abs(dx) || 1e-6), r.h / 2 / (Math.abs(dy) || 1e-6));
        return { x: r.cx + dx * k, y: r.cy + dy * k };
      };
      this.pending.show(edge(a, b), edge(b, a), top.controller === this.viewer ? 'block' : 'attack', true);
    } else this.pending.hide();
    // Whose turn it is, and (when that is someone else) who has to decide something right now
    for (const p of view.players) {
      const area = this.board.areaFor(p.seat);
      if (!area) continue;
      const you = p.seat === view.viewer;
      const active = view.turn.active === p.seat && !view.result;
      const deciding = !this.playing && !view.result && view.prompt?.seat === p.seat && !active;
      const what = view.prompt?.kind === 'declareBlockers' ? 'blocking' : view.prompt?.kind === 'priority' ? 'responding' : 'deciding';
      area.root.classList.toggle('deciding', deciding);
      area.flag.textContent = active ? (you ? 'Your turn' : 'Their turn') : deciding ? (you ? 'Your move' : what) : '';
      area.flag.classList.toggle('on', active || deciding);
    }
    const c = this.chooser();
    const picking = c ? this.watching() : null;
    if (c) this.board.root.style.setProperty('--watch-color', SEAT_COLORS[c.seat]!);
    const held = picking?.held;
    for (const el of this.board.elements().values()) el.classList.toggle('eyed', !!held && el.dataset.uid === held);
    const els = this.board.elements();
    const tethers: string[] = [];
    const attacking = new Set((view.battle?.attacks ?? []).filter((a) => a.status === 'pending').flatMap((a) => a.units));
    const pos = (el: HTMLElement) => {
      const st = document.getElementById('stage')!.getBoundingClientRect();
      const s = st.width / 1920 || 1;
      const r = el.getBoundingClientRect();
      return { x: (r.left + r.width / 2 - st.left) / s, y: (r.top + r.height / 2 - st.top) / s };
    };
    for (const p of view.players) {
      for (const uid of p.lab) {
        const def = view.defs[view.cards[uid]!.cardId]!;
        const el = els.get(uid);
        if (!el) continue;
        const aura = def.effects.find((e) => e.trigger === 'StaticAura');
        el.classList.toggle('commander-halo', !!aura);
        if (!aura || settings().glow === 'off') continue;
        const from = pos(el);
        for (const target of p.lab) {
          if (!attacking.has(target)) continue;
          const td = view.defs[view.cards[target]!.cardId]!;
          if (td.unitType !== aura.params.unitType) continue;
          const tel = els.get(target);
          if (!tel) continue;
          const to = pos(tel);
          tethers.push(`<line x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}" />`);
        }
      }
    }
    this.tethers.setAttribute('viewBox', '0 0 1920 1080');
    this.tethers.innerHTML = tethers.join('');

    this.showIncoming(view);
    this.odds.update(view);
    this.markOdds();

    // Danger rim: a side likely (>= 55%) to be destroyed in its battle as currently assigned.
    for (const el of els.values()) el.classList.remove('danger');
    const tentative = this.pickedBlocks();
    for (const atk of view.battle?.attacks ?? []) {
      if (atk.status !== 'pending') continue;
      let blockers = atk.blockers;
      if (!blockers.length && tentative.has(atk.id)) {
        const b = tentative.get(atk.id)!;
        const partner = view.cards[b]?.stackPartner;
        blockers = partner ? [b, partner] : [b];
      }
      if (!blockers.length) continue;
      const odds = this.laneOdds(atk.units, blockers);
      if (!odds) continue;
      if (odds.attDestroyed >= 0.55) for (const u of atk.units) els.get(u)?.classList.add('danger');
      if (odds.defDestroyed >= 0.55) for (const u of blockers) els.get(u)?.classList.add('danger');
    }
  }

  /** 3-4 players: every seat in play order, the active one marked. */
  private turnOrder(view: GameView): HTMLElement {
    const n = view.players.length;
    const kids: Node[] = [];
    for (let i = 0; i < n; i++) {
      const seat = (view.turn.firstPlayer + i) % n;
      const p = view.players[seat]!;
      const name = this.nameOf(seat);
      if (i) kids.push(h('span', { class: 'to-arrow', 'aria-hidden': 'true' }, '›'));
      kids.push(h('div', {
        class: `to-chip${seat === view.turn.active ? ' active' : ''}${p.eliminated ? ' out' : ''}${name.endsWith('(offline)') ? ' offline' : ''}`,
        style: { '--seat-color': SEAT_COLORS[seat] } as any,
        title: `${name}, ${Math.max(0, p.labHP)} HP${seat === view.turn.active ? ' — taking their turn' : ''}${p.eliminated ? ' — out' : ''}`,
        role: 'listitem',
      }, h('span', { class: 'to-name' }, name.replace(' (offline)', ''))));
    }
    return h('div', { class: 'turn-order', role: 'list', 'aria-label': 'Turn order' }, ...kids);
  }

  private renderSide(view: GameView, legal: LegalView | null): void {
    const act = view.turn.active;
    const pi = PHASES.indexOf(view.phase as any);
    const step = view.phase === 'battle' && view.step ? STEP_LABEL[view.step] : undefined;
    this.dock.style.setProperty('--seat-color', SEAT_COLORS[act]!);
    this.turnBox.replaceChildren(...[
      h('div', { class: 'turn-line' }, h('span', { class: 'who' }, act === view.viewer ? 'Your turn' : `${whose(this.nameOf(act))} turn`), h('span', { class: 'step-name', title: `Turn ${view.turn.number}` }, pi < 0 ? '' : `${PHASE_LABEL[PHASES[pi]!]}${step ? `: ${step}` : ''}`)),
      h('div', { class: 'phases', role: 'list', 'aria-label': 'Phases' }, ...PHASES.map((ph, i) => h('div', { class: `phase${i === pi ? ' now' : i < pi ? ' done' : ''}`, role: 'listitem', title: PHASE_LABEL[ph], 'aria-label': PHASE_LABEL[ph], 'aria-current': i === pi ? 'step' : undefined }))),
      view.players.length > 2 ? this.turnOrder(view) : null,
    ].filter((x): x is HTMLElement => !!x));

    const kids: Node[] = [];
    if (legal) {
      const title = this.controller.title();
      const hint = this.controller.note() ? '' : this.controller.hint();
      if (title) kids.push(h('div', { class: 'prompt-label' }, title));
      if (hint) kids.push(h('div', { class: 'prompt-hint' }, hint));
      // Nothing on the table or in hand left to do: the button asks for itself
      const idle = !this.board.root.querySelector('.card.selectable, .card.target, .card.ability-ready');
      const btns = this.controller.buttons().map((b) => {
        const fresh = b.primary && b.label !== this.mainLabel;
        if (b.primary) this.mainLabel = b.label;
        return h('button', {
          class: `btn${b.primary ? ' primary' : ''}${b.primary && idle ? ' urge' : ''}${b.danger ? ' danger' : ''}${b.color ? ' target-chip small' : ''}${b.active ? ' active' : ''}${b.tone ? ` tone-${b.tone}` : ''}${b.tint ? ' tinted' : ''}`,
          // The glow keeps its place in its breath when the button is redrawn
          style: b.color ? ({ '--seat-color': b.color } as any) : ({ ...(b.tint ? { '--tint': b.tint } : {}), '--phase': `-${Math.round(performance.now() % 2800)}ms` } as any),
          'aria-pressed': b.color ? String(!!b.active) : undefined,
          disabled: b.disabled, onclick: () => !(b.primary && this.tooSoon()) && b.onClick(),
        }, h('span', { class: fresh ? 'btn-label swap' : 'btn-label' }, b.label), b.key ? h('kbd', null, b.key) : null);
      });
      if (legal.prompt.kind === 'priority' && this.source.hold && this.source.deadline?.() && this.heldOpen !== `${view.commandCount}:priority`) {
        btns.unshift(h('button', { class: 'btn', title: 'Give yourself 20 seconds. Picking up a card does the same.', onclick: () => { this.holdOpen(); this.render(); } }, h('span', { class: 'btn-label' }, 'More time')));
      }
      if (btns.length) kids.push(h('div', { class: 'prompt-actions' }, ...btns));
    } else if (view.prompt && view.prompt.seat !== view.viewer) {
      const s = view.prompt.seat;
      const c = this.chooser();
      const plan = this.watching();
      const n = plan ? plan.attacks.length + plan.blocks.length : 0;
      kids.push(h('div', { class: 'waiting', style: { '--seat-color': SEAT_COLORS[s] } as any }, h('span', { class: 'dot' }), c ? `${this.nameOf(s)} is choosing ${c.what}…` : `Waiting for ${this.nameOf(s)}…`));
      if (c) kids.push(h('div', { class: 'prompt-hint' }, n ? `${n} picked so far, not confirmed.` : plan?.held ? 'Looking at the unit marked with a dashed line.' : 'Nothing picked yet.'));
    } else if (view.result && !this.playing) {
      kids.push(h('div', { class: 'prompt-label' }, 'Game over'));
    }
    this.promptBox.replaceChildren(...kids);
    this.renderBreakdown(false);
    this.renderLog();
  }

  private visibleEvents(): GameEvent[] {
    const all = this.source.eventsFor(this.events, this.lastView?.viewer ?? null);
    return this.logCap === null ? all : all.slice(0, this.logCap);
  }

  private renderBreakdown(pop: boolean): void {
    const visible = this.visibleEvents();
    for (const e of visible) this.namer.learnEvent(e);
    const lastBattle = this.battleShown ?? [...visible].reverse().find((e) => e.type === 'BattleResolved') ?? null;
    const at = lastBattle ? visible.lastIndexOf(lastBattle) : -1;
    const struck = at < 0 ? [] : visible.slice(at).filter((e) => e.type === 'UnitDamaged' && e.cause === 'combat' && e.attackId === lastBattle!.attackId);
    if (lastBattle !== this.lastBattle || struck.length !== this.lastStruck || !this.breakdownHost.firstChild) {
      this.lastBattle = lastBattle;
      this.lastStruck = struck.length;
      const panel = renderBreakdown(lastBattle, this.namer, (s) => this.nameOf(s), this.lastView?.config.diceVariant ?? 'standard', struck);
      if (pop) panel.classList.add('pop');
      this.breakdownHost.replaceChildren(panel);
    }
  }

  private toggleHistory(): void {
    if (this.odds.open) this.odds.close();
    const open = this.history.classList.toggle('open');
    this.historyBtn.setAttribute('aria-expanded', String(open));
    this.historyBtn.classList.toggle('active', open);
    this.renderLog();
    this.logEl.scrollTop = this.logEl.scrollHeight;
  }

  private renderLog(): void {
    if (!this.history.classList.contains('open')) return;
    const visible = this.visibleEvents();
    const viewer = this.lastView?.viewer ?? null;
    const lines = visible.map((e) => eventLine(e, (s) => this.nameOf(s), this.namer, viewer, settings().logVerbosity)).filter((x): x is NonNullable<typeof x> => !!x).slice(-160);
    const atBottom = this.logEl.scrollTop + this.logEl.clientHeight >= this.logEl.scrollHeight - 30;
    this.logEl.replaceChildren(h('h3', null, 'Battle log'), ...lines.map((l) => h('div', { class: `entry${l.kind ? ' ' + l.kind : ''}` }, l.text)));
    if (atBottom) this.logEl.scrollTop = this.logEl.scrollHeight;
  }

  private hoverTimer = 0;
  /** The full card opens beside the one under the pointer, after a moment's rest on it. */
  private hover(ctx: CardCtx | null, el?: HTMLElement): void {
    clearTimeout(this.hoverTimer);
    const split = this.controller.choice();
    if (split?.spread && this.lastView) {
      this.showSplit(this.lastView, split, ctx && split.spread[ctx.uid] ? ctx.uid : null);
      if (ctx && split.spread[ctx.uid]) return this.preview.hide();
    }
    const busy = () => this.curtainFor !== null || this.drag.active || !!this.controller.aiming || this.controller.menuOpen;
    if (!ctx || !el || busy()) return this.preview.hide();
    const open = () => {
      if (busy() || !el.isConnected) return this.preview.hide();
      const view = this.tableView();
      const slot = ctx.zone === 'hand' ? el.closest('.hand-slot') : null;
      this.preview.show(ctx.def, { stats: view.unitStats[ctx.uid], near: toStage((slot ?? el).getBoundingClientRect()), above: !!slot });
    };
    if (this.preview.shown) open();
    else this.hoverTimer = window.setTimeout(open, ctx.zone === 'hand' ? 60 : 260);
  }

  private openDiscard(seat: Seat): void {
    const view = this.tableView();
    const p = view.players[seat]!;
    const cards = [...p.discard].reverse().map((u) => {
      return cardChoice(view.defs[view.cards[u]!.cardId]!, u, null, null);
    });
    let m: ReturnType<typeof openModal>;
    m = openModal(this.el, `${p.name}'s discard pile`, cards.length ? `${cards.length} ${cards.length === 1 ? 'card' : 'cards'}, newest first. Everyone can see this pile.` : null, cardList(cards, 'Empty'), [{ label: 'Close', primary: true, onClick: () => m.close() }], { dismissable: true, className: 'modal-cards' });
  }

  private async exportLog(): Promise<void> {
    const log = await this.source.exportLog?.();
    if (!log) return;
    const blob = new Blob([JSON.stringify(log, null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `psi-wars-log-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  private openMenu(): void {
    let m: ReturnType<typeof openModal>;
    const actions = [
      { label: 'Rules reference', onClick: () => { m.close(); this.openRules(); } },
      { label: 'Export game log', onClick: () => void this.exportLog() },
      ...(this.opts.openSettings ? [{ label: 'Settings', onClick: () => { m.close(); this.opts.openSettings!(this.el); } }] : []),
      ...(this.opts.readOnly ? [] : [{ label: 'Concede', danger: true, onClick: () => { m.close(); if (this.viewer !== null) void this.source.send(this.viewer, { type: 'Concede' }); } }]),
      { label: this.opts.readOnly ? 'Close replay' : 'Quit to main menu', onClick: () => { m.close(); this.opts.onExit(); } },
      { label: 'Resume', primary: true, onClick: () => m.close() },
    ];
    m = openModal(this.el, 'Game menu', null, null, actions, { dismissable: true });
  }

  private openRules(): void {
    const close = () => {
      wrap.remove();
      document.removeEventListener('keydown', esc, true);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    const wrap: HTMLElement = h('div', {
      class: 'modal-backdrop rules-modal-wrap', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Rules reference',
      onclick: (e: MouseEvent) => { if (e.target === wrap) close(); },
    }, h('div', { class: 'rules-modal panel' }, rulesReference(close)));
    document.addEventListener('keydown', esc, true);
    this.el.appendChild(wrap);
  }

  /** Per-player statistics for the results screen, derived from the game's public events. */
  private gameStats(view: GameView): Map<Seat, { damage: number; killed: number; lost: number; played: number; won: number; fought: number }> {
    const out = new Map(view.players.map((p): [Seat, { damage: number; killed: number; lost: number; played: number; won: number; fought: number }] => [p.seat, { damage: 0, killed: 0, lost: 0, played: 0, won: 0, fought: 0 }]));
    const events = this.source.eventsFor(this.events, null);
    const attackSeat = new Map<string, Seat>();
    const fights = new Map<string, { att: Seat; def: Seat }>();
    for (const e of events) {
      if (e.type === 'UnblockedHit') attackSeat.set(e.attackId as string, e.seat as Seat);
      if (e.type === 'BattleResolved') {
        const att = (e.att as { seat: Seat }).seat;
        const def = (e.def as { seat: Seat }).seat;
        fights.set(e.attackId as string, { att, def });
        out.get(att)!.fought++;
        out.get(def)!.fought++;
        const w = (e.winners as { physical: 'att' | 'def' | null }).physical;
        if (w) out.get(w === 'att' ? att : def)!.won++;
      }
    }
    for (const e of events) {
      if (e.type === 'CardPlayed' && e.cardType !== 'Resource') out.get(e.seat as Seat)!.played++;
      if (e.type === 'LabDamaged') {
        const src = e.source as string | null;
        const dealer = src ? attackSeat.get(src) ?? view.cards[src]?.owner : undefined;
        if (dealer !== undefined && dealer !== e.seat) out.get(dealer)!.damage += e.amount as number;
      }
      if (e.type === 'UnitDestroyed') {
        const owner = e.seat as Seat;
        out.get(owner)!.lost++;
        const f = e.attackId ? fights.get(e.attackId as string) : undefined;
        if (f) out.get(f.att === owner ? f.def : f.att)!.killed++;
      }
    }
    return out;
  }

  private showResults(view: GameView): void {
    const r = view.result!;
    const me = this.viewer;
    const won = me !== null && r.winners.includes(me);
    const solo = this.source.seats.filter((s) => s.kind === 'local').length === 1 && me !== null;
    const title = r.draw ? 'Draw' : solo ? (won ? 'Victory!' : 'Defeat') : `${r.winners.map((w) => this.nameOf(w)).join(', ')} wins!`;
    const reason = { labDestroyed: 'Lab destroyed', noBattleUnits: 'No Battle Units left', simultaneousLoss: 'Simultaneous loss', conceded: 'Concession', turnLimit: 'Turn limit reached' }[r.reason] ?? r.reason;
    const st = this.gameStats(view);
    const heads = ['Player', 'Lab HP', 'Damage dealt', 'Units destroyed', 'Units lost', 'Battles won', 'Cards played', 'Units left'];
    const stats = h(
      'table',
      { class: 'results-table' },
      h('tr', null, ...heads.map((t) => h('th', null, t))),
      ...view.players.map((p) => {
        const x = st.get(p.seat)!;
        const units = p.lab.filter((u) => view.defs[view.cards[u]!.cardId]?.cardType === 'BattleUnit').length;
        const win = r.winners.includes(p.seat);
        return h('tr', { class: win ? 'winner' : '' },
          h('td', { style: { color: SEAT_COLORS[p.seat] } }, win ? '★ ' : '', this.nameOf(p.seat)),
          h('td', null, String(Math.max(0, p.labHP))), h('td', null, String(x.damage)), h('td', null, String(x.killed)), h('td', null, String(x.lost)),
          h('td', null, `${x.won} / ${x.fought}`), h('td', null, String(x.played)), h('td', null, String(units)));
      }),
    );
    const sub = `${r.draw || !solo ? '' : `${r.winners.map((w) => this.nameOf(w)).join(', ')} won · `}${reason} · ${view.turn.number} turn${view.turn.number === 1 ? '' : 's'}`;
    const mine = solo ? st.get(me!)! : null;
    const figure = (n: string | number, what: string) => h('div', { class: 'res-figure' }, h('b', null, String(n)), h('span', null, what));
    const body = h('div', null, h('p', { class: 'dim results-sub' }, sub),
      mine ? h('div', { class: 'res-figures' }, figure(mine.damage, 'damage dealt'), figure(mine.killed, 'units destroyed'), figure(`${mine.won} / ${mine.fought}`, 'battles won')) : null,
      stats);
    let m: ReturnType<typeof openModal>;
    const actions: { label: string; primary?: boolean; onClick: () => void }[] = [
      { label: 'View board', onClick: () => { m.close(); this.showGameOverBar(); } },
      { label: 'Export log', onClick: () => void this.exportLog() },
      { label: 'Main menu', onClick: () => { m.close(); this.opts.onExit(); } },
    ];
    if (this.opts.onRematch) actions.push({ label: 'Play again', primary: true, onClick: () => { m.close(); this.opts.onRematch!(); } });
    else actions[2]!.primary = true;
    m = openModal(this.el, title, null, body, actions, { className: `results${won ? ' won' : r.draw || me === null ? '' : ' lost'}` });
  }

  /** After "View board": a slim bar to get back to the results. */
  private showGameOverBar(): void {
    this.el.querySelector('.gameover-bar')?.remove();
    const bar = h('div', { class: 'gameover-bar panel' }, h('span', null, 'Game over'), h('button', { class: 'btn small primary', onclick: () => { bar.remove(); this.showResults(this.source.view(this.viewer)); } }, 'Show results'));
    this.el.appendChild(bar);
  }

  /** Skip the moment on screen (a whole fight, or one event); pressed again at once, or with `all`, everything queued. */
  private hurry(all = false): void {
    const now = performance.now();
    this.tl.skip(!all && now - this.hurried > 450);
    this.hurried = now;
  }
  private hurried = -1e9;

  private onKey(e: KeyboardEvent): void {
    if (this.curtainFor !== null) return;
    if (this.playing && this.tl.busy && (e.key === ' ' || e.key === 'Enter' || e.key === 'Escape')) {
      this.hurry(e.key === 'Escape');
      e.preventDefault();
      return;
    }
    if (e.key.toLowerCase() === 'h' && !e.ctrlKey && !e.metaKey && !e.altKey && !(e.target as Element).closest?.('input, textarea, select, .modal')) return this.toggleHistory();
    if (e.key.toLowerCase() === 'o' && !e.ctrlKey && !e.metaKey && !e.altKey && !(e.target as Element).closest?.('input, textarea, select, .modal')) return this.toggleOdds();
    if (e.key === 'Escape' && this.odds.open) return this.odds.close();
    if ((e.key === ' ' || e.key === 'Enter') && (e.repeat || this.tooSoon()) && !(e.target as Element).closest?.('input, textarea, select, .modal, .popover')) return e.preventDefault();
    if (this.controller.onKey(e)) {
      e.preventDefault();
      this.refresh();
    }
  }
}
