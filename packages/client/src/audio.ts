/**
 * SFX hooks and mixer (§6.7). No audio assets were supplied: each hook maps to an optional
 * file in AUDIO_FILES (drop files in public/audio and list them — a data change), and until
 * then a short synthesized placeholder plays so the mixer and sliders are testable.
 */
import { settings } from './settings';

export type Sfx =
  | 'draw' | 'play' | 'cuDeplete' | 'dice' | 'obliterate' | 'disorient' | 'destroy' | 'labHit' | 'trap' | 'victory' | 'defeat' | 'click' | 'phase'
  // Change Request 1, Part D
  | 'showcase' | 'slam' | 'damage' | 'spell' | 'sweep' | 'shield' | 'revive'
  // Power cards and Lab strikes
  | 'charge' | 'zap' | 'squelch' | 'clank' | 'weld' | 'snap' | 'net' | 'psi' | 'bio' | 'noise' | 'down' | 'tear' | 'crunch' | 'dash' | 'entrance';

/** Real files go here, e.g. { draw: 'audio/draw.ogg' }. */
export const AUDIO_FILES: Partial<Record<Sfx, string>> = {};

const SYNTH: Record<Sfx, { f: number; f2?: number; dur: number; type: OscillatorType; gain: number; /** Share of filtered noise, and the filter's sweep. */ noise?: number; nf?: [number, number]; /** Flutter (Hz). */ wob?: number }> = {
  draw: { f: 660, f2: 880, dur: 0.08, type: 'triangle', gain: 0.25 },
  play: { f: 300, f2: 180, dur: 0.14, type: 'sine', gain: 0.4 },
  cuDeplete: { f: 1200, dur: 0.03, type: 'square', gain: 0.12 },
  dice: { f: 180, f2: 420, dur: 0.18, type: 'sawtooth', gain: 0.12 },
  obliterate: { f: 90, f2: 40, dur: 0.4, type: 'sawtooth', gain: 0.35 },
  disorient: { f: 520, f2: 260, dur: 0.3, type: 'sine', gain: 0.25 },
  destroy: { f: 140, f2: 50, dur: 0.35, type: 'square', gain: 0.25 },
  labHit: { f: 70, f2: 45, dur: 0.3, type: 'sine', gain: 0.5 },
  trap: { f: 900, f2: 300, dur: 0.35, type: 'triangle', gain: 0.22 },
  victory: { f: 440, f2: 880, dur: 0.9, type: 'triangle', gain: 0.3 },
  defeat: { f: 300, f2: 110, dur: 0.9, type: 'sine', gain: 0.3 },
  click: { f: 1500, dur: 0.02, type: 'square', gain: 0.06 },
  phase: { f: 520, f2: 640, dur: 0.12, type: 'sine', gain: 0.12 },
  showcase: { f: 240, f2: 720, dur: 0.22, type: 'triangle', gain: 0.18 },
  slam: { f: 110, f2: 38, dur: 0.28, type: 'square', gain: 0.4 },
  entrance: { f: 55, f2: 165, dur: 0.6, type: 'sawtooth', gain: 0.16, noise: 0.35, nf: [300, 3000] },
  damage: { f: 200, f2: 90, dur: 0.18, type: 'sawtooth', gain: 0.25 },
  spell: { f: 380, f2: 1100, dur: 0.3, type: 'sine', gain: 0.22 },
  sweep: { f: 900, f2: 120, dur: 0.5, type: 'sawtooth', gain: 0.2 },
  shield: { f: 1400, f2: 900, dur: 0.12, type: 'triangle', gain: 0.16 },
  revive: { f: 330, f2: 990, dur: 0.6, type: 'sine', gain: 0.22 },
  charge: { f: 90, f2: 520, dur: 0.42, type: 'sawtooth', gain: 0.1, noise: 0.25, nf: [600, 5200], wob: 38 },
  zap: { f: 1700, f2: 60, dur: 0.3, type: 'sawtooth', gain: 0.22, noise: 0.9, nf: [7000, 500], wob: 60 },
  squelch: { f: 170, f2: 60, dur: 0.28, type: 'sine', gain: 0.35, noise: 0.5, nf: [1300, 240], wob: 24 },
  clank: { f: 640, f2: 410, dur: 0.13, type: 'square', gain: 0.12, noise: 0.5, nf: [4200, 1400] },
  weld: { f: 120, f2: 110, dur: 0.5, type: 'sawtooth', gain: 0.05, noise: 0.45, nf: [6500, 4200], wob: 50 },
  snap: { f: 980, f2: 300, dur: 0.06, type: 'square', gain: 0.12, noise: 0.5, nf: [5000, 2000] },
  net: { f: 300, f2: 120, dur: 0.4, type: 'sine', gain: 0.08, noise: 0.7, nf: [500, 3600] },
  psi: { f: 210, f2: 330, dur: 0.95, type: 'sine', gain: 0.26, wob: 7 },
  bio: { f: 95, f2: 190, dur: 0.8, type: 'sine', gain: 0.34, noise: 0.18, nf: [500, 900], wob: 9 },
  noise: { f: 1200, f2: 300, dur: 0.75, type: 'square', gain: 0.05, noise: 0.6, nf: [5200, 1600], wob: 31 },
  down: { f: 620, f2: 48, dur: 0.38, type: 'triangle', gain: 0.24 },
  tear: { f: 220, f2: 420, dur: 0.32, type: 'sawtooth', gain: 0.05, noise: 0.9, nf: [900, 4200], wob: 44 },
  crunch: { f: 130, f2: 50, dur: 0.2, type: 'square', gain: 0.22, noise: 1, nf: [2600, 380], wob: 52 },
  dash: { f: 120, f2: 260, dur: 0.42, type: 'sine', gain: 0.08, noise: 0.6, nf: [300, 2600] },
};

let ctx: AudioContext | null = null;
const buffers = new Map<string, AudioBuffer>();

function audio(): AudioContext | null {
  if (ctx) return ctx;
  try {
    ctx = new AudioContext();
  } catch {
    ctx = null;
  }
  return ctx;
}

export function sfxVolume(): number {
  const s = settings();
  return s.volMaster * s.volSfx;
}

export function playSfx(name: Sfx): void {
  const vol = sfxVolume();
  if (vol <= 0.001) return;
  const ac = audio();
  if (!ac || ac.state === 'suspended') {
    void ac?.resume().catch(() => {});
    if (!ac || ac.state === 'suspended') return;
  }
  const file = AUDIO_FILES[name];
  if (file) {
    void playFile(ac, file, vol);
    return;
  }
  if (!settings().placeholderSounds) return;
  const spec = SYNTH[name];
  const t = ac.currentTime;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = spec.type;
  osc.frequency.setValueAtTime(spec.f, t);
  if (spec.f2) osc.frequency.exponentialRampToValueAtTime(spec.f2, t + spec.dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(spec.gain * vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + spec.dur);
  if (spec.wob) {
    const lfo = ac.createOscillator();
    const depth = ac.createGain();
    lfo.frequency.value = spec.wob;
    depth.gain.value = spec.f * 0.25;
    lfo.connect(depth).connect(osc.frequency);
    lfo.start(t);
    lfo.stop(t + spec.dur + 0.02);
  }
  if (spec.noise) {
    const src = ac.createBufferSource();
    const filter = ac.createBiquadFilter();
    const level = ac.createGain();
    src.buffer = hiss(ac);
    filter.type = 'bandpass';
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(spec.nf?.[0] ?? 2000, t);
    filter.frequency.exponentialRampToValueAtTime(spec.nf?.[1] ?? 800, t + spec.dur);
    level.gain.setValueAtTime(0.0001, t);
    level.gain.exponentialRampToValueAtTime(spec.noise * 0.34 * vol, t + 0.008);
    level.gain.exponentialRampToValueAtTime(0.0001, t + spec.dur);
    src.connect(filter).connect(level).connect(ac.destination);
    src.start(t, Math.random());
    src.stop(t + spec.dur + 0.02);
  }
  osc.connect(g).connect(ac.destination);
  osc.start(t);
  osc.stop(t + spec.dur + 0.02);
}

let hissBuf: AudioBuffer | null = null;
function hiss(ac: AudioContext): AudioBuffer {
  if (hissBuf) return hissBuf;
  hissBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
  const d = hissBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return hissBuf;
}

async function playFile(ac: AudioContext, url: string, vol: number): Promise<void> {
  let buf = buffers.get(url);
  if (!buf) {
    try {
      const r = await fetch(url);
      buf = await ac.decodeAudioData(await r.arrayBuffer());
      buffers.set(url, buf);
    } catch {
      return;
    }
  }
  const src = ac.createBufferSource();
  const g = ac.createGain();
  g.gain.value = vol;
  src.buffer = buf;
  src.connect(g).connect(ac.destination);
  src.start();
}

/** Browsers require a user gesture before audio: unlock on the first interaction. */
export function unlockAudioOnGesture(): void {
  const unlock = () => {
    void audio()?.resume().catch(() => {});
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}
