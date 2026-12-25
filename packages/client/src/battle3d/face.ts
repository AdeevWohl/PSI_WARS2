/** Draws a card's frame to canvas for the 3D battlefield. Same layout as the live DOM card (card.css, .lf). */
import { displayFont, textFont } from '../fonts';
import type { CardDef } from '@psi-wars/engine';
import type { Ability } from '@psi-wars/shared';
import { boxesFor, costPips, textMode } from '../render/card';
import { costText, drawSymbol, symbolWidth, type TextPart } from '../render/symbols';
import { cropFor } from '../render/crops';

export const CARD_H = 138.07; // card height when the width is 100
const TINT: Record<string, string> = { Creature: '#ff8a4c', Robot: '#4fd1ff', Cyborg: '#c77dff', Equipment: '#b867ff' };
const CU: Record<string, string> = { G: '#3ddc5c', B: '#3aa0ff', R: '#ff4a4a', P: '#b867ff' };
const BOX: Record<string, string> = { cyber: '#2fae49', psionic: '#2f86dc', physical: '#d63b3b' };

export interface Face {
  frame: HTMLCanvasElement;
  /** R = metalness, G = roughness of the frame. */
  surface: HTMLCanvasElement;
  /** Art window: x, y (from the top), width, height, in card units. */
  win: [number, number, number, number];
  /** Window (0-1) to art image (0-1): scale x, scale y, offset x, offset y (y from the top). */
  map: [number, number, number, number];
}

const ABILITY: Record<string, string> = { cyber: 'Cyber', psionic: 'Psionic', physical: 'Physical' };

/** Strengths to print instead of the card's own (already resolved X, bonuses, damage). */
export type LiveStats = Partial<Record<Ability, number | string | null>> & { temp?: Partial<Record<Ability, number>>; damage?: number };

function canvas(px: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.round(100 * px);
  c.height = Math.round(CARD_H * px);
  const g = c.getContext('2d')!;
  g.scale(px, px);
  return [c, g];
}

/** The red burst that says how much damage a unit has taken. */
function hitMark(g: CanvasRenderingContext2D, x: number, y: number, n: number): void {
  g.save();
  g.beginPath();
  for (let i = 0; i < 20; i++) {
    const r = i % 2 ? 4.4 : 6;
    g.lineTo(x + Math.cos((i / 20) * Math.PI * 2) * r * 1.15, y + Math.sin((i / 20) * Math.PI * 2) * r);
  }
  g.closePath();
  g.fillStyle = '#e0102f';
  g.fill();
  g.strokeStyle = '#fff';
  g.lineWidth = 0.6;
  g.stroke();
  g.fillStyle = '#fff';
  g.font = `900 6px ${displayFont()}`;
  g.fillText(`−${n}`, x, y + 0.3, 8.4);
  g.restore();
}

export function drawFace(def: CardDef, aspect: number, live: LiveStats = {}, px = 10.24): Face {
  const tint = TINT[def.unitType ?? def.cardType] ?? '#4fd1ff';
  // Equipment only peeks out under its unit: what it gives goes at the very bottom, as on the table
  const gear = def.equip;
  const mode = gear ? 'none' : textMode(def.text ?? '');
  const tp = { none: 0, s: 18, m: 31, l: 8.5 }[mode];
  const bType = mode === 'none' ? 3 : 3 + tp + 1;
  const bStats = gear ? 3.5 : bType + 6.5;
  const bName = bStats + 14.6;
  const artH = CARD_H - 2 - (bName + 9.3);
  const fromBottom = (b: number, h: number) => CARD_H - b - h;

  const [frame, g] = canvas(px);
  const [surface, m] = canvas(px / 3);
  const round = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
  };
  // Body
  const body = g.createLinearGradient(0, 0, 0, CARD_H);
  body.addColorStop(0, '#1a2537');
  body.addColorStop(1, '#080d17');
  g.fillStyle = body;
  g.fillRect(0, 0, 100, CARD_H);
  m.fillStyle = 'rgb(60,150,0)';
  m.fillRect(0, 0, 100, CARD_H);
  // Metal rim: steel with a tinted inner line
  const steel = g.createLinearGradient(0, 0, 100, CARD_H);
  for (const [at, c] of [[0, '#d5deea'], [0.22, '#76849a'], [0.45, '#c3cedd'], [0.7, '#56637a'], [1, '#a9b6c9']] as const) steel.addColorStop(at, c);
  g.strokeStyle = steel;
  g.lineWidth = 4;
  round(g, 0.6, 0.6, 98.8, CARD_H - 1.2, 4.2);
  g.stroke();
  m.strokeStyle = 'rgb(215,112,0)';
  m.lineWidth = 4.4;
  round(m, 0.6, 0.6, 98.8, CARD_H - 1.2, 4.2);
  m.stroke();
  g.strokeStyle = tint;
  g.lineWidth = 0.7;
  round(g, 3, 3, 94, CARD_H - 6, 2.6);
  g.stroke();
  // Art window
  const win: Face['win'] = [3.2, 3.2, 93.6, artH - 1.2];
  g.save();
  g.globalCompositeOperation = 'destination-out';
  round(g, ...win, 2.4);
  g.fill();
  g.restore();
  // Name bar
  const ny = fromBottom(bName, 8.5);
  const bar = g.createLinearGradient(0, ny, 0, ny + 8.5);
  bar.addColorStop(0, '#3a4a66');
  bar.addColorStop(1, '#17202f');
  g.fillStyle = bar;
  round(g, 3.4, ny, 93.2, 8.5, 1);
  g.fill();
  g.fillStyle = tint;
  g.globalAlpha = 0.24;
  g.fill();
  g.globalAlpha = 1;
  m.fillStyle = 'rgb(170,95,0)';
  round(m, 3.4, ny, 93.2, 8.5, 1);
  m.fill();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#f3f7ff';
  g.font = `800 5.7px ${displayFont()}`;
  g.fillText(def.name, 50, ny + 4.6, 88);
  // Strength boxes
  const boxes = gear ? [gear.ability] : boxesFor(def);
  const bw = gear ? 74 : boxes.length === 2 ? 28 : 22;
  const sy = fromBottom(bStats, 14) + 0.75;
  boxes.forEach((ab, i) => {
    const x = 4 + (92 / (boxes.length * 2)) * (2 * i + 1) - bw / 2;
    g.fillStyle = BOX[ab]!;
    round(g, x, sy, bw, 12.5, 2);
    g.fill();
    const sheen = g.createLinearGradient(0, sy, 0, sy + 12.5);
    sheen.addColorStop(0, 'rgba(255,255,255,.28)');
    sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
    sheen.addColorStop(1, 'rgba(0,0,0,.35)');
    g.fillStyle = sheen;
    g.fill();
    g.strokeStyle = steel;
    g.lineWidth = 0.9;
    g.stroke();
    m.fillStyle = 'rgb(120,80,0)';
    round(m, x, sy, bw, 12.5, 2);
    m.fill();
    if (gear) {
      g.fillStyle = '#fff';
      g.font = `800 8.4px ${displayFont()}`;
      g.fillText(`+${gear.bonus} ${ABILITY[ab]}`, x + bw / 2, sy + 6.9, bw - 4);
      return;
    }
    const base = def.stats![ab];
    const now = live[ab] ?? base;
    const hurt = ab === 'physical' && typeof now === 'number' ? live.damage ?? 0 : 0;
    const up = Number(now) + hurt - Number(base);
    if (hurt) {
      // Damage: the box empties like a health bar
      const left = bw * (Number(now) / (Number(now) + hurt));
      g.save();
      round(g, x, sy, bw, 12.5, 2);
      g.clip();
      g.fillStyle = 'rgba(18,2,5,.86)';
      g.fillRect(x + left, sy, bw - left, 12.5);
      g.restore();
    }
    g.fillStyle = up > 0 ? '#c9ffd2' : up < 0 ? '#ddd3ff' : '#fff';
    g.font = `800 9px ${displayFont()}`;
    // A strength that will not last: dashed amber frame and a tab saying how much of it is borrowed
    const temp = typeof now === 'number' ? (live as { temp?: Partial<Record<string, number>> }).temp?.[ab] ?? 0 : 0;
    g.fillText(String(now), x + bw * (temp ? 0.32 : 0.5), sy + 6.9, bw - 4);
    if (hurt) hitMark(g, x + bw - 1.5, sy - 0.5, hurt);
    if (!temp) return;
    const tone = temp > 0 ? '#ffc857' : '#cbbcff';
    g.strokeStyle = tone;
    g.lineWidth = 1.2;
    g.setLineDash([2.4, 1.6]);
    round(g, x, sy, bw, 12.5, 2);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = '#171003';
    round(g, x + bw * 0.58, sy + 1.4, bw * 0.36, 9.7, 1.4);
    g.fill();
    g.fillStyle = tone;
    g.font = `800 4.4px ${displayFont()}`;
    g.fillText(`${temp > 0 ? '+' : '−'}${Math.abs(temp)}`, x + bw * 0.76, sy + 4.4, bw * 0.32);
    g.font = `800 3px ${displayFont()}`;
    g.fillText('now', x + bw * 0.76, sy + 8.6, bw * 0.32);
  });
  // Type line
  g.fillStyle = tint;
  g.font = `700 4.1px ${displayFont()}`;
  if (!gear) g.fillText((def.unitType ?? '').toUpperCase(), 50, fromBottom(bType, 6.5) + 3.6);
  // Rules text
  if (mode === 's' || mode === 'm') {
    const top = fromBottom(3, tp);
    g.fillStyle = 'rgba(3,6,12,.8)';
    round(g, 4, top, 92, tp - 1, 2);
    g.fill();
    g.fillStyle = '#e8eef8';
    let size = 6;
    let lines: TextPart[][][] = [];
    // Words, each a run of text and cost symbols
    const words: TextPart[][] = [[]];
    for (const p of costText(def.text ?? '')) {
      if (typeof p !== 'string') words[words.length - 1]!.push(p);
      else p.split(' ').forEach((t, i) => {
        if (i) words.push([]);
        if (t) words[words.length - 1]!.push(t);
      });
    }
    const wide = (word: TextPart[], size: number) => word.reduce((n, p) => n + (typeof p === 'string' ? g.measureText(p).width : symbolWidth(p.types) * size * 1.22), 0);
    for (; size > 3; size *= 0.94) {
      g.font = `500 ${size}px ${textFont()}`;
      lines = [];
      let line: TextPart[][] = [];
      let used = 0;
      for (const word of words) {
        const w = wide(word, size);
        if (used + w > 86 && line.length) {
          lines.push(line);
          line = [];
          used = 0;
        }
        line.push(word);
        used += w + size * 0.27;
      }
      lines.push(line);
      if (lines.length * size * 1.22 < tp - 4) break;
    }
    g.textAlign = 'left';
    lines.forEach((l, i) => {
      const y = top + 2.4 + size * 1.22 * (i + 0.5);
      let x = 7;
      for (const word of l) {
        for (const p of word) {
          if (typeof p === 'string') g.fillText(p, x, y);
          else drawSymbol(g, x, y - size * 0.05, size * 1.18, p.types, p.burn);
          x += wide([p], size);
        }
        x += size * 0.27;
      }
    });
  }
  // Cost
  costPips(def.cost).forEach((p, i) => {
    const y = 9.6 + i * 10.6;
    const many = p.n > 3 || (p.n > 1 && p.types.length > 1 && p.types.length < 4);
    let x = 4.5;
    if (many) {
      g.fillStyle = 'rgba(6,10,18,.92)';
      round(g, x, y - 3.8, 6, 7.6, 1.4);
      g.fill();
      g.textAlign = 'center';
      g.fillStyle = '#fff';
      g.font = `800 6.2px ${displayFont()}`;
      g.fillText(String(p.n), x + 3, y + 0.4);
      x += 7;
    }
    for (let k = 0; k < (many ? 1 : p.n); k++) {
      drawSymbol(g, x, y, 9.6, p.types, p.burn);
      x += symbolWidth(p.types) * 9.6 + 0.6;
    }
  });

  // Cover the window like the DOM card does, slightly oversized so the parallax has paint to reveal.
  // Old printed cards sit against their right edge, so the printed cost strip stays out of view.
  const crop = cropFor(def.art);
  const full = crop.bottom === 1;
  const iw = full ? Math.max(win[2], win[3] / aspect) * 1.05 : win[2] * crop.z * 1.03;
  const ih = iw * aspect;
  const slack = win[3] * (full ? 0.02 : 0.01);
  const top = Math.min(-slack, Math.max(win[3] + (full ? slack : 0) - ih * (crop.bottom ?? 0.76), win[3] / 2 - crop.fy * ih));
  const left = full ? (1 - win[2] / iw) / 2 : 0.99 - win[2] / iw;
  return { frame, surface, win, map: [win[2] / iw, win[3] / ih, left, -top / ih] };
}
