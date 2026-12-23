/**
 * One attack, start to finish: Apex Aberration tears open Scrap Hulk.
 *
 * Two clocks. `rt` is real time; `t` is action time, which nearly stops on contact (hit-stop), stops again
 * as the card breaks, then runs slow and recovers. Poses follow `t`; camera shake follows `rt`.
 * Everything steps at a fixed rate from seeded randomness, so `seek(ms)` always gives the same picture.
 */
import * as THREE from 'three';
import { Card3D, plate, RATIO, type Pt } from './card3d';
import { crackTexture, rng, shards, type Rng, type Shard } from './fracture';
import { ash, Chips, Dust, Sparks } from './particles';
import type { Stage } from './stage';

const SIZE = 2.55; // card width on the table
const HOME = 2.02;
const FOE = -2.02;
export const HIT = 1.5;
const SNAP = HIT + 0.36; // real time of the break
const SNAP_T = HIT + 0.17155; // the same moment in action time
export const LAND_T = HIT + 1.12;
export const END = 6.6;

export function rate(rt: number): number {
  const d = rt - HIT;
  if (d < 0) return 1;
  if (d < 0.085) return 0.012;
  if (d < 0.36) return 0.62;
  if (d < 0.41) return 0.04;
  if (d < 0.86) return 0.3;
  if (d < 1.2) return 0.3 + ((d - 0.86) / 0.34) * 0.7;
  return 1;
}
/** Real time at which action time `t` is reached. */
export function realAt(t: number): number {
  let a = 0;
  let r = 0;
  while (a < t && r < 20) {
    a += rate(r) / 480;
    r += 1 / 480;
  }
  return r;
}

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const span = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const smooth = (x: number) => x * x * (3 - 2 * x);
const ease = {
  io: smooth,
  out: (x: number) => 1 - (1 - x) ** 3,
  in: (x: number) => x ** 3.4,
  drop: (x: number) => x ** 2.4,
  back: (x: number) => 1 + 2.1 * (x - 1) ** 3 + 1.1 * (x - 1) ** 2,
};
/** x, y, z, pitch (0 = flat on the table), lean, twist, scale */
type Pose = [number, number, number, number, number, number, number];
type Key = [number, Pose, (x: number) => number];
function track(keys: Key[], t: number): Pose {
  let i = 0;
  while (i < keys.length - 1 && t >= keys[i + 1]![0]) i++;
  const a = keys[i]!;
  const b = keys[i + 1];
  if (!b || t <= a[0]) return [...a[1]];
  const k = b[2](span(t, a[0], b[0]));
  return a[1].map((v, n) => v + (b[1][n]! - v) * k) as Pose;
}

const E = new THREE.Euler();
const V = new THREE.Vector3();
const REST = 0.1;
const LIFT = Math.sin(REST) * SIZE * RATIO * 0.5 + 0.05;
const rest = (x: number, z: number): Pose => [x, LIFT, z, REST, 0, 0, 1];
function place(c: THREE.Object3D, p: Pose): void {
  c.position.set(p[0], p[1], p[2]);
  c.quaternion.setFromEuler(E.set(-Math.PI / 2 + p[3], p[4], p[5], 'XYZ'));
  c.scale.setScalar(SIZE * p[6]);
}

const ATTACK: Key[] = [
  [0.3, rest(0, HOME), ease.io],
  [0.82, [0, 1.75, 2.75, 0.5, 0.05, 0.02, 1.08], ease.out],
  [1.24, [0.5, 2.75, 3.55, 0.92, -0.24, 0.2, 1.1], ease.io],
  [1.33, [0.54, 2.86, 3.68, 0.97, -0.26, 0.22, 1.1], ease.io],
  [HIT, [0.1, 0.95, 0.35, -0.3, 0.1, -0.13, 1.1], ease.in],
  [HIT + 0.1, [0.02, 0.74, 0.05, -0.36, 0.14, -0.17, 1.1], ease.out],
  [HIT + 0.17, [-0.1, 0.95, 0.7, -0.16, 0.1, -0.15, 1.08], ease.io],
  [HIT + 0.42, [-0.35, 1.9, 2.75, 0.5, 0.06, -0.12, 1.03], ease.out],
  [HIT + 0.86, [-0.06, 1.8, 2.4, 0.4, -0.02, -0.02, 1.03], ease.io],
  [LAND_T, rest(0, HOME), ease.drop],
  [LAND_T + 0.09, [0, LIFT + 0.13, HOME, REST + 0.05, 0.012, 0, 1], ease.out],
  [LAND_T + 0.22, rest(0, HOME), ease.drop],
];
const DEFEND: Key[] = [
  [0.45, rest(0, FOE), ease.io],
  [1.1, [0, 0.34, FOE - 0.16, 0.19, 0, 0, 1.02], ease.io],
];
const CLAWS: Pt[][] = [-0.2, 0, 0.2].map((o, n) =>
  Array.from({ length: 15 }, (_, i): Pt => {
    const k = i / 14;
    return [0.44 - k * 0.8 + o * 0.42, 0.5 - k * (1.0 + n * 0.04) + o * 0.72 + Math.sin(k * Math.PI) * 0.09];
  }),
);

interface Piece { mesh: THREE.Mesh; s: Shard; v: THREE.Vector3; w: THREE.Vector3; r: number }
export interface Cast { attacker: Card3D; defender: Card3D; friends: Card3D[]; foes: Card3D[] }

export class Attack {
  rt = 0;
  t = 0;
  mouse = new THREE.Vector2();
  hover: Card3D | null = null;
  shake = 1;
  private r: Rng = rng(1);
  private sparks = new Sparks();
  private chips = new Chips(['#7c3b2a', '#8f4a33', '#5d5a55', '#b8a184', '#6d6f68', '#4a3a33']);
  private grit = new Chips(['#3a3f49', '#5b5a58', '#8b7760'], 90);
  private dust = new Dust('#b79f84');
  private smoke = new Dust('#4b4a50', 90);
  private ash = ash(rng(99));
  private pieces: Piece[] = [];
  private bead: THREE.Mesh<THREE.SphereGeometry, THREE.MeshPhysicalMaterial>;
  private beadV = new THREE.Vector3();
  private beadHome = new THREE.Vector3();
  private slashes: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  private scar: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private tilt = new Map<Card3D, THREE.Vector2>();
  private fired = new Set<string>();
  private corePt: Pt;
  private labels: { a: HTMLElement; d: HTMLElement };

  constructor(readonly stage: Stage, readonly cast: Cast, labels: { a: HTMLElement; d: HTMLElement }) {
    this.labels = labels;
    const { scene } = stage;
    scene.add(this.sparks.mesh, this.chips.mesh, this.grit.mesh, this.dust.mesh, this.smoke.mesh, this.ash.points);
    for (const c of [cast.attacker, cast.defender, ...cast.friends, ...cast.foes]) scene.add(c.group);
    // Fracture the defender around its core
    const d = cast.defender;
    this.corePt = d.artPoint(0.505, 0.36);
    const fr = rng(41);
    const list = shards(this.corePt, fr);
    d.u.uCrack!.value = crackTexture(list, this.corePt, CLAWS, fr);
    for (const s of list) {
      const mesh = new THREE.Mesh(plate(s.poly, s.c), [d.front, d.side]);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.visible = false;
      scene.add(mesh);
      this.pieces.push({ mesh, s, v: new THREE.Vector3(), w: new THREE.Vector3(), r: Math.max(...s.poly.map((p) => Math.hypot(p[0] - s.c[0], p[1] - s.c[1]))) });
    }
    // The seed core: a knot of Quickmetal that forgets what it was
    this.bead = new THREE.Mesh(new THREE.SphereGeometry(0.17, 40, 28), new THREE.MeshPhysicalMaterial({ color: '#ff5fc0', metalness: 1, roughness: 0.16, clearcoat: 1, emissive: '#ff1f9e' }));
    this.bead.castShadow = true;
    scene.add(this.bead);
    for (const c of CLAWS) {
      const m = this.ribbon(c);
      this.slashes.push(m);
      d.group.add(m);
    }
    this.scar = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 6.4), new THREE.MeshBasicMaterial({ map: this.scarTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    this.scar.rotation.x = -Math.PI / 2;
    this.scar.position.set(0, 0.006, FOE);
    scene.add(this.scar);
    this.reset();
  }

  private ribbon(c: Pt[]): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    c.forEach((p, i) => {
      const q = c[Math.min(c.length - 1, i + 1)]!;
      const o = c[Math.max(0, i - 1)]!;
      const l = Math.hypot(q[0] - o[0], q[1] - o[1]);
      const n: Pt = [-(q[1] - o[1]) / l, (q[0] - o[0]) / l];
      for (const s of [-1, 1]) {
        pos.push(p[0] + n[0] * s * 0.034, p[1] + n[1] * s * 0.034, 0.09);
        uv.push(i / (c.length - 1), s * 0.5 + 0.5);
      }
      if (i) idx.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uHead: { value: 0 }, uFade: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `uniform float uHead, uFade; varying vec2 vUv; void main() { float w = pow(sin(clamp(vUv.x, 0., 1.) * 3.14159), .6); float y = abs(vUv.y - .5) * 2. / max(w, .02);
        float k = smoothstep(uHead, uHead - .05, vUv.x) * smoothstep(uHead - 1.1, uHead - .1, vUv.x) * uFade; float core = smoothstep(.42, 0., y), halo = smoothstep(1., .1, y);
        gl_FragColor = vec4((vec3(2.6, 2.2, 1.8) * core + vec3(.55, .2, .07) * halo) * k, 1.); }`,
    }));
  }

  private scarTexture(): THREE.CanvasTexture {
    const r = rng(12);
    const cv = document.createElement('canvas');
    cv.width = cv.height = 1024;
    const g = cv.getContext('2d')!;
    const dark = g.createRadialGradient(512, 512, 40, 512, 512, 400);
    dark.addColorStop(0, 'rgba(6,5,6,.62)');
    dark.addColorStop(1, 'rgba(6,5,6,0)');
    g.fillStyle = dark;
    g.fillRect(0, 0, 1024, 1024);
    const crack = (x: number, y: number, a: number, len: number, w: number) => {
      while (len > 0 && w > 0.4) {
        const s = 14 + r() * 22;
        const nx = x + Math.cos(a) * s;
        const ny = y + Math.sin(a) * s;
        for (const [o, c, lw] of [[1.6, 'rgba(190,170,150,.22)', w], [0, 'rgba(3,3,5,.95)', w]] as const) {
          g.strokeStyle = c;
          g.lineWidth = lw;
          g.beginPath();
          g.moveTo(x + o, y + o);
          g.lineTo(nx + o, ny + o);
          g.stroke();
        }
        if (r() < 0.16) crack(nx, ny, a + (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.5), len * 0.5, w * 0.6);
        x = nx;
        y = ny;
        a += (r() - 0.5) * 0.42;
        len -= s;
        w *= 0.93;
      }
    };
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * 6.283 + r() * 0.35;
      crack(512 + Math.cos(a) * 60, 512 + Math.sin(a) * 60, a, 150 + r() * 270, 5 + r() * 4);
    }
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  reset(): void {
    this.rt = this.t = 0;
    this.r = rng(2026);
    this.fired.clear();
    for (const p of [this.sparks, this.chips, this.grit, this.dust, this.smoke]) p.reset();
    for (const p of this.pieces) p.mesh.visible = false;
    this.cast.defender.group.visible = true;
    this.bead.visible = false;
    this.pose();
  }

  seek(seconds: number): void {
    this.reset();
    while (this.rt < seconds) this.step(1 / 120);
    this.draw();
  }

  private once(k: string, when: boolean, f: () => void): void {
    if (when && !this.fired.has(k)) {
      this.fired.add(k);
      f();
    }
  }

  step(dt: number): void {
    this.rt += dt;
    const h = dt * rate(this.rt);
    this.t += h;
    const { t, r } = this;
    this.pose();
    const at = (p: Pt) => this.cast.defender.group.localToWorld(V.set(p[0], p[1], 0.06)).clone();
    // Grit slides toward the attacker as it coils
    if (t > 0.86 && t < 1.3 && r() < h * 60)
      this.dust.puff(r, 1, () => { const a = r() * 6.28; return { p: [Math.cos(a) * 2.6, 0.12, 3.1 + Math.sin(a) * 1.5], v: [-Math.cos(a) * 2.4, 0.5, -Math.sin(a) * 1.6] }; }, 0.5, 0.6, 0.2);
    this.once('go', t > HIT - 0.15, () => this.dust.puff(r, 16, () => ({ p: [(r() - 0.5) * 2, 0.1, 3 + r()], v: [(r() - 0.5) * 3, 0.8 + r(), 3 + r() * 5] }), 0.8, 1, 0.34));
    // Contact: three claws rake metal
    this.once('hit', t >= HIT, () => {
      CLAWS.forEach((c) => [3, 6, 9, 12].forEach((i) => this.sparks.burst(r, 12, at(c[i]!), V.set(-0.7, 0.75, 0.35).clone(), 13, 1.5)));
      this.chips.burst(r, 46, at([0, 0]), [1.8, 2.4], (x, z) => [x * 3 - 2 + (r() - 0.5) * 4, 3 + r() * 5, z * 2 + (r() - 0.5) * 4], 0.8);
      this.dust.puff(r, 44, (i) => { const a = (i / 44) * 6.283; const s = 7 + r() * 5; return { p: [Math.cos(a) * 1.1, 0.12, FOE + Math.sin(a) * 1.6], v: [Math.cos(a) * s, 0.3 + r() * 1.2, Math.sin(a) * s] }; }, 0.85, 1.3, 0.42);
    });
    // The plates let go
    this.once('snap', t >= SNAP_T, () => this.breakApart());
    this.once('land', t >= LAND_T, () => {
      this.dust.puff(r, 34, (i) => { const a = (i / 34) * 6.283; const s = 3 + r() * 2.6; return { p: [Math.cos(a) * 1.25, 0.1, HOME + Math.sin(a) * 1.7], v: [Math.cos(a) * s, 0.25 + r() * 0.5, Math.sin(a) * s] }; }, 0.6, 1.1, 0.34);
      this.grit.burst(r, 40, V.set(0, 0.05, HOME).clone(), [2.8, 3.8], (x, z) => [x * 1.3, 1 + r() * 2.2, z * 1.1], 0.55);
    });
    for (const p of [this.sparks, this.chips, this.grit, this.dust, this.smoke]) p.step(h);
    this.stepPieces(h);
    this.stepBead(h);
    if (t > END) this.settleTilt(dt);
  }

  private breakApart(): void {
    const { r } = this;
    const g = this.cast.defender.group;
    g.updateMatrixWorld();
    g.visible = false;
    for (const p of this.pieces) {
      p.mesh.visible = true;
      p.mesh.position.copy(g.localToWorld(V.set(p.s.c[0], p.s.c[1], 0)));
      p.mesh.quaternion.copy(g.quaternion);
      p.mesh.scale.copy(g.scale);
      const dx = p.s.c[0] - this.corePt[0];
      const dy = p.s.c[1] - this.corePt[1];
      const d = Math.hypot(dx, dy) + 0.08;
      const f = 1.05 / (d + 0.24);
      p.v.set((dx / d) * f * 1.7 - 0.25 + (r() - 0.5) * 1.1, 2.6 + f * 2.5 * (0.5 + r()), -(dy / d) * f * 2.0 - 1.0 + (r() - 0.5) * 1.6);
      p.w.set((r() - 0.5) * 13, (r() - 0.5) * 8, (r() - 0.5) * 13).multiplyScalar(0.5 + f * 0.35);
    }
    const c = g.localToWorld(V.set(this.corePt[0], this.corePt[1], 0.05)).clone();
    this.beadHome.copy(c);
    this.beadV.set(0.85, 5.3, 1.65);
    this.chips.burst(r, 120, c, [2.1, 3], (x, z) => [x * 3.4 - 0.8 + (r() - 0.5) * 3, 2.5 + r() * 6, z * 2.4 - 0.6 + (r() - 0.5) * 3], 1.25);
    this.sparks.burst(r, 60, c, V.set(0, 0.7, 0).clone(), 9, 2.4, 0.9);
    this.smoke.puff(r, 26, () => ({ p: [c.x + (r() - 0.5) * 1.8, 0.35, c.z + (r() - 0.5) * 2.4], v: [(r() - 0.5) * 4, 1 + r() * 1.8, (r() - 0.5) * 4] }), 1.2, 2, 0.42);
    this.dust.puff(r, 30, (i) => { const a = (i / 30) * 6.283; const s = 4 + r() * 4; return { p: [Math.cos(a), 0.15, FOE + Math.sin(a) * 1.4], v: [Math.cos(a) * s, 0.6 + r(), Math.sin(a) * s] }; }, 1, 1.7, 0.36);
  }

  private flat = new THREE.Quaternion();
  private stepPieces(h: number): void {
    if (!this.fired.has('snap')) return;
    for (const p of this.pieces) {
      const m = p.mesh;
      p.v.y -= 15 * h;
      m.position.addScaledVector(p.v, h);
      const lane = 1.62 - p.r * SIZE;
      if (m.position.y < 1.1 && Math.abs(m.position.x) > lane) {
        m.position.x += (Math.sign(m.position.x) * lane - m.position.x) * (1 - Math.exp(-14 * h));
        p.v.x *= 0.9;
      }
      const wl = p.w.length();
      if (wl > 1e-3) m.quaternion.premultiply(this.flat.setFromAxisAngle(V.copy(p.w).divideScalar(wl), wl * h));
      const up = V.set(0, 0, 1).applyQuaternion(m.quaternion).y;
      const floor = 0.05 + p.r * SIZE * Math.sqrt(Math.max(0, 1 - up * up)) * 0.8;
      if (m.position.y < floor) {
        m.position.y = floor;
        if (p.v.y < 0) p.v.y *= -0.24;
        const grip = Math.exp(-7 * h);
        p.v.x *= grip;
        p.v.z *= grip;
        p.w.multiplyScalar(Math.exp(-9 * h));
        // Topple flat, onto whichever face is nearer
        V.set(0, 0, 1).applyQuaternion(m.quaternion);
        const goal = new THREE.Quaternion().setFromUnitVectors(V.clone(), new THREE.Vector3(0, V.y >= 0 ? 1 : -1, 0)).multiply(m.quaternion);
        m.quaternion.slerp(goal, 1 - Math.exp(-11 * h));
      }
    }
  }

  private stepBead(h: number): void {
    const on = this.fired.has('snap');
    this.bead.visible = on && this.t < SNAP_T + 3.3;
    if (!on) return;
    if (this.bead.userData.run !== this.r) {
      this.bead.userData.run = this.r;
      this.bead.position.copy(this.beadHome);
    }
    const b = this.bead.position;
    this.beadV.y -= 13 * h;
    b.addScaledVector(this.beadV, h);
    if (b.y < 0.17) {
      b.y = 0.17;
      this.beadV.y = this.beadV.y < -0.8 ? this.beadV.y * -0.42 : 0;
      this.beadV.x *= Math.exp(-1.6 * h);
      this.beadV.z *= Math.exp(-1.6 * h);
    }
    this.bead.rotation.x += this.beadV.z * h * 5;
    this.bead.rotation.z -= this.beadV.x * h * 5;
  }

  /** Every pose is a pure function of the two clocks. */
  private pose(): void {
    const { t, rt, cast } = this;
    const { attacker: a, defender: d } = cast;
    const idle = (n: number) => Math.sin(rt * 1.1 + n * 1.9) * 0.012;
    // Attacker
    const p = track(ATTACK, t);
    const strain = smooth(span(t, 0.95, 1.3)) * (t < HIT ? 1 : 0);
    p[0] += Math.sin(rt * 71) * 0.014 * strain;
    p[5] += Math.sin(rt * 83 + 1) * 0.008 * strain;
    const grind = span(t, HIT, HIT + 0.02) * (1 - span(t, HIT + 0.1, HIT + 0.2));
    p[0] += Math.sin(rt * 97) * 0.02 * grind;
    if (t < 0.3 || t > LAND_T + 0.3) p[1] += idle(0);
    place(a.group, p);
    // Defender: braces, is driven back, strains, then breaks
    const q = track(DEFEND, t);
    const k = Math.max(0, t - HIT);
    if (k > 0) {
      const push = 1 - Math.exp(-26 * k);
      q[1] = 0.34 - 0.12 * push + k * 0.9;
      q[2] -= 0.5 * push + k * 0.5;
      q[3] += 0.24 * push;
      q[4] += -0.1 * push;
      q[5] += 0.09 * push;
      const j = 0.012 + span(k, 0.05, 0.17) * 0.035;
      q[0] += Math.sin(rt * 113) * j;
      q[2] += Math.sin(rt * 131 + 2) * j;
      q[4] += Math.sin(rt * 101) * j * 0.8;
    }
    place(d.group, q);
    d.u.uGouge!.value = k > 0 ? 1 : 0;
    d.u.uCrackT!.value = k > 0 ? span(k, 0.004, 0.155) * 1.1 : -1;
    const core = k > 0 ? 0.2 + span(k, 0, 0.17) * 1.5 : 0;
    const forget = smooth(span(t, SNAP_T + 0.6, SNAP_T + 1.7));
    d.u.uCore!.value = t < SNAP_T ? core : 0.9 * (1 - span(t, SNAP_T, SNAP_T + 0.4));
    d.u.uDead!.value = 0.85 * smooth(span(t, SNAP_T + 0.35, SNAP_T + 1.35));
    d.u.uFlash!.value = Math.max(0, 0.3 - (rt - HIT) * 9) * (rt >= HIT ? 1 : 0);
    d.u.uDissolve!.value = t < SNAP_T + 1.45 ? -1 : span(t, SNAP_T + 1.45, SNAP_T + 2.3) * 1.05;
    for (const x of this.pieces) if (t > SNAP_T + 2.32) x.mesh.visible = false;
    // The core goes from living magenta to dull scrap
    const alive = 1 - forget;
    this.bead.material.emissiveIntensity = 0.2 * alive * (0.85 + 0.15 * Math.sin(rt * 23) * forget * 4);
    this.bead.material.color.set('#ff5fc0').lerp(new THREE.Color('#5a4438'), forget);
    this.bead.material.roughness = 0.16 + 0.6 * forget;
    const sq = Math.sin(t * 21) * 0.07 * alive;
    this.bead.scale.set(1 + sq, 1 - sq, 1 + sq * 0.5).multiplyScalar(1 - span(t, SNAP_T + 2.7, SNAP_T + 3.25));
    this.stage.core.position.copy(this.fired.has('snap') ? this.bead.position : d.group.position).setY(this.fired.has('snap') ? this.bead.position.y + 0.8 : 1.2);
    this.stage.core.intensity = this.fired.has('snap') ? 0.7 * alive : core * 0.5;
    // Neighbours: flinch away from the blow, then the row closes the gap
    const close = smooth(span(t, SNAP_T + 2.35, SNAP_T + 2.95));
    const hop = (dly: number, amp: number, from: number): [number, number] => {
      const s = t - from - dly;
      return s < 0 ? [0, 0] : [Math.abs(Math.sin(s * 11)) * Math.exp(-5.5 * s) * amp, Math.sin(s * 14) * Math.exp(-5 * s) * amp];
    };
    const row = (list: Card3D[], z: number, n0: number) =>
      list.forEach((c, i) => {
        const sgn = i === 0 ? -1 : 1;
        const near = z === FOE ? 1 : 0.55;
        const x = sgn * (3.05 - (z === FOE ? close * 1.5 : 0));
        const h1 = hop(0.035 / near, 0.34 * near, HIT);
        const h2 = hop(0.05, 0.4 * near, SNAP_T);
        const h3 = hop(0.03, z === HOME ? 0.13 : 0.05, LAND_T);
        const away = (h1[0] + h2[0]) * 0.8;
        const o = rest(x + sgn * away, z);
        o[1] += h1[0] + h2[0] + h3[0] + idle(n0 + i) + Math.sin(close * Math.PI) * (z === FOE ? 0.35 : 0);
        o[4] += sgn * (h1[1] + h2[1]) * 0.55;
        o[3] += (h1[1] + h2[1]) * (z === FOE ? -0.3 : 0.3);
        place(c.group, o);
      });
    row(cast.friends, HOME, 1);
    row(cast.foes, FOE, 4);
    for (const [c, v] of this.tilt) {
      c.group.rotateX(-v.y * 0.3);
      c.group.rotateY(v.x * 0.34);
    }
    // Claw streaks
    this.slashes.forEach((m, i) => {
      const s = m.material.uniforms;
      s.uHead!.value = span(rt, HIT - 0.035 + i * 0.012, HIT + 0.06 + i * 0.012) * 1.1;
      s.uFade!.value = rt < HIT - 0.04 ? 0 : 1 - span(rt, HIT + 0.06, HIT + 0.17);
      m.visible = s.uFade!.value > 0;
    });
    this.scar.material.opacity = span(rt, HIT, HIT + 0.05) * (1 - 0.35 * span(t, 4.5, 6.2));
    this.camera();
  }

  private camera(): void {
    const { t, rt, stage } = this;
    const { camera: cam, lens } = stage;
    const coil = smooth(span(t, 0.45, 1.3)) * (1 - span(t, HIT - 0.14, HIT));
    const strike = span(t, HIT - 0.12, HIT);
    const hold = strike * (1 - smooth(span(t, SNAP_T + 0.5, SNAP_T + 1.7)));
    cam.position.set(coil * 0.35, 14.6 - coil * 0.7 - hold * 2.1, 9.1 + coil * 0.5 - hold * 1.75);
    const look = V.set(0, 0, 0.22 + coil * 0.5 - hold * 1.5).clone();
    // Kick along the blow, then shake that dies away
    const s = this.shake;
    const kick = (from: number, amp: number, f: number) => (rt < from ? 0 : Math.exp(-(rt - from) * f) * amp);
    const punch = kick(HIT, 0.5, 9) + kick(SNAP, 0.36, 8);
    cam.position.y -= punch * 0.7 * s;
    cam.position.z -= punch * 0.8 * s;
    const land = realLand;
    const q = (kick(HIT + 0.02, 0.2, 5.5) + kick(SNAP, 0.17, 5) + kick(land, 0.07, 9)) * s;
    look.x += Math.sin(rt * 61) * q + Math.sin(rt * 37 + 1) * q * 0.6;
    look.z += Math.sin(rt * 53 + 2) * q;
    cam.position.x += this.mouse.x * 0.55;
    cam.position.z += this.mouse.y * 0.3;
    cam.fov = 30.5 - coil * 1.4 - hold * 1.2;
    cam.up.set(Math.sin(rt * 47) * q * 0.22, 1, 0);
    cam.lookAt(look);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const u = lens.uniforms;
    const c = V.set(0, 0.4, FOE + 0.2).project(cam);
    (u.uC!.value as THREE.Vector2).set(c.x * 0.5 + 0.5, c.y * 0.5 + 0.5);
    const ring = rt >= SNAP ? rt - SNAP : rt >= HIT ? rt - HIT : -1;
    u.uRing!.value = 0.05 + (1 - Math.exp(-Math.max(0, ring) * 5)) * 1.05;
    u.uRingAmp!.value = ring < 0 ? 0 : 0.032 * Math.exp(-ring * 6) * s;
    u.uBlur!.value = (strike > 0 && t < HIT ? strike * 0.05 : 0) + kick(HIT, 0.045, 22) * s + kick(SNAP, 0.022, 18) * s;
    u.uSplit!.value = (kick(HIT, 0.013, 12) + kick(SNAP, 0.009, 9)) * s;
    u.uFlash!.value = kick(HIT, 0.2, 48) * (0.4 + 0.6 * s) + kick(SNAP, 0.06, 40);
    u.uFocus!.value = coil * 0.45 + hold * 0.5;
    u.uT!.value = rt;
    this.ash.time.value = t;
    this.ash.pull.value = coil;
    stage.spot.position.set(0, 1.5, FOE + 0.9);
    stage.spot.intensity = kick(HIT, 5, 13) + kick(SNAP, 3, 9);
  }

  /** Cards lean toward the pointer once the fight is over (or before it starts). */
  settleTilt(dt: number): void {
    for (const c of [this.cast.attacker, ...this.cast.friends, ...this.cast.foes]) {
      const v = this.tilt.get(c) ?? new THREE.Vector2();
      const g = c === this.hover ? this.mouse : null;
      v.lerp(g ? V.set(g.x, g.y, 0) as unknown as THREE.Vector2 : new THREE.Vector2(), 1 - Math.exp(-dt * 8));
      this.tilt.set(c, v);
    }
  }

  draw(): void {
    for (const p of [this.sparks, this.chips, this.grit, this.dust, this.smoke]) p.draw();
    const { t } = this;
    const show = (el: HTMLElement, c: THREE.Object3D, from: number, to: number) => {
      const k = ease.back(span(t, from, from + 0.2));
      const gone = span(t, to, to + 0.12);
      V.set(0, 0, 0.05).applyMatrix4(c.matrixWorld);
      V.y += 0.5;
      V.project(this.stage.camera);
      el.style.opacity = String(t < from ? 0 : 1 - gone);
      el.style.transform = `translate(-50%,-50%) translate(${((V.x + 1) / 2) * this.stage.host.clientWidth}px,${((1 - V.y) / 2) * this.stage.host.clientHeight}px) scale(${k * (1 + gone * 0.7)})`;
    };
    this.cast.attacker.group.updateMatrixWorld();
    this.cast.defender.group.updateMatrixWorld();
    show(this.labels.a, this.cast.attacker.group, 0.62, HIT - 0.1);
    show(this.labels.d, this.cast.defender.group, 0.76, HIT);
    this.stage.render();
  }
}
const realLand = realAt(LAND_T);
