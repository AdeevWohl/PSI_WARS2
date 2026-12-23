/** The table, light, camera and lens effects shared by every 3D battle scene. */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const LENS = {
  uniforms: {
    tDiffuse: { value: null }, uC: { value: new THREE.Vector2(0.5, 0.5) }, uAspect: { value: 1.78 }, uRing: { value: 0 }, uRingAmp: { value: 0 },
    uBlur: { value: 0 }, uSplit: { value: 0 }, uFlash: { value: 0 }, uFocus: { value: 0 }, uT: { value: 0 }, uPx: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
  },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: /* glsl */ `uniform sampler2D tDiffuse; uniform vec2 uC, uPx; uniform float uAspect, uRing, uRingAmp, uBlur, uSplit, uFlash, uFocus, uT; varying vec2 vUv;
    float h(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float lu(vec3 c) { return dot(c, vec3(.299, .587, .114)); }
    // Edge smoothing (FXAA): far cheaper than multisampling on built-in graphics
    vec3 smoothed(vec2 u) {
      vec3 m = texture2D(tDiffuse, u).rgb; float M = lu(m);
      float a = lu(texture2D(tDiffuse, u + vec2(-1., -1.) * uPx).rgb), b = lu(texture2D(tDiffuse, u + vec2(1., -1.) * uPx).rgb);
      float c = lu(texture2D(tDiffuse, u + vec2(-1., 1.) * uPx).rgb), e = lu(texture2D(tDiffuse, u + vec2(1., 1.) * uPx).rgb);
      float lo = min(M, min(min(a, b), min(c, e))), hi = max(M, max(max(a, b), max(c, e)));
      if (hi - lo < max(.04, hi * .1)) return m;
      vec2 g = vec2(-((a + b) - (c + e)), (a + c) - (b + e)); float q = max((a + b + c + e) * .03125, .0078);
      g = clamp(g / (min(abs(g.x), abs(g.y)) + q), -8., 8.) * uPx;
      vec3 p = .5 * (texture2D(tDiffuse, u - g / 6.).rgb + texture2D(tDiffuse, u + g / 6.).rgb);
      vec3 w = p * .5 + .25 * (texture2D(tDiffuse, u - g * .5).rgb + texture2D(tDiffuse, u + g * .5).rgb);
      float l = lu(w); return l < lo || l > hi ? p : w;
    }
    void main() {
      vec2 d = vUv - uC; vec2 da = d * vec2(uAspect, 1.); float r = length(da) + 1e-4;
      vec2 uv = vUv - (d / r) * uRingAmp * exp(-pow((r - uRing) / .055, 2.));
      vec3 c;
      if (uBlur + uSplit > .0005) {
        c = vec3(0.); float j = h(vUv * 911. + uT);
        for (int i = 0; i < 7; i++) { float k = (float(i) + j) / 7.; vec2 o = d * uBlur * k; vec2 s = d * uSplit;
          c += vec3(texture2D(tDiffuse, uv - o - s).r, texture2D(tDiffuse, uv - o).g, texture2D(tDiffuse, uv - o + s).b); }
        c /= 7.;
      } else c = smoothed(uv);
      float v = length((vUv - vec2(.5, .48)) * vec2(1.05, 1.));
      c *= mix(1., smoothstep(.98, .28, v), .72);
      c *= mix(1., mix(1., smoothstep(.62, .12, r), .55), uFocus);
      c = mix(c, vec3(1., .97, .92), uFlash);
      c += (h(vUv * vec2(1920., 1080.) + fract(uT) * 91.) - .5) * .028;
      gl_FragColor = vec4(c, 1.);
    }`,
};

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(33, 16 / 9, 0.1, 90);
  readonly key: THREE.DirectionalLight;
  readonly spot = new THREE.PointLight('#ffd9a8', 0, 16, 1.6);
  readonly core = new THREE.PointLight('#ff2fae', 0, 9, 1.8);
  readonly lens: ShaderPass;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private ratio = Math.min(devicePixelRatio, 2);

  constructor(readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    Object.assign(this.renderer.domElement.style, { display: 'block', width: '100%', height: '100%' });
    host.appendChild(this.renderer.domElement);
    this.scene.background = new THREE.Color('#07080c');
    this.scene.fog = new THREE.Fog('#0b0c12', 19, 34);
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.24;
    // Low amber sun from the upper left, cold sky fill
    this.key = new THREE.DirectionalLight('#ffdcb4', 3.1);
    this.key.position.set(-8.5, 8.5, 1.2);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    Object.assign(this.key.shadow.camera, { left: -7, right: 7, top: 6, bottom: -6, near: 1, far: 32 });
    this.key.shadow.bias = -0.0006;
    this.key.shadow.normalBias = 0.02;
    this.key.shadow.radius = 2.4;
    const rim = new THREE.DirectionalLight('#7fa4ff', 0.9);
    rim.position.set(8, 6, -7);
    const fill = new THREE.DirectionalLight('#ffe9d2', 0.45);
    fill.position.set(1, 9, 12);
    this.scene.add(this.key, rim, fill, new THREE.HemisphereLight('#8ea4d8', '#3a2c22', 0.5), this.spot, this.core);
    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType }));
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.3, 0.45, 1.0);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.lens = new ShaderPass(LENS);
    this.composer.addPass(this.lens);
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  async board(): Promise<void> {
    const l = new THREE.TextureLoader();
    const [map, normalMap, roughnessMap] = await Promise.all(['color', 'normal', 'rough'].map((n) => l.loadAsync(`battle/board-${n}.webp`)));
    map!.colorSpace = THREE.SRGBColorSpace;
    for (const t of [map!, normalMap!, roughnessMap!]) t.anisotropy = 8;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(22, 22), new THREE.MeshStandardMaterial({ map: map!, normalMap: normalMap!, roughnessMap: roughnessMap!, normalScale: new THREE.Vector2(1.1, 1.1), metalness: 0.05, envMapIntensity: 0.5 }));
    m.rotation.x = -Math.PI / 2;
    m.receiveShadow = true;
    this.scene.add(m);
  }

  resize(): void {
    // On-screen size: the game scales its whole 1920x1080 stage to fit the window
    const box = this.host.getBoundingClientRect();
    const w = Math.round(box.width) || 1280;
    const h = Math.round(box.height) || 720;
    this.camera.aspect = w / h;
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.ratio);
    this.composer.setSize(w, h);
    this.bloom.setSize((w * this.ratio) / 4, (h * this.ratio) / 4);
    this.lens.uniforms.uAspect!.value = w / h;
    (this.lens.uniforms.uPx!.value as THREE.Vector2).set(1 / (w * this.ratio), 1 / (h * this.ratio));
  }

  get sharpness(): number {
    return this.ratio;
  }
  set sharpness(r: number) {
    this.ratio = Math.min(Math.max(1, devicePixelRatio), Math.max(0.85, r));
    this.resize();
  }

  /** Time `draw` at falling resolutions and keep the first that leaves headroom at 60 fps (never below full size: card text must stay sharp). */
  calibrate(draw: () => void): number {
    const gl = this.renderer.getContext();
    const px = new Uint8Array(4);
    // Queue frames back to back, then wait: processor and graphics chip overlap, as they do in play
    const batch = (n: number) => { for (let i = 0; i < n; i++) draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
    let ms = 0;
    for (const r of [2, 1.5, 1.25, 1.1, 1]) {
      if (r > Math.max(1, devicePixelRatio)) continue;
      this.ratio = r;
      this.resize();
      batch(2);
      const t = performance.now();
      batch(8);
      ms = (performance.now() - t) / 8;
      if (ms < 15.2) break;
    }
    return ms;
  }

  /** Lower the internal resolution if the machine can't keep up. */
  easeOff(): boolean {
    if (this.ratio <= 0.85) return false;
    this.ratio = Math.max(0.85, this.ratio * 0.9);
    this.resize();
    return true;
  }

  render(): void {
    this.composer.render();
  }
}
