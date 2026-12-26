/**
 * The battle calculator: what are the chances if these two sides fight? Sides are filled by dragging
 * one unit onto another, by clicking cards on the table or in hand, or by typing in any strengths.
 * The numbers are exact (every die combination counted), the same ones the lanes show in a battle.
 */
import { battleOdds, type BattleOdds, type CardDef, type GameView, type SideStrength } from '@psi-wars/engine';
import { rules } from '../data';
import { createCardEl } from '../render/card';
import { h } from './dom';

type Ab = 'cyber' | 'psionic' | 'physical';
type Num = number | 'X';
const ABS: Ab[] = ['cyber', 'psionic', 'physical'];
const AB_NAME: Record<Ab, string> = { cyber: 'Cyber', psionic: 'Psionic', physical: 'Physical' };
const TYPES = ['Robot', 'Creature', 'Cyborg'];
const MAX = 20;

/** Strengths of the units on one side added up (an X in a Stack counts as its average, 3). */
export function sideOf(view: GameView, uids: string[]): SideStrength & { types: string[] } {
  const def = (u: string): CardDef | undefined => view.defs[view.cards[u]?.cardId ?? ''];
  const one = (k: Ab): Num => {
    const all = uids.map((u): Num => view.unitStats[u]?.[k] ?? def(u)?.stats?.[k] ?? 0);
    return all.length === 1 ? all[0]! : all.reduce<number>((n, s) => n + (s === 'X' ? 3 : Number(s)), 0);
  };
  return { cyber: one('cyber'), psionic: one('psionic'), physical: one('physical'), types: uids.map((u) => def(u)?.unitType ?? '') };
}

interface Side {
  uids: string[];
  /** Set by hand; otherwise the strengths follow the cards. */
  own: Record<Ab, Num> | null;
  types: Set<string>;
}
const empty = (): Side => ({ uids: [], own: null, types: new Set() });

export class OddsHud {
  readonly el = h('aside', { class: 'odds-hud', role: 'dialog', 'aria-label': 'Battle odds' });
  open = false;
  /** Do clicks on cards fill the sides? */
  picking = false;
  private sides: [Side, Side] = [empty(), empty()];
  private view: GameView | null = null;
  private memo: { key: string; odds: BattleOdds } | null = null;
  private built = false;
  private parts!: { name: HTMLElement[]; num: Record<Ab, HTMLButtonElement>[]; type: Record<string, HTMLButtonElement>[]; bar: HTMLElement; good: HTMLElement; both: HTMLElement; none: HTMLElement; bad: HTMLElement; rows: Record<Ab, HTMLElement>; pick: HTMLButtonElement; note: HTMLElement };

  /** `changed`: the table shows which units are in the calculator. */
  constructor(private changed: () => void) {}

  show(view: GameView, picking: boolean): void {
    if (!this.built) this.build();
    this.view = view;
    this.open = true;
    this.picking = picking;
    this.el.classList.add('open');
    this.draw();
    this.changed();
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.picking = false;
    this.el.classList.remove('open');
    this.changed();
  }

  /** The table changed: strengths follow it, and units that are gone leave the calculator. */
  update(view: GameView): void {
    this.view = view;
    if (!this.open) return;
    for (const s of this.sides) {
      const left = s.uids.filter((u) => ['lab', 'hand'].includes(view.cards[u]?.zone ?? ''));
      if (left.length !== s.uids.length) this.fill(s, left);
    }
    this.draw();
  }

  /** Which side a unit is on, if any. */
  sideWith(uid: string): 0 | 1 | null {
    return !this.open ? null : this.sides[0].uids.includes(uid) ? 0 : this.sides[1].uids.includes(uid) ? 1 : null;
  }

  private withPartner(uid: string): string[] {
    const p = this.view?.cards[uid]?.stackPartner;
    return p ? [uid, p] : [uid];
  }

  private fill(s: Side, uids: string[]): void {
    s.uids = uids;
    s.own = null;
    s.types = new Set(this.view && uids.length ? sideOf(this.view, uids).types : []);
  }

  /** One unit was dropped on another: they fill the two sides. */
  pair(view: GameView, mine: string, theirs: string): void {
    this.view = view;
    this.fill(this.sides[0], this.withPartner(mine));
    this.fill(this.sides[1], this.withPartner(theirs));
    this.show(view, this.open && this.picking);
  }

  /** A card was clicked while picking: it joins its owner's side, or leaves it. */
  take(uid: string, mine: boolean): void {
    const v = this.view!;
    const s = this.sides[mine ? 0 : 1];
    const unit = v.cards[uid]?.attachedTo ?? uid;
    const def = v.defs[v.cards[unit]?.cardId ?? ''];
    if (def?.cardType !== 'BattleUnit') return;
    const cyborg = (u: string) => v.defs[v.cards[u]!.cardId]?.unitType === 'Cyborg';
    if (s.uids.includes(unit)) this.fill(s, v.cards[unit]?.stackPartner ? [] : s.uids.filter((u) => u !== unit));
    // A Cyborg and another unit can fight as a Stack: together. Anything else takes the place.
    else if (s.uids.length === 1 && !v.cards[unit]?.stackPartner && !v.cards[s.uids[0]!]?.stackPartner && cyborg(unit) !== cyborg(s.uids[0]!)) this.fill(s, [...s.uids, unit]);
    else this.fill(s, this.withPartner(unit));
    this.draw();
    this.changed();
  }

  private strength(s: Side): SideStrength {
    const base: Record<Ab, Num> = s.own ?? (s.uids.length && this.view ? sideOf(this.view, s.uids) : { cyber: 0, psionic: 0, physical: 0 });
    return { cyber: base.cyber, psionic: base.psionic, physical: base.physical, types: [...s.types] };
  }

  private set(s: Side, ab: Ab, v: Num): void {
    const now = this.strength(s);
    s.own = { cyber: now.cyber, psionic: now.psionic, physical: now.physical, [ab]: v };
    this.draw();
  }

  private step(s: Side, ab: Ab, by: number): void {
    const now = this.strength(s)[ab];
    this.set(s, ab, now === 'X' ? (by > 0 ? 4 : 2) : Math.max(0, Math.min(MAX, now + by)));
  }

  private build(): void {
    this.built = true;
    const who = ['Yours', 'Theirs'];
    const name = who.map((w, i) => h('div', { class: `oh-who s${i}` }, w));
    const num = [0, 1].map(() => ({}) as Record<Ab, HTMLButtonElement>);
    const type = [0, 1].map(() => ({}) as Record<string, HTMLButtonElement>);
    const stepper = (i: number, ab: Ab): HTMLElement => {
      const s = () => this.sides[i]!;
      num[i]![ab] = h('button', { class: `oh-num ${ab}`, title: `${AB_NAME[ab]} strength. Click for X (decided by a die roll).`, onclick: () => this.set(s(), ab, this.strength(s())[ab] === 'X' ? 0 : 'X') }, h('small', null, AB_NAME[ab]), h('b', null, '0'));
      return h('div', { class: 'oh-step' },
        h('button', { class: 'oh-pm', 'aria-label': `${who[i]}: less ${AB_NAME[ab]}`, onclick: () => this.step(s(), ab, -1) }, '−'), num[i]![ab],
        h('button', { class: 'oh-pm', 'aria-label': `${who[i]}: more ${AB_NAME[ab]}`, onclick: () => this.step(s(), ab, 1) }, '+'));
    };
    const chips = (i: number): HTMLElement => h('div', { class: 'oh-types', role: 'group', 'aria-label': `${who[i]}: unit type` }, ...TYPES.map((t) => (type[i]![t] = h('button', {
      title: t === 'Robot' ? 'A Robot with 0 Cyber loses to any Cyber' : t === 'Creature' ? 'A Creature with 0 Psionic loses to any Psionic' : 'A Cyborg with 0 Cyber or 0 Psionic loses to any',
      onclick: () => { const ts = this.sides[i]!.types; if (!ts.delete(t)) ts.add(t); this.draw(); },
    }, t))));
    const bar = h('div', { class: 'oh-bar', role: 'img' }, h('i', { class: 'g' }), h('i', { class: 't' }), h('i', { class: 'n' }), h('i', { class: 'b' }));
    const big = (cls: string, what: string) => h('div', { class: `oh-big ${cls}` }, h('b', null, '–'), h('span', null, what));
    const good = big('g', 'only theirs is destroyed');
    const both = big('n', 'both destroyed');
    const none = big('n', 'nobody destroyed');
    const bad = big('b', 'only yours is destroyed');
    const row = (ab: Ab) => h('div', { class: `oh-row ${ab}` }, h('b'), h('div', { class: 'oh-track' }, h('i', { class: 'l' }), h('span', null, `${AB_NAME[ab]} battle`), h('i', { class: 'r' })), h('b'));
    const rows = { cyber: row('cyber'), psionic: row('psionic'), physical: row('physical') };
    const pick = h('button', { class: 'oh-pick', onclick: () => { this.picking = !this.picking; this.draw(); this.changed(); } }, 'Click cards to fill the sides');
    const note = h('p', { class: 'oh-note' });
    this.parts = { name, num, type, bar, good, both, none, bad, rows, pick, note };
    const head = h('div', { class: 'oh-head' }, h('h2', null, 'Battle odds'), h('button', { class: 'oh-x', 'aria-label': 'Close', onclick: () => this.close() }, '×'));
    this.el.append(
      head,
      h('div', { class: 'oh-sides' }, name[0]!, name[1]!, ...ABS.flatMap((ab) => [stepper(0, ab), stepper(1, ab)]), chips(0), chips(1)),
      h('div', { class: 'oh-out' }, h('div', { class: 'oh-bigs' }, good, both, none, bad), bar, rows.cyber, rows.psionic, rows.physical, note),
      h('div', { class: 'oh-foot' }, pick, h('button', { class: 'oh-clear', onclick: () => { this.sides = [empty(), empty()]; this.draw(); this.changed(); } }, 'Clear')),
    );
    this.movable(head);
  }

  /** Carry the panel by its title. */
  private movable(head: HTMLElement): void {
    let from: { x: number; y: number; dx: number; dy: number } | null = null;
    let at = { dx: 0, dy: 0 };
    head.addEventListener('pointerdown', (e) => {
      if ((e.target as Element).closest('button')) return;
      from = { x: e.clientX, y: e.clientY, ...at };
      head.setPointerCapture(e.pointerId);
    });
    head.addEventListener('pointermove', (e) => {
      if (!from) return;
      const k = 1920 / (document.getElementById('stage')?.getBoundingClientRect().width || 1920);
      at = { dx: Math.max(-1420, Math.min(0, from.dx + (e.clientX - from.x) * k)), dy: Math.max(-50, Math.min(330, from.dy + (e.clientY - from.y) * k)) };
      this.el.style.translate = `${at.dx}px ${at.dy}px`;
    });
    for (const t of ['pointerup', 'pointercancel']) head.addEventListener(t, () => (from = null));
  }

  private draw(): void {
    const v = this.view;
    if (!this.built || !v) return;
    const p = this.parts;
    const st = this.sides.map((s) => this.strength(s)) as [SideStrength, SideStrength];
    this.sides.forEach((s, i) => {
      const defs = s.uids.map((u) => v.defs[v.cards[u]?.cardId ?? '']).filter((d): d is CardDef => !!d);
      const table = s.uids.length ? sideOf(v, s.uids) : null;
      p.name[i]!.replaceChildren(
        h('span', { class: 'oh-side' }, i ? 'Theirs' : 'Yours'),
        h('div', { class: 'oh-cards' }, ...(defs.length ? defs.map((d) => h('span', { class: 'oh-art' }, createCardEl(null, d, { size: 'sm' }))) : [h('span', { class: 'oh-art none' }, '?')])),
        h('b', null, defs.map((d) => d.name).join(' + ') || 'Any unit'),
        s.own && table && ABS.some((ab) => table[ab] !== st[i]![ab]) ? h('button', { class: 'oh-reset', title: 'Back to the strengths on the table', onclick: () => this.fill(s, s.uids) ?? this.draw() }, 'Changed: reset') : h('small', null, defs.length ? '' : 'set the numbers'),
      );
      for (const ab of ABS) {
        const el = p.num[i]![ab];
        const n = String(st[i]![ab]);
        if (el.lastElementChild!.textContent !== n) el.lastElementChild!.textContent = n;
        el.classList.toggle('zero', st[i]![ab] === 0);
        el.classList.toggle('own', !!s.own && !!table && table[ab] !== st[i]![ab]);
      }
      for (const t of TYPES) {
        p.type[i]![t]!.classList.toggle('on', s.types.has(t));
        p.type[i]![t]!.setAttribute('aria-pressed', String(s.types.has(t)));
      }
    });
    p.pick.classList.toggle('on', this.picking);
    p.pick.setAttribute('aria-pressed', String(this.picking));
    const ready = this.sides.every((s, i) => s.uids.length || ABS.some((ab) => st[i]![ab] !== 0));
    this.el.classList.toggle('blank', !ready);
    if (!ready) {
      p.note.textContent = 'Drag one of your units onto an enemy unit, click cards on the table or in your hand, or set the numbers above.';
      for (const x of [p.good, p.both, p.none, p.bad]) x.firstElementChild!.textContent = '–';
      for (const i of p.bar.children) (i as HTMLElement).style.width = '0';
      return;
    }
    const key = JSON.stringify([v.config.diceVariant, st]);
    if (this.memo?.key !== key) this.memo = { key, odds: battleOdds(rules, v.config.diceVariant, st[0], st[1]) };
    const o = this.memo.odds;
    const both = Math.round(o.bothDestroyed * 100);
    const good = Math.round((o.defDestroyed - o.bothDestroyed) * 100);
    const bad = Math.round((o.attDestroyed - o.bothDestroyed) * 100);
    const none = Math.max(0, 100 - good - bad - both);
    p.good.firstElementChild!.textContent = `${good}%`;
    p.both.firstElementChild!.textContent = `${both}%`;
    p.none.firstElementChild!.textContent = `${none}%`;
    p.bad.firstElementChild!.textContent = `${bad}%`;
    [good, both, none, bad].forEach((n, i) => ((p.bar.children[i] as HTMLElement).style.width = `${n}%`));
    p.bar.setAttribute('aria-label', `Only theirs is destroyed ${good}%, both are ${both}%, nobody is ${none}%, only yours is ${bad}%`);
    const wins: Record<Ab, [number, number]> = { cyber: [o.attCyberWin, o.defCyberWin], psionic: [o.attPsionicWin, o.defPsionicWin], physical: [o.attPhysicalWin, o.defPhysicalWin] };
    for (const ab of ABS) {
      const [a, d] = wins[ab].map((x) => Math.round(x * 100)) as [number, number];
      const row = p.rows[ab];
      const off = !a && !d;
      row.classList.toggle('off', off);
      row.children[0]!.textContent = off ? '' : `${a}%`;
      row.children[2]!.textContent = off ? '' : `${d}%`;
      (row.querySelector('.l') as HTMLElement).style.width = `${a / 2}%`;
      (row.querySelector('.r') as HTMLElement).style.width = `${d / 2}%`;
      row.title = off ? `No ${AB_NAME[ab]} battle: one side has none` : `Chance to win the ${AB_NAME[ab]} battle: yours ${a}%, theirs ${d}%`;
    }
    p.note.textContent = 'The winner keeps only the difference between the totals until end of turn. A tie destroys both. Losing Cyber or Psionic means you cannot destroy or hurt anything in that fight. Powers, abilities and re-rolls can still change the result.';
  }
}
