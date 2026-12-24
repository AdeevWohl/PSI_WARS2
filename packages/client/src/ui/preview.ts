/** Hover / long-press enlarged card with its full rules text underneath. */
import type { CardDef, UnitStats } from '@psi-wars/engine';
import { createCardEl, describe, updateOverlays } from '../render/card';
import { textMode } from '../render/card';
import { h } from './dom';
import { KEYWORD_HELP, keywordsFor } from '../render/keywords';

export class Preview {
  readonly el = h('div', { class: 'preview', 'aria-hidden': 'true' });
  enabled = true;
  size = 330;

  get shown(): boolean {
    return this.el.classList.contains('show');
  }

  show(def: CardDef, opts: { stats?: UnitStats; side?: 'left' | 'right'; near?: { x: number; y: number; w: number; h: number; cx: number; cy: number }; above?: boolean } = {}): void {
    if (!this.enabled) return;
    const card = createCardEl(null, def, { size: 'md' });
    card.style.setProperty('--w', `${this.size}px`);
    card.style.width = `${this.size}px`;
    updateOverlays(card, def, { stats: opts.stats });
    // Only what the card itself can't show: text too long for its panel, Protocols, keyword meanings
    const long = def.text && textMode(def.text) === 'l';
    const extra = [
      long ? h('div', null, def.text!) : null,
      def.protocols ? h('div', { class: 'pv-protocols' }, ...Object.entries(def.protocols).map(([m, d]) => h('div', null, h('b', null, `${m}: `), d))) : null,
      ...keywordsFor(def).map((k) => h('div', { class: 'pv-kw' }, h('b', null, `${k}: `), KEYWORD_HELP[k]!)),
    ].filter((x): x is HTMLDivElement => !!x);
    this.el.replaceChildren(card, ...(extra.length ? [h('div', { class: 'pv-text panel' }, ...extra)] : []));
    this.el.classList.toggle('right', opts.side === 'right');
    this.el.classList.toggle('near', !!opts.near);
    this.el.classList.add('show');
    this.el.style.left = this.el.style.top = '';
    if (opts.near) {
      const n = opts.near;
      const w = this.el.offsetWidth;
      const ht = this.el.offsetHeight;
      const right = n.x + n.w + 18;
      const x = opts.above ? n.cx - this.size / 2 : right + w <= 1904 ? right : n.x - 18 - w;
      const y = opts.above ? n.y - 44 - ht : n.cy - ht / 2;
      this.el.style.left = `${Math.max(16, Math.min(1904 - w, x))}px`;
      this.el.style.top = `${Math.max(16, Math.min(1064 - ht, y))}px`;
    }
    this.el.setAttribute('aria-label', describe(def));
  }

  hide(): void {
    this.el.classList.remove('show');
  }
}
