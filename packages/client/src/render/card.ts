/**
 * Card elements. Every face is drawn live from card data (name, cost pips, strength boxes,
 * type line, rules text); the supplied art is shown cropped in the illustration window, so
 * the printed cost column, boxes and text (often out of date) never show.
 */
import { ABILITIES, CU_TYPES, type Ability } from '@psi-wars/shared';
import type { CardDef, Cost, StatValue, UnitStats } from '@psi-wars/engine';
import { artAspect, artUrl, hasArt, placeholder, type ArtSize } from '../assets';
import { h, svg } from '../ui/dom';
import { cropFor } from './crops';
import { KEYWORD_HELP, keywordsFor } from './keywords';
import { ALL_CU, costText, symbolEl, symbolName, type TextPart } from './symbols';

const ABILITY_NAME: Record<Ability, string> = { cyber: 'Cyber', psionic: 'Psionic', physical: 'Physical' };

export interface CardRenderOpts {
  size?: ArtSize;
  /** Live strengths for units in play (from the engine). */
  stats?: UnitStats;
  /** Always show stat chips, not only when modified (setting). */
  alwaysChips?: boolean;
}

export function backKey(deck: 'battle' | 'resource'): string {
  return `backs/${deck}`;
}

function img(key: string, size: ArtSize, alt: string): HTMLImageElement {
  const el = h('img', { class: 'art', alt, draggable: 'false', decoding: 'async' }) as HTMLImageElement;
  const ph = placeholder(key);
  if (ph) el.style.backgroundImage = `url(${ph})`;
  el.src = artUrl(key, size) ?? '';
  return el;
}

const EMBLEM: Record<string, string> = { Creature: '✦', Robot: '⚙', Cyborg: '⬢', Equipment: '⛨', Power: '⚡', Trap: '⌖', Resource: '◈', CreationUnit: '◉' };

/** Readable card face built from data, for cards whose art has not arrived (§5.3 fallback). */
export function proceduralFace(def: CardDef): HTMLElement {
  const typeLine = def.cardType === 'BattleUnit' ? `${def.unitType ?? ''}${def.isCommander ? ' Commander' : ''}` : def.cardType === 'CreationUnit' ? 'Creation Unit' : def.cardType ?? '';
  const cost = def.cost;
  return h(
    'div',
    { class: `proc-face proc-${def.cardType}${def.unitType ? ` proc-u-${def.unitType}` : ''}` },
    h('div', { class: 'proc-art' }, h('div', { class: 'proc-emblem' }, EMBLEM[def.unitType ?? def.cardType] ?? '◆')),
    h('div', { class: 'proc-name' }, def.name),
    cost &&
      h(
        'div',
        { class: 'proc-cost' },
        [...CU_TYPES, 'W' as const].map((t) => h('span', { class: `light l-${t}${cost[t] ? '' : ' off'}` }, String(cost[t] ?? 0))),
        // Change Request 1 costs: "pay one of these" (split light) and "pay any" (ringed light).
        (cost.choice ?? []).map((opts) => h('span', { class: 'light l-choice', style: { '--c1': `var(--cu-${opts[0]})`, '--c2': `var(--cu-${opts[1] ?? opts[0]})` } as any, title: `Deplete one: ${opts.join(' or ')}` }, '1')),
        cost.A ? h('span', { class: 'light l-A', title: `Deplete any ${cost.A}` }, String(cost.A)) : null,
      ),
    def.cuType && h('div', { class: `proc-cu l-${def.cuType}` }),
    def.stats &&
      h(
        'div',
        { class: 'proc-stats' },
        ABILITIES.map((a) => h('span', { class: `box b-${a}` }, String(def.stats![a]))),
      ),
    def.equip && h('div', { class: 'proc-stats' }, ABILITIES.map((a) => h('span', { class: `box b-${a}` }, def.equip!.ability === a ? `+${def.equip!.bonus}` : '0'))),
    h('div', { class: 'proc-type' }, typeLine.toUpperCase()),
    def.text && h('div', { class: 'proc-text' }, richText(def.text)),
  );
}


/** Strength boxes a unit type can use: Robots have no Psionic, Creatures no Cyber. */
export function boxesFor(def: CardDef): Ability[] {
  if (def.unitType === 'Robot') return ['cyber', 'physical'];
  if (def.unitType === 'Creature') return ['psionic', 'physical'];
  return ['cyber', 'psionic', 'physical'];
}

interface Pip { n: number; types: string[]; burn: boolean }

/** Group a cost into pips: fixed colours, "one of" lights (split circles), Any, and burns. */
export function costPips(cost: Cost | undefined): Pip[] {
  if (!cost) return [];
  const out: Pip[] = [];
  const add = (types: string[], burn: boolean, n = 1) => {
    const key = [...types].sort().join('');
    const same = out.find((p) => p.burn === burn && [...p.types].sort().join('') === key);
    if (same) same.n += n;
    else out.push({ n, types: [...types], burn });
  };
  for (const tp of CU_TYPES) if (cost[tp]) add([tp], false, cost[tp]);
  for (const ch of cost.choice ?? []) add(ch, false);
  if (cost.A) add([...ALL_CU], false, cost.A);
  if (cost.W) {
    const coloured = CU_TYPES.filter((tp) => cost[tp] > 0 || (cost.choice ?? []).some((c) => c.includes(tp)));
    add(cost.burnPool?.length ? cost.burnPool : coloured.length ? coloured : [...ALL_CU], true, cost.W);
  }
  for (const b of cost.burns ?? []) add(b, true);
  return out;
}

export function pipEl(p: Pip): HTMLElement {
  const title = `${p.burn ? 'Burn (destroy)' : 'Deplete'} ${p.n}: ${symbolName(p.types)}`;
  // Up to three are simply shown; more are counted
  const many = p.n > 3 || (p.n > 1 && p.types.length > 1 && p.types.length < 4);
  return h('div', { class: `lf-pip${p.burn ? ' burn' : ''}`, title, 'aria-label': title }, many ? h('span', { class: 'lf-n' }, String(p.n)) : null, Array.from({ length: many ? 1 : p.n }, () => symbolEl(p.types, p.burn)));
}

const KEYWORDS = ['Lock-On', 'Calibrate', 'Protocol', 'Mutate', 'Defy', 'Harden', 'Fester', 'Malware', 'Leech', 'Reboot', 'Forge', 'Inherit', 'Fade', 'Feast', 'Cannibalize', 'Reanimated', 'Relocate', 'Reactive', 'Creation Power', 'Assault', 'Guard', 'Precision', 'Scan', 'Stacked', 'Stack', 'Contain', 'Disoriented', 'Obliterate', 'Psionic X', 'Cyber X'];
const KW = `${KEYWORDS.map((k) => k.replace(/[-]/g, '\\-')).join('|')}|Hatch \\d+`;
const KW_RE = new RegExp(`(${KW})`, 'g');
const IS_KW = new RegExp(`^(?:${KW})$`);

/** Rules text with keywords in bold and costs as symbols (text nodes only — no HTML injection). */
export function richText(text: string): Node[] {
  const out: Node[] = [];
  const pieces = costText(text).flatMap((p): TextPart[] => (typeof p === 'string' ? p.split(KW_RE) : [p]));
  for (const part of pieces) {
    if (typeof part !== 'string') {
      out.push(symbolEl(part.types, part.burn));
      continue;
    }
    if (!part) continue;
    out.push(IS_KW.test(part) ? h('b', null, part) : document.createTextNode(part));
  }
  return out;
}

/** Text panel size by text length: short / medium panels leave more room for art; long text collapses to a hover tab. */
export type TextMode = 'none' | 's' | 'm' | 'l';
export function textMode(text: string): TextMode {
  const n = text.trim().length;
  if (!n) return 'none';
  if (n <= 80) return 's';
  if (n <= 170) return 'm';
  return 'l';
}
const PANEL: Record<TextMode, number> = { none: 0, s: 18, m: 31, l: 8.5 };

/** Starting font size for the text panel, as a % of card width, from the text length. */
function textSize(len: number): number {
  if (!len) return 6;
  return Math.max(3.2, Math.min(6.4, 74 / Math.sqrt(len)));
}

/** Shrink the text panel's font until everything fits (runs once the card is in the page). */
export function fitText(root: ParentNode): void {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('.lf-text'))) {
    if (!el.isConnected || !el.clientHeight) continue;
    let size = Number(el.dataset.size ?? 5);
    for (let i = 0; i < 14 && el.scrollHeight > el.clientHeight + 1 && size > 2.4; i++) {
      size *= 0.92;
      el.style.fontSize = `${size}cqw`;
    }
  }
}
let fitQueued = false;
function queueFit(): void {
  if (fitQueued) return;
  fitQueued = true;
  requestAnimationFrame(() => {
    fitQueued = false;
    fitText(document);
  });
}

// Another font has other widths: start again from the full size.
if (typeof window !== 'undefined') window.addEventListener('fontchange', () => {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('.lf-text[data-size]'))) el.style.fontSize = `${el.dataset.size}cqw`;
  queueFit();
});

let tipInstalled = false;
/** Card definitions behind collapsed descriptions (for their keyword list). */
const descDefs = new Map<string, CardDef>();
/** One floating caption for every collapsed "Description" tab (outside the card, so it is never clipped). */
function installDescTip(): void {
  if (tipInstalled || typeof document === 'undefined') return;
  tipInstalled = true;
  const tip = h('div', { class: 'lf-tip', role: 'tooltip' });
  document.body.appendChild(tip);
  const show = (src: HTMLElement) => {
    const kws = keywordsFor(descDefs.get(src.dataset.card ?? '') ?? ({ text: src.dataset.full ?? '' } as CardDef));
    tip.replaceChildren(h('div', null, ...richText(src.dataset.full ?? '')), ...kws.map((k) => h('div', { class: 'lf-tip-kw' }, h('b', null, `${k}: `), KEYWORD_HELP[k]!)));
    tip.classList.add('show');
    const r = src.getBoundingClientRect();
    const w = Math.min(340, window.innerWidth - 16);
    tip.style.width = `${w}px`;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    tip.style.left = `${left}px`;
    const below = r.bottom + 8;
    tip.style.top = `${below}px`;
    requestAnimationFrame(() => {
      if (below + tip.offsetHeight > window.innerHeight - 8) tip.style.top = `${Math.max(8, r.top - tip.offsetHeight - 8)}px`;
    });
  };
  const onOver = (e: Event) => {
    const src = (e.target as HTMLElement | null)?.closest?.('.lf-desc') as HTMLElement | null;
    if (src) show(src);
    else tip.classList.remove('show');
  };
  // Capture phase: screens that stop hover events (previews, drag) can't hide the caption.
  let last: EventTarget | null = null;
  const onMove = (e: Event) => {
    if (e.target === last) return;
    last = e.target;
    onOver(e);
  };
  document.addEventListener('pointerover', onMove, true);
  document.addEventListener('pointermove', onMove, true);
  document.addEventListener('mouseover', onMove, true);
  document.addEventListener('focusin', onOver, true);
  document.addEventListener('pointerdown', () => tip.classList.remove('show'), true);
}

const TYPE_TINT: Record<string, string> = { Creature: '#ff8a4c', Robot: '#4fd1ff', Cyborg: '#c77dff', Equipment: '#b867ff', Power: '#ffc857', Trap: '#ffc857', Resource: '#5ee6a8', CreationUnit: '#5ee6a8' };

function typeLine(def: CardDef): string {
  const parts: string[] = [];
  if (def.cardType === 'BattleUnit') parts.push(`${def.unitType ?? ''}${def.isCommander ? ' Commander' : ''}`);
  else if (def.cardType === 'CreationUnit') parts.push('Creation Unit');
  else if (def.cardType === 'Equipment') parts.push(`Equipment · ${(def.equip?.allowed.length ?? 0) >= 3 ? 'Any Battle Unit' : def.equip?.allowed.join(', ') ?? ''}`);
  else parts.push(def.cardType === 'Trap' ? 'Power' : def.cardType);
  if (def.timing) parts.push(def.timing);
  for (const k of def.keywords ?? []) if (k !== def.timing && k !== 'Relocate') parts.push(k);
  return parts.join(' · ');
}

/** The live card face: art window, cost pips, name, strength boxes, type line, rules text. */
export function liveFace(def: CardDef, size: ArtSize): HTMLElement {
  const tint = TYPE_TINT[def.unitType ?? def.cardType] ?? '#4fd1ff';
  const artWin = h('div', { class: 'lf-art' });
  if (hasArt(def.art)) {
    const im = img(def.art!, size === 'sm' ? 'md' : size, def.name);
    im.classList.add('lf-img');
    const crop = cropFor(def.art, (def.artSource ?? '').startsWith('ai:'));
    im.style.setProperty('--z', String(crop.z));
    im.style.setProperty('--fy', String(crop.fy));
    im.style.setProperty('--bot', String(crop.bottom ?? 0.76));
    im.style.setProperty('--ar', artAspect(def.art).toFixed(4));
    if (crop.bottom === 1) im.classList.add('lf-full');
    artWin.appendChild(im);
  } else {
    artWin.classList.add('lf-noart');
    artWin.appendChild(def.cuType ? h('div', { class: `proc-cu l-${def.cuType}` }) : h('div', { class: 'proc-emblem' }, EMBLEM[def.unitType ?? def.cardType] ?? '◆'));
  }
  const egg = Number(def.effects?.find((e) => e.effect === 'Hatch')?.params?.count ?? 0);
  if (egg) artWin.appendChild(h('div', { class: 'lf-hatch' }));
  if (def.effects?.some((e) => e.effect === 'Fade')) artWin.appendChild(h('div', { class: 'lf-fade' }));
  const pips = costPips(def.cost);
  const stats = def.stats && def.cardType === 'BattleUnit'
    ? h('div', { class: `lf-stats n${boxesFor(def).length}` }, boxesFor(def).map((a) => h('div', { class: `lf-box b-${a}`, 'data-ab': a, title: ABILITY_NAME[a] }, String(def.stats![a]))))
    : def.equip
      ? h('div', { class: 'lf-stats n1' },
        h('div', { class: `lf-box wide b-${def.equip.ability}`, title: `+${def.equip.bonus} ${ABILITY_NAME[def.equip.ability]}` }, `+${def.equip.bonus} ${ABILITY_NAME[def.equip.ability]}`),
        h('div', { class: 'lf-move', title: def.equip.moveCost ? 'Relocate cost (your Creation phase)' : 'Relocates for free in your Creation phase' }, 'Relocate', def.equip.moveCost ? h('span', { class: 'lf-pips row' }, costPips(def.equip.moveCost).map(pipEl)) : h('span', { class: 'lf-free' }, 'free')))
      : null;
  const text = def.text ?? '';
  const mode = textMode(text);
  const textEl = mode === 'none'
    ? null
    : mode === 'l'
      ? h('div', { class: 'lf-text lf-desc', 'data-full': text, 'data-card': def.id, tabindex: '-1', 'aria-label': text }, h('span', { class: 'lf-desc-label' }, 'ⓘ Description'), h('span', { class: 'lf-desc-hint' }, 'hover to read'))
      : h('div', { class: 'lf-text', 'data-size': String(textSize(text.length)), style: { fontSize: `${textSize(text.length)}cqw` } }, ...richText(text));
  if (mode === 'l') descDefs.set(def.id, def);
  installDescTip();
  const face = h(
    'div',
    { class: `lf lf-${def.cardType}${def.unitType ? ` lf-u-${def.unitType}` : ''}${stats ? '' : ' no-stats'} txt-${mode}`, style: { '--tint': tint, '--tp': `${PANEL[mode]}cqw`, '--sh': stats ? '14cqw' : '0cqw', '--nl': String(Math.max(12, def.name.length)) } as any },
    artWin,
    pips.length ? h('div', { class: 'lf-pips' }, pips.map(pipEl)) : def.cuType ? h('div', { class: 'lf-pips lf-cu' }, symbolEl([def.cuType])) : null,
    h('div', { class: 'lf-name' }, def.name),
    stats,
    h('div', { class: 'lf-type', style: { fontSize: `${Math.min(4.1, 118 / Math.max(1, typeLine(def).length))}cqw` } }, typeLine(def)),
    textEl,
  );
  queueFit();
  return face;
}

export function createCardEl(uid: string | null, def: CardDef | null, opts: CardRenderOpts = {}): HTMLElement {
  const size = opts.size ?? 'sm';
  const el = h('div', { class: 'card', tabindex: '-1' });
  if (uid) el.dataset.uid = uid;
  const inner = h('div', { class: 'card-inner' });
  const front = h('div', { class: 'face front' });
  const back = h('div', { class: 'face back' });
  const deck = def?.deck ?? 'battle';
  back.appendChild(img(backKey(deck), size, `${deck === 'battle' ? 'Battle' : 'Resource'} Deck card back`));
  if (def) {
    el.dataset.cardId = def.id;
    front.appendChild(liveFace(def, size));
    updateMarks(front, def);
  } else {
    el.classList.add('face-down');
  }
  inner.append(front, back);
  el.append(inner, h('div', { class: 'overlays' }));
  if (def) el.setAttribute('aria-label', describe(def));
  return el;
}

export function describe(def: CardDef): string {
  const parts = [def.name];
  if (def.cardType === 'BattleUnit') parts.push(`${def.unitType}${def.isCommander ? ' Commander' : ''}`);
  else parts.push(def.cardType);
  if (def.stats) parts.push(`Cyber ${def.stats.cyber}, Psionic ${def.stats.psionic}, Physical ${def.stats.physical}`);
  if (def.equip) parts.push(`+${def.equip.bonus} ${ABILITY_NAME[def.equip.ability]}`);
  if (def.text) parts.push(def.text);
  return parts.join('. ');
}

const statText = (v: StatValue | number) => String(v);

const SHELL = 'M20 2C31 2 38 20 38 31 38 42 30 50 20 50S2 42 2 31C2 20 9 2 20 2Z';
/** One egg: whole while that battle is still to come, broken open once it has been survived. */
function eggEl(open: boolean): SVGSVGElement {
  const el = (tag: string, at: Record<string, string>, ...kids: Element[]) => {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(at)) n.setAttribute(k, v);
    n.append(...kids);
    return n;
  };
  const kids = open
    ? [
        el('path', { class: 'egg-in', d: 'M3 27C3 42 10 50 20 50S37 42 37 27L32 22 26 30 20 21 14 30 8 22Z' }),
        el('path', { class: 'egg-lid', d: 'M9 14C12 7 16 2 20 2 25 2 30 9 34 18L28 13 23 20 17 12 12 19Z', transform: 'rotate(24 34 18) translate(3 -5)' }),
      ]
    : [el('path', { class: 'egg-shell', d: SHELL }), el('ellipse', { class: 'egg-shine', cx: '14', cy: '19', rx: '4', ry: '8', transform: 'rotate(18 14 19)' })];
  return el('svg', { viewBox: '-2 -6 46 58', class: `egg${open ? ' open' : ''}`, 'aria-hidden': 'true' }, ...kids) as SVGSVGElement;
}

export type Affliction = 'malware' | 'leech' | 'fester';
export const AFFLICTION: Record<Affliction, { name: string; stat: Ability; color: string; icon: string }> = {
  malware: { name: 'Malware', stat: 'cyber', color: '#b6ff3c', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 2h3v3h2V2h3v3l3 3h3v3h-3v2h3v3h-3v3h-3v3h-3v-3h-2v3H8v-3H5v-3H2v-3h3v-2H2V8h3l3-3zM8 9v3h3V9zm5 0v3h3V9zm-4 6v2h6v-2z" fill-rule="evenodd"/></svg>' },
  leech: { name: 'Leech', stat: 'psionic', color: '#ff7ac0', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="4.6" stroke-linecap="round" d="M5 5c7-4 10 2 6 5s-6 8 2 9c4 .4 6-1.500 6.500-4"/><circle cx="4.600" cy="5.400" r="1.500" fill="#1a0711"/></svg>' },
  fester: { name: 'Fester', stat: 'physical', color: '#d2dc3a', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.500c4 6 7.500 9.500 7.500 13.700a7.500 7.500 0 0 1-15 0C4.500 11 8 7.500 12 1.500zm-3 13a3.200 3.200 0 0 0 3.200 4.200v-2a1.300 1.300 0 0 1-1.200-2.200z" fill-rule="evenodd"/></svg>' },
};

/** What ails a unit, as a list of small signs in a corner of its picture. */
function updateSick(el: HTMLElement, stats?: UnitStats): void {
  const art = el.querySelector<HTMLElement>('.lf-art');
  if (!art) return;
  const all: Affliction[] = [...(stats?.sick?.malware !== undefined ? ['malware' as const] : []), ...(stats?.sick?.leech !== undefined ? ['leech' as const] : []), ...(stats?.wound ? ['fester' as const] : [])];
  const key = all.join();
  let box = art.querySelector<HTMLElement>('.lf-sick');
  if ((box?.dataset.key ?? '') === key) return;
  if (!key) return void box?.remove();
  if (!box) art.append((box = h('div', { class: 'lf-sick' })));
  box.dataset.key = key;
  box.replaceChildren(...all.map((k) => {
    const a = AFFLICTION[k];
    const said = k === 'fester' ? 'Fester: this wound does not heal' : `${a.name}: loses 1 ${ABILITY_NAME[a.stat]} at the start of each of its owner’s turns`;
    return h('span', { class: `sick-${k}`, title: said, 'aria-label': said, style: { '--sick': a.color } as any }, svg(a.icon), h('b', null, a.name));
  }));
}

/** Hatch and Fade: what the card still needs, or has already learned, drawn over its picture. */
function updateMarks(el: HTMLElement, def: CardDef, stats?: UnitStats): void {
  const box = el.querySelector<HTMLElement>('.lf-hatch');
  if (box) {
    const of = Number(def.effects.find((e) => e.effect === 'Hatch')!.params.count);
    const left = stats?.hatch?.left ?? of;
    if (box.dataset.left !== String(left)) {
      box.dataset.left = String(left);
      box.classList.toggle('done', !left);
      box.replaceChildren(...Array.from({ length: of }, (_, i) => eggEl(i < of - left)), h('b', null, left ? `${left} left` : 'Hatched'));
      box.title = left ? `Hatch ${of}: ${left} more blocked ${left === 1 ? 'battle' : 'battles'} to survive` : `Hatch ${of}: hatched`;
      box.setAttribute('aria-label', box.title);
    }
  }
  const fade = el.querySelector<HTMLElement>('.lf-fade');
  if (fade) {
    const past = stats?.fade ?? [];
    fade.classList.toggle('on', past.length > 0);
    fade.replaceChildren('Fade', ...(past.length ? [h('b', null, String(past.length))] : []));
    fade.title = past.length ? `Can never be blocked again by: ${past.join(', ')}` : 'Fade: a card that blocks it and fails to stop it can never block it again';
  }
}

/** Refresh a face-up card's live strengths (boxes turn green/red when changed). */
export function updateOverlays(el: HTMLElement, def: CardDef, opts: CardRenderOpts = {}): void {
  updateMarks(el, def, opts.stats);
  updateSick(el, opts.stats);
  if (def.stats) {
    const printedStats = def.printed?.stats ?? def.stats;
    for (const box of Array.from(el.querySelectorAll<HTMLElement>('.lf-box[data-ab]'))) {
      const a = box.dataset.ab as Ability;
      const printed = def.stats[a];
      const current: StatValue | number = opts.stats ? opts.stats[a] : printed;
      // Malware and Leech: what they have eaten so far
      const kind = a === 'cyber' ? 'malware' : 'leech';
      const lost = a === 'physical' ? 0 : opts.stats?.sick?.[kind] ?? 0;
      const xb = current === 'X' ? (opts.stats?.xBonus?.[a] ?? 0) - lost : 0;
      let tone = '';
      const temp = typeof current === 'number' ? opts.stats?.temp?.[a] ?? 0 : 0;
      const hurt = a === 'physical' && typeof current === 'number' ? opts.stats?.damage ?? 0 : 0;
      const whole = Number(current) + hurt + lost; // before damage and sickness
      if (temp) tone = temp > 0 ? 'gain' : 'loss';
      else if (typeof current === 'number' && typeof printed === 'number') tone = whole > printed ? 'up' : whole < printed ? 'down' : '';
      else if (typeof current === 'number' && printed === 'X') tone = 'x';
      else if (xb) tone = xb > 0 ? 'up' : 'down';
      const text = xb ? `X${xb > 0 ? '+' : ''}${xb}` : statText(current);
      if (box.textContent !== text) box.textContent = text;
      box.classList.toggle('up', tone === 'up');
      box.classList.toggle('down', tone === 'down');
      box.classList.toggle('x', tone === 'x');
      // Only for now: the lasting strength and the borrowed part are spelled out above the box.
      box.classList.toggle('temp', !!temp);
      box.classList.toggle('loss', tone === 'loss');
      if (temp) box.dataset.temp = `${temp > 0 ? '+' : '−'}${Math.abs(temp)}`;
      else delete box.dataset.temp;
      // Damage empties the box like a health bar and leaves a red hit mark; it heals when the turn ends.
      const wound = hurt ? opts.stats?.wound ?? 0 : 0;
      box.classList.toggle('hurt', !!hurt);
      box.classList.toggle('festers', !!wound);
      if (hurt) {
        box.dataset.hurt = `−${hurt}`;
        box.style.setProperty('--left', `${Math.round((Number(current) / whole) * 100)}%`);
      } else delete box.dataset.hurt;
      box.classList.toggle('sick', !!lost);
      if (lost) {
        box.dataset.lost = `−${lost}`;
        box.style.setProperty('--sick', AFFLICTION[kind].color);
        box.style.setProperty('--left', `${typeof current === 'number' ? Math.round((current / (current + lost)) * 100) : 60}%`);
      } else delete box.dataset.lost;
      const plain = `${ABILITY_NAME[a]} ${text}${text !== String(printed) ? ` (printed ${printed}; original art ${printedStats[a]})` : ''}`;
      const parts = [...(lost ? [`${AFFLICTION[kind].name} has eaten ${lost}, and takes 1 more at the start of each of its owner’s turns`] : []), ...(temp ? [`${temp > 0 ? '+' : '−'}${Math.abs(temp)} is temporary`] : []), ...(hurt ? [!wound ? `${hurt} damage, heals at end of turn` : wound < hurt ? `${hurt} damage: ${wound} festers and does not heal, the rest heals at end of turn` : `${hurt} damage that festers: it does not heal`] : [])];
      box.title = parts.length ? `${ABILITY_NAME[a]} ${text}. Its own strength is ${whole - temp}; ${parts.join('; ')}.` : plain;
    }
  }
  queueFit();
}

export function setMarkers(el: HTMLElement, markers: { kind: string; label: string; icon: string }[]): void {
  const ov = el.querySelector('.overlays') as HTMLElement;
  ov.querySelectorAll('.marker').forEach((m) => m.remove());
  const wrap = markers.length ? h('div', { class: 'marker markers' }, markers.map((m) => h('span', { class: `mk mk-${m.kind}`, title: m.label, 'aria-label': m.label }, m.icon))) : null;
  if (wrap) ov.appendChild(wrap);
}
