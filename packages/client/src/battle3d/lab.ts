/**
 * A player's Lab as a thing that can be struck: a sealed alloy hatch with a shaft behind thick glass.
 * Same shape of data as a card face, so it dents, scores, cracks and breaks by the same rules.
 */
import { displayFont } from '../fonts';
import { CARD_H, type Face } from './face';
import { rng } from './fracture';

export interface LabLook { color: string; name: string }

export function drawLab(look: LabLook): { face: Face; art: HTMLCanvasElement; depth: HTMLCanvasElement } {
  const make = (px: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const c = document.createElement('canvas');
    c.width = Math.round(100 * px);
    c.height = Math.round(CARD_H * px);
    const g = c.getContext('2d')!;
    g.scale(px, px);
    return [c, g];
  };
  const [frame, g] = make(8);
  const [surface, m] = make(3);
  const [art, a] = make(4);
  const [depth, d] = make(2);
  const r = rng(7);
  const CX = 50;
  const CY = CARD_H / 2;
  // The hatch is stretched to 1.75 : 1 on the table, so circles are drawn as ellipses here
  const ring = (c: CanvasRenderingContext2D, rx: number) => {
    c.beginPath();
    c.ellipse(CX, CY, rx, rx * 1.75, 0, 0, 6.2832);
  };
  // Shaft: rings of deck plating going down to a lamp
  a.fillStyle = '#0a0b0d';
  a.fillRect(0, 0, 100, CARD_H);
  d.fillStyle = '#d0d0d0';
  d.fillRect(0, 0, 100, CARD_H);
  for (let i = 0; i < 9; i++) {
    const rx = 31 - i * 3.3;
    const v = 58 - i * 5;
    ring(a, rx);
    a.fillStyle = `rgb(${v},${v + 1},${v + 5})`;
    a.fill();
    a.lineWidth = 0.7;
    a.strokeStyle = '#050608';
    a.stroke();
    for (let k = 0; k < 12; k++) {
      const t = (k / 12) * 6.2832 + i * 0.26;
      a.fillStyle = 'rgba(0,0,0,.5)';
      a.beginPath();
      a.ellipse(CX + Math.cos(t) * (rx - 1.6), CY + Math.sin(t) * (rx - 1.6) * 1.75, 0.45, 0.8, 0, 0, 6.2832);
      a.fill();
    }
    ring(d, rx);
    const z = 190 - i * 21;
    d.fillStyle = `rgb(${z},${z},${z})`;
    d.fill();
  }
  ring(a, 3.4);
  a.fillStyle = look.color;
  a.fill();
  // Plate
  const steel = g.createLinearGradient(0, 0, 100, CARD_H);
  for (const [at, c] of [[0, '#6d7078'], [0.35, '#43464d'], [0.6, '#565a62'], [1, '#2c2e33']] as const) steel.addColorStop(at, c);
  g.fillStyle = steel;
  g.fillRect(0, 0, 100, CARD_H);
  m.fillStyle = 'rgb(200,120,0)';
  m.fillRect(0, 0, 100, CARD_H);
  for (let i = 0; i < 260; i++) {
    // Years of scuffs
    const x = r() * 100;
    const y = r() * CARD_H;
    g.strokeStyle = r() < 0.5 ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.16)';
    g.lineWidth = 0.1 + r() * 0.25;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (r() - 0.5) * 9, y + (r() - 0.5) * 5);
    g.stroke();
  }
  const seam = (draw: () => void, w = 0.9) => {
    for (const [o, c, k] of [[0.35, 'rgba(255,255,255,.28)', w], [0, '#08090a', w]] as const) {
      g.save();
      g.translate(o, o);
      g.strokeStyle = c;
      g.lineWidth = k;
      draw();
      g.stroke();
      g.restore();
    }
  };
  // Eight leaves meeting at the glass, bolted round the rim
  for (let i = 0; i < 8; i++) {
    const t = (i / 8) * 6.2832 + 0.39;
    seam(() => {
      g.beginPath();
      g.moveTo(CX + Math.cos(t) * 33, CY + Math.sin(t) * 33 * 1.75);
      g.lineTo(CX + Math.cos(t + 0.16) * 110, CY + Math.sin(t + 0.16) * 110 * 1.75);
    });
  }
  seam(() => g.strokeRect(4, 5.5, 92, CARD_H - 11), 1.1);
  for (let i = 0; i < 20; i++) {
    const t = (i / 20) * 6.2832;
    const x = CX + Math.cos(t) * 38.5;
    const y = CY + Math.sin(t) * 38.5 * 1.75;
    if (y < 7 || y > CARD_H - 7) continue;
    g.fillStyle = '#0c0d0f';
    g.beginPath();
    g.ellipse(x + 0.2, y + 0.4, 1.35, 2.35, 0, 0, 6.2832);
    g.fill();
    g.fillStyle = '#8c9099';
    g.beginPath();
    g.ellipse(x, y, 1.05, 1.85, 0, 0, 6.2832);
    g.fill();
  }
  // Inlay in the player's colour, then the glass
  ring(g, 34.4);
  g.lineWidth = 2.6;
  g.strokeStyle = '#0a0b0d';
  g.stroke();
  g.lineWidth = 1.1;
  g.strokeStyle = look.color;
  g.stroke();
  g.save();
  ring(g, 31.5);
  g.clip();
  g.clearRect(0, 0, 100, CARD_H);
  g.restore();
  ring(g, 31.5);
  g.lineWidth = 0.8;
  g.strokeStyle = '#b9bdc6';
  g.stroke();
  // Name plates, top and bottom
  g.save();
  g.scale(1, 1.75);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `700 5px ${displayFont()}`;
  for (const y of [5.9, CARD_H / 1.75 - 5.9]) {
    g.fillStyle = 'rgba(0,0,0,.75)';
    g.fillText(look.name, CX, y + 0.3, 74);
    g.fillStyle = '#d9dce2';
    g.fillText(look.name, CX, y, 74);
  }
  g.restore();
  return { face: { frame, surface, win: [0, 0, 100, CARD_H], map: [1, 1, 0, 0] }, art, depth };
}
