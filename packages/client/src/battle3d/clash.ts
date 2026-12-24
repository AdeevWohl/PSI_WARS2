/**
 * One battle's clash, start to finish, for any units and any result.
 *
 * Two clocks. `rt` is real time; `t` is action time, which nearly stops on contact (hit-stop), stops again
 * as a card breaks, then runs slow and recovers. Poses follow `t`; camera shake follows `rt`.
 * Everything steps at a fixed rate from seeded randomness, so `seek(s)` always gives the same picture.
 * It only shows a result the rules engine has already decided.
 */
import * as THREE from 'three';
import { Card3D, kindOf, plate, RATIO, type Kind, type Pt } from './card3d';
import { crackTexture, rng, shards, type Rng, type Shard } from './fracture';
import { ash, Chips, Dust, Sparks } from './particles';
import type { Stage } from './stage';

const SIZE = 2.55; // card width on the table
const ROW = 2.02; // distance of each row from the centre line
export const HIT = 1.5;
export const SNAP = HIT + 0.36; // real time of the break
const SNAP_T = HIT + 0.17155; // the same moment in action time
const LAND_T = HIT + 1.12;

/** Speed of action time at real time `rt`. Without a kill there is one short freeze and a quick recovery. */
export function rate(rt: number, kill: boolean): number {
  const d = rt - HIT;
  if (d < 0) return 1;
  if (d < 0.085) return 0.012;
  if (!kill) return d < 0.2 ? 0.45 : d < 0.5 ? 0.45 + ((d - 0.2) / 0.3) * 0.55 : 1;
  if (d < 0.36) return 0.62;
  if (d < 0.41) return 0.04;
  if (d < 0.86) return 0.3;
  if (d < 1.2) return 0.3 + ((d - 0.86) / 0.34) * 0.7;
  return 1;
}
/** Real time at which action time `t` is reached. */
export function realAt(t: number, kill: boolean): number {
  let a = 0;
  let r = 0;
  while (a < t && r < 20) {
    a += rate(r, kill) / 480;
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

/**
 * The attacker's path. `d` = direction of the blow along z (-1 away from the viewer, +1 toward).
 * `k` = how much it swings: beasts throw their weight round, machines come straight down, blades sweep the other way.
 */
function attackPath(d: 1 | -1, k: number): Key[] {
  const home = -d * ROW;
  if (d < 0) return [
    [0.3, rest(0, home), ease.io],
    [0.82, [0, 1.75, 2.75, 0.5, 0.05 * k, 0.02 * k, 1.08], ease.out],
    [1.24, [0.5 * k, 2.75, 3.55, 0.92, -0.24 * k, 0.2 * k, 1.1], ease.io],
    [1.33, [0.54 * k, 2.86, 3.68, 0.97, -0.26 * k, 0.22 * k, 1.1], ease.io],
    [HIT, [0.1 * k, 0.95, 0.35, -0.3, 0.1 * k, -0.13 * k, 1.1], ease.in],
    [HIT + 0.1, [0.02 * k, 0.74, 0.05, -0.36, 0.14 * k, -0.17 * k, 1.1], ease.out],
    [HIT + 0.17, [-0.1 * k, 0.95, 0.7, -0.16, 0.1 * k, -0.15 * k, 1.08], ease.io],
    [HIT + 0.42, [-0.35 * k, 1.9, 2.75, 0.5, 0.06 * k, -0.12 * k, 1.03], ease.out],
    [HIT + 0.86, [-0.06 * k, 1.8, 2.4, 0.4, -0.02 * k, -0.02 * k, 1.03], ease.io],
    [LAND_T, rest(0, home), ease.drop],
    [LAND_T + 0.09, [0, LIFT + 0.13, home, REST + 0.05, 0.012, 0, 1], ease.out],
    [LAND_T + 0.22, rest(0, home), ease.drop],
  ];
  // Coming at the viewer: it rises instead of rearing back, so its face stays in sight, then dives nose-down
  return [
    [0.3, rest(0, home), ease.io],
    [0.82, [0, 1.15, -1.72, 0.22, 0.05 * k, -0.02 * k, 1.05], ease.out],
    [1.24, [-0.45 * k, 2.1, -1.62, 0.12, 0.2 * k, -0.2 * k, 1.07], ease.io],
    [1.33, [-0.5 * k, 2.22, -1.68, 0.1, 0.22 * k, -0.22 * k, 1.07], ease.io],
    [HIT, [-0.1 * k, 1.05, -0.35, 0.46, -0.1 * k, 0.13 * k, 1.08], ease.in],
    [HIT + 0.1, [-0.02 * k, 0.86, -0.05, 0.52, -0.14 * k, 0.17 * k, 1.08], ease.out],
    [HIT + 0.17, [0.1 * k, 1.05, -0.7, 0.4, -0.1 * k, 0.15 * k, 1.06], ease.io],
    [HIT + 0.42, [0.3 * k, 1.3, -1.8, 0.2, -0.06 * k, 0.1 * k, 1.02], ease.out],
    [HIT + 0.86, [0.05 * k, 1.2, -1.95, 0.15, 0.02 * k, 0.02 * k, 1.02], ease.io],
    [LAND_T, rest(0, home), ease.drop],
    [LAND_T + 0.09, [0, LIFT + 0.13, home, REST + 0.03, 0.012, 0, 1], ease.out],
    [LAND_T + 0.22, rest(0, home), ease.drop],
  ];
}

const sweep = (x0: number, y0: number, x1: number, y1: number, bow: number): Pt[] =>
  Array.from({ length: 15 }, (_, i): Pt => {
    const k = i / 14;
    return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k + Math.sin(k * Math.PI) * bow];
  });
/** How each kind of unit leaves its mark: claws rake, machines crush, blades cross. */
const MARK: Record<Kind, { swing: number; cuts: Pt[][]; dent?: Pt }> = {
  Creature: { swing: 1, cuts: [-0.2, 0, 0.2].map((o, n) => sweep(0.44 + o * 0.42, 0.5 + o * 0.72, -0.36 + o * 0.42, -0.5 - n * 0.04 + o * 0.72, 0.09)) },
  Robot: { swing: 0.2, cuts: [], dent: [0.02, 0.1] },
  Cyborg: { swing: -0.9, cuts: [sweep(-0.44, 0.52, 0.36, -0.34, 0.1), sweep(0.4, 0.42, -0.38, -0.46, 0.05)] },
};
/** What flies off when a unit is struck or broken. */
const DEBRIS: Record<Kind, string[]> = {
  Robot: ['#7c3b2a', '#8f4a33', '#5d5a55', '#b8a184', '#6d6f68', '#4a3a33'],
  Creature: ['#6b4a3a', '#8a6a50', '#c9b89a', '#54302c', '#7d7468', '#3b2b26'],
  Cyborg: ['#8a4a78', '#5b5a66', '#b89ab0', '#3d3a48', '#6f6a78', '#a88f84'],
};
const STONE = ['#3a3f49', '#5b5a58', '#8b7760'];

export interface Fighter {
  card: Card3D;
  dies: boolean;
  /** Physical lost by a unit that lives. */
  hurt?: number;
}
export interface Cast { attackers: Fighter[]; defenders: Fighter[]; friends: Card3D[]; foes: Card3D[] }
export interface ClashOpts {
  /** -1: the attacker is the near row (your attack). +1: it comes at you from the far row. */
  dir?: 1 | -1;
  totals?: { att: number | null; def: number | null };
  /** The defender is a Lab, going from one HP to another. */
  lab?: { from: number; to: number; amount: number };
  seed?: number;
  shake?: number;
  /** Debris multiplier, 0-1. */
  amount?: number;
  /** Matches cut away sooner than the demo, which watches the wreck go cold and the row close up. */
  linger?: boolean;
}

interface Piece { mesh: THREE.Mesh; s: Shard; v: THREE.Vector3; w: THREE.Vector3; r: number; of: Fighter; heart: Pt; blow: number }
/** Extra height so that hanging Equipment clears the table. */
const CLEAR = 0.2;
/** Room between the rows for Equipment hanging from the far one. */
const APART = 0.42;
interface Side { group: THREE.Group; units: Fighter[]; kind: Kind; dies: boolean; z: number }

/** Particles and ground marks, created once and reused by every clash on a stage. */
export class Effects {
  readonly sparks = new Sparks();
  readonly chips = new Chips(260);
  readonly dust = new Dust('#b79f84');
  readonly smoke = new Dust('#4b4a50', 110);
  readonly ash = ash(rng(99));
  readonly scar: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly bead: THREE.Mesh<THREE.SphereGeometry, THREE.MeshPhysicalMaterial>;
  readonly pools = [this.sparks, this.chips, this.dust, this.smoke];

  constructor(stage: Stage) {
    // The seed core of a Scrap Hulk: a knot of Quickmetal that forgets what it was
    this.bead = new THREE.Mesh(new THREE.SphereGeometry(0.17, 40, 28), new THREE.MeshPhysicalMaterial({ color: '#ff5fc0', metalness: 1, roughness: 0.16, clearcoat: 1, emissive: '#ff1f9e' }));
    this.bead.castShadow = true;
    this.scar = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 6.4), new THREE.MeshBasicMaterial({ map: scarTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    this.scar.rotation.x = -Math.PI / 2;
    stage.scene.add(this.sparks.mesh, this.chips.mesh, this.dust.mesh, this.smoke.mesh, this.ash.points, this.scar, this.bead);
  }
}

export class Clash {
  rt = 0;
  t = 0;
  mouse = new THREE.Vector2();
  hover: Card3D | null = null;
  /** Someone is destroyed, so the clash has a break in it. */
  readonly kill: boolean;
  /** Real time of the attacker's landing (null if it doesn't come back). */
  readonly land: number | null;
  /** Real length. */
  readonly end: number;
  private r: Rng = rng(1);
  private att: Side;
  private def: Side;
  private path: Key[];
  private pieces: Piece[] = [];
  /** Equipment of the fighters; it breaks with its unit. */
  private gear = new Map<Fighter, Fighter>();
  private marks: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  private bead: Fighter | null;
  private beadV = new THREE.Vector3();
  private beadHome = new THREE.Vector3();
  private tilt = new Map<THREE.Object3D, THREE.Vector2>();
  private fired = new Set<string>();
  private labels: { el: HTMLElement; on: () => THREE.Object3D; from: number; to: number; real?: boolean; dx: number }[] = [];
  private dir: 1 | -1;
  private shake: number;
  private amount: number;
  /** Wreck fades, core shrinks, row closes (action time after the break). */
  private late: { fade: [number, number]; core: [number, number]; close: [number, number] };

  constructor(readonly stage: Stage, private fx: Effects, readonly cast: Cast, opts: ClashOpts = {}) {
    this.dir = opts.dir ?? -1;
    this.shake = opts.shake ?? 1;
    this.amount = opts.amount ?? 1;
    this.r = rng(opts.seed ?? 2026);
    this.seed = opts.seed ?? 2026;
    this.late = opts.linger ? { fade: [1.45, 2.3], core: [2.7, 3.25], close: [2.35, 2.95] } : { fade: [1.0, 1.75], core: [1.2, 1.75], close: [9, 10] };
    this.att = this.side(cast.attackers, -this.dir * ROW);
    this.def = this.side(cast.defenders, this.dir * ROW);
    this.kill = this.att.dies || this.def.dies;
    this.path = attackPath(this.dir, MARK[this.att.kind].swing);
    const lastT = this.kill ? SNAP_T + (opts.linger ? 3.5 : 1.85) : LAND_T + 0.4;
    this.end = realAt(lastT, this.kill);
    this.land = this.att.dies ? null : realAt(LAND_T, this.kill);
    for (const c of [...cast.friends, ...cast.foes]) stage.scene.add(c.group);
    // The struck side carries the attacker's mark; an attacker that dies carries the defender's
    const fr = rng(this.seed ^ 41);
    for (const [s, by] of [[this.def, this.att], [this.att, this.def]] as const) {
      const m = MARK[by.kind];
      s.units.forEach((f, i) => {
        if (!f.dies && !f.hurt && s === this.att) return;
        this.wound(f, m, fr, s === this.def ? this.dir : (-this.dir as 1 | -1));
        const gear = this.gear.get(f);
        if (gear?.dies) this.wound(gear, { cuts: [] }, fr, s === this.def ? this.dir : (-this.dir as 1 | -1));
        if (i || (s === this.att && !s.dies)) return;
        for (const c of m.cuts) {
          const x = ribbon(c);
          this.marks.push(x);
          f.card.group.add(x);
        }
      });
    }
    this.bead = [...cast.defenders, ...cast.attackers].find((f) => f.dies && f.card.def.id === 'BU_SH') ?? null;
    const label = (cls: string, text: string, on: () => THREE.Object3D, from: number, to: number, real?: boolean, dx = 0) => {
      const el = document.createElement('div');
      el.className = `clash-num ${cls}`;
      el.textContent = text;
      stage.host.append(el);
      this.labels.push({ el, on, from, to, real, dx });
    };
    if (opts.totals?.att != null && opts.totals.def != null) {
      label('', String(opts.totals.att), () => this.att.group, 0.62, HIT - 0.1);
      label('', String(opts.totals.def), () => this.def.group, 0.76, HIT);
    }
    this.lab = !!opts.lab;
    if (opts.lab) {
      const hatch = () => this.def.group;
      label('', String(opts.lab.from), hatch, 0.4, HIT - 0.02);
      if (opts.lab.to > 0) label('', String(opts.lab.to), hatch, HIT + 0.1, 99);
      label('hurt', `−${opts.lab.amount}`, hatch, HIT + 0.05, HIT + 1.5, true, 1.55);
    } else for (const f of [...cast.attackers, ...cast.defenders]) if (f.hurt && !f.dies) label('hurt', `−${f.hurt}`, () => f.card.group, HIT + 0.12, HIT + 1.35, true);
    this.reset();
  }
  private seed: number;
  private lab = false;

  private side(units: Fighter[], z: number): Side {
    const group = new THREE.Group();
    // A Stack fights as one: its partner rides just behind the lead card
    units.forEach((f, i) => {
      if (f.card.gear) this.gear.set(f, { card: f.card.gear, dies: f.dies });
      if (units.length > 1) {
        f.card.group.position.set(i ? 0.23 : -0.17, i ? 0.09 : -0.02, i ? -0.03 : f.card.gear ? 0.075 : 0.035);
        f.card.group.rotation.z = i ? -0.05 : 0.02;
      }
      group.add(f.card.group);
    });
    this.stage.scene.add(group);
    return { group, units, kind: kindOf(units[0]!.card.def), dies: units.some((u) => u.dies), z };
  }

  /** Cracks and gouges for one card, and the plates it will break into. */
  private wound(f: Fighter, m: { cuts: Pt[][]; dent?: Pt }, fr: Rng, blow: number): void {
    const heart = f.card.heart;
    const list = f.dies ? shards(heart, fr) : [];
    (f.card.u.uCrack!.value as THREE.Texture).dispose();
    f.card.u.uCrack!.value = crackTexture(list, heart, m.cuts, fr, m.dent);
    for (const s of list) {
      const mesh = new THREE.Mesh(plate(s.poly, s.c), [f.card.front, f.card.side]);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.visible = false;
      this.stage.scene.add(mesh);
      this.pieces.push({ mesh, s, v: new THREE.Vector3(), w: new THREE.Vector3(), of: f, heart, blow, r: Math.max(...s.poly.map((p) => Math.hypot(p[0] - s.c[0], p[1] - s.c[1]))) });
    }
  }

  dispose(): void {
    for (const p of this.pieces) {
      p.mesh.removeFromParent();
      p.mesh.geometry.dispose();
    }
    for (const m of this.marks) {
      m.removeFromParent();
      m.geometry.dispose();
      m.material.dispose();
    }
    for (const l of this.labels) l.el.remove();
    for (const p of this.fx.pools) p.reset();
    this.fx.bead.visible = this.fx.scar.visible = false;
    for (const s of [this.att, this.def]) {
      for (const u of s.units) u.card.dispose();
      s.group.removeFromParent();
    }
    for (const c of [...this.cast.friends, ...this.cast.foes]) c.dispose();
  }

  reset(): void {
    this.rt = this.t = 0;
    this.r = rng(this.seed);
    this.fired.clear();
    for (const p of this.fx.pools) p.reset();
    for (const p of this.pieces) p.mesh.visible = false;
    for (const s of [this.att, this.def]) for (const u of s.units) u.card.group.visible = true;
    for (const g of this.gear.values()) g.card.group.visible = true;
    this.fx.scar.position.set(0, 0.006, this.def.dies || !this.att.dies ? this.def.z : 0);
    this.fx.bead.visible = false;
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
  private n(count: number): number {
    return Math.round(count * this.amount);
  }

  step(dt: number): void {
    this.rt += dt;
    const h = dt * rate(this.rt, this.kill);
    this.t += h;
    const { t, r, fx, dir } = this;
    const home = this.att.z;
    const foe = this.def.z;
    this.pose();
    const at = (p: Pt) => this.def.units[0]!.card.group.localToWorld(V.set(p[0], p[1], 0.06)).clone();
    const mark = MARK[this.att.kind];
    // Grit slides toward the attacker as it coils
    if (t > 0.86 && t < 1.3 && r() < h * 60 * this.amount)
      fx.dust.puff(r, 1, () => { const a = r() * 6.28; return { p: [Math.cos(a) * 2.6, 0.12, home - dir * 1.08 + Math.sin(a) * 1.5], v: [-Math.cos(a) * 2.4, 0.5, -Math.sin(a) * 1.6] }; }, 0.5, 0.6, 0.2);
    this.once('go', t > HIT - 0.15, () => fx.dust.puff(r, this.n(16), () => ({ p: [(r() - 0.5) * 2, 0.1, home - dir * (1 + r())], v: [(r() - 0.5) * 3, 0.8 + r(), -dir * (3 + r() * 5)] }), 0.8, 1, 0.34));
    // Contact
    this.once('hit', t >= HIT, () => {
      const metal = [this.att.kind, this.def.kind].filter((k) => k !== 'Creature').length; // flesh on flesh throws no sparks
      if (mark.dent) for (let i = 0; i < 12; i++) {
        // Thrown outward from the rim of the dent
        const a = (i / 12) * 6.283;
        fx.sparks.burst(r, this.n(3 + metal * 4), at([mark.dent[0] + Math.cos(a) * 0.17, mark.dent[1] + Math.sin(a) * 0.17]), V.set(Math.cos(a), 0.7, -Math.sin(a)).clone(), 12, 0.9);
      }
      else if (metal) for (const c of mark.cuts) for (const i of [3, 6, 9, 12]) fx.sparks.burst(r, this.n(10 + metal * 2), at(c[i]!), V.set(-0.7 * Math.sign(mark.swing), 0.75, -dir * 0.35).clone(), 13, 1.5);
      fx.chips.burst(r, this.n(46), at([0, 0]), [1.8, 2.4], (x, z) => [x * 3 - 2 * mark.swing + (r() - 0.5) * 4, 3 + r() * 5, z * 2 + (r() - 0.5) * 4], 0.8, DEBRIS[this.def.kind]);
      fx.dust.puff(r, this.n(44), (i) => { const a = (i / 44) * 6.283; const s = 7 + r() * 5; return { p: [Math.cos(a) * 1.1, 0.12, foe + Math.sin(a) * 1.6], v: [Math.cos(a) * s, 0.3 + r() * 1.2, Math.sin(a) * s] }; }, 0.85, 1.3, 0.42);
    });
    // The plates let go
    this.once('snap', this.kill && t >= SNAP_T, () => {
      for (const s of [this.att, this.def]) for (const f of s.units) if (f.dies) {
        const gear = this.gear.get(f);
        if (gear) this.breakApart(gear, s, true);
        this.breakApart(f, s);
      }
    });
    this.once('land', !this.att.dies && t >= LAND_T, () => {
      fx.dust.puff(r, this.n(34), (i) => { const a = (i / 34) * 6.283; const s = 3 + r() * 2.6; return { p: [Math.cos(a) * 1.25, 0.1, home + Math.sin(a) * 1.7], v: [Math.cos(a) * s, 0.25 + r() * 0.5, Math.sin(a) * s] }; }, 0.6, 1.1, 0.34);
      fx.chips.burst(r, this.n(40), V.set(0, 0.05, home).clone(), [2.8, 3.8], (x, z) => [x * 1.3, 1 + r() * 2.2, z * 1.1], 0.55, STONE);
    });
    for (const p of fx.pools) p.step(h);
    this.stepPieces(h);
    this.stepBead(h);
    if (this.rt > this.end) this.settleTilt(dt);
  }

  private breakApart(f: Fighter, s: Side, bare = false): void {
    const { r, fx } = this;
    const g = f.card.group;
    const kind = kindOf(f.card.def);
    g.updateWorldMatrix(true, false);
    const q = g.getWorldQuaternion(new THREE.Quaternion());
    const scale = g.getWorldScale(new THREE.Vector3());
    g.visible = false;
    let heart: Pt = [0, 0];
    // A beaten attacker is thrown back the way it came, across the gap it leaped
    const back = s === this.att ? 2.3 : 1;
    for (const p of this.pieces) {
      if (p.of !== f) continue;
      heart = p.heart;
      p.mesh.visible = true;
      p.mesh.position.copy(g.localToWorld(V.set(p.s.c[0], p.s.c[1], 0)));
      p.mesh.quaternion.copy(q);
      p.mesh.scale.copy(scale);
      const dx = p.s.c[0] - heart[0];
      const dy = p.s.c[1] - heart[1];
      const d = Math.hypot(dx, dy) + 0.08;
      const k = 1.05 / (d + 0.24);
      p.v.set((dx / d) * k * 1.7 - 0.25 + (r() - 0.5) * 1.1, 2.6 + k * 2.5 * (0.5 + r()), -(dy / d) * k * 2.0 + p.blow * back + (r() - 0.5) * 1.6);
      p.w.set((r() - 0.5) * 13, (r() - 0.5) * 8, (r() - 0.5) * 13).multiplyScalar(0.5 + k * 0.35);
    }
    if (bare) return;
    const blow = s === this.att ? -this.dir : this.dir;
    const c = g.localToWorld(V.set(heart[0], heart[1], 0.05)).clone();
    if (f === this.bead) {
      this.beadHome.copy(c);
      this.beadV.set(0.85, 5.3, -blow * 1.65);
    }
    fx.chips.burst(r, this.n(110), c, [2.1, 3], (x, z) => [x * 3.4 - 0.8 + (r() - 0.5) * 3, 2.5 + r() * 6, z * 2.4 + blow * 0.6 + (r() - 0.5) * 3], 1.25, DEBRIS[kind]);
    if (kind !== 'Creature') fx.sparks.burst(r, this.n(kind === 'Robot' ? 60 : 36), c, V.set(0, 0.7, 0).clone(), 9, 2.4, 0.9);
    fx.smoke.puff(r, this.n(26), () => ({ p: [c.x + (r() - 0.5) * 1.8, 0.35, c.z + (r() - 0.5) * 2.4], v: [(r() - 0.5) * 4, 1 + r() * 1.8, (r() - 0.5) * 4] }), 1.2, 2, 0.42);
    fx.dust.puff(r, this.n(30), (i) => { const a = (i / 30) * 6.283; const v = 4 + r() * 4; return { p: [Math.cos(a), 0.15, c.z + Math.sin(a) * 1.4], v: [Math.cos(a) * v, 0.6 + r(), Math.sin(a) * v] }; }, 1, 1.7, 0.36);
  }

  private flat = new THREE.Quaternion();
  private stepPieces(h: number): void {
    if (!this.fired.has('snap')) return;
    const room = this.lab ? 4.6 : this.cast.attackers.length + this.cast.defenders.length > 2 ? 2.1 : 1.62;
    for (const p of this.pieces) {
      const m = p.mesh;
      p.v.y -= 15 * h;
      m.position.addScaledVector(p.v, h);
      const lane = room - p.r * SIZE;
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
    const bead = this.fx.bead;
    const on = !!this.bead && this.fired.has('snap');
    bead.visible = on && this.t < SNAP_T + this.late.core[1];
    if (!on) return;
    this.once('core', true, () => bead.position.copy(this.beadHome));
    const b = bead.position;
    this.beadV.y -= 13 * h;
    b.addScaledVector(this.beadV, h);
    if (b.y < 0.17) {
      b.y = 0.17;
      this.beadV.y = this.beadV.y < -0.8 ? this.beadV.y * -0.42 : 0;
      this.beadV.x *= Math.exp(-1.6 * h);
      this.beadV.z *= Math.exp(-1.6 * h);
    }
    bead.rotation.x += this.beadV.z * h * 5;
    bead.rotation.z -= this.beadV.x * h * 5;
  }

  /** Every pose is a pure function of the two clocks. */
  private pose(): void {
    const { t, rt, att, def, dir, fx } = this;
    const hung = (units: Fighter[]) => (units.some((f) => f.card.gear) ? CLEAR : units.length > 1 ? 0.1 : 0);
    const farGear = (att.z < 0 ? [...att.units.map((f) => f.card), ...this.cast.friends] : [...def.units.map((f) => f.card), ...this.cast.foes]).some((c) => c.gear);
    const apart = (s: Side) => (farGear && s.z < 0 ? APART : 0);
    const idle = (n: number) => Math.sin(rt * 1.1 + n * 1.9) * 0.012;
    const k = Math.max(0, t - HIT);
    const broken = t >= SNAP_T;
    // Attacker
    const p = track(this.path, t);
    const strain = smooth(span(t, 0.95, 1.3)) * (t < HIT ? 1 : 0);
    p[0] += Math.sin(rt * 71) * 0.014 * strain;
    p[5] += Math.sin(rt * 83 + 1) * 0.008 * strain;
    const grind = span(t, HIT, HIT + 0.02) * (att.dies ? 1 : 1 - span(t, HIT + 0.1, HIT + 0.2));
    p[0] += Math.sin(rt * 97) * (att.dies ? 0.035 : 0.02) * grind;
    if (att.dies && k > 0) {
      // Met and overpowered: it is held there, forced up and back, until it gives way
      const q = track(this.path, HIT + Math.min(k, 0.1));
      for (let i = 1; i < 6; i++) p[i] = q[i]!;
      p[1] += k * 1.6;
      p[2] -= dir * (0.25 * (1 - Math.exp(-26 * k)) + k * 1.6);
      p[3] += 0.18 * (1 - Math.exp(-26 * k));
    }
    if (t < 0.3 || t > LAND_T + 0.3) p[1] += idle(0);
    p[1] += hung(att.units);
    p[2] -= apart(att) * (1 - smooth(span(t, 0.3, 0.82)) + smooth(span(t, HIT + 0.86, LAND_T)));
    place(att.group, p);
    // Defender: braces, then is driven back to breaking point, or holds its ground
    const br = smooth(span(t, 0.45, 1.1));
    const far = def.z < 0;
    const q = rest(0, def.z);
    q[1] += (0.34 - LIFT) * br;
    q[2] += dir * 0.16 * br;
    q[3] += (far ? 0.09 : 0.03) * br;
    q[6] += 0.02 * br;
    if (k > 0) {
      const push = 1 - Math.exp(-26 * k);
      const tip = far ? 1 : -0.55;
      if (def.dies) {
        q[1] += -0.12 * push + k * 0.9;
        q[2] += dir * (0.5 * push + k * 0.5);
        q[3] += 0.24 * push * tip;
        q[4] += -0.1 * push;
        q[5] += 0.09 * push;
        const j = 0.012 + span(k, 0.05, 0.17) * 0.035;
        q[0] += Math.sin(rt * 113) * j;
        q[2] += Math.sin(rt * 131 + 2) * j;
        q[4] += Math.sin(rt * 101) * j * 0.8;
      } else {
        // Absorbs the blow; when the attacker is doomed, answers it with a shove of its own
        const give = push * Math.exp(-5 * k);
        const answer = att.dies ? smooth(span(k, 0.03, 0.16)) * (1 - smooth(span(k, 0.3, 0.9))) : 0;
        q[1] += answer * 0.55 - 0.1 * give;
        q[2] += dir * 0.42 * give - dir * answer * 0.75;
        q[3] += (0.2 * give - 0.12 * answer) * tip;
        q[4] += Math.sin(k * 24) * 0.06 * Math.exp(-6 * k);
        q[5] += Math.sin(k * 19) * 0.05 * Math.exp(-6 * k);
        const calm = smooth(span(k, 0.5, 1));
        q[1] += (LIFT - 0.34) * calm;
        q[2] -= dir * 0.16 * calm;
      }
    }
    q[1] += hung(def.units);
    q[2] -= apart(def) * (1 - br + (def.dies ? 0 : smooth(span(k, 0.5, 1))));
    place(def.group, q);
    // Damage on the cards themselves
    const flash = Math.max(0, 0.3 - (rt - HIT) * 9) * (rt >= HIT ? 1 : 0);
    const glow: Record<Kind, number> = { Robot: 0.7, Creature: 0.45, Cyborg: 0.75 };
    for (const s of [att, def])
      for (const f of s.units.flatMap((x) => [x, this.gear.get(x) ?? []].flat())) {
        const u = f.card.u;
        const g = f === this.bead ? 1 : glow[kindOf(f.card.def)];
        u.uGouge!.value = k <= 0 || f.card.def.equip ? 0 : f.dies || f.hurt ? 1 : 0.55 * (1 - 0.6 * smooth(span(k, 0.4, 1.4)));
        u.uCrackT!.value = f.dies && k > 0 ? span(k, 0.004, 0.155) * 1.1 : -1;
        u.uCore!.value = !f.dies || k <= 0 ? 0 : g * (broken ? 0.9 * (1 - span(t, SNAP_T, SNAP_T + 0.4)) : 0.2 + span(k, 0, 0.17) * 1.5);
        u.uDead!.value = f.dies ? 0.85 * smooth(span(t, SNAP_T + 0.35, SNAP_T + this.late.fade[0])) : 0;
        u.uFlash!.value = s === def || f.dies ? flash : 0;
        u.uDissolve!.value = f.dies && t >= SNAP_T + this.late.fade[0] ? span(t, SNAP_T + this.late.fade[0], SNAP_T + this.late.fade[1]) * 1.05 : -1;
      }
    if (t > SNAP_T + this.late.fade[1] + 0.02) for (const x of this.pieces) x.mesh.visible = false;
    // The core goes from living magenta to dull scrap
    if (this.bead) {
      const forget = smooth(span(t, SNAP_T + 0.6, SNAP_T + Math.min(1.7, this.late.core[0] + 0.2)));
      const alive = 1 - forget;
      const m = fx.bead.material;
      m.emissiveIntensity = 0.2 * alive * (0.85 + 0.15 * Math.sin(rt * 23) * forget * 4);
      m.color.set('#ff5fc0').lerp(new THREE.Color('#5a4438'), forget);
      m.roughness = 0.16 + 0.6 * forget;
      const sq = Math.sin(t * 21) * 0.07 * alive;
      fx.bead.scale.set(1 + sq, 1 - sq, 1 + sq * 0.5).multiplyScalar(1 - span(t, SNAP_T + this.late.core[0], SNAP_T + this.late.core[1]));
      const out = this.fired.has('snap');
      this.stage.core.position.copy(out ? fx.bead.position : def.group.position).setY(out ? fx.bead.position.y + 0.8 : 1.2);
      this.stage.core.intensity = out ? 0.7 * alive : k > 0 ? 0.1 + span(k, 0, 0.17) * 0.75 : 0;
    } else this.stage.core.intensity = 0;
    // Neighbours: flinch away from the blow, then the row closes the gap
    const close = def.dies ? smooth(span(t, SNAP_T + this.late.close[0], SNAP_T + this.late.close[1])) : 0;
    const hop = (dly: number, amp: number, from: number): [number, number] => {
      const s = t - from - dly;
      return s < 0 ? [0, 0] : [Math.abs(Math.sin(s * 11)) * Math.exp(-5.5 * s) * amp, Math.sin(s * 14) * Math.exp(-5 * s) * amp];
    };
    const none: [number, number] = [0, 0];
    const row = (list: Card3D[], s: Side, wide: boolean, n0: number) =>
      list.forEach((c, i) => {
        const sgn = i % 2 === 0 ? -1 : 1;
        const struck = s === def;
        const near = struck ? 1 : 0.55;
        const x = sgn * (3.05 + (wide ? 0.5 : 0) - (struck ? close * 1.5 : 0));
        const h1 = hop(0.035 / near, 0.34 * near * (this.kill ? 1 : 0.6), HIT);
        const h2 = this.kill ? hop(0.05, 0.4 * near, SNAP_T) : none;
        const h3 = att.dies ? none : hop(0.03, struck ? 0.05 : 0.13, LAND_T);
        const away = (h1[0] + h2[0]) * 0.8;
        const o = rest(x + sgn * away, s.z - apart(s));
        o[1] += (c.gear ? CLEAR : 0) + h1[0] + h2[0] + h3[0] + idle(n0 + i) + Math.sin(close * Math.PI) * (struck ? 0.35 : 0);
        o[4] += sgn * (h1[1] + h2[1]) * 0.55;
        o[3] += (h1[1] + h2[1]) * 0.3 * dir * (struck ? 1 : -1);
        place(c.group, o);
      });
    row(this.cast.friends, att, att.units.length > 1, 1);
    row(this.cast.foes, def, def.units.length > 1, 4);
    for (const [g, v] of this.tilt) {
      g.rotateX(-v.y * 0.3);
      g.rotateY(v.x * 0.34);
    }
    // Claw and blade streaks
    this.marks.forEach((m, i) => {
      const s = m.material.uniforms;
      s.uHead!.value = span(rt, HIT - 0.035 + (i % 3) * 0.012, HIT + 0.06 + (i % 3) * 0.012) * 1.1;
      s.uFade!.value = rt < HIT - 0.04 ? 0 : 1 - span(rt, HIT + 0.06, HIT + 0.17);
      m.visible = s.uFade!.value > 0;
    });
    fx.scar.visible = rt >= HIT;
    fx.scar.material.opacity = span(rt, HIT, HIT + 0.05) * (this.kill ? 1 : 0.55) * (1 - 0.35 * span(t, 4.5, 6.2));
    this.camera();
  }

  private camera(): void {
    const { t, rt, stage, dir, kill } = this;
    const { camera: cam, lens } = stage;
    const coil = smooth(span(t, 0.45, 1.3)) * (1 - span(t, HIT - 0.14, HIT));
    const strike = span(t, HIT - 0.12, HIT);
    const hold = strike * (1 - (kill ? smooth(span(t, SNAP_T + 0.5, SNAP_T + 1.7)) : smooth(span(t, HIT + 0.25, HIT + 1.1)))) * (kill ? 1 : 0.7);
    const near = dir > 0; // the blow falls in the near row
    cam.position.set(coil * 0.35, 14.6 - coil * (near ? 0.2 : 0.7) - hold * 2.1, 9.1 + coil * (near ? 0 : 0.5) + hold * (near ? 0.55 : -1.75));
    const look = V.set(0, 0, 0.22 + coil * (near ? -0.45 : 0.5) + hold * (near ? 0.95 : -1.5)).clone();
    // Kick along the blow, then shake that dies away
    const s = this.shake;
    const kick = (from: number, amp: number, f: number) => (rt < from ? 0 : Math.exp(-(rt - from) * f) * amp);
    const snap = kill ? 1 : 0;
    const punch = kick(HIT, 0.5, 9) + kick(SNAP, 0.36, 8) * snap;
    cam.position.y -= punch * 0.7 * s;
    cam.position.z += punch * (near ? 0.35 : -0.8) * s;
    const q = (kick(HIT + 0.02, 0.2, 5.5) + kick(SNAP, 0.17, 5) * snap + (this.land === null ? 0 : kick(this.land, 0.07, 9))) * s;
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
    const focus = this.def.z - dir * 0.2;
    const c = V.set(0, 0.4, focus).project(cam);
    (u.uC!.value as THREE.Vector2).set(c.x * 0.5 + 0.5, c.y * 0.5 + 0.5);
    const ring = kill && rt >= SNAP ? rt - SNAP : rt >= HIT ? rt - HIT : -1;
    u.uRing!.value = 0.05 + (1 - Math.exp(-Math.max(0, ring) * 5)) * 1.05;
    u.uRingAmp!.value = ring < 0 ? 0 : 0.032 * Math.exp(-ring * 6) * s;
    u.uBlur!.value = (strike > 0 && t < HIT ? strike * 0.05 : 0) * Math.min(1, s * 2) + kick(HIT, 0.045, 22) * s + kick(SNAP, 0.022, 18) * s * snap;
    u.uSplit!.value = (kick(HIT, 0.013, 12) + kick(SNAP, 0.009, 9) * snap) * s;
    u.uFlash!.value = kick(HIT, 0.2, 48) * (0.4 + 0.6 * s) + kick(SNAP, 0.06, 40) * snap;
    u.uFocus!.value = coil * 0.45 + hold * 0.5;
    u.uT!.value = rt;
    this.fx.ash.time.value = t;
    this.fx.ash.pull.value = near ? 0 : coil;
    stage.spot.position.set(0, 1.5, this.def.z - dir * 0.9);
    stage.spot.intensity = kick(HIT, 5, 13) + kick(SNAP, 3, 9) * snap;
  }

  /** Cards lean toward the pointer once the fight is over (or before it starts). */
  settleTilt(dt: number): void {
    const bodies: [Card3D, THREE.Object3D][] = [[this.cast.attackers[0]!.card, this.att.group], ...[...this.cast.friends, ...this.cast.foes].map((c): [Card3D, THREE.Object3D] => [c, c.group])];
    for (const [c, g] of bodies) {
      const v = this.tilt.get(g) ?? new THREE.Vector2();
      const on = c === this.hover ? this.mouse : null;
      v.lerp(on ? on.clone() : new THREE.Vector2(), 1 - Math.exp(-dt * 8));
      this.tilt.set(g, v);
    }
  }

  draw(): void {
    for (const p of this.fx.pools) p.draw();
    this.att.group.updateMatrixWorld();
    this.def.group.updateMatrixWorld();
    for (const l of this.labels) {
      const t = l.real ? this.rt : this.t;
      const k = ease.back(span(t, l.from, l.from + 0.2));
      const gone = span(t, l.to, l.to + (l.real ? 0.3 : 0.12));
      V.set(0, 0, 0.05).applyMatrix4(l.on().matrixWorld);
      V.y += 0.5;
      V.x += l.dx;
      V.project(this.stage.camera);
      l.el.style.opacity = String(t < l.from ? 0 : 1 - gone);
      l.el.style.transform = `translate(-50%,-50%) translate(${((V.x + 1) / 2) * this.stage.host.clientWidth}px,${((1 - V.y) / 2) * this.stage.host.clientHeight}px) scale(${k * (1 + gone * 0.7)})`;
    }
    this.stage.render();
  }
}

/** A streak of light along a cut, drawn only while the blow travels. */
function ribbon(c: Pt[]): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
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

/** Cracked paving under the blow. */
function scarTexture(): THREE.CanvasTexture {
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
