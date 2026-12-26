/** Hover / long-press enlarged card with its full rules text underneath. */
import type { CardDef, UnitStats } from '@psi-wars/engine';
import { AFFLICTION, createCardEl, describe, updateOverlays } from '../render/card';
import { textMode } from '../render/card';
import { speedFactor } from '../settings';
import { h, svg } from './dom';
import { KEYWORD_HELP, keywordsFor } from '../render/keywords';

/** A card drawn large, and the panel of what the card itself can't show: long text, Protocols, keyword meanings. */
export function readerParts(def: CardDef, size: number, stats?: UnitStats): { card: HTMLElement; text: HTMLElement | null } {
  const card = createCardEl(null, def, { size: 'md' });
  card.style.setProperty('--w', `${size}px`);
  card.style.width = `${size}px`;
  updateOverlays(card, def, { stats });
  card.append(h('div', { class: 'pv-sheen' }));
  const long = def.text && textMode(def.text) === 'l';
  // What ails it comes first: that is what the reader wants to know
  const ill = [...(['malware', 'leech'] as const).filter((k) => stats?.sick?.[k] !== undefined), ...(stats?.wound ? ['fester' as const] : [])];
  const extra = [
    ...ill.map((k) => h('div', { class: 'pv-kw pv-ill', style: { '--sick': AFFLICTION[k].color } as any }, svg(AFFLICTION[k].icon), h('b', null, `${AFFLICTION[k].name}: `), KEYWORD_HELP[AFFLICTION[k].name]!)),
    long ? h('div', null, def.text!) : null,
    def.protocols ? h('div', { class: 'pv-protocols' }, ...Object.entries(def.protocols).map(([m, d]) => h('div', null, h('b', null, `${m}: `), d))) : null,
    ...keywordsFor(def).filter((k) => !ill.some((x) => AFFLICTION[x].name === k)).map((k) => h('div', { class: 'pv-kw' }, h('b', null, `${k}: `), KEYWORD_HELP[k]!, k === 'Fade' && stats?.fade ? h('div', null, h('b', null, 'Can’t block it any more: '), stats.fade.join(', ')) : null)),
  ].filter((x): x is HTMLDivElement => !!x);
  return { card, text: extra.length ? h('div', { class: 'pv-text panel' }, ...extra) : null };
}

export class Preview {
  readonly el = h('div', { class: 'preview', 'aria-hidden': 'true' });
  enabled = true;
  size = 330;

  get shown(): boolean {
    return this.el.classList.contains('show');
  }

  show(def: CardDef, opts: { stats?: UnitStats; side?: 'left' | 'right'; near?: { x: number; y: number; w: number; h: number; cx: number; cy: number }; above?: boolean } = {}): void {
    if (!this.enabled) return;
    const { card, text } = readerParts(def, this.size, opts.stats);
    this.tilt(null);
    this.el.replaceChildren(card, ...(text ? [text] : []));
    this.el.classList.toggle('right', opts.side === 'right');
    this.el.classList.toggle('near', !!opts.near);
    this.el.classList.toggle('from-hand', !!opts.above);
    this.el.classList.remove('flip');
    this.el.classList.add('show');
    this.el.style.left = this.el.style.top = '';
    if (opts.near) {
      const n = opts.near;
      const w = this.el.offsetWidth;
      const ht = this.el.offsetHeight;
      const right = n.x + n.w + 18;
      // From the hand the card itself grows: centred on its place, its text on whichever side has room
      const flip = !!opts.above && n.cx - this.size / 2 + w > 1904;
      this.el.classList.toggle('flip', flip);
      const x = opts.above ? (flip ? n.cx + this.size / 2 - w : n.cx - this.size / 2) : right + w <= 1904 ? right : n.x - 18 - w;
      const y = opts.above ? 1080 - ht : n.cy - ht / 2;
      this.el.style.left = `${Math.max(16, Math.min(1904 - w, x))}px`;
      this.el.style.top = `${Math.max(16, Math.min((opts.above ? 1080 : 1064) - ht, y))}px`;
    }
    this.el.setAttribute('aria-label', describe(def));
    const ms = 140 * speedFactor();
    if (opts.above && ms && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      card.style.transformOrigin = '50% 100%';
      card.animate([{ transform: 'translateY(30px) scale(0.62)', opacity: 0.5 }, { transform: 'none', opacity: 1 }], { duration: ms, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
    }
  }

  /** Lean the zoomed card toward the pointer: where it is over the hovered card, 0..1 each way (null: flat). */
  tilt(at: { x: number; y: number } | null): void {
    const on = at && speedFactor() > 0 && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.el.style.setProperty('--px', on ? (at.x - 0.5).toFixed(3) : '0');
    this.el.style.setProperty('--py', on ? (at.y - 0.5).toFixed(3) : '0');
    this.el.style.setProperty('--lit', on ? '1' : '0');
  }

  hide(): void {
    this.el.classList.remove('show');
  }
}
