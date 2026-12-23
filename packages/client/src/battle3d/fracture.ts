/** Breaks a card into plates around an impact point, and draws the matching cracks and claw gouges. */
import * as THREE from 'three';
import { centroid, outline, RATIO, type Pt } from './card3d';

export type Rng = () => number;
export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clip(poly: Pt[], m: Pt, n: Pt): Pt[] {
  const out: Pt[] = [];
  const side = (p: Pt) => (p[0] - m[0]) * n[0] + (p[1] - m[1]) * n[1];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    const a = side(p);
    const b = side(q);
    if (a <= 0) out.push(p);
    if (a < 0 !== b < 0 && a !== b) {
      const t = a / (a - b);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  });
  return out;
}

export interface Shard { poly: Pt[]; c: Pt }

/** Voronoi cells, small near the impact and large at the edges. */
export function shards(at: Pt, r: Rng, n = 54): Shard[] {
  const sites: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2;
    const d = 0.05 + Math.pow(r(), 1.35) * 0.95;
    const p: Pt = [at[0] + Math.cos(a) * d * 0.75, at[1] + Math.sin(a) * d];
    if (Math.abs(p[0]) < 0.5 && Math.abs(p[1]) < RATIO / 2) sites.push(p);
  }
  return sites.flatMap((s, i) => {
    let poly = outline();
    sites.forEach((o, k) => {
      if (k !== i && poly.length) poly = clip(poly, [(s[0] + o[0]) / 2, (s[1] + o[1]) / 2], [o[0] - s[0], o[1] - s[1]]);
    });
    return poly.length > 2 ? [{ poly, c: centroid(poly) }] : [];
  });
}

/** R = crack, G = when it appears (spreads out from the impact), B = claw gouges. */
export function crackTexture(list: Shard[], at: Pt, claws: Pt[][], r: Rng): THREE.CanvasTexture {
  const S = 640;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = Math.round(S * RATIO);
  const g = cv.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, cv.width, cv.height);
  g.lineCap = 'round';
  const px = ([x, y]: Pt): Pt => [(x + 0.5) * S, (RATIO / 2 - y) * S];
  const onEdge = (p: Pt) => Math.abs(p[0]) > 0.498 || Math.abs(p[1]) > RATIO / 2 - 0.002;
  for (const s of list)
    s.poly.forEach((p, i) => {
      const q = s.poly[(i + 1) % s.poly.length]!;
      if (onEdge(p) && onEdge(q)) return;
      const w = 1.6 + r() * 2.6;
      for (let k = 0; k < 7; k++) {
        const a: Pt = [p[0] + ((q[0] - p[0]) * k) / 7, p[1] + ((q[1] - p[1]) * k) / 7];
        const b: Pt = [p[0] + ((q[0] - p[0]) * (k + 1)) / 7, p[1] + ((q[1] - p[1]) * (k + 1)) / 7];
        const d = Math.min(1, Math.hypot(a[0] - at[0], a[1] - at[1]) / 0.95);
        g.strokeStyle = `rgb(255,${Math.round(d * 235)},0)`;
        g.lineWidth = w * (1.25 - d * 0.6);
        g.beginPath();
        g.moveTo(...px(a));
        g.lineTo(...px(b));
        g.stroke();
      }
    });
  g.globalCompositeOperation = 'lighter';
  for (const c of claws)
    for (const [mul, v] of [[1, 90], [0.62, 90], [0.3, 75]] as const) {
      g.fillStyle = `rgb(0,0,${v})`;
      g.beginPath();
      const n = c.length;
      const side = (sgn: number) => c.map((p, i): Pt => {
        const q = c[Math.min(n - 1, i + 1)]!;
        const o = c[Math.max(0, i - 1)]!;
        const l = Math.hypot(q[0] - o[0], q[1] - o[1]) || 1;
        const w = Math.sin((i / (n - 1)) * Math.PI) ** 0.7 * 0.026 * mul * sgn;
        return px([p[0] - ((q[1] - o[1]) / l) * w, p[1] + ((q[0] - o[0]) / l) * w]);
      });
      [...side(1), ...side(-1).reverse()].forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p)));
      g.fill();
    }
  return new THREE.CanvasTexture(cv);
}
