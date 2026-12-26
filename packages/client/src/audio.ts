/**
 * SFX hooks and mixer (§6.7). No audio assets were supplied: each hook maps to an optional
 * file in AUDIO_FILES (drop files in public/audio and list them — a data change), and until
 * then a short synthesized placeholder plays so the mixer and sliders are testable.
 */
import { settings } from './settings';

export type Sfx =
  | 'draw' | 'play' | 'cuDeplete' | 'dice' | 'obliterate' | 'disorient' | 'hatch' | 'destroy' | 'labHit' | 'trap' | 'victory' | 'defeat' | 'click' | 'phase'
  // Change Request 1, Part D
  | 'showcase' | 'slam' | 'damage' | 'spell' | 'sweep' | 'shield' | 'revive'
  // Power cards and Lab strikes
  | 'charge' | 'zap' | 'squelch' | 'clank' | 'weld' | 'snap' | 'net' | 'psi' | 'bio' | 'noise' | 'down' | 'tear' | 'crunch' | 'dash' | 'entrance'
  // The fight panel
  | 'total' | 'upset';

/** One playing of a sound: higher or lower, louder or softer than usual (1 = as written). */
export interface Voice {
  pitch?: number;
  gain?: number;
}

/** Real files go here, e.g. { draw: 'audio/draw.ogg' }. */
export const AUDIO_FILES: Partial<Record<Sfx, string>> = {};

const SYNTH: Record<Sfx, { f: number; f2?: number; dur: number; type: OscillatorType; gain: number; /** Share of filtered noise, and the filter's sweep. */ noise?: number; nf?: [number, number]; /** Flutter (Hz). */ wob?: number; /** A deep thud under it: the weight of the blow, 0..1. */ thud?: number }> = {
  draw: { f: 660, f2: 880, dur: 0.08, type: 'triangle', gain: 0.25 },
  play: { f: 300, f2: 180, dur: 0.14, type: 'sine', gain: 0.4 },
  cuDeplete: { f: 1200, dur: 0.03, type: 'square', gain: 0.12 },
  dice: { f: 340, f2: 190, dur: 0.05, type: 'triangle', gain: 0.2, noise: 0.9, nf: [3400, 1500] },
  obliterate: { f: 90, f2: 40, dur: 0.4, type: 'sawtooth', gain: 0.35, thud: 0.6 },
  hatch: { f: 1500, f2: 420, dur: 0.09, type: 'square', gain: 0.12 },
  disorient: { f: 520, f2: 260, dur: 0.3, type: 'sine', gain: 0.25 },
  destroy: { f: 140, f2: 50, dur: 0.35, type: 'square', gain: 0.25, thud: 0.45 },
  labHit: { f: 70, f2: 45, dur: 0.3, type: 'sine', gain: 0.5, thud: 0.7 },
  trap: { f: 900, f2: 300, dur: 0.35, type: 'triangle', gain: 0.22 },
  victory: { f: 440, f2: 880, dur: 0.9, type: 'triangle', gain: 0.3 },
  defeat: { f: 300, f2: 110, dur: 0.9, type: 'sine', gain: 0.3 },
  click: { f: 1500, dur: 0.02, type: 'square', gain: 0.06 },
  phase: { f: 520, f2: 640, dur: 0.12, type: 'sine', gain: 0.12 },
  showcase: { f: 240, f2: 720, dur: 0.22, type: 'triangle', gain: 0.18 },
  slam: { f: 110, f2: 38, dur: 0.28, type: 'square', gain: 0.4, thud: 0.6 },
  entrance: { f: 55, f2: 165, dur: 0.6, type: 'sawtooth', gain: 0.16, noise: 0.35, nf: [300, 3000] },
  damage: { f: 200, f2: 90, dur: 0.18, type: 'sawtooth', gain: 0.25, thud: 0.35 },
  spell: { f: 380, f2: 1100, dur: 0.3, type: 'sine', gain: 0.22 },
  sweep: { f: 900, f2: 120, dur: 0.5, type: 'sawtooth', gain: 0.2 },
  shield: { f: 1400, f2: 900, dur: 0.12, type: 'triangle', gain: 0.16 },
  revive: { f: 330, f2: 990, dur: 0.6, type: 'sine', gain: 0.22 },
  charge: { f: 90, f2: 520, dur: 0.42, type: 'sawtooth', gain: 0.1, noise: 0.25, nf: [600, 5200], wob: 38 },
  zap: { f: 1700, f2: 60, dur: 0.3, type: 'sawtooth', gain: 0.22, noise: 0.9, nf: [7000, 500], wob: 60 },
  squelch: { f: 170, f2: 60, dur: 0.28, type: 'sine', gain: 0.35, noise: 0.5, nf: [1300, 240], wob: 24 },
  clank: { f: 640, f2: 410, dur: 0.13, type: 'square', gain: 0.12, noise: 0.5, nf: [4200, 1400], thud: 0.25 },
  weld: { f: 120, f2: 110, dur: 0.5, type: 'sawtooth', gain: 0.05, noise: 0.45, nf: [6500, 4200], wob: 50 },
  snap: { f: 980, f2: 300, dur: 0.06, type: 'square', gain: 0.12, noise: 0.5, nf: [5000, 2000] },
  net: { f: 300, f2: 120, dur: 0.4, type: 'sine', gain: 0.08, noise: 0.7, nf: [500, 3600] },
  psi: { f: 210, f2: 330, dur: 0.95, type: 'sine', gain: 0.26, wob: 7 },
  bio: { f: 95, f2: 190, dur: 0.8, type: 'sine', gain: 0.34, noise: 0.18, nf: [500, 900], wob: 9 },
  noise: { f: 1200, f2: 300, dur: 0.75, type: 'square', gain: 0.05, noise: 0.6, nf: [5200, 1600], wob: 31 },
  down: { f: 620, f2: 48, dur: 0.38, type: 'triangle', gain: 0.24 },
  tear: { f: 220, f2: 420, dur: 0.32, type: 'sawtooth', gain: 0.05, noise: 0.9, nf: [900, 4200], wob: 44 },
  crunch: { f: 130, f2: 50, dur: 0.2, type: 'square', gain: 0.22, noise: 1, nf: [2600, 380], wob: 52, thud: 0.4 },
  dash: { f: 120, f2: 260, dur: 0.42, type: 'sine', gain: 0.08, noise: 0.6, nf: [300, 2600] },
  total: { f: 620, f2: 660, dur: 0.09, type: 'triangle', gain: 0.16 },
  upset: { f: 390, f2: 1170, dur: 0.5, type: 'triangle', gain: 0.24 },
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

/** Heard over and over, so each playing differs a little; melodic and interface sounds stay in tune. */
const EXACT = new Set<Sfx>(['click', 'phase', 'victory', 'defeat', 'total', 'upset']);
const last = new Map<Sfx, number>();

export function playSfx(name: Sfx, voice: Voice = {}): void {
  const vol = sfxVolume();
  if (vol <= 0.001) return;
  const ac = audio();
  if (!ac || ac.state === 'suspended') {
    void ac?.resume().catch(() => {});
    if (!ac || ac.state === 'suspended') return;
  }
  // Several units struck at once make one sound, not a louder one
  if (ac.currentTime - (last.get(name) ?? -1) < 0.045) return;
  last.set(name, ac.currentTime);
  const drift = EXACT.has(name) ? 0 : name === 'dice' ? 0.14 : 0.05;
  const pitch = (voice.pitch ?? 1) * (1 + (Math.random() * 2 - 1) * drift);
  const gain = vol * (voice.gain ?? 1);
  const file = AUDIO_FILES[name];
  if (file) return void playFile(ac, file, gain, pitch);
  if (settings().placeholderSounds) synth(ac, output(ac), name, gain, pitch);
}

let out: AudioNode | null = null;
/** Everything passes one limiter, so a busy moment gets dense instead of harsh. */
function output(ac: AudioContext): AudioNode {
  return (out ??= limiter(ac));
}

export function limiter(ac: BaseAudioContext): AudioNode {
  const c = ac.createDynamicsCompressor();
  c.threshold.value = -12;
  c.knee.value = 8;
  c.ratio.value = 8;
  c.attack.value = 0.003;
  c.release.value = 0.16;
  c.connect(ac.destination);
  return c;
}

/** Play a placeholder sound into `to`. */
export function synth(ac: BaseAudioContext, to: AudioNode, name: Sfx, vol: number, pitch = 1): void {
  const spec = SYNTH[name];
  const t = ac.currentTime;
  /** A quick rise to `peak`, then a fall over `dur`. */
  const envelope = (peak: number, rise: number, dur: number): GainNode => {
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + rise);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    return g;
  };
  const tone = (type: OscillatorType, from: number, end: number | undefined, dur: number): OscillatorNode => {
    const osc = ac.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from * pitch, t);
    if (end) osc.frequency.exponentialRampToValueAtTime(end * pitch, t + dur);
    osc.start(t);
    osc.stop(t + dur + 0.02);
    return osc;
  };
  const osc = tone(spec.type, spec.f, spec.f2, spec.dur);
  osc.connect(envelope(spec.gain * vol, 0.01, spec.dur)).connect(to);
  if (spec.wob) {
    const lfo = ac.createOscillator();
    const depth = ac.createGain();
    lfo.frequency.value = spec.wob;
    depth.gain.value = spec.f * 0.25;
    lfo.connect(depth).connect(osc.frequency);
    lfo.start(t);
    lfo.stop(t + spec.dur + 0.02);
  }
  if (spec.thud) tone('sine', 120, 42, 0.26).connect(envelope(spec.thud * vol, 0.006, 0.26)).connect(to);
  if (spec.noise) {
    const src = ac.createBufferSource();
    const filter = ac.createBiquadFilter();
    src.buffer = hiss(ac);
    filter.type = 'bandpass';
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime((spec.nf?.[0] ?? 2000) * pitch, t);
    filter.frequency.exponentialRampToValueAtTime((spec.nf?.[1] ?? 800) * pitch, t + spec.dur);
    src.connect(filter).connect(envelope(spec.noise * 0.34 * vol, 0.008, spec.dur)).connect(to);
    src.start(t, Math.random());
    src.stop(t + spec.dur + 0.02);
  }
}

let hissBuf: AudioBuffer | null = null;
function hiss(ac: BaseAudioContext): AudioBuffer {
  if (hissBuf) return hissBuf;
  hissBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
  const d = hissBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return hissBuf;
}

async function playFile(ac: AudioContext, url: string, vol: number, pitch: number): Promise<void> {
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
  src.playbackRate.value = pitch;
  src.connect(g).connect(output(ac));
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
