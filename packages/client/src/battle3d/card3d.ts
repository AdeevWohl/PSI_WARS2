/**
 * A card as a real object: thickness, a metal frame that catches light, and a painting set behind the
 * frame with depth, so it shifts as the card tilts. Can crack along its fracture lines and break apart.
 */
import * as THREE from 'three';
import type { CardDef } from '@psi-wars/engine';
import { artAspect, artUrl } from '../assets';
import { cropFor } from '../render/crops';
import { CARD_H, drawFace, type Face, type LiveStats } from './face';
import { drawLab, type LabLook } from './lab';
import { LAB } from './lab-def';

export const RATIO = CARD_H / 100;
export const THICK = 0.035;
export type Pt = [number, number];

export function outline(r = 0.045, seg = 6): Pt[] {
  const out: Pt[] = [];
  const hw = 0.5;
  const hh = RATIO / 2;
  for (const [cx, cy, a0] of [[hw - r, hh - r, 0], [-hw + r, hh - r, 1], [-hw + r, -hh + r, 2], [hw - r, -hh + r, 3]] as const)
    for (let i = 0; i <= seg; i++) {
      const a = (a0 + i / seg) * (Math.PI / 2);
      out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  return out;
}

export function centroid(p: Pt[]): Pt {
  let a = 0;
  let x = 0;
  let y = 0;
  p.forEach(([x0, y0], i) => {
    const [x1, y1] = p[(i + 1) % p.length]!;
    const c = x0 * y1 - x1 * y0;
    a += c;
    x += (x0 + x1) * c;
    y += (y0 + y1) * c;
  });
  return [x / (3 * a), y / (3 * a)];
}

/** A flat convex plate cut from the card, centred on `c`. Groups: 0 = painted front, 1 = sides and back. */
export function plate(poly: Pt[], c: Pt = [0, 0], thick = THICK): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const h = thick / 2;
  const put = ([x, y]: Pt, z: number, n: [number, number, number]) => {
    pos.push(x - c[0], y - c[1], z);
    nor.push(...n);
    uv.push(x + 0.5, y / RATIO + 0.5);
  };
  for (let i = 1; i < poly.length - 1; i++) for (const p of [poly[0]!, poly[i]!, poly[i + 1]!]) put(p, h, [0, 0, 1]);
  const front = pos.length / 3;
  for (let i = 1; i < poly.length - 1; i++) for (const p of [poly[0]!, poly[i + 1]!, poly[i]!]) put(p, -h, [0, 0, -1]);
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const n: [number, number, number] = [(q[1] - p[1]) / l, (p[0] - q[0]) / l, 0];
    put(p, h, n); put(p, -h, n); put(q, -h, n);
    put(p, h, n); put(q, -h, n); put(q, h, n);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.addGroup(0, front, 0);
  g.addGroup(front, pos.length / 3 - front, 1);
  return g;
}

/** Paintings and depth maps, shared between cards; the least recently used ones are let go. */
const textures = new Map<string, Promise<THREE.Texture>>();
const KEEP = 24;
function load(url: string, srgb: boolean): Promise<THREE.Texture> {
  const had = textures.get(url);
  if (had) {
    textures.delete(url);
    textures.set(url, had);
    return had;
  }
  const p = new THREE.TextureLoader().loadAsync(url).then((t) => {
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  });
  p.catch(() => textures.delete(url));
  textures.set(url, p);
  return p;
}
/** Free paintings nobody has used for a while. Call only when no cards are on the table. */
export function trimTextures(): void {
  for (const [url, p] of [...textures].slice(0, Math.max(0, textures.size - KEEP))) {
    textures.delete(url);
    void p.then((t) => t.dispose(), () => {});
  }
}
const pixel = (v: number): THREE.DataTexture => {
  const t = new THREE.DataTexture(new Uint8Array([v, v, v, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
};

function fromCanvas(c: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const FRAG_HEAD = /* glsl */ `
uniform sampler2D uArt, uDepth, uFrame, uSurface, uCrack;
uniform vec4 uWin, uMap;
uniform vec3 uCoreColor, uDeadColor;
uniform float uParallax, uCrackT, uGouge, uCore, uDead, uFlash, uDissolve;
varying vec3 vViewL;
vec2 artUV(vec2 w, vec2 shift) { vec2 p = w + shift / uWin.zw; return vec2(p.x * uMap.x + uMap.z, 1. - (p.y * uMap.y + uMap.w)); }
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y); }
`;
const FRAG_MAP = /* glsl */ `
vec2 fromTop = vec2(vUv.x, 1. - vUv.y) * vec2(100., ${CARD_H.toFixed(2)});
vec2 w = (fromTop - uWin.xy) / uWin.zw;
vec3 V = normalize(vViewL);
vec2 slope = vec2(V.x, -V.y) / max(V.z, .3);
float dep = .5;
for (int i = 0; i < 5; i++) dep = mix(dep, texture2D(uDepth, artUV(w, slope * (dep - .72) * uParallax)).r, .7);
vec3 art = texture2D(uArt, artUV(w, slope * (dep - .72) * uParallax), -.6).rgb;
vec2 edge = min(w, 1. - w) * uWin.zw;
art *= mix(.34, 1., smoothstep(0., 5., edge.x)) * mix(.34, 1., smoothstep(0., 5., edge.y));
vec4 fr = texture2D(uFrame, vUv, -.9); // biased sharp, for the text
vec2 surf = texture2D(uSurface, vUv).rg;
vec3 base = mix(art, fr.rgb, fr.a);
vec4 ck = texture2D(uCrack, vUv);
float crack = ck.r * smoothstep(ck.g, ck.g + .06, uCrackT);
float gouge = ck.b * uGouge;
base = mix(base, vec3(.012, .01, .014), clamp(crack * 1.2, 0., 1.));
base = mix(base, vec3(.62, .53, .46), smoothstep(.15, .5, gouge) * .8);
base = mix(base, vec3(.02), smoothstep(.55, .9, gouge));
float lum = dot(base, vec3(.3, .59, .11));
base = mix(base, lum * uDeadColor, uDead);
float grain = vnoise(vUv * vec2(26., 36.)) * .7 + vnoise(vUv * vec2(80., 110.)) * .3;
if (grain < uDissolve) discard;
diffuseColor.rgb = base;
`;

export type Kind = 'Creature' | 'Robot' | 'Cyborg';
export const kindOf = (d: CardDef): Kind => (d.unitType as Kind) ?? (d.equip ? 'Robot' : 'Creature');
/** What a unit is made of: the light in its cracks, how it looks when it dies, and the plate behind the paint. */
const KIND: Record<Kind, { core: string; dead: [number, number, number]; side: string }> = {
  Robot: { core: '#2fd58a', dead: [0.6, 0.4, 0.27], side: '#4a4745' }, // green filigree; rusts
  Creature: { core: '#a8231c', dead: [0.52, 0.48, 0.42], side: '#5a4238' }, // fever red; goes to bone ash
  Cyborg: { core: '#ff2fae', dead: [0.42, 0.42, 0.47], side: '#4b4552' }, // Quickmetal; dulls to lead
};
let whole: THREE.BufferGeometry | null = null;

export class Card3D {
  readonly group = new THREE.Group();
  readonly mesh: THREE.Mesh;
  readonly u: Record<string, THREE.IUniform>;
  readonly front: THREE.MeshStandardMaterial;
  readonly side: THREE.MeshStandardMaterial;

  private constructor(readonly def: CardDef, readonly face: Face, art: THREE.Texture, depth: THREE.Texture) {
    const kind = KIND[kindOf(def)];
    this.u = {
      uArt: { value: art }, uDepth: { value: depth }, uFrame: { value: fromCanvas(face.frame, true) }, uSurface: { value: fromCanvas(face.surface, false) },
      uCrack: { value: pixel(0) }, uWin: { value: new THREE.Vector4(...face.win) }, uMap: { value: new THREE.Vector4(...face.map) },
      uCoreColor: { value: new THREE.Color(kind.core) }, uDeadColor: { value: new THREE.Vector3(...kind.dead) }, uParallax: { value: 13 }, uCrackT: { value: -1 }, uGouge: { value: 0 }, uCore: { value: 0 },
      uDead: { value: 0 }, uFlash: { value: 0 }, uDissolve: { value: -1 },
    };
    this.front = new THREE.MeshStandardMaterial({ envMapIntensity: 0.9 });
    this.front.defines = { ...this.front.defines, USE_UV: '' };
    this.front.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.u);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vViewL;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvViewL = (inverse(modelMatrix) * vec4(cameraPosition, 1.)).xyz - position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>${FRAG_HEAD}`)
        .replace('#include <map_fragment>', FRAG_MAP)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(.72, surf.g, fr.a) + uDead * .3;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = surf.r * fr.a * (1. - uDead * .8);')
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular *= mix(.12, 1., fr.a);\nreflectedLight.indirectSpecular *= mix(.12, 1., fr.a);')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += base * mix(.26, .12, fr.a) * (1. - uDead) + uCoreColor * crack * uCore + vec3(1., .96, .9) * uFlash;');
    };
    this.side = new THREE.MeshStandardMaterial({ color: kind.side, metalness: 0.5, roughness: 0.62 });
    this.mesh = new THREE.Mesh((whole ??= plate(outline())), [this.front, this.side]);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.group.add(this.mesh);
  }

  /** `sharp` cards carry readable text; bystanders use smaller pictures. */
  static async create(def: CardDef, live: LiveStats = {}, sharp = true): Promise<Card3D> {
    const url = artUrl(def.art, sharp ? 'lg' : 'md');
    const [art, depth] = await Promise.all([url ? load(url, true).catch(() => pixel(30)) : pixel(30), def.equip ? pixel(180) : load(`battle/depth-${def.id}.webp`, false).catch(() => pixel(180))]);
    return new Card3D(def, drawFace(def, artAspect(def.art), live, sharp ? 10.24 : 6), art, depth);
  }

  /** A player's Lab: a wide hatch that behaves like a card. */
  static lab(look: LabLook): Card3D {
    const { face, art, depth } = drawLab(look);
    const c = new Card3D(LAB, face, fromCanvas(art, true), fromCanvas(depth, false));
    c.group.scale.set(1.75, 1, 2.6);
    (c.u.uCoreColor!.value as THREE.Color).set(look.color).multiplyScalar(0.3); // a lamp dying behind the plates, not a glow
    c.owned = true;
    return c;
  }
  /** Its Equipment: hangs behind it as on the table, and goes wherever it goes. */
  gear: Card3D | null = null;
  hang(gear: Card3D): void {
    this.gear = gear;
    gear.group.position.set(0, -0.3965, -0.042);
    gear.group.scale.setScalar(0.86);
    this.group.add(gear.group);
  }

  /** The painting was made for this card alone. */
  private owned = false;

  /** Where the subject's body is, for cracks to spread from. */
  get heart(): Pt {
    if (this.def === LAB) return [0, 0];
    if (this.def.id === 'BU_SH') return this.artPoint(0.505, 0.36); // the caged seed core
    const crop = cropFor(this.def.art);
    return this.artPoint(crop.bottom === 1 ? 0.5 : 0.58, crop.fy);
  }

  /** Free what belongs to this card alone (paintings are shared). */
  dispose(): void {
    this.gear?.dispose();
    this.group.removeFromParent();
    for (const k of ['uFrame', 'uSurface', 'uCrack', ...(this.owned ? ['uArt', 'uDepth'] : [])]) (this.u[k]!.value as THREE.Texture).dispose();
    this.front.dispose();
    this.side.dispose();
  }

  /** Card-space position of a point in the painting (fractions of the image, from its top-left). */
  artPoint(ix: number, iy: number): Pt {
    const [sx, sy, ox, oy] = this.face.map;
    const [x, y, w, h] = this.face.win;
    return [(x + ((ix - ox) / sx) * w) / 100 - 0.5, 0.5 * RATIO - (y + ((iy - oy) / sy) * h) / 100];
  }
}
