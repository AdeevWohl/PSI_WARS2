/** GPU-instanced sparks, scrap and dust. Stepped with a fixed time step, so every frame is repeatable. */
import * as THREE from 'three';
import type { Rng } from './fracture';

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const V = new THREE.Vector3();
const S = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const C = new THREE.Color();
const E = new THREE.Euler();

interface P { life: number; max: number; p: THREE.Vector3; v: THREE.Vector3; size: number; r: THREE.Vector3; w: THREE.Vector3; heat: number; grow: number; a: number; i: number }
const blank = (_: unknown, i: number): P => ({ i, life: 0, max: 1, p: new THREE.Vector3(), v: new THREE.Vector3(), size: 1, r: new THREE.Vector3(), w: new THREE.Vector3(), heat: 1, grow: 0, a: 1 });

abstract class Pool {
  protected list: P[];
  /** Living particles, packed to the front of the instance buffer. */
  protected *alive(): Generator<[P, number]> {
    let n = 0;
    for (const p of this.list) if (p.life > 0) yield [p, n++];
  }
  private next = 0;
  constructor(readonly n: number) {
    this.list = Array.from({ length: n }, blank);
  }
  take(): P {
    const p = this.list[this.next]!;
    this.next = (this.next + 1) % this.n;
    return p;
  }
  reset(): void {
    this.next = 0;
    for (const p of this.list) p.life = 0;
  }
}

/** Hot metal: thin streaks stretched along their motion, cooling from white to dull red. */
export class Sparks extends Pool {
  readonly mesh: THREE.InstancedMesh;
  constructor(n = 520) {
    super(n);
    this.mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 0.15, 1, 5, 1), new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }), n);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < n; i++) this.mesh.setColorAt(i, C.set(0));
  }
  burst(r: Rng, n: number, at: THREE.Vector3, dir: THREE.Vector3, speed: number, spread: number, size = 1): void {
    for (let i = 0; i < n; i++) {
      const p = this.take();
      p.max = p.life = 0.25 + r() ** 2 * 0.9;
      p.p.copy(at);
      const s = speed * (0.25 + r() ** 1.6);
      p.v.set(dir.x + (r() - 0.5) * spread, dir.y + (r() - 0.35) * spread, dir.z + (r() - 0.5) * spread).normalize().multiplyScalar(s);
      p.size = size * (0.008 + r() * 0.016);
    }
  }
  step(dt: number): void {
    for (const p of this.list) {
      if (p.life <= 0) continue;
      p.life -= dt;
      p.v.y -= 15 * dt;
      p.v.multiplyScalar(1 - 1.5 * dt);
      p.p.addScaledVector(p.v, dt);
      if (p.p.y < 0.02 && p.v.y < 0) {
        p.p.y = 0.02;
        p.v.y *= -0.42;
        p.v.x *= 0.7;
        p.v.z *= 0.7;
      }
    }
  }
  draw(): void {
    let n = 0;
    for (const [p, i] of this.alive()) {
      n = i + 1;
      const k = p.life / p.max;
      const v = p.v.length();
      Q.setFromUnitVectors(UP, V.copy(p.v).normalize());
      M.compose(p.p, Q, S.set(p.size, Math.max(p.size * 2, v * 0.032), p.size));
      this.mesh.setMatrixAt(i, M);
      this.mesh.setColorAt(i, C.setRGB(3.4 * k ** 0.5, 2.3 * k ** 1.5, 1.2 * k ** 3));
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
}

/** Chips of scrap and stone that bounce and come to rest on the table. */
export class Chips extends Pool {
  readonly mesh: THREE.InstancedMesh;
  constructor(n = 220) {
    super(n);
    this.mesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0).scale(1, 0.45, 0.7), new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.25, flatShading: true }), n);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    for (let i = 0; i < n; i++) this.mesh.setColorAt(i, C.set(0x555555));
  }
  burst(r: Rng, n: number, at: THREE.Vector3, box: [number, number], v: (dx: number, dz: number) => [number, number, number], size: number, palette: string[]): void {
    for (let i = 0; i < n; i++) {
      const p = this.take();
      this.mesh.setColorAt(p.i, C.set(palette[Math.floor(r() * palette.length)]!));
      p.max = p.life = 2.2 + r() * 1.6;
      const dx = (r() - 0.5) * box[0];
      const dz = (r() - 0.5) * box[1];
      p.p.set(at.x + dx, at.y, at.z + dz);
      p.v.set(...v(dx, dz));
      p.size = size * (0.02 + r() ** 3 * 0.1);
      p.r.set(r() * 6, r() * 6, r() * 6);
      p.w.set((r() - 0.5) * 26, (r() - 0.5) * 26, (r() - 0.5) * 26);
    }
  }
  step(dt: number): void {
    for (const p of this.list) {
      if (p.life <= 0) continue;
      p.life -= dt;
      p.v.y -= 15 * dt;
      p.p.addScaledVector(p.v, dt);
      p.r.addScaledVector(p.w, dt);
      if (p.p.y < p.size * 0.5 && p.v.y < 0) {
        p.p.y = p.size * 0.5;
        const rest = p.v.y > -0.9;
        p.v.set(p.v.x * (rest ? 0 : 0.6), rest ? 0 : p.v.y * -0.34, p.v.z * (rest ? 0 : 0.6));
        p.w.multiplyScalar(rest ? 0 : 0.5);
      }
    }
  }
  draw(): void {
    this.list.forEach((p, i) => {
      const s = p.life > 0 ? p.size * Math.min(1, p.life / 0.5) : 0;
      M.compose(p.p, Q.setFromEuler(E.set(p.r.x, p.r.y, p.r.z)), S.setScalar(s));
      this.mesh.setMatrixAt(i, M);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
}

/** Soft dust that billows, drags to a stop and thins out. */
export class Dust extends Pool {
  readonly mesh: THREE.InstancedMesh;
  private data: THREE.InstancedBufferAttribute;
  constructor(color: string, n = 170) {
    super(n);
    const g = new THREE.PlaneGeometry(1, 1);
    this.data = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    g.setAttribute('aData', this.data);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uColor: { value: new THREE.Color(color) } },
      vertexShader: /* glsl */ `attribute vec3 aData; varying vec2 vP; varying vec3 vD;
        void main() { vP = uv - .5; vD = aData; vec4 c = modelViewMatrix * instanceMatrix * vec4(0., 0., 0., 1.); float s = length(instanceMatrix[0].xyz);
        float a = aData.y; vec2 q = mat2(cos(a), sin(a), -sin(a), cos(a)) * position.xy; gl_Position = projectionMatrix * (c + vec4(q * s, 0., 0.)); }`,
      fragmentShader: /* glsl */ `uniform vec3 uColor; varying vec2 vP; varying vec3 vD;
        float h(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
        void main() { float d = length(vP) * 2.; vec2 q = vP * 3.4 + vD.z * 17.; float f = n(q) * .6 + n(q * 2.3) * .4;
        float a = smoothstep(1., .1, d + (f - .5) * .8) * vD.x; vec3 c = uColor * (.62 + .75 * f + .3 * vP.y); gl_FragColor = vec4(c, a);
        #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.InstancedMesh(g, mat, n);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }
  puff(r: Rng, n: number, f: (i: number) => { p: [number, number, number]; v: [number, number, number] }, size: number, life: number, alpha = 0.4): void {
    for (let i = 0; i < n; i++) {
      const p = this.take();
      const o = f(i);
      p.p.set(...o.p);
      p.v.set(...o.v);
      p.size = size * (0.6 + r() * 0.8);
      p.grow = 1.4 + r() * 1.6;
      p.max = p.life = life * (0.6 + r() * 0.7);
      p.r.set(r() * 6.28, (r() - 0.5) * 1.2, r());
      p.a = alpha * (0.5 + r() * 0.7);
    }
  }
  step(dt: number): void {
    for (const p of this.list) {
      if (p.life <= 0) continue;
      p.life -= dt;
      p.v.multiplyScalar(Math.exp(-3.6 * dt));
      p.v.y += 0.12 * dt;
      p.p.addScaledVector(p.v, dt);
      p.r.x += p.r.y * dt;
    }
  }
  draw(): void {
    let n = 0;
    for (const [p, i] of this.alive()) {
      n = i + 1;
      const k = 1 - p.life / p.max;
      M.makeScale(1, 1, 1).multiplyScalar(p.size * (1 + p.grow * (1 - (1 - k) ** 3)));
      M.setPosition(p.p);
      this.mesh.setMatrixAt(i, M);
      this.data.setXYZ(i, p.a * Math.min(1, k * 14) * (1 - k) ** 1.5, p.r.x, p.r.z);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.data.needsUpdate = true;
  }
}

/** Slow ash in the air: keeps the board alive when nothing is happening. */
export function ash(r: Rng, n = 260): { points: THREE.Points; time: THREE.IUniform; pull: THREE.IUniform } {
  const pos = new Float32Array(n * 3);
  const seed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    pos.set([(r() - 0.5) * 22, r() * 7, (r() - 0.5) * 14], i * 3);
    seed[i] = r();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const time = { value: 0 };
  const pull = { value: 0 };
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uT: time, uPull: pull },
    vertexShader: /* glsl */ `attribute float aSeed; uniform float uT, uPull; varying float vA;
      void main() { vec3 p = position; float t = uT * (.12 + aSeed * .2); p.y = mod(p.y - t, 7.); p.x += sin(uT * .3 + aSeed * 40.) * .5 + uT * .06; p.x = mod(p.x + 11., 22.) - 11.; p.z += cos(uT * .23 + aSeed * 70.) * .4;
      p = mix(p, vec3(0., 2.4, 3.2), uPull * .22 * smoothstep(9., 0., distance(p, vec3(0., 2.4, 3.2))));
      vec4 c = modelViewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * c; gl_PointSize = (18. + 46. * aSeed * aSeed) / -c.z; vA = (.10 + .5 * aSeed) * smoothstep(0., 1., p.y); }`,
    fragmentShader: `varying float vA; void main() { float d = length(gl_PointCoord - .5) * 2.; gl_FragColor = vec4(vec3(.86, .76, .64), smoothstep(1., .2, d) * vA * .6); }`,
  });
  const points = new THREE.Points(g, m);
  points.frustumCulled = false;
  return { points, time, pull };
}
