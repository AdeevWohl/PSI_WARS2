/** Choosing the game's font: tiles in the settings, and a small bar that stays on screen while you look around. */
import { applyFont, fontSet, FONT_SETS, loadFont, type FontSet } from '../fonts';
import { settings, updateSettings } from '../settings';
import { h } from './dom';

const stack = (family: string) => `'${family}', sans-serif`;

export function fontPicker(onCompare?: () => void): HTMLElement {
  const tile = (f: FontSet) => {
    void loadFont(f.id);
    const active = fontSet().id === f.id;
    return h('button', { class: `font-tile${active ? ' active' : ''}`, 'aria-pressed': String(active), onclick: () => { updateSettings({ font: f.id }); draw(); } },
      h('span', { class: 'ft-name', style: { fontFamily: stack(f.display.family) } }, f.name),
      h('span', { class: 'ft-row', style: { fontFamily: stack(f.display.family) } }, 'Kranthard Armour', h('b', { class: 'c' }, '3'), h('b', { class: 'p' }, '4'), h('b', { class: 'r' }, '12')),
      h('span', { class: 'ft-text', style: { fontFamily: stack(f.text.family) } }, 'When created, you may move one Equipment between your units.'),
      h('span', { class: 'ft-note', style: { fontFamily: stack(f.text.family) } }, f.note));
  };
  const grid = h('div', { class: 'font-tiles' });
  const draw = () => grid.replaceChildren(...FONT_SETS.map(tile));
  draw();
  return h('div', { class: 'font-picker' }, grid,
    h('button', { class: 'btn small', onclick: () => { onCompare?.(); showFontBar(); } }, 'Compare them while you look around'));
}

let bar: HTMLElement | null = null;

/** Previous / next font on a small bar over every screen; the choice is kept as you go. */
export function showFontBar(): void {
  bar?.remove();
  const before = settings().font;
  const step = (n: number) => {
    const i = FONT_SETS.findIndex((f) => f.id === fontSet().id);
    void set(FONT_SETS[(i + n + FONT_SETS.length) % FONT_SETS.length]!.id);
  };
  const set = async (id: string) => {
    updateSettings({ font: id });
    draw();
    await applyFont(id);
    draw();
  };
  const el = h('div', { class: 'font-bar', role: 'toolbar', 'aria-label': 'Compare fonts' });
  const close = () => {
    document.removeEventListener('keydown', onKey, true);
    el.remove();
    if (bar === el) bar = null;
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== ',' && e.key !== '.') return;
    if ((e.target as Element | null)?.closest?.('input, textarea')) return;
    e.preventDefault();
    e.stopPropagation();
    step(e.key === '.' ? 1 : -1);
  };
  const draw = () => {
    const f = fontSet();
    el.replaceChildren(
      h('button', { class: 'fb-step', 'aria-label': 'Previous font', title: 'Previous (,)', onclick: () => step(-1) }, '‹'),
      h('div', { class: 'fb-now' }, h('b', null, f.name), h('small', null, `${f.display.family} + ${f.text.family}`)),
      h('button', { class: 'fb-step', 'aria-label': 'Next font', title: 'Next (.)', onclick: () => step(1) }, '›'),
      h('div', { class: 'fb-dots' }, ...FONT_SETS.map((x) => h('button', { class: x.id === f.id ? 'on' : '', 'aria-label': x.name, title: x.name, onclick: () => void set(x.id) }))),
      ...(f.id !== before ? [h('button', { class: 'btn small ghost', onclick: () => void set(before) }, 'Undo')] : []),
      h('button', { class: 'btn small primary', onclick: close }, 'Keep this one'));
  };
  for (const f of FONT_SETS) void loadFont(f.id);
  draw();
  document.addEventListener('keydown', onKey, true);
  (document.getElementById('stage') ?? document.body).append(el);
  bar = el;
}
