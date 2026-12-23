/** Standalone page (battle-demo.html) that plays the finished-quality attack. */
import * as THREE from 'three';
import { loadManifest } from '../assets';
import { baseCards } from '../data';
import '../styles/clash.css';
import { Clash, Effects } from './clash';
import { Card3D } from './card3d';
import { Sound } from './sound';
import { Stage } from './stage';

const $ = (id: string) => document.getElementById(id)!;

async function main(): Promise<void> {
  await loadManifest();
  await Promise.allSettled(['800 20px Orbitron', '700 20px Orbitron', '500 20px "Exo 2"'].map((f) => document.fonts.load(f)));
  const card = (id: string) => Card3D.create(baseCards.cards.find((c) => c.id === id)!);
  const stage = new Stage($('host'));
  const [attacker, defender, f1, f2, e1, e2] = await Promise.all(['BU_AA', 'BU_SH', 'BU_CW', 'BU_ML', 'BU_SM', 'BU_GM'].map(card));
  await stage.board();
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const attack = new Clash(stage, new Effects(stage), { attackers: [{ card: attacker!, dies: false }], defenders: [{ card: defender!, dies: true }], friends: [f1!, f2!], foes: [e1!, e2!] },
    { totals: { att: 7, def: 5 }, shake: calm ? 0.15 : 1, linger: true });
  // Warm up every effect on the heaviest moment, so the first play never stutters
  attack.seek(2.22);
  const warm = stage.calibrate(() => attack.draw());
  attack.reset();
  const sound = new Sound();
  const score = { attacker: 'Creature', breaks: ['Robot'], struck: 'Robot', core: true, land: attack.land } as const;
  let slow = false;
  let manual = false;
  let playing = false;
  const replay = () => {
    manual = false;
    attack.reset();
    playing = true;
    if (sound.on) sound.play(score, slow ? 0.3 : 1);
  };
  $('replay').onclick = replay;
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) replay();
  });
  $('slow').onclick = () => {
    slow = !slow;
    $('slow').setAttribute('aria-pressed', String(slow));
    replay();
  };
  $('sound').onclick = () => {
    sound.on = !sound.on;
    $('sound').setAttribute('aria-pressed', String(sound.on));
    if (!sound.on) sound.stop();
  };
  const ray = new THREE.Raycaster();
  const ptr = new THREE.Vector2();
  $('host').addEventListener('pointermove', (e) => {
    ptr.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
    ray.setFromCamera(ptr, stage.camera);
    const all = [attacker!, f1!, f2!, e1!, e2!];
    const hit = ray.intersectObjects(all.map((c) => c.mesh), false)[0];
    attack.hover = all.find((c) => c.mesh === hit?.object) ?? null;
  });
  // Fixed 120 Hz steps, drawn at the screen's rate
  let last = performance.now();
  let acc = 0;
  const times: number[] = [];
  const frame = () => {
    const now = performance.now();
    requestAnimationFrame(frame);
    const real = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (manual) return;
    attack.mouse.lerp(ptr, 1 - Math.exp(-real * 5));
    acc += real * (slow && attack.rt < attack.end ? 0.3 : 1);
    while (acc >= 1 / 120) {
      acc -= 1 / 120;
      if (playing || attack.rt < 0.28) attack.step(1 / 120);
      else attack.settleTilt(1 / 120);
    }
    attack.draw();
    // A paused or background window is not a slow computer
    if (real < 0.05) times.push(real * 1000);
    if (times.length > 120) times.shift();
    if (times.length === 120) {
      const avg = times.reduce((a, b) => a + b, 0) / 120;
      if (avg > 19.5 && stage.easeOff()) times.length = 0;
    }
  };
  requestAnimationFrame(frame);
  $('msg').classList.add('gone');
  setTimeout(replay, 700);
  (window as unknown as { __battle: unknown }).__battle = {
    attack, stage, sound, warm,
    seek: (s: number) => { manual = true; attack.seek(s); },
    /** Cost of drawing one frame, waiting for the graphics card to finish. */
    cost: (n = 40) => {
      const gl = stage.renderer.getContext();
      const px = new Uint8Array(4);
      const t = performance.now();
      for (let i = 0; i < n; i++) { attack.draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
      return (performance.now() - t) / n;
    },
    fps: () => 1000 / (times.reduce((a, b) => a + b, 0) / times.length),
  };
}

main().catch((e) => {
  console.error(e);
  $('msg').textContent = 'This demo needs WebGL 2, which this browser has turned off or does not support.';
});
