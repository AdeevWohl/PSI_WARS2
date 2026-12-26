/**
 * Interaction controller: maps the current prompt + clicks to commands. Only legal actions
 * highlight; everything it sends comes from the engine's legal-action list, and the engine
 * re-validates anyway.
 */
import type { Command, Seat } from '@psi-wars/shared';
import { aimStyle } from '../anim/spell-fx';
import { defaultCommandFor, type GameView, type LegalView, type PlayOption } from '@psi-wars/engine';
import type { CardCtx } from '../render/board';
import type { AimKind } from './arrows';
import { costPips, pipEl, richText } from '../render/card';
import { settings } from '../settings';
import { changeChip, moveCost, type TableChoice } from './choice-panel';
import { h, svg, toast } from './dom';
import { openModal, pickPayment, promptModal, type ModalHandle } from './modals';

type Mode =
  | { k: 'none' }
  | { k: 'target'; play: PlayOption; staged?: boolean; chosen?: string | null }
  | { k: 'moveEquip'; equip: string; to: string[] }
  | { k: 'stack'; first: string | null };

/** What a card can be dragged to: specific cards, or a zone. */
export interface DragSpec {
  targets?: string[];
  zone?: 'board' | 'battlefield';
  /** Already sent forward: dropping it on your own side calls it back. */
  recall?: boolean;
  /** Nothing to do with this unit now: aim it at an enemy to see how a fight would go. */
  odds?: boolean;
}

export interface ActionButton {
  label: string;
  onClick: () => void;
  primary?: boolean;
  danger?: boolean;
  key?: string;
  disabled?: boolean;
  /** Seat colour for opponent-target chips. */
  color?: string;
  active?: boolean;
  /** Colour of the one player this is aimed at. */
  tint?: string;
  /** What the big button does, for its colour. */
  tone?: 'attack' | 'block' | 'quiet';
}

const BOLT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 1.5 4 13.6h6.1L8.6 22.5 20 9.4h-7z"/></svg>';

const SEAT_COLORS = ['#4fd1ff', '#ff8a4c', '#c77dff', '#5ee6a8'];

export class Controller {
  view: GameView | null = null;
  legal: LegalView | null = null;
  private mode: Mode = { k: 'none' };
  private attackSel = new Map<string, Seat>();
  private blockSel = new Map<string, string>();
  private pendingBlocker: string | null = null;
  /** 3–4 players: the unit that still has to be told who to attack. */
  private pendingAttacker: string | null = null;
  /** 3–4 players: the opponent you chose; units you pick go after them. Nobody until you say so. */
  private attackTarget: Seat | null = null;
  private promptKey = '';
  private modal: ModalHandle | null = null;
  private popover: HTMLElement | null = null;
  /** Commands are queued, never dropped: input stays responsive while one is in flight (§6.1). */
  private queue: Promise<void> = Promise.resolve();
  /** Prompt key that already has an answer queued — guards against double-clicks. */
  private answeredKey = '';

  constructor(
    private host: HTMLElement,
    private sendCmd: (cmd: Command) => Promise<boolean>,
    private rerender: () => void,
    private names: (s: unknown) => string,
  ) {}

  get seat(): Seat | null {
    return this.legal?.seat ?? null;
  }

  sync(view: GameView, legal: LegalView | null): void {
    this.view = view;
    this.legal = legal;
    const key = legal ? `${view.commandCount}:${legal.prompt.kind}:${legal.seat}` : `none:${view.commandCount}`;
    if (key !== this.promptKey) {
      this.promptKey = key;
      // Stacking or moving Equipment mid-declaration must not lose the choices already made.
      const step = legal && (legal.prompt.kind === 'declareAttackers' || legal.prompt.kind === 'declareBlockers') ? `${legal.prompt.kind}:${view.turn.number}:${legal.seat}` : null;
      const same = !!this.declaring && !this.declared && (step ? step === this.declaring : view.step === this.declaring.split(':')[0]);
      const keep = same ? { a: [...this.attackSel], b: [...this.blockSel], t: this.attackTarget, d: this.declaring } : null;
      this.reset();
      this.declaring = step ?? keep?.d ?? null;
      if (keep) {
        this.attackTarget = keep.t;
        const live = (u: string) => view.cards[u]?.zone === 'lab';
        for (const [u, seat] of keep.a) {
          const rep = legal?.attack ? legal.attack.eligible.find((e) => this.sameFighter(e, u)) : live(u) ? u : undefined;
          if (rep) this.attackSel.set(rep, seat);
        }
        for (const [atk, u] of keep.b) {
          const rep = legal?.block ? legal.block.blockers.find((e) => this.sameFighter(e, u)) : live(u) ? u : undefined;
          if (rep && ![...this.blockSel.values()].includes(rep)) this.blockSel.set(atk, rep);
        }
      }
      this.onTable = !!legal && this.fitsTable(view, legal);
      if (this.onTable) {
        // Only one Equipment can move: straight to who gets it
        const gear = new Set(this.choice()?.moves.map((m) => m.equip));
        if (gear.size === 1) this.gear = [...gear][0]!;
      } else if (legal) this.modal = promptModal(this.host, view, legal, (choice) => this.answerModal(choice), this.names);
    }
  }

  // ---------- choices made on the table ----------

  /** Is the question about cards everyone can see? Then it is answered by clicking them, not in a window over them. */
  private onTable = false;
  /** The Equipment chosen to move, while its new unit is still to be chosen. */
  private gear: string | null = null;

  private fitsTable(view: GameView, legal: LegalView): boolean {
    const p = legal.prompt;
    if (p.kind !== 'decide' && p.kind !== 'chooseCard') return false;
    const opts = (p.options ?? []).filter((o): o is string => o !== null);
    const unit = (u: string | undefined) => !!u && view.cards[u]?.zone === 'lab';
    const fits = (o: string) => unit(o) || (o.includes('>') && !!view.cards[o.split('>')[0]!] && unit(o.split('>')[1]));
    // While a fight is up close its units are not within reach
    return opts.length > 0 && opts.every(fits) && !this.host.querySelector('.battle-stage');
  }

  choice(): TableChoice | null {
    const la = this.legal;
    const v = this.view;
    if (!la || !v) return null;
    const m = this.mode;
    if (m.k === 'moveEquip') {
      return { kind: 'move', title: 'Move Equipment', text: '', source: null, moves: m.to.map((to) => ({ equip: m.equip, to })), units: [], labels: {}, picked: m.equip, decline: { label: 'Cancel', run: () => this.cancel() }, back: null };
    }
    if (!this.onTable || m.k !== 'none') return null;
    const p = la.prompt;
    const info = (p.info ?? {}) as Record<string, any>;
    const opts = (p.options ?? []).filter((o): o is string => o !== null);
    const moves = opts.filter((o) => o.includes('>')).map((o) => ({ equip: o.split('>')[0]!, to: o.split('>')[1]!, token: o }));
    const source = (info.uid ?? info.source ?? null) as string | null;
    const decline = (p.options ?? []).includes(null) ? { label: String(info.noneLabel ?? 'Decline'), run: () => this.answerModal(null) } : null;
    if (moves.length) {
      const many = new Set(moves.map((x) => x.equip)).size > 1;
      return {
        kind: 'move', title: source && v.cards[source] ? v.defs[v.cards[source]!.cardId]!.name : 'Move Equipment', text: (source && v.defs[v.cards[source]?.cardId ?? '']?.text) || 'You may move one Equipment to another of your units.',
        source, moves, units: [], labels: {}, picked: this.gear, decline, back: this.gear && many ? () => this.takeGear(null) : null,
      };
    }
    // "Warend Reaper: you may Cannibalize…": who asks is the title, the question goes under it
    const cut = p.label.indexOf(': ');
    const [title, ask] = cut > 0 ? [p.label.slice(0, cut), p.label.slice(cut + 2)] : [p.label, ''];
    const text = [ask && ask[0]!.toUpperCase() + ask.slice(1), String(info.text ?? '')].filter(Boolean).join('. ');
    return { kind: 'unit', title, text, source, moves: [], units: opts, labels: (info.labels ?? {}) as Record<string, string>, picked: null, decline, back: null };
  }

  private takeGear(uid: string | null): void {
    this.gear = uid;
    this.rerender();
  }

  /** A card on the table (or its row in the panel) was chosen. */
  pick(uid: string): void {
    const c = this.choice();
    const v = this.view;
    if (!c || !v) return;
    if (c.kind === 'unit') {
      if (c.units.includes(uid)) this.answerModal(uid);
      return;
    }
    // A unit and the Equipment on it count as one thing to click
    const unit = v.cards[uid]?.attachedTo ?? uid;
    const worn = v.cards[unit]?.equipment ?? null;
    const mv = c.picked ? c.moves.find((m) => m.equip === c.picked && m.to === unit) : undefined;
    if (mv) {
      if (mv.token) this.answerModal(mv.token);
      else {
        this.mode = { k: 'none' };
        void this.send({ type: 'MoveEquipment', equip: mv.equip, to: mv.to });
      }
      return;
    }
    if (worn && this.mode.k === 'none' && c.moves.some((m) => m.equip === worn)) this.takeGear(worn === c.picked && c.back ? null : worn);
  }

  private decorateChoice(el: HTMLElement, ctx: CardCtx, c: TableChoice): void {
    const v = this.view!;
    if (!['lab', 'battle', 'equip'].includes(ctx.zone)) return;
    const add = (...cls: string[]) => el.classList.add(...cls);
    if (c.kind === 'unit') return c.units.includes(ctx.uid) ? add('target', 'interactive') : add('aside');
    const unit = ctx.zone === 'equip' ? v.cards[ctx.uid]?.attachedTo ?? '' : ctx.uid;
    const worn = v.cards[unit]?.equipment ?? null;
    const canMove = !!worn && c.moves.some((m) => m.equip === worn);
    if (!c.picked) {
      if (canMove) add('interactive', ctx.zone === 'equip' ? 'target' : 'holder');
      else add('aside');
      return;
    }
    if (worn === c.picked) {
      add('selected', 'giver');
      if (c.back) add('interactive');
      const chip = ctx.zone === 'equip' ? null : changeChip(v, c.picked, unit, -1);
      if (chip) el.append(chip);
    } else if (c.moves.some((m) => m.equip === c.picked && m.to === unit)) {
      add('target', 'interactive');
      const chip = changeChip(v, c.picked, unit, 1);
      if (chip) el.append(chip);
    } else {
      add('aside');
      if (canMove && this.mode.k === 'none') add('interactive');
      if (ctx.owner === this.legal!.seat && ctx.zone !== 'equip') el.append(h('span', { class: 'pick-chip no' }, worn ? 'Already equipped' : 'Can’t carry it'));
    }
  }

  /** The declaration being made ("declareAttackers:turn:seat"), and whether it has been sent. */
  private declaring: string | null = null;
  private declared = false;
  /** Was the last command accepted? */
  private answered = false;

  private reset(): void {
    this.declaring = null;
    this.declared = false;
    this.mode = { k: 'none' };
    this.attackSel.clear();
    this.blockSel.clear();
    this.pendingBlocker = null;
    this.pendingAttacker = null;
    this.attackTarget = null;
    this.modal?.close();
    this.modal = null;
    this.gear = null;
    this.onTable = false;
    this.closePopover();
  }

  dispose(): void {
    this.reset();
  }

  /** Who newly picked attackers go after: the only opponent, or the one you chose. Never a guess. */
  private target(): Seat | null {
    const ts = this.legal?.attack?.targets ?? [];
    return ts.length === 1 ? ts[0]! : this.attackTarget !== null && ts.includes(this.attackTarget) ? this.attackTarget : null;
  }

  /** 3–4 players, choosing attackers: who can be attacked, who you chose, and whether a unit is waiting to hear it. */
  aimAt(): { seats: Seat[]; chosen: Seat | null; waiting: boolean } | null {
    const at = this.legal?.prompt.kind === 'declareAttackers' && this.mode.k === 'none' ? this.legal.attack : null;
    return at && at.targets.length > 1 && at.eligible.length ? { seats: at.targets, chosen: this.target(), waiting: !!this.pendingAttacker } : null;
  }

  /** Choose an opponent: the unit waiting for it goes there, and so does every unit you pick from now on. */
  attackSeat(seat: Seat): boolean {
    if (!this.aimAt()?.seats.includes(seat)) return false;
    this.attackTarget = seat;
    if (this.pendingAttacker) this.attackSel.set(this.pendingAttacker, seat);
    this.pendingAttacker = null;
    this.rerender();
    return true;
  }

  tentativeBlocks(): Map<string, string> {
    return this.declaring?.startsWith('declareBlockers') ? this.blockSel : new Map();
  }

  tentativeAttacks(): Map<string, Seat> {
    return this.declaring?.startsWith('declareAttackers') ? this.attackSel : new Map();
  }

  /** The unit waiting for an attacker to be chosen (its arrow follows the pointer). */
  get aiming(): string | null {
    return this.pendingBlocker ?? this.pendingAttacker ?? this.choice()?.picked ?? null;
  }

  /** What an arrow from the card you picked would do. */
  get aimingKind(): 'block' | 'attack' | 'gear' {
    return this.pendingBlocker ? 'block' : this.pendingAttacker ? 'attack' : 'gear';
  }

  /** A small menu is open on a card. */
  get menuOpen(): boolean {
    return !!this.popover;
  }

  blocking(): boolean {
    return this.legal?.prompt.kind === 'declareBlockers' && this.mode.k === 'none';
  }

  /** The empty place facing an attacker: block there, or (3-4 players) send that attacker at someone else. */
  socket(uid: string): void {
    const la = this.legal;
    if (!la || this.mode.k !== 'none') return;
    if (la.prompt.kind === 'declareAttackers') {
      const u = [...this.attackSel.keys()].find((x) => this.sameFighter(x, uid));
      if (u && la.attack!.targets.length > 1) this.pendingAttacker = this.pendingAttacker === u ? null : u;
      return this.rerender();
    }
    if (la.prompt.kind !== 'declareBlockers') return;
    const atk = this.view?.battle?.attacks.find((a) => a.units.includes(uid) && la.block!.attackers.includes(a.id));
    if (!atk) return;
    const free = la.block!.blockers.filter((b) => ![...this.blockSel.values()].includes(b));
    const b = this.pendingBlocker ?? (free.length === 1 ? free[0]! : null);
    if (!b) return void toast(free.length ? 'Pick the unit that blocks first (or drag it here)' : 'No unit left to block with', 'warn');
    if (this.slips(atk.id, b)) return;
    this.blockSel.set(atk.id, b);
    this.pendingBlocker = null;
    this.rerender();
  }

  private cannotBlock(attackId: string, blocker: string): boolean {
    return !!this.legal?.block?.forbidden?.some((f) => f.attacker === attackId && this.sameFighter(f.blocker, blocker));
  }

  /** Says why this unit cannot stop that attacker, if it can't. */
  private slips(attackId: string, blocker: string): boolean {
    if (!this.cannotBlock(attackId, blocker)) return false;
    const v = this.view!;
    const units = v.battle?.attacks.find((a) => a.id === attackId)?.units ?? [];
    const faded = units.find((u) => v.unitStats[u]?.fade);
    const name = v.defs[v.cards[faded ?? units[0]!]!.cardId]!.name;
    toast(faded ? `${name} has slipped past this card before (Fade): it can’t block it again` : `This unit can't block ${name}`, 'warn');
    this.pendingBlocker = null;
    this.rerender();
    return true;
  }

  /** Words for the empty battlefield (said there, the action box doesn't repeat them). */
  note(): { title: string; text: string } | null {
    const la = this.legal;
    if (la?.prompt.kind !== 'declareAttackers' || this.mode.k !== 'none' || this.attackSel.size) return null;
    const at = this.aimAt();
    if (at?.waiting) return { title: 'Who does it attack?', text: 'Click an opponent above' };
    if (at && at.chosen === null) return { title: 'Who do you attack?', text: 'Click an opponent above, or drag a unit onto one' };
    if (at) return { title: `Attacking ${this.names(at.chosen!)}`, text: 'Now click your units, or drag them up here' };
    return la.attack!.eligible.length
      ? { title: 'Choose your attackers', text: la.attack!.eligible.length > 1 ? 'Click or drag units up here. They fight from left to right.' : 'Click a unit, or drag it up here' }
      : { title: 'Nobody can attack', text: 'None of your units is ready.' };
  }

  private send(cmd: Command): Promise<void> {
    const answers = ['DeclareAttackers', 'AssignBlockers', 'Pass', 'AdvancePhase', 'ChooseFromList', 'UseAbility', 'ChooseReroll'];
    if (answers.includes(cmd.type)) {
      if (this.answeredKey === this.promptKey) return this.queue;
      this.answeredKey = this.promptKey;
    }
    if (cmd.type === 'DeclareAttackers' || cmd.type === 'AssignBlockers') this.declared = true;
    this.queue = this.queue.then(async () => {
      try {
        const ok = await this.sendCmd(cmd);
        this.answered = ok;
        if (!ok) {
          this.declared = false;
          this.answeredKey = '';
          this.rerender();
        }
      } catch {
        this.answeredKey = '';
        this.rerender();
      }
    });
    return this.queue;
  }

  /** What a unit can do right now: its own ability (Fabricator Drone, Foundry Titan, ...), and Reboot when it is ill. */
  private abilities(uid: string) {
    return this.mode.k === 'none' ? this.legal?.activations.filter((a) => a.uid === uid) ?? [] : [];
  }

  /** Clicking such a unit opens a small menu on it: what the ability does, and a button to use it. */
  private openAbility(uid: string): void {
    const all = this.abilities(uid);
    const v = this.view!;
    if (!all.length) return;
    const def = v.defs[v.cards[uid]!.cardId]!;
    // The card explains its own ability; Reboot comes with being a machine
    const own = all.some((a) => a.ability !== 'Reboot');
    this.openMenu(uid, `${def.name}: use its ability?`,
      h('h3', null, svg(BOLT), def.name),
      own ? h('p', null, ...richText(def.text)) : null,
      all.some((a) => a.ability === 'Reboot') ? h('p', null, h('b', null, 'Reboot: '), 'it is depleted, and rid of every affliction.') : null,
      h('div', { class: 'ap-acts' },
        ...all.map((a, i) => {
          const pips = costPips(a.cost ?? undefined);
          const word = a.ability === 'Reboot' || a.ability === 'Forge' ? a.ability : 'Use ability';
          return h('button', { class: `btn${i ? '' : ' primary'}`, onclick: () => { this.closePopover(); void this.send({ type: 'Activate', uid, ability: a.ability }); } }, word, pips.length ? h('span', { class: 'pr-cost lf-pips row' }, ...pips.map(pipEl)) : null);
        }),
        h('button', { class: 'btn ghost', onclick: () => this.closePopover() }, 'Not now')));
  }

  /** A small menu standing on a card. */
  private openMenu(uid: string, label: string, ...kids: (Node | null)[]): void {
    const el = this.host.querySelector<HTMLElement>(`.slot .card[data-uid="${CSS.escape(uid)}"]`);
    // The press that closed the menu was on its own card: that closes it, no more
    if (!el || (this.closed.uid === uid && performance.now() - this.closed.at < 500)) return;
    this.closePopover();
    const pop = h('div', { class: 'popover panel ability-pop', role: 'dialog', 'aria-label': label }, ...kids);
    const stage = this.host.getBoundingClientRect();
    const scale = stage.width / 1920;
    const r = el.getBoundingClientRect();
    pop.style.left = `${Math.min(1700, Math.max(220, (r.left + r.width / 2 - stage.left) / scale))}px`;
    pop.style.top = `${(r.top - stage.top) / scale - 16}px`;
    this.host.appendChild(pop);
    this.popover = pop;
    this.closed = { uid, at: -1e9 };
    document.addEventListener('pointerdown', this.pressOutside, true);
    pop.querySelector('button')?.focus({ preventScroll: true });
  }

  private closed = { uid: '', at: -1e9 };
  private pressOutside = (e: Event): void => {
    if (this.popover?.contains(e.target as Node)) return;
    this.closed.at = performance.now();
    this.closePopover();
  };

  private answerModal(choice: unknown): void {
    const p = this.legal?.prompt;
    if (!p) return;
    this.modal = null;
    if (p.kind === 'optionalRoll') void this.send({ type: 'UseAbility', use: !!choice });
    else if (p.kind === 'reroll') void this.send({ type: 'ChooseReroll', reroll: !!choice });
    else void this.send({ type: 'ChooseFromList', choice: choice as string | null });
  }

  // ---------- decoration ----------

  private sameFighter(a: string, b: string): boolean {
    return a === b || this.view?.cards[a]?.stackPartner === b;
  }

  decorate(el: HTMLElement, ctx: CardCtx): void {
    const la = this.legal;
    const v = this.view!;
    el.removeAttribute('title');
    for (const x of el.querySelectorAll(':scope > .pick-chip, :scope > .ability-badge')) x.remove();
    const choice = this.choice();
    if (choice) return this.decorateChoice(el, ctx, choice);
    if (!la) {
      if (ctx.zone === 'hand') el.classList.add('interactive');
      return;
    }
    const k = la.prompt.kind;
    const mine = ctx.owner === la.seat;
    const m = this.mode;

    if (ctx.zone === 'hand' && mine) {
      const play = la.plays.find((p) => p.uid === ctx.uid);
      const price = (c: Parameters<typeof costPips>[0]) => costPips(c).reduce((n, p) => n + p.n, 0);
      const less = play?.cost ? price(ctx.def.cost) - price(play.cost) : 0;
      if (less > 0) el.append(h('span', { class: 'pick-chip gain cheaper' }, price(play!.cost) ? `Costs ${less} less` : 'Free'));
      if (m.k === 'target' && m.play.uid === ctx.uid) el.classList.add('selected', 'interactive');
      else if (play && m.k === 'none') el.classList.add('interactive', 'selectable');
      else {
        el.classList.add('dimmed');
        const why = la.unplayable[ctx.uid];
        if (why) el.title = why;
        el.classList.add('interactive');
      }
      return;
    }

    if (m.k === 'target') {
      if (m.play.targets?.includes(ctx.uid) && (ctx.zone === 'lab' || ctx.zone === 'battle')) {
        el.classList.add('target', 'interactive');
        if (m.staged) {
          // Each spell aims in its own style (Overload Strike: red lightning; Grankor: frost; others: a gold mark).
          el.classList.add(`aim-${aimStyle(m.play.cardId)}`, m.chosen === ctx.uid ? 'aim-locked' : m.chosen ? 'aim-off' : 'aim');
        }
      }
      return;
    }
    if ((ctx.zone === 'lab' || ctx.zone === 'battle') && this.abilities(ctx.uid).length) {
      el.classList.add('interactive', 'ability-ready');
      el.title = 'Has an ability to use: click it';
      el.append(h('span', { class: 'ability-badge', 'aria-hidden': 'true' }, svg(BOLT)));
      return;
    }
    if (m.k === 'stack' && mine && (ctx.zone === 'lab' || ctx.zone === 'battle')) {
      const pairs = la.stacks;
      if (m.first === ctx.uid) el.classList.add('selected', 'interactive');
      else if (m.first) {
        if (pairs.some((p) => (p.a === m.first && p.b === ctx.uid) || (p.b === m.first && p.a === ctx.uid))) el.classList.add('target', 'interactive');
      } else if (pairs.some((p) => p.a === ctx.uid || p.b === ctx.uid) || la.unstacks.some((u) => this.sameFighter(u, ctx.uid))) el.classList.add('selectable', 'interactive');
      return;
    }

    if (this.wornBy(ctx)) {
      el.classList.add('interactive');
      if (ctx.zone === 'equip') el.classList.add('selectable');
      el.title = 'Move or discard its Equipment';
      return;
    }

    if (k === 'declareAttackers' && mine && (ctx.zone === 'lab' || ctx.zone === 'battle')) {
      const rep = la.attack!.eligible.find((e) => this.sameFighter(e, ctx.uid));
      if (rep) {
        el.classList.add('interactive', 'selectable');
        const picked = [...this.attackSel.entries()].find(([u]) => this.sameFighter(u, ctx.uid));
        if (picked) {
          el.classList.add('selected', 'attacking-pick');
          el.style.setProperty('--target-color', SEAT_COLORS[picked[1]] ?? '#ff4a4a');
        } else el.style.removeProperty('--target-color');
        if (this.pendingAttacker && this.sameFighter(this.pendingAttacker, ctx.uid)) el.classList.add('selected', 'aiming');
      }
      return;
    }
    if (k === 'declareBlockers') {
      if (mine && (ctx.zone === 'lab' || ctx.zone === 'battle')) {
        const rep = la.block!.blockers.find((e) => this.sameFighter(e, ctx.uid));
        if (rep) {
          el.classList.add('interactive', 'selectable');
          if (this.pendingBlocker && this.sameFighter(this.pendingBlocker, ctx.uid)) el.classList.add('selected', 'aiming');
        }
      } else if (!mine && ctx.zone === 'battle' && ctx.attackId && la.block!.attackers.includes(ctx.attackId) && v.battle?.attacks.find((a) => a.id === ctx.attackId)?.units.includes(ctx.uid)) {
        el.classList.add('interactive');
        if (this.pendingBlocker) el.classList.add(this.cannotBlock(ctx.attackId, this.pendingBlocker) ? 'dimmed' : 'target');
      }
    }
  }

  // ---------- clicks ----------

  async click(ctx: CardCtx, _ev?: MouseEvent): Promise<void> {
    const la = this.legal;
    if (!la) return;
    const m = this.mode;
    const mine = ctx.owner === la.seat;
    if (this.choice()) return this.pick(ctx.uid);

    if (ctx.zone === 'hand' && mine) {
      if (m.k === 'target' && m.play.uid === ctx.uid) return this.cancel();
      const play = la.plays.find((p) => p.uid === ctx.uid);
      if (!play) {
        toast(la.unplayable[ctx.uid] ?? 'Not playable now', 'warn');
        return;
      }
      if (play.targets) {
        this.mode = { k: 'target', play, staged: this.isSpell(play), chosen: null };
        this.rerender();
        return;
      }
      return void this.play(play, undefined);
    }

    if (m.k === 'target') {
      if (m.play.targets?.includes(ctx.uid)) {
        if (m.staged) return this.chooseTarget(ctx.uid);
        return void this.play(m.play, ctx.uid);
      }
      return;
    }
    if ((ctx.zone === 'lab' || ctx.zone === 'battle') && this.abilities(ctx.uid).length) return this.openAbility(ctx.uid);
    if (m.k === 'stack' && mine) {
      const unstack = la.unstacks.find((u) => this.sameFighter(u, ctx.uid));
      if (!m.first && unstack) {
        this.mode = { k: 'none' };
        return this.send({ type: 'Unstack', uid: unstack });
      }
      if (!m.first) {
        if (la.stacks.some((p) => p.a === ctx.uid || p.b === ctx.uid)) {
          this.mode = { k: 'stack', first: ctx.uid };
          this.rerender();
        }
        return;
      }
      const pair = la.stacks.find((p) => (p.a === m.first && p.b === ctx.uid) || (p.b === m.first && p.a === ctx.uid));
      if (pair) {
        this.mode = { k: 'none' };
        return this.send({ type: 'Stack', a: pair.a, b: pair.b });
      }
      if (ctx.uid === m.first) this.mode = { k: 'stack', first: null };
      this.rerender();
      return;
    }

    const worn = this.wornBy(ctx);
    if (worn) return this.openEquipMenu(worn, this.view!.cards[worn]!.attachedTo ?? ctx.uid);
    const k = la.prompt.kind;
    // Anything on an opponent's side of the table stands for that opponent
    if (k === 'declareAttackers' && !mine && this.attackSeat(ctx.owner)) return;
    if (ctx.zone === 'equip') return;

    if (k === 'declareAttackers' && mine) {
      const rep = la.attack!.eligible.find((e) => this.sameFighter(e, ctx.uid));
      if (!rep) return;
      const existing = [...this.attackSel.keys()].find((u) => this.sameFighter(u, rep));
      const target = this.target();
      const waiting = !!this.pendingAttacker && this.sameFighter(this.pendingAttacker, rep);
      this.pendingAttacker = null;
      if (existing) this.attackSel.delete(existing);
      else if (target !== null) this.attackSel.set(rep, target);
      else if (!waiting) this.pendingAttacker = rep;
      this.rerender();
      return;
    }
    if (k === 'declareBlockers') {
      if (mine) {
        const rep = la.block!.blockers.find((e) => this.sameFighter(e, ctx.uid));
        if (!rep) return;
        // Clicking an assigned blocker un-assigns it.
        for (const [a, b] of this.blockSel) if (this.sameFighter(b, rep)) {
          this.blockSel.delete(a);
          this.pendingBlocker = null;
          this.rerender();
          return;
        }
        this.pendingBlocker = this.pendingBlocker && this.sameFighter(this.pendingBlocker, rep) ? null : rep;
        if (this.pendingBlocker && la.block!.attackers.length === 1) {
          if (this.slips(la.block!.attackers[0]!, this.pendingBlocker)) return;
          this.blockSel.set(la.block!.attackers[0]!, this.pendingBlocker);
          this.pendingBlocker = null;
        }
        this.rerender();
        return;
      }
      if (ctx.attackId && la.block!.attackers.includes(ctx.attackId) && this.pendingBlocker) {
        if (this.slips(ctx.attackId, this.pendingBlocker)) return;
        this.blockSel.set(ctx.attackId, this.pendingBlocker);
        this.pendingBlocker = null;
        this.rerender();
      }
    }
  }

  private async play(play: PlayOption, target: string | undefined): Promise<boolean> {
    const v = this.view!;
    const def = v.defs[play.cardId]!;
    let payment = play.suggested ?? undefined;
    // Real choices: more than one way to pay, or a Fortified Creation Unit that could be burned.
    const me = (this.legal?.seat ?? v.prompt?.seat ?? 0) as number;
    const cost = play.cost ?? def.cost;
    const fortChoice = !!cost && (cost.W > 0 || (cost.burns?.length ?? 0) > 0) && (v.players[me]?.cus ?? []).some((u) => { const eq = v.cards[u]?.equipment; return !!eq && !v.cards[u]!.depleted && v.defs[v.cards[eq]?.cardId ?? '']?.effects.some((e) => e.effect === 'FortifyResource'); });
    if (cost && (play.payments.length > 1 || fortChoice)) {
      const chosen = await pickPayment(this.host, v, me, def, cost, play.suggested);
      if (!chosen) {
        this.cancel();
        return false;
      }
      payment = chosen;
    }
    this.mode = { k: 'none' };
    await this.send({ type: 'PlayCard', uid: play.uid, ...(target ? { target } : {}), ...(payment ? { payment } : {}) });
    return this.answered;
  }

  /** The Equipment a click on this card is about: itself, or what the unit wears. */
  private wornBy(ctx: CardCtx): string | null {
    const uid = ctx.zone === 'equip' ? ctx.uid : ctx.zone === 'lab' ? this.view!.cards[ctx.uid]?.equipment ?? null : null;
    const la = this.legal!;
    return uid && ctx.owner === la.seat && (la.moveEquipment.some((x) => x.equip === uid) || la.discardEquipment.includes(uid)) ? uid : null;
  }

  private openEquipMenu(equip: string, on: string): void {
    const la = this.legal!;
    const v = this.view!;
    const to = la.moveEquipment.find((x) => x.equip === equip)?.to;
    const def = v.defs[v.cards[equip]!.cardId]!;
    this.openMenu(on, `${def.name}: move or discard?`,
      h('h3', null, def.name),
      h('p', null, ...richText(def.text)),
      h('div', { class: 'ap-acts' },
        to ? h('button', { class: 'btn primary', onclick: () => { this.closePopover(); this.mode = { k: 'moveEquip', equip, to }; this.rerender(); } }, 'Move', moveCost(v, equip)) : null,
        la.discardEquipment.includes(equip) ? h('button', { class: 'btn danger', onclick: () => { this.closePopover(); void this.send({ type: 'DiscardEquipment', equip }); } }, 'Discard') : null,
        h('button', { class: 'btn ghost', onclick: () => this.closePopover() }, 'Cancel')));
  }

  private closePopover(): void {
    document.removeEventListener('pointerdown', this.pressOutside, true);
    this.popover?.remove();
    this.popover = null;
  }

  /** Powers with a target use the spell staging area (Confirm before casting). */
  private isSpell(play: PlayOption): boolean {
    const t = this.view?.defs[play.cardId]?.cardType;
    return t === 'Power' || t === 'Trap';
  }

  /** The staged spell, for the staging area: the card, its chosen target (if locked in). */
  staged(): { play: PlayOption; chosen: string | null } | null {
    const m = this.mode;
    return m.k === 'target' && m.staged ? { play: m.play, chosen: m.chosen ?? null } : null;
  }

  /** Lock in a target for the staged spell (a card uid or "lab:<seat>"). */
  chooseTarget(t: string): void {
    const m = this.mode;
    if (m.k !== 'target' || !m.play.targets?.includes(t)) return;
    if (!m.staged) return void this.play(m.play, t);
    this.mode = { ...m, chosen: t };
    this.rerender();
  }

  /** Back to choosing (the spell stays staged). */
  unchoose(): void {
    const m = this.mode;
    if (m.k === 'target' && m.chosen) {
      this.mode = { ...m, chosen: null };
      this.rerender();
    }
  }

  confirmSpell(): void {
    const m = this.mode;
    if (m.k === 'target' && m.staged && m.chosen) void this.play(m.play, m.chosen);
  }

  /** Dragged out of the hand: stage the spell (optionally with a target already chosen). */
  stage(ctx: CardCtx, target: string | null): boolean {
    const play = this.legal?.plays.find((p) => p.uid === ctx.uid);
    if (!play || !play.targets || !this.isSpell(play)) return false;
    this.mode = { k: 'target', play, staged: true, chosen: target && play.targets.includes(target) ? target : null };
    this.rerender();
    return true;
  }

  cancel(): void {
    this.mode = { k: 'none' };
    this.pendingBlocker = null;
    this.pendingAttacker = null;
    this.closePopover();
    this.rerender();
  }

  // ---------- drag-and-drop (same actions as clicking) ----------

  dragSpec(ctx: CardCtx): DragSpec | null {
    const spec = this.playSpec(ctx);
    if (spec || !this.view || this.mode.k !== 'none' || this.choice() || ctx.def.cardType !== 'BattleUnit' || !['lab', 'battle', 'hand'].includes(ctx.zone)) return spec;
    const v = this.view;
    const targets = v.players.flatMap((p) => p.lab).filter((u) => v.cards[u]!.owner !== ctx.owner && (ctx.owner === v.viewer || v.cards[u]!.owner === v.viewer));
    return targets.length ? { targets, odds: true } : null;
  }

  private playSpec(ctx: CardCtx): DragSpec | null {
    const la = this.legal;
    if (!la || ctx.owner !== la.seat || this.mode.k !== 'none') return null;
    const choice = this.choice();
    if (choice) {
      const to = ctx.zone === 'equip' ? choice.moves.filter((x) => x.equip === ctx.uid).map((x) => x.to) : [];
      return to.length ? { targets: to } : null;
    }
    const k = la.prompt.kind;
    if (ctx.zone === 'hand') {
      const play = la.plays.find((p) => p.uid === ctx.uid);
      if (!play) return null;
      if (play.targets && this.isSpell(play)) return { targets: play.targets, zone: 'board' };
      return play.targets ? { targets: play.targets } : { zone: 'board' };
    }
    if (ctx.zone === 'equip') {
      const mv = la.moveEquipment.find((x) => x.equip === ctx.uid);
      return mv ? { targets: mv.to } : null;
    }
    if (ctx.zone !== 'lab' && ctx.zone !== 'battle') return null;
    const partners = la.stacks.filter((p) => p.a === ctx.uid || p.b === ctx.uid).map((p) => (p.a === ctx.uid ? p.b : p.a));
    if (k === 'declareAttackers') {
      const eligible = la.attack!.eligible.some((e) => this.sameFighter(e, ctx.uid));
      if (!eligible && !partners.length) return null;
      return { targets: partners, zone: eligible ? 'battlefield' : undefined, recall: [...this.attackSel.keys()].some((u) => this.sameFighter(u, ctx.uid)) };
    }
    if (k === 'declareBlockers') {
      const eligible = la.block!.blockers.some((e) => this.sameFighter(e, ctx.uid));
      const attackers = eligible ? (this.view?.battle?.attacks ?? []).filter((a) => la.block!.attackers.includes(a.id) && !this.cannotBlock(a.id, ctx.uid)).flatMap((a) => a.units) : [];
      if (!attackers.length && !partners.length) return null;
      return { targets: [...attackers, ...partners], recall: [...this.blockSel.values()].some((u) => this.sameFighter(u, ctx.uid)) };
    }
    return null;
  }

  /** What an arrow from this unit would do at `uid`. */
  aimKind(ctx: CardCtx, uid: string | null): AimKind {
    if (uid && this.legal?.stacks.some((p) => (p.a === ctx.uid && p.b === uid) || (p.b === ctx.uid && p.a === uid))) return 'stack';
    return this.legal?.prompt.kind === 'declareBlockers' ? 'block' : 'attack';
  }

  /** `index`: where in the line of attackers it was let go. Resolves true once a command has been accepted. */
  async drop(ctx: CardCtx, targetUid: string | null, targetSeat?: Seat, index?: number): Promise<boolean> {
    const la = this.legal;
    if (!la) return false;
    const chosen = this.choice()?.moves.find((x) => x.equip === ctx.uid && x.to === targetUid);
    if (chosen?.token) {
      this.answerModal(chosen.token);
      return this.queue.then(() => this.answered);
    }
    const k = la.prompt.kind;
    if (ctx.zone === 'hand') {
      const play = la.plays.find((p) => p.uid === ctx.uid);
      if (!play) return false;
      if (play.targets && this.isSpell(play)) return !this.stage(ctx, targetUid);
      if (play.targets && (!targetUid || !play.targets.includes(targetUid))) return false;
      return this.play(play, targetUid ?? undefined);
    }
    if (ctx.zone === 'equip' && targetUid) return this.send({ type: 'MoveEquipment', equip: ctx.uid, to: targetUid }).then(() => this.answered);
    const pair = targetUid ? la.stacks.find((p) => (p.a === ctx.uid && p.b === targetUid) || (p.b === ctx.uid && p.a === targetUid)) : undefined;
    if (pair) return this.send({ type: 'Stack', a: pair.a, b: pair.b }).then(() => this.answered);
    if (!targetUid && targetSeat === la.seat) {
      for (const u of [...this.attackSel.keys()]) if (this.sameFighter(u, ctx.uid)) this.attackSel.delete(u);
      for (const [a, b] of [...this.blockSel]) if (this.sameFighter(b, ctx.uid)) this.blockSel.delete(a);
      this.rerender();
      return false;
    }
    if (k === 'declareAttackers' && !targetUid) {
      const rep = la.attack!.eligible.find((e) => this.sameFighter(e, ctx.uid));
      const onto = targetSeat !== undefined && la.attack!.targets.includes(targetSeat) ? targetSeat : null;
      if (onto !== null) this.attackTarget = onto;
      const target = onto ?? this.target();
      this.pendingAttacker = null;
      if (rep && target === null && ![...this.attackSel.keys()].some((u) => this.sameFighter(u, rep))) this.pendingAttacker = rep;
      else if (rep) {
        // Battles are fought left to right: it joins the line where it was let go
        const existing = [...this.attackSel.keys()].find((u) => this.sameFighter(u, rep));
        const line = [...this.attackSel].filter(([u]) => u !== existing);
        const was = existing ? [...this.attackSel.keys()].indexOf(existing) : line.length;
        line.splice(index ?? was, 0, [existing ?? rep, onto === null && existing ? this.attackSel.get(existing)! : target!]);
        this.attackSel = new Map(line);
      }
      this.rerender();
      return false;
    }
    if (k === 'declareBlockers' && targetUid) {
      const rep = la.block!.blockers.find((e) => this.sameFighter(e, ctx.uid));
      const atk = this.view?.battle?.attacks.find((a) => a.units.includes(targetUid) && la.block!.attackers.includes(a.id));
      if (rep && atk && !this.slips(atk.id, rep)) {
        for (const [a, b] of this.blockSel) if (this.sameFighter(b, rep)) this.blockSel.delete(a);
        this.blockSel.set(atk.id, rep);
        this.rerender();
      }
    }
    return false;
  }

  // ---------- side-panel actions ----------

  /** What you are being asked, in a few words. */
  title(): string {
    const la = this.legal;
    if (!la || this.note() || this.staged()) return '';
    if (this.choice()) return 'Your choice';
    if (this.mode.k === 'stack') return 'Stack units';
    if (this.mode.k === 'target') return this.view!.defs[this.mode.play.cardId]!.name;
    switch (la.prompt.kind) {
      case 'main': return 'Play your cards';
      case 'declareAttackers': {
        const at = this.aimAt();
        return !at ? '' : at.waiting ? 'Who does it attack?' : at.chosen === null ? 'Who do you attack?' : `Attacking ${this.names(at.chosen)}`;
      }
      case 'declareBlockers': return 'Choose blockers';
      case 'priority': return ((la.prompt.info ?? {}) as { stack?: unknown[] }).stack?.length ? 'Respond?' : 'Play a Power?';
      default: return this.modal ? '' : la.prompt.label;
    }
  }

  /** The first turn of the game: nobody attacks, so the turn ends after the Creation phase. */
  private noAttack(): boolean {
    return !!(this.legal?.prompt.info as { noAttack?: boolean } | undefined)?.noAttack;
  }

  hint(): string {
    const la = this.legal;
    if (!la) return '';
    const m = this.mode;
    if (this.staged()) return '';
    if (m.k === 'target') {
      const ts = m.play.targets ?? [];
      const labs = ts.some((t) => t.startsWith('lab:'));
      const cus = ts.some((t) => this.view!.cards[t]?.zone === 'cus');
      const where = cus ? 'Pick one of your Creation Units below' : labs ? 'Click a glowing unit, or pick a Lab below' : 'Click a glowing unit';
      return `${where}.`;
    }
    const c = this.choice();
    if (c) return c.kind === 'unit' || c.picked ? 'Click a glowing unit on the table.' : 'Click a glowing Equipment on the table.';
    if (m.k === 'stack') return m.first ? 'Choose the unit to stack with (one Cyborg + one non-Cyborg).' : 'Click a unit to stack, or a stack to split it.';
    const info = (la.prompt.info ?? {}) as any;
    switch (la.prompt.kind) {
      case 'main':
        if (la.activations.length) return `Click a unit marked with a bolt to use its ability.`;
        return [la.plays.length ? '' : 'Nothing you can afford this turn.', this.noAttack() ? 'Nobody can attack on the first turn.' : ''].filter(Boolean).join(' ');
      case 'declareAttackers':
        return this.aimAt()?.waiting ? 'Click an opponent above.' : this.aimAt() ? 'Units you add go there. Click another opponent to switch.' : '';
      case 'declareBlockers':
        return this.blockSel.size ? '' : la.block!.attackers.length > 1 ? 'Drag a unit to the attacker it should stop.' : 'Click a unit to block with it.';
      case 'priority': {
        const stack = (info.stack ?? []) as { cardId: string; controller: number; target: string | null }[];
        const top = stack[stack.length - 1];
        if (top) {
          const tn = top.target ? this.view!.defs[this.view!.cards[top.target]?.cardId ?? '']?.name : null;
          return `${this.names(top.controller)} played ${this.view!.defs[top.cardId]?.name}${tn ? ` on ${tn}` : ''}.`;
        }
        if (la.activations.length) return `Click ${la.activations.map((a) => this.view!.defs[this.view!.cards[a.uid]!.cardId]!.name).join(' or ')} to use its ability.`;
        return la.plays.length ? '' : 'You have nothing to play.';
      }
      default:
        return '';
    }
  }

  buttons(): ActionButton[] {
    const la = this.legal;
    if (!la) return [];
    const m = this.mode;
    const out: ActionButton[] = [];
    // A unit is waiting to hear who it attacks: nothing else can be pressed by accident
    if (this.pendingAttacker) return [{ label: 'Cancel', onClick: () => this.cancel(), key: 'Esc' }];
    if (m.k !== 'none' && m.k !== 'moveEquip' && !this.staged()) out.push({ label: 'Cancel', onClick: () => this.cancel(), key: 'Esc' });
    // Targets that are not cards on the board: a player's Lab ("lab:<seat>") or one of your
    // Creation Units (Resource Fortification). One button each (Creation Units: one per type).
    if (m.k === 'target' && m.play.targets) {
      const v = this.view!;
      const seenCU = new Set<string>();
      for (const t of m.play.targets) {
        if (t.startsWith('lab:')) {
          const seat = Number(t.slice(4));
          out.push({ label: `→ ${this.names(seat)}’s Lab`.replace('You’s', 'Your'), color: SEAT_COLORS[seat], active: m.chosen === t, onClick: () => void (m.staged ? this.chooseTarget(t) : this.play(m.play, t)) });
        } else if (v.cards[t]?.zone === 'cus') {
          const id = v.cards[t]!.cardId;
          if (seenCU.has(id)) continue;
          seenCU.add(id);
          out.push({ label: `→ ${v.defs[id]?.name ?? 'Creation Unit'}`, onClick: () => void this.play(m.play, t) });
        }
      }
    }
    switch (la.prompt.kind) {
      case 'main':
        if (m.k === 'none') out.push({ label: this.noAttack() ? 'End turn' : 'Go to Battle', primary: true, key: 'Space', onClick: () => this.confirmAdvance() });
        break;
      case 'declareAttackers': {
        if (la.stacks.length || la.unstacks.length) out.push({ label: m.k === 'stack' ? 'Done stacking' : 'Stack units', onClick: () => { this.mode = m.k === 'stack' ? { k: 'none' } : { k: 'stack', first: null }; this.rerender(); } });
        const n = this.attackSel.size;
        const all = la.attack!.eligible;
        const t = this.target();
        const several = la.attack!.targets.length > 1;
        if (m.k === 'none' && all.length > 1 && n < all.length && t !== null) out.push({ label: several ? `Everyone at ${this.names(t)}` : 'Send everyone', onClick: () => { for (const u of all) if (![...this.attackSel.keys()].some((x) => this.sameFighter(x, u))) this.attackSel.set(u, t); this.rerender(); } });
        if (m.k === 'none' && n > 0) out.push({ label: 'Clear', onClick: () => { this.attackSel.clear(); this.rerender(); } });
        if (m.k === 'none') out.push({ label: !n ? 'Skip attack' : several ? this.whom() : `Attack with ${n}`, tint: several && n && new Set(this.attackSel.values()).size === 1 ? SEAT_COLORS[[...this.attackSel.values()][0]!] : undefined, primary: true, tone: n ? 'attack' : 'quiet', key: 'Space', onClick: () => void this.send({ type: 'DeclareAttackers', attacks: [...this.attackSel].map(([uid, target]) => ({ uid, target })) }) });
        break;
      }
      case 'declareBlockers': {
        if (la.stacks.length || la.unstacks.length) out.push({ label: m.k === 'stack' ? 'Done stacking' : 'Stack units', onClick: () => { this.mode = m.k === 'stack' ? { k: 'none' } : { k: 'stack', first: null }; this.rerender(); } });
        const n = this.blockSel.size;
        if (m.k === 'none') out.push({ label: n ? `Confirm ${n} block${n > 1 ? 's' : ''}` : 'Take the hit', primary: true, tone: n ? 'block' : 'quiet', key: 'Space', onClick: () => void this.send({ type: 'AssignBlockers', blocks: [...this.blockSel].map(([attacker, blocker]) => ({ attacker, blocker })) }) });
        break;
      }
      case 'priority':
        if (m.k === 'none') out.push({ label: 'Pass', primary: true, tone: 'quiet', key: 'Space', onClick: () => void this.send({ type: 'Pass' }) });
        break;
      default:
        if (!this.modal && this.view && !this.choice()) out.push({ label: 'Decide…', primary: true, onClick: () => { this.modal = promptModal(this.host, this.view!, la, (c) => this.answerModal(c), this.names); } });
    }
    return out;
  }

  /** "Attack Bo with 2", or "Attack Bo (2) and Cy (1)": the button says who gets hit. */
  private whom(): string {
    const n = new Map<Seat, number>();
    for (const s of this.attackSel.values()) n.set(s, (n.get(s) ?? 0) + 1);
    const all = [...n];
    if (all.length === 1) return `Attack ${this.names(all[0]![0])} with ${all[0]![1]}`;
    const parts = all.map(([s, k]) => `${this.names(s)} (${k})`);
    return `Attack ${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  }

  /** "Confirm before ending phase" setting: ask only when something is still playable. */
  private confirmAdvance(): void {
    const la = this.legal;
    if (!settings().confirmEndPhase || !la || la.plays.length === 0) {
      void this.send({ type: 'AdvancePhase' });
      return;
    }
    let m: ModalHandle;
    m = openModal(this.host, 'End the Creation phase?', `You can still play ${la.plays.length} card${la.plays.length > 1 ? 's' : ''}.`, null, [
      { label: 'Keep playing', onClick: () => m.close() },
      { label: this.noAttack() ? 'End turn' : 'Go to Battle', primary: true, onClick: () => { m.close(); void this.send({ type: 'AdvancePhase' }); } },
    ], { dismissable: true });
  }

  /** Default answer for the current prompt (used by the turn timer). */
  timeoutDefault(): Command | null {
    const la = this.legal;
    if (!la) return null;
    this.reset();
    return defaultCommandFor(la.prompt as any);
  }

  onKey(e: KeyboardEvent): boolean {
    if (this.modal) return false;
    if (e.key === 'Escape') {
      if (this.gear && this.choice()?.back) {
        this.takeGear(null);
        return true;
      }
      if (this.mode.k !== 'none' || this.popover || this.pendingBlocker || this.pendingAttacker) {
        this.cancel();
        return true;
      }
      return false;
    }
    if (e.key === ' ' || e.key === 'Enter') {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'BUTTON' || target.tagName === 'INPUT')) return false;
      const primary = this.buttons().find((b) => b.primary && !b.disabled);
      if (primary) {
        primary.onClick();
        return true;
      }
    }
    return false;
  }
}
