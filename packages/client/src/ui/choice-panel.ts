/**
 * Choices made on the table itself (moving Equipment, picking a unit): the cards that can be chosen light up,
 * and this panel says what is being decided, step by step, with every option listed in words.
 */
import type { Ability } from '@psi-wars/shared';
import type { Cost, GameView } from '@psi-wars/engine';
import { artUrl } from '../assets';
import { costPips, createCardEl, pipEl, richText, updateOverlays } from '../render/card';
import { h } from './dom';
import { readable } from './reader';

export interface Move {
  equip: string;
  to: string;
  /** What the engine wants to hear for it (none: a plain MoveEquipment). */
  token?: string;
}

export interface TableChoice {
  kind: 'move' | 'unit';
  title: string;
  text: string;
  /** The card asking. */
  source: string | null;
  moves: Move[];
  /** Units to choose from (kind "unit"). */
  units: string[];
  labels: Record<string, string>;
  /** A hurt Stack: what each card loses, by the card that takes the damage first. */
  spread?: Record<string, Record<string, number>>;
  /** The Equipment chosen so far. */
  picked: string | null;
  decline: { label: string; run: () => void } | null;
  /** Take another Equipment instead. */
  back: (() => void) | null;
}

export const STAT_NAME: Record<Ability, string> = { cyber: 'Cyber', psionic: 'Psionic', physical: 'Physical' };

export const nameIn = (view: GameView, uid: string | null | undefined): string => view.defs[view.cards[uid ?? '']?.cardId ?? '']?.name ?? 'this card';

/** "Physical 3 → 5" for a unit that gains or loses an Equipment. */
export function statChange(view: GameView, equip: string, unit: string, sign: 1 | -1): { ability: Ability; from: string; to: string } | null {
  const eq = view.defs[view.cards[equip]?.cardId ?? '']?.equip;
  const now = eq && view.unitStats[unit]?.[eq.ability];
  if (!eq || now === undefined) return null;
  const n = eq.bonus * sign;
  return { ability: eq.ability, from: String(now), to: now === 'X' ? `X${n > 0 ? '+' : '−'}${Math.abs(n)}` : String(Math.max(0, Number(now) + n)) };
}

export function changeChip(view: GameView, equip: string, unit: string, sign: 1 | -1, cls = 'pick-chip'): HTMLElement | null {
  const c = statChange(view, equip, unit, sign);
  return c && h('span', { class: `${cls} ${sign > 0 ? 'gain' : 'loss'}` }, h('span', { class: 'pc-stat' }, STAT_NAME[c.ability]), ` ${c.from} → `, h('b', null, c.to));
}

/** What moving an Equipment costs, in symbols. */
export function moveCost(view: GameView, equip: string): HTMLElement {
  const pips = costPips(view.defs[view.cards[equip]?.cardId ?? '']?.equip?.moveCost as Cost | undefined);
  return pips.length ? h('span', { class: 'pr-cost lf-pips row', title: 'Cost to move' }, ...pips.map(pipEl)) : h('span', { class: 'pr-cost free' }, 'Free');
}

export interface PanelHooks {
  pick(uid: string): void;
  /** Light up the card on the table that a row stands for. */
  point(uid: string | null): void;
}

/** "0 Physical left", for one card when `first` takes the damage first. */
export function splitLeft(view: GameView, spread: NonNullable<TableChoice['spread']>, first: string, uid: string): { take: number; left: number } {
  const take = spread[first]?.[uid] ?? 0;
  return { take, left: Number(view.unitStats[uid]?.physical ?? 0) - take };
}

function splitWords(view: GameView, spread: NonNullable<TableChoice['spread']>, first: string): string {
  return [first, ...Object.keys(spread).filter((u) => u !== first)].map((u) => {
    const { take, left } = splitLeft(view, spread, first, u);
    return `${u === first ? 'Takes' : `${nameIn(view, u)} takes`} ${take || 'nothing'}, ${left} left`;
  }).join('. ');
}

export function choicePanel(view: GameView, c: TableChoice, hooks: PanelHooks): HTMLElement {
  const row = (uid: string, name: string, sub: string | null, ...right: (Node | null)[]) => {
    const def = view.defs[view.cards[uid]?.cardId ?? ''];
    const art = def && artUrl(def.art, 'sm');
    const el = h('button', {
      class: 'pick-row', onclick: () => hooks.pick(uid), onpointerenter: () => hooks.point(uid), onpointerleave: () => hooks.point(null),
      onfocus: () => hooks.point(uid), onblur: () => hooks.point(null),
    },
    h('span', { class: 'pr-art', style: art ? { backgroundImage: `url(${art})` } : undefined }),
    h('span', { class: 'pr-text' }, h('b', null, name), sub ? h('small', null, sub) : null),
    h('span', { class: 'pr-right' }, ...right));
    return readable(el, { read: () => (def ? { def, stats: view.unitStats[uid] } : null) });
  };
  const step = (n: number, text: string, state: 'done' | 'now' | 'later') => h('li', { class: state, 'aria-current': state === 'now' ? 'step' : undefined }, h('i', null, state === 'done' ? '✓' : String(n)), h('span', null, text));

  const kids: (Node | null)[] = [];
  const src = c.source ? view.cards[c.source] : undefined;
  const srcDef = src && view.defs[src.cardId];
  let icon: HTMLElement | null = null;
  if (srcDef) {
    icon = createCardEl(null, srcDef, { size: 'sm' });
    updateOverlays(icon, srcDef);
    icon.style.setProperty('--w', '64px');
  }
  kids.push(h('div', { class: 'pick-head' }, icon, h('div', null, h('h3', null, c.title), c.text ? h('p', null, ...richText(c.text)) : null)));

  if (c.kind === 'move') {
    const gear = [...new Set(c.moves.map((m) => m.equip))];
    kids.push(h('ol', { class: 'pick-steps' },
      step(1, c.picked ? nameIn(view, c.picked) : 'Choose the Equipment to move', c.picked ? 'done' : 'now'),
      step(2, c.picked ? 'Choose the unit that gets it' : 'Then the unit that gets it', c.picked ? 'now' : 'later')));
    const rows = c.picked
      ? c.moves.filter((m) => m.equip === c.picked).map((m) => row(m.to, nameIn(view, m.to), null, changeChip(view, m.equip, m.to, 1, 'pr-change')))
      : gear.map((u) => {
        const eq = view.defs[view.cards[u]!.cardId]!.equip;
        return row(u, nameIn(view, u), `on ${nameIn(view, view.cards[u]!.attachedTo)}`, eq ? h('span', { class: 'pr-change' }, `+${eq.bonus} ${STAT_NAME[eq.ability]}`) : null, moveCost(view, u));
      });
    kids.push(h('div', { class: 'pick-rows' }, ...rows));
    if (c.picked) kids.push(h('div', { class: 'pick-cost' }, 'Cost to move', moveCost(view, c.picked)));
  } else {
    kids.push(h('div', { class: 'pick-rows' }, ...c.units.map((u) => {
      const name = nameIn(view, u);
      const label = c.spread ? splitWords(view, c.spread, u) : c.labels[u];
      return row(u, name, label && label !== name ? label.replace(name, '').replace(/^[\s:–-]+/, '') : null);
    })));
  }
  const acts = [
    c.back ? h('button', { class: 'btn small', onclick: c.back }, '‹ Other Equipment') : null,
    c.decline ? h('button', { class: 'btn small ghost', onclick: c.decline.run }, c.decline.label) : null,
  ].filter(Boolean);
  if (acts.length) kids.push(h('div', { class: 'pick-acts' }, ...acts));
  return h('div', { class: 'pick-panel panel', role: 'region', 'aria-label': c.title }, ...kids);
}
