/**
 * Board renderer. Keyed reconciliation: every visible card keeps one DOM element for its
 * whole life, and moving zones just re-parents it. That is what lets the animation layer
 * (Stage 3) FLIP cards between hand, Lab, battlefield and discard.
 */
import { CU_TYPES, type CUType, type Seat } from '@psi-wars/shared';
import type { Attack, CardDef, GameView } from '@psi-wars/engine';
import { artUrl } from '../assets';
import { snap, toStage, type Snap } from '../anim/flip';
import { speedFactor } from '../settings';
import { h, whose } from '../ui/dom';
import { createCardEl, describe, setMarkers, updateOverlays } from './card';
import { symbolEl } from './symbols';

export type Zone = 'hand' | 'lab' | 'trapped' | 'battle' | 'equip' | 'discard' | 'stackItem';

export interface CardCtx {
  uid: string;
  zone: Zone;
  owner: Seat;
  def: CardDef;
  attackId?: string;
}

export interface BoardHooks {
  decorate(el: HTMLElement, ctx: CardCtx): void;
  click(ctx: CardCtx, ev: MouseEvent): void;
  hover(ctx: CardCtx | null, el?: HTMLElement): void;
  openDiscard(seat: Seat): void;
  /** Client-side tentative blocks during declaration: attackId -> blocker uid. */
  tentativeBlocks(): Map<string, string>;
  /** Client-side tentative attacks during declaration: unit uid -> the player it goes for. */
  tentativeAttacks(): Map<string, Seat>;
  /** Are the tentative picks somebody else's, seen as they make them? */
  considered(): boolean;
  /** The empty place opposite an attacker was clicked (`uid` = the attacker). */
  socket(uid: string): void;
  /** Can the viewer put a blocker in the empty places right now? */
  blocking(): boolean;
  /** How a battle is likely to go, drawn between its two sides. */
  forecast(attackers: string[], blockers: string[]): Node | null;
  /** What to say in the middle of an empty battlefield. */
  note(): { title: string; text: string } | null;
  alwaysChips(): boolean;
}

const CU_NAMES: Record<CUType, string> = { G: 'Digital Splicing', B: 'Neurogenesis', R: 'Bio-Acceleration', P: 'Material Animation' };
export const SEAT_COLORS = ['#4fd1ff', '#ff8a4c', '#c77dff', '#5ee6a8'];

/** Replace children only if they differ: re-inserting an element restarts its CSS animations and drops clicks in progress. */
function put(parent: HTMLElement, kids: Node[]): void {
  if (kids.length === parent.childNodes.length && kids.every((k, i) => k === parent.childNodes[i])) return;
  parent.replaceChildren(...kids);
}

interface Area {
  seat: Seat;
  root: HTMLElement;
  strip: HTMLElement;
  name: HTMLElement;
  /** Beside the name: whose turn it is, or who has to decide. */
  flag: HTMLElement;
  hp: HTMLElement;
  hpBar: HTMLElement;
  hand: HTMLElement;
  decks: HTMLElement;
  discard: HTMLElement;
  cus: HTMLElement;
  units: HTMLElement;
  trapped: HTMLElement;
}

export class Board {
  readonly root: HTMLElement;
  private top: HTMLElement;
  private bottomHost: HTMLElement;
  private cols = h('div', { class: 'bf-cols' });
  private battlefield: HTMLElement;
  private areas = new Map<Seat, Area>();
  private cardEls = new Map<string, HTMLElement>();
  private slotEls = new Map<string, HTMLElement>();
  private view!: GameView;
  /** Card elements removed by the last render (reused as ghosts by the animation layer). */
  lastRemoved = new Map<string, HTMLElement>();
  /** Displayed Lab HP held back until the damage animation plays. */
  hpOverride = new Map<Seat, number>();
  /** A card just let go by the pointer: it is there, not where the layout has it, until something moves it. */
  dropped: { uid: string; from: Snap; all: Map<string, Snap> } | null = null;
  private lanes = new Map<string, HTMLElement>();

  constructor(private hooks: BoardHooks) {
    this.top = h('div', { class: 'opp-row' });
    this.battlefield = h('div', { class: 'battlefield', 'aria-label': 'Battlefield' });
    this.bottomHost = h('div', { class: 'my-row' });
    this.root = h('div', { class: 'board-main' }, this.top, this.battlefield, this.bottomHost);
  }

  /** Element currently showing a card (for animations and focus). */
  elementFor(uid: string): HTMLElement | undefined {
    return this.cardEls.get(uid);
  }

  /** The Equipment a unit is shown with right now. */
  gear(uid: string): CardDef | undefined {
    const eq = this.view?.cards[uid]?.equipment;
    const c = eq ? this.view.cards[eq] : undefined;
    return c && this.view.defs[c.cardId];
  }

  areaFor(seat: Seat): Area | undefined {
    return this.areas.get(seat);
  }

  elements(): Map<string, HTMLElement> {
    return this.cardEls;
  }

  /** Positions of every visible card (stage coordinates), for FLIP. */
  snapshot(): Map<string, Snap & { zone?: string }> {
    const out = new Map<string, Snap & { zone?: string }>();
    for (const [uid, el] of this.cardEls) if (el.isConnected) out.set(uid, { ...(this.dropped?.all.get(uid) ?? snap(el)), zone: el.dataset.zone });
    return out;
  }

  /** Stage-space rects of an area's fixed parts: where draws come from, where discards go. */
  anchors(seat: Seat): Record<'hand' | 'battleDeck' | 'resourceDeck' | 'discard' | 'hp' | 'cus' | 'area' | 'units', ReturnType<typeof toStage>> | null {
    const a = this.areas.get(seat);
    if (!a || !a.root.isConnected) return null;
    const r = (el: Element | null | undefined) => toStage((el ?? a.root).getBoundingClientRect());
    return {
      hand: r(a.hand),
      battleDeck: r(a.decks.querySelector('.pile-battle')),
      resourceDeck: r(a.decks.querySelector('.pile-resource')),
      discard: r(a.discard),
      hp: r(a.hp),
      cus: r(a.cus),
      area: r(a.root),
      units: r(a.units),
    };
  }

  /** The pile of a type; `fort`: the one in the gold frame. */
  cuGroupEl(seat: Seat, type: CUType, fort = false): HTMLElement | null {
    return this.areas.get(seat)?.cus.querySelector(`.cu-${type}${fort ? '.fortified' : ''}`) ?? null;
  }

  setHp(seat: Seat, hp: number): void {
    this.hpOverride.set(seat, hp);
    const a = this.areas.get(seat);
    if (!a || !this.view) return;
    if (hp < Number(a.hp.textContent)) this.flash(a);
    a.hp.textContent = String(Math.max(hp, 0));
    a.hpBar.style.transform = `scaleX(${Math.max(0, Math.min(1, hp / this.view.config.startingHP))})`;
    a.hpBar.classList.toggle('low', hp <= Math.ceil(this.view.config.startingHP / 4));
  }

  /** The Lab's plate flares red where it was hit. */
  private flash(a: Area): void {
    const ms = 620 * speedFactor();
    const wrap = a.strip.querySelector('.hp-wrap');
    if (!ms || !wrap) return;
    const el = h('i', { class: 'lab-flash', 'aria-hidden': 'true' });
    wrap.append(el);
    el.animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 0 }], { duration: ms, easing: 'ease-out' }).onfinish = () => el.remove();
  }

  render(view: GameView): void {
    this.view = view;
    const bottom = view.viewer ?? view.turn.active;
    const order = view.players.map((p) => p.seat);
    const rot = [...order.slice(order.indexOf(bottom)), ...order.slice(0, order.indexOf(bottom))];
    const opponents = rot.slice(1);
    this.root.dataset.opponents = String(opponents.length);
    const seen = new Set<string>();

    // Areas (created once per seat, re-parented if perspective changes)
    for (const seat of rot) {
      const a = this.areas.get(seat) ?? this.createArea(seat);
      const parent = seat === bottom ? this.bottomHost : this.top;
      a.root.classList.toggle('mine', seat === bottom);
      a.root.classList.toggle('opp', seat !== bottom);
      if (seat !== bottom) a.root.tabIndex = 0;
      else a.root.removeAttribute('tabindex');
      a.root.setAttribute('aria-label', `${view.players[seat]!.name}'s area`);
      if (a.root.parentElement !== parent) parent.appendChild(a.root);
    }
    put(this.top, opponents.map((seat) => this.areas.get(seat)!.root)); // keep turn order

    for (const seat of rot) this.renderArea(this.areas.get(seat)!, seat === bottom, seen);
    this.renderBattlefield(bottom, seen);

    this.lastRemoved = new Map();
    for (const [uid, el] of this.cardEls) {
      if (!seen.has(uid)) {
        el.remove();
        this.cardEls.delete(uid);
        this.lastRemoved.set(uid, el);
      }
    }
    for (const [uid, el] of this.slotEls) {
      if (!seen.has(`slot:${uid}`)) {
        el.remove();
        this.slotEls.delete(uid);
      }
    }
  }

  // ---------- areas ----------

  private createArea(seat: Seat): Area {
    const name = h('div', { class: 'p-name' });
    const flag = h('span', { class: 'turn-flag', 'aria-live': 'polite' });
    const hp = h('div', { class: 'p-hp', 'aria-live': 'polite' });
    const hpBar = h('div', { class: 'hp-fill' });
    const decks = h('div', { class: 'decks' });
    const discard = h('button', { class: 'discard-pile', title: 'Discard pile', onclick: () => this.hooks.openDiscard(seat) });
    const hand = h('div', { class: 'hand' });
    const cus = h('div', { class: 'cu-row', 'aria-label': 'Creation Units' });
    const units = h('div', { class: 'units-row', 'aria-label': 'Battle Units' });
    const trapped = h('div', { class: 'trapped-area', 'aria-label': 'Trapped units' });
    const strip = h(
      'div',
      { class: 'p-strip' },
      h('div', { class: 'p-id' }, h('div', { class: 'p-top' }, name, flag), h('div', { class: 'hp-wrap' }, hp, h('div', { class: 'hp-bar' }, hpBar))),
      decks,
      discard,
    );
    const root = h('section', { class: 'area', dataset: { seat: String(seat) }, style: { '--seat-color': SEAT_COLORS[seat] } as any }, h('div', { class: 'turn-light', 'aria-hidden': 'true' }, h('i')), strip, cus, h('div', { class: 'field' }, units, trapped), hand);
    const a: Area = { seat, root, strip, name, flag, hp, hpBar, hand, decks, discard, cus, units, trapped };
    this.areas.set(seat, a);
    return a;
  }

  private renderArea(a: Area, mine: boolean, seen: Set<string>): void {
    const v = this.view;
    const p = v.players[a.seat]!;
    a.root.classList.toggle('active-turn', v.turn.active === a.seat);
    // Not before the blow that does it has landed
    a.root.classList.toggle('eliminated', p.eliminated && (this.hpOverride.get(a.seat) ?? 0) <= 0);
    a.name.textContent = p.name + (v.turn.active === a.seat ? '' : '');
    const hp = this.hpOverride.get(a.seat) ?? p.labHP;
    a.hp.textContent = String(Math.max(hp, 0));
    a.hp.setAttribute('aria-label', `${p.name} Lab ${p.labHP} HP`);
    a.hpBar.style.transform = `scaleX(${Math.max(0, Math.min(1, hp / v.config.startingHP))})`;
    a.hpBar.classList.toggle('low', hp <= Math.ceil(v.config.startingHP / 4));

    // Decks
    a.decks.replaceChildren(
      this.pile('battle', p.battleDeckCount, 'Battle Deck'),
      this.pile('resource', p.resourceDeckCount, 'Resource Deck'),
    );

    // Discard: top card keyed (so a destroyed unit flies here), count badge
    const top = p.discard[p.discard.length - 1];
    const kids: Node[] = [];
    if (top) {
      const el = this.cardEl(top, 'discard', a.seat, seen);
      kids.push(el);
    } else kids.push(h('div', { class: 'pile-empty' }, 'Discard'));
    kids.push(h('span', { class: 'count' }, String(p.discard.length)));
    a.discard.replaceChildren(...kids);
    a.discard.setAttribute('aria-label', `${p.name} discard pile, ${p.discard.length} cards`);

    // Creation Units grouped by type with ready / depleted split
    const groups: Node[] = [];
    // Fortified Creation Units form their own pile per type (Resource Fortification).
    for (const t of CU_TYPES) {
      for (const fort of [false, true]) {
        const uids = p.cus.filter((u) => v.defs[v.cards[u]!.cardId]?.cuType === t && !!v.cards[u]!.equipment === fort);
        if (uids.length === 0) continue;
        const ready = uids.filter((u) => !v.cards[u]!.depleted).length;
        const label = `${fort ? 'Fortified ' : ''}${CU_NAMES[t]}: ${uids.length} (${ready} ready)${fort ? ' — burning it only depletes it, every time' : ''}`;
        groups.push(
          h(
            'div',
            { class: `cu-group cu-${t}${fort ? ' fortified' : ''}`, title: label, 'aria-label': label },
            fort ? h('span', { class: 'cu-shield', 'aria-hidden': 'true' }, '🛡') : null,
            symbolEl([t]),
            h('span', { class: 'cu-count' }, String(ready)),
            h('span', { class: 'cu-ready' }, `/${uids.length}`),
          ),
        );
      }
    }
    if (groups.length === 0) groups.push(h('div', { class: 'faint cu-empty' }, 'No Creation Units yet'));
    a.cus.replaceChildren(...groups);

    // Units in the Lab that are not in a battle
    const inBattle = new Set<string>();
    for (const atk of this.liveAttacks()) {
      atk.units.forEach((u) => inBattle.add(u));
      atk.blockers.forEach((u) => inBattle.add(u));
    }
    for (const [u] of this.hooks.tentativeAttacks()) for (const x of this.withPartner(u)) inBattle.add(x);
    for (const [, b] of this.hooks.tentativeBlocks()) {
      const partner = v.cards[b]?.stackPartner;
      inBattle.add(b);
      if (partner) inBattle.add(partner);
    }
    const unitKids: Node[] = [];
    const done = new Set<string>();
    for (const u of p.lab) {
      if (done.has(u) || inBattle.has(u)) continue;
      const partner = v.cards[u]!.stackPartner;
      const group = partner ? [u, partner] : [u];
      group.forEach((x) => done.add(x));
      unitKids.push(this.group(group, a.seat, 'lab', seen));
    }
    // Many units: smaller cards rather than a cramped row
    const count = done.size;
    const width = mine ? 1180 : this.root.dataset.opponents === '1' ? 1080 : 0;
    // Hanging Equipment needs room too, or it ends up under the hand
    const most = [...done].some((u) => v.cards[u]?.equipment) ? 126 : 148;
    if (width) a.units.style.setProperty('--card-w-unit', `${Math.min(most, Math.floor(width / Math.max(1, count)) - 16)}px`);
    else a.units.style.removeProperty('--card-w-unit');
    a.units.style.setProperty('--kids', String(Math.max(2, unitKids.length)));
    a.units.style.setProperty('--wide', String(count));
    put(a.units, unitKids);
    a.units.classList.toggle('empty', unitKids.length === 0);

    a.trapped.replaceChildren(...p.trapped.map((u) => this.slot(u, a.seat, 'trapped', seen)));
    a.trapped.classList.toggle('empty', p.trapped.length === 0);

    // Hand: own hand face-up in a fan; others as backs with a count
    if (mine && p.hand) {
      const n = p.hand.length;
      const slots = p.hand.map((u, i) => {
        const el = this.cardEl(u, 'hand', a.seat, seen);
        const s = h('div', { class: 'hand-slot' }, el);
        const t = n <= 1 ? 0 : i / (n - 1) - 0.5;
        const spread = Math.min(880, 142 * n);
        s.style.left = `calc(50% + ${(t * spread).toFixed(1)}px)`;
        s.style.setProperty('--rot', `${(t * Math.min(18, n * 2.4)).toFixed(2)}deg`);
        s.style.setProperty('--lift', `${(Math.abs(t) * Math.abs(t) * 46).toFixed(1)}px`);
        s.style.zIndex = String(10 + i);
        return s;
      });
      a.hand.replaceChildren(...slots);
      a.hand.classList.add('fan');
      a.hand.setAttribute('aria-label', `Your hand, ${n} cards`);
    } else {
      const n = p.handCount;
      // Cards this viewer has seen revealed stay face up (hover or click for a closer look).
      const known = (p as { revealedHand?: { uid: string; cardId: string }[] }).revealedHand ?? [];
      const faces = known.map((k, i) => {
        const def = v.defs[k.cardId]!;
        const el = createCardEl(k.uid, def, { size: 'sm' });
        el.classList.add('hand-back', 'revealed');
        el.style.setProperty('--i', String(i));
        const ctx: CardCtx = { uid: k.uid, zone: 'hand', owner: a.seat, def };
        (el as any).__ctx = ctx;
        el.title = `${def.name} (revealed)`;
        el.addEventListener('pointerenter', () => this.hooks.hover(ctx, el));
        el.addEventListener('pointerleave', () => this.hooks.hover(null));
        el.addEventListener('click', () => this.hooks.hover(ctx, el));
        return el;
      });
      const backs = Array.from({ length: Math.max(0, n - faces.length) }, (_, i) => {
        const el = createCardEl(null, null, { size: 'sm' });
        el.classList.add('hand-back');
        el.style.setProperty('--i', String(i + faces.length));
        return el;
      });
      a.hand.style.setProperty('--n', String(Math.max(2, n)));
      a.hand.replaceChildren(...faces, ...backs, h('span', { class: 'count' }, String(n)));
      a.hand.classList.remove('fan');
      a.hand.setAttribute('aria-label', `${p.name}'s hand: ${n} cards`);
    }
  }

  private pile(deck: 'battle' | 'resource', count: number, label: string): HTMLElement {
    return h(
      'div',
      { class: `pile pile-${deck}${count === 0 ? ' empty' : ''}`, title: `${label}: ${count}`, 'aria-label': `${label} ${count} cards` },
      h('img', { src: artUrl(`backs/${deck}`, 'sm') ?? '', alt: '' }),
      h('span', { class: 'count' }, String(count)),
    );
  }

  private liveAttacks(): Attack[] {
    return (this.view.battle?.attacks ?? []).filter((a) => a.status !== 'cancelled' && a.units.some((u) => this.view.cards[u]?.zone === 'lab'));
  }

  // ---------- units ----------

  private group(uids: string[], owner: Seat, zone: Zone, seen: Set<string>, attackId?: string): HTMLElement {
    const slots = uids.map((u) => this.slot(u, owner, zone, seen, attackId));
    if (slots.length === 1) return slots[0]!;
    return h('div', { class: 'stack-group', title: 'Stack: fights as one' }, ...slots);
  }

  private slot(uid: string, owner: Seat, zone: Zone, seen: Set<string>, attackId?: string): HTMLElement {
    const v = this.view;
    const c = v.cards[uid]!;
    let s = this.slotEls.get(uid);
    if (!s) {
      s = h('div', { class: 'slot' });
      this.slotEls.set(uid, s);
    }
    seen.add(`slot:${uid}`);
    // v0.4.1: attacking no longer depletes; a depleted attacker (an effect) is still shown as attacking.
    const attacking = zone === 'battle' && v.battle?.attacks.some((x) => x.units.includes(uid));
    s.classList.toggle('depleted', c.depleted && zone !== 'trapped' && !attacking);
    s.classList.toggle('attacking', !!attacking);
    if (attacking) s.style.setProperty('--seat-color', SEAT_COLORS[owner] ?? '');
    s.classList.toggle('has-equip', !!c.equipment);
    const unit = this.cardEl(uid, zone, owner, seen, attackId);
    unit.classList.add('unit');
    const kids: Node[] = [];
    if (c.equipment && v.cards[c.equipment]) {
      const eq = this.cardEl(c.equipment, 'equip', owner, seen);
      eq.classList.add('equip');
      kids.push(eq);
    }
    kids.push(unit);
    put(s, kids);
    return s;
  }

  private cardEl(uid: string, zone: Zone, owner: Seat, seen: Set<string>, attackId?: string): HTMLElement {
    const v = this.view;
    const c = v.cards[uid];
    const def = c ? v.defs[c.cardId] : undefined;
    let el = this.cardEls.get(uid);
    if (!el || (def && el.dataset.cardId !== def.id)) {
      el?.remove();
      el = createCardEl(uid, def ?? null, { size: 'sm' });
      this.cardEls.set(uid, el);
      el.addEventListener('click', (ev) => {
        const ctx = (el as any).__ctx as CardCtx | undefined;
        if (ctx) this.hooks.click(ctx, ev);
      });
      el.addEventListener('pointerenter', () => this.hooks.hover((el as any).__ctx ?? null, el));
      el.addEventListener('pointerleave', () => this.hooks.hover(null));
      // Keyboard focus only: a mouse press also focuses, and must not reopen the zoom as the card leaves
      el.addEventListener('focus', () => el!.matches(':focus-visible') && this.hooks.hover((el as any).__ctx ?? null, el));
      el.addEventListener('blur', () => this.hooks.hover(null));
      // Keyboard play (§7 accessibility): Enter/Space acts like a click, arrows move between cards.
      el.addEventListener('keydown', (ev) => this.cardKey(el!, ev));
    }
    seen.add(uid);
    if (!def || !c) return el;
    const ctx: CardCtx = { uid, zone, owner, def, attackId };
    (el as any).__ctx = ctx;
    el.className = 'card';
    el.dataset.zone = zone;
    if (this.dropped?.all.has(uid)) el.classList.add('drag-source');
    if (c.depleted && def.cardType === 'CreationUnit') el.classList.add('cu', 'depleted');
    const stats = v.unitStats[uid];
    updateOverlays(el, def, { stats, alwaysChips: this.hooks.alwaysChips() && !!stats });
    const markers: { kind: string; label: string; icon: string }[] = [];
    if (c.disoriented) markers.push({ kind: 'disoriented', label: 'Disoriented: cannot destroy this battle', icon: '◎' });
    if (zone !== 'hand' && v.turnEffects.length && stats && this.isDisabled(uid)) markers.push({ kind: 'disabled', label: 'Cannot attack or defend this turn', icon: '⊘' });
    if (c.disoriented) el.classList.add('disoriented');
    // v0.4: active Protocol and the reasons a unit's strengths changed.
    const cx = c as typeof c & { protocol?: string | null; modLog?: { stat: string; amount: number; kind: string; label: string }[] };
    for (const r of (c as { restrictions?: { label: string; kinds: string[] }[] }).restrictions ?? []) markers.push({ kind: 'restricted', label: `${r.label} (${r.kinds.join(', ')})`, icon: r.kinds.length >= 5 ? '⛓' : r.kinds.includes('activate') && r.kinds.length === 1 ? '⊗' : '⊘' });
    if (cx.protocol) markers.push({ kind: 'protocol', label: `Protocol: ${cx.protocol} — ${(def as { protocols?: Record<string, string> }).protocols?.[cx.protocol] ?? ''}`, icon: cx.protocol[0]! });
    if (cx.modLog?.length) {
      const perm = cx.modLog.some((m) => ['mutation', 'feast', 'reanimated', 'permanent'].includes(m.kind));
      markers.push({ kind: 'mods', label: 'Strength changes: ' + cx.modLog.map((m) => `${m.amount > 0 ? '+' : ''}${m.amount} ${m.stat} (${m.kind === 'temp' || m.kind === 'battle' ? 'this turn' : m.kind}, ${m.label})`).join('; '), icon: perm ? '✦' : '±' });
    }
    setMarkers(el, markers);
    this.hooks.decorate(el, ctx);
    const interactive = el.classList.contains('interactive');
    el.tabIndex = 0;
    el.setAttribute('role', interactive ? 'button' : 'img');
    if (interactive) el.setAttribute('aria-pressed', String(el.classList.contains('selected')));
    else el.removeAttribute('aria-pressed');
    const dimmed = el.classList.contains('dimmed');
    const state = !interactive ? '' : dimmed ? 'cannot be played now' : el.classList.contains('target') ? 'can be chosen as the target' : el.classList.contains('selected') ? 'selected' : 'available';
    const extra = [state, el.title, c.depleted && zone !== 'hand' ? 'depleted' : '', ...markers.map((m) => m.label)].filter(Boolean);
    el.setAttribute('aria-label', [describe(def), ...extra].map((x) => x.trim().replace(/\.+$/, '')).join('. '));
    return el;
  }

  private cardKey(el: HTMLElement, ev: KeyboardEvent): void {
    const ctx = (el as any).__ctx as CardCtx | undefined;
    if (!ctx) return;
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      ev.stopPropagation();
      if (el.classList.contains('interactive')) this.hooks.click(ctx, new MouseEvent('click', { shiftKey: ev.shiftKey }));
      return;
    }
    const moves: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!(ev.key in moves) && ev.key !== 'Home' && ev.key !== 'End') return;
    // Interactive cards first when there are any, so arrows walk through the current choices.
    const all = [...this.root.querySelectorAll<HTMLElement>('.card[tabindex="0"]')].filter((x) => x.offsetParent !== null);
    const live = all.filter((x) => x.classList.contains('interactive'));
    const list = live.length && el.classList.contains('interactive') ? live : all;
    const i = list.indexOf(el);
    const next = ev.key === 'Home' ? list[0] : ev.key === 'End' ? list[list.length - 1] : list[(i + moves[ev.key]! + list.length) % list.length];
    if (next) {
      ev.preventDefault();
      ev.stopPropagation();
      next.focus({ preventScroll: true });
    }
  }

  private isDisabled(uid: string): boolean {
    const v = this.view;
    const def = v.defs[v.cards[uid]!.cardId]!;
    const st = v.unitStats[uid]!;
    return v.turnEffects.some((te) => {
      if (te.kind === 'disableUnits') return !!te.uids?.includes(uid);
      if (te.kind !== 'disable') return false;
      const f = te.filter ?? {};
      if (f.hasAbility && !(st[f.hasAbility as 'cyber'] === 'X' || (st[f.hasAbility as 'cyber'] as number) >= 1)) return false;
      if (f.unitType && !(Array.isArray(f.unitType) ? f.unitType : [f.unitType]).includes(def.unitType)) return false;
      return true;
    });
  }

  // ---------- battlefield ----------

  /** Physical strength that lands if nobody blocks. */
  private power(units: string[]): string {
    let n = 0;
    let x = false;
    for (const u of units) {
      const p = this.view.unitStats[u]?.physical;
      if (p === 'X') x = true;
      else n += Number(p ?? 0);
    }
    return x ? (n ? `X+${n}` : 'X') : String(Math.max(0, n));
  }

  private renderBattlefield(bottom: Seat, seen: Set<string>): void {
    const v = this.view;
    const cols: Node[] = [];
    const tentative = this.hooks.tentativeBlocks();
    const picked = [...this.hooks.tentativeAttacks()].map(([u, target]) => ({ id: '', units: this.withPartner(u), blockers: [] as string[], seat: v.cards[u]!.owner, target, status: 'picked' as string }));
    const lanes = [...this.liveAttacks().map((a) => ({ id: a.id, units: a.units, blockers: a.blockers, seat: a.seat, target: a.target, status: a.status as string })), ...picked];
    const cards = lanes.reduce((n, l) => n + Math.max(1, l.units.length * 0.7, l.blockers.length * 0.7), 0);
    // Fighters step forward larger than they stand in the Lab, as far as the lanes (and hanging Equipment) allow
    const has = (side: (l: (typeof lanes)[number]) => string[]) => (lanes.some((l) => side(l).some((u) => v.cards[u]?.equipment)) ? 0.3 : 0);
    const tall = (482 - 42 - (v.players.length > 2 ? 38 : 0)) / (2 * 1.3807 + has((l) => l.units) + has((l) => l.blockers));
    this.battlefield.style.setProperty('--card-w-unit', `${Math.floor(Math.min(160, tall, 1480 / Math.max(1, cards) - 34))}px`);
    const kept = new Map(this.lanes);
    this.lanes.clear();
    const order = lanes.filter((l) => l.status === 'picked').length > 1;
    lanes.forEach((atk, i) => {
      const attackerIsBottom = atk.seat === bottom;
      const defenderSeat = atk.target;
      const alive = (list: string[]) => list.filter((u) => v.cards[u]?.zone === 'lab');
      const units = alive(atk.units);
      const attEl = this.group(units, atk.seat, 'battle', seen, atk.id || undefined);
      const blockers = alive(atk.blockers.length ? atk.blockers : tentative.has(atk.id) ? this.withPartner(tentative.get(atk.id)!) : []);
      let defEl: HTMLElement;
      if (blockers.length) {
        defEl = this.group(blockers, defenderSeat, 'battle', seen, atk.id);
        if (!atk.blockers.length) defEl.classList.add('tentative');
      } else if (atk.status === 'resolved') defEl = h('div', { class: 'socket done' });
      else {
        const lab = `${defenderSeat === v.viewer ? 'your' : whose(v.players[defenderSeat]!.name)} Lab`;
        const open = defenderSeat === v.viewer && this.hooks.blocking();
        const several = v.players.length > 2;
        const choose = atk.status === 'picked' && v.players.filter((p) => !p.eliminated).length > 2;
        const dmg = this.power(units);
        defEl = h('div', {
          class: `socket${open ? ' open' : ''}${choose ? ' choose' : ''}${several ? ' named' : ''}`, dataset: { uid: atk.units[0]! }, style: { '--seat-color': SEAT_COLORS[defenderSeat] } as any,
          ...(open || choose ? { role: 'button', tabindex: '0', onclick: () => this.hooks.socket(atk.units[0]!) } : {}),
          title: choose ? 'Click to send it at someone else' : undefined,
          'aria-label': `${dmg} damage to ${lab} if unblocked`,
        } as any, several ? h('span', { class: 'sk-who' }, defenderSeat === v.viewer ? 'You' : v.players[defenderSeat]!.name) : null, h('b', { class: 'sk-dmg' }, dmg), h('span', { class: 'sk-to' }, 'damage'), open ? h('span', { class: 'sk-do' }, 'Block') : null);
      }
      const topEl = attackerIsBottom ? defEl : attEl;
      const botEl = attackerIsBottom ? attEl : defEl;
      const fc = blockers.length && units.length && atk.status === 'pending' ? this.hooks.forecast(units, blockers) : null;
      // One lane element per attacker for as long as it fights, so nothing in it restarts or jumps
      const key = atk.units[0] ?? atk.id;
      const col = kept.get(key) ?? h('div', null, h('div', { class: 'bf-cell top' }), h('div', { class: 'bf-tether', 'aria-hidden': 'true' }), h('div', { class: 'bf-cell bottom' }), h('span', { class: 'bf-order', 'aria-hidden': 'true' }));
      this.lanes.set(key, col);
      col.className = `bf-col ${atk.status}${blockers.length ? ' met' : ''} ${attackerIsBottom ? 'up' : 'down'}${order && atk.status === 'picked' ? ' ordered' : ''}${this.hooks.considered() && (atk.status === 'picked' || tentative.has(atk.id)) ? ' considered' : ''}`;
      col.dataset.attack = atk.id;
      col.style.setProperty('--seat-color', SEAT_COLORS[atk.seat]!);
      if (atk.status === 'picked' && v.players.length > 2) col.style.setProperty('--to-color', SEAT_COLORS[atk.target]!);
      else col.style.removeProperty('--to-color');
      const [top, mid, bot, num] = [...col.children] as HTMLElement[];
      put(top!, [topEl]);
      if (fc) mid!.replaceChildren(fc);
      else if (mid!.firstElementChild?.tagName !== 'I') mid!.replaceChildren(h('i'));
      put(bot!, [botEl]);
      num!.textContent = String(i + 1);
      cols.push(col);
    });
    // Power / Trap cards on the stack, shown in the middle of the field
    const stack = v.stack.map((it) => {
      const el = this.cardEl(it.uid, 'stackItem', it.controller, seen);
      return h('div', { class: 'stack-item' }, el, it.target ? h('span', { class: 'stack-target' }, `→ ${it.target.startsWith('lab:') ? (Number(it.target.slice(4)) === v.viewer ? 'Your Lab' : `${v.players.find((p) => `lab:${p.seat}` === it.target)?.name}'s Lab`) : v.defs[v.cards[it.target]?.cardId ?? '']?.name ?? 'target'}`) : null);
    });
    put(this.cols, cols);
    const parts: Node[] = [cols.length ? this.cols : this.emptyNote()];
    this.battlefield.classList.toggle('casting', stack.length > 0);
    this.battlefield.classList.toggle('lined', cols.length > 0);
    if (stack.length) parts.push(h('div', { class: 'stack-zone', 'aria-label': 'Cards waiting to resolve' }, h('div', { class: 'stack-title' }, 'Resolving'), ...stack));
    put(this.battlefield, parts);
  }

  private emptyNote(): HTMLElement {
    const n = this.hooks.note();
    return h('div', { class: 'bf-empty' }, n ? [h('b', null, n.title), h('span', null, n.text)] : null);
  }

  private withPartner(uid: string): string[] {
    const p = this.view.cards[uid]?.stackPartner;
    return p ? [uid, p] : [uid];
  }
}
