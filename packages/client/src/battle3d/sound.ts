/** Layered, physically modelled sound for the attack. No recordings: struck metal, stone, air and weight. */
import type { Kind } from './card3d';
import { HIT, SNAP } from './clash';
import { rng } from './fracture';

/** What to play: who strikes, what is struck, what breaks (nothing, if nobody dies), and when the attacker lands. */
export interface Score { attacker: Kind; struck: Kind; breaks: readonly Kind[]; core?: boolean; land: number | null }

type Ctx = AudioContext | OfflineAudioContext;
const SR = 44100;

function make(ctx: Ctx, sec: number, f: (t: number, i: number) => number): AudioBuffer {
  const b = ctx.createBuffer(1, Math.ceil(sec * SR), SR);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = f(i / SR, i);
  let peak = 1e-6;
  for (const v of d) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < d.length; i++) d[i]! /= peak;
  return b;
}

/** Every sound is synthesized once, then reused. */
const bank = new Map<string, AudioBuffer>();
function once(key: string, f: () => AudioBuffer): AudioBuffer {
  let b = bank.get(key);
  if (!b) bank.set(key, (b = f()));
  return b;
}

/** Struck plate: many clashing partials, the high ones dying first. */
function metal(ctx: Ctx, seed: number, f0: number, n: number, decay: number, sec: number): AudioBuffer {
  const r = rng(seed);
  const p = Array.from({ length: n }, (_, k) => ({ w: 2 * Math.PI * f0 * (1 + k * 0.83 + k * k * 0.057 + r() * 0.7), a: (0.35 + r()) / (1 + k * 0.13), d: decay * (1 + k * 0.32), ph: r() * 6 }));
  return make(ctx, sec, (t) => {
    let s = 0;
    for (const m of p) s += Math.sin(m.w * t + m.ph) * m.a * Math.exp(-m.d * t);
    return s * Math.min(1, t * 900);
  });
}

const N = rng(5);
const noise = () => N() * 2 - 1;
const boom = (ctx: Ctx, f: number, drop: number, d: number, sec: number) => {
  let ph = 0;
  return make(ctx, sec, (t) => {
    ph += (2 * Math.PI * (f + drop * Math.exp(-t * 26))) / SR;
    return Math.tanh(Math.sin(ph) * 2.2) * Math.exp(-t * d) + noise() * 0.35 * Math.exp(-t * 70);
  });
};
/** Shell and bone: a dry snap with a short, hollow body. */
const bone = (ctx: Ctx, f: number, d: number, sec: number) => {
  let lp = 0;
  return make(ctx, sec, (t) => {
    lp += (noise() - lp) * 0.42;
    const grit = Math.sin(t * 5200) > 0.2 ? 1 : 0.35;
    return lp * grit * Math.exp(-t * d) + 0.7 * Math.sin(2 * Math.PI * f * t * (1 - t * 0.6)) * Math.exp(-t * d * 1.4);
  });
};

const VOICE: Record<string, (c: Ctx) => AudioBuffer> = {
  air: (c) => make(c, 0.9, (t) => noise() * Math.sin(Math.min(1, t / 0.9) * Math.PI) ** 2),
  rush: (c) => make(c, 0.3, (t) => noise() * (t / 0.3) ** 3),
  crackle: (c) => make(c, 0.05, (t) => noise() * Math.exp(-t * 130)),
  // Creature: a low, uneven rattle in the throat that rises as it coils
  'coil-Creature': (c) => {
    let ph = 0;
    let lp = 0;
    return make(c, 1.05, (t) => {
      ph += (2 * Math.PI * (41 + t * 24 + 5 * Math.sin(t * 37))) / SR;
      const pulse = Math.max(0, Math.sin(ph)) ** 6;
      lp += (noise() - lp) * 0.16;
      return (pulse * 0.9 + lp * pulse * 2.4) * Math.sin(Math.min(1, t / 1.05) * Math.PI) ** 0.8;
    });
  },
  // Robot: a servo taking up load, with gear teeth in it
  'coil-Robot': (c) => {
    let ph = 0;
    return make(c, 1.05, (t) => {
      ph += (2 * Math.PI * (64 + 150 * t * t + 3 * Math.sin(t * 61))) / SR;
      const saw = Math.sin(ph) + 0.5 * Math.sin(ph * 2) + 0.33 * Math.sin(ph * 3) + 0.2 * Math.sin(ph * 7.02);
      return saw * (0.7 + 0.3 * Math.sign(Math.sin(t * 190 * (1 + t)))) * Math.sin(Math.min(1, t / 1.05) * Math.PI) ** 0.7;
    });
  },
  // Cyborg: Quickmetal drawing into an edge
  'coil-Cyborg': (c) => {
    let ph = 0;
    return make(c, 1.05, (t) => {
      ph += (2 * Math.PI * (180 + 260 * t ** 3)) / SR;
      return (Math.sin(ph + 2.2 * Math.sin(ph * 1.41)) * 0.6 + noise() * 0.14 * t) * Math.sin(Math.min(1, t / 1.05) * Math.PI) ** 1.4;
    });
  },
  'hit-low': (c) => boom(c, 44, 120, 7, 0.8),
  'hit-crush': (c) => boom(c, 31, 95, 5.5, 1),
  'struck-Robot': (c) => metal(c, 3, 173, 26, 5, 1.6),
  'struck-Robot2': (c) => metal(c, 8, 411, 18, 11, 0.7),
  'struck-Creature': (c) => bone(c, 118, 15, 0.5),
  'struck-Creature2': (c) => bone(c, 290, 34, 0.25),
  'struck-Cyborg': (c) => metal(c, 13, 236, 16, 8, 1),
  'struck-Cyborg2': (c) => bone(c, 210, 26, 0.3),
  'mark-Creature': (c) => {
    let sc = 0;
    return make(c, 0.34, (t) => {
      sc += (noise() - sc) * 0.5;
      return (sc * (0.55 + 0.45 * Math.sin(t * 830 + Math.sin(t * 91) * 7)) + 0.3 * Math.sin(t * (12800 - t * 9000))) * Math.exp(-t * 8);
    });
  },
  'mark-Robot': (c) => make(c, 0.4, (t) => (noise() * 0.6 + Math.sin(t * 610) * 0.5) * Math.exp(-t * 14) * (0.6 + 0.4 * Math.sin(t * 240))),
  'mark-Cyborg': (c) => metal(c, 55, 1480, 7, 9, 0.6),
  'break-low': (c) => boom(c, 35, 85, 4.4, 1.3),
  'break-Robot': (c) => metal(c, 21, 96, 30, 3.1, 2.4),
  'break-Creature': (c) => bone(c, 74, 6, 1.1),
  'break-Cyborg': (c) => metal(c, 23, 148, 20, 4.4, 1.8),
  land: (c) => boom(c, 56, 60, 13, 0.5),
  'land-ring': (c) => metal(c, 44, 142, 14, 15, 0.5),
  // The core forgetting: a held tone that sags and loses its shimmer
  core: (c) => {
    let cp = 0;
    return make(c, 2.6, (t) => {
      cp += (2 * Math.PI * (392 - 170 * (t / 2.6) ** 2)) / SR;
      return (Math.sin(cp) + 0.5 * Math.sin(cp * 2.01 + Math.sin(t * 9)) * (1 - t / 2.6) + 0.25 * Math.sin(cp * 3.02) * Math.exp(-t * 2)) * Math.min(1, t * 6) * (1 - t / 2.6) ** 1.6;
    });
  },
};
const BITS: Record<Kind, ((c: Ctx) => AudioBuffer)[]> = {
  Robot: [(c) => metal(c, 31, 620, 9, 15, 0.5), (c) => metal(c, 32, 990, 8, 19, 0.4), (c) => metal(c, 33, 1580, 7, 25, 0.3), (c) => metal(c, 34, 330, 11, 11, 0.7)],
  Creature: [(c) => bone(c, 420, 52, 0.14), (c) => bone(c, 640, 66, 0.12), (c) => bone(c, 260, 40, 0.18), (c) => bone(c, 880, 80, 0.1)],
  Cyborg: [(c) => metal(c, 35, 760, 7, 24, 0.3), (c) => bone(c, 380, 50, 0.15), (c) => metal(c, 36, 1240, 6, 30, 0.25), (c) => bone(c, 560, 60, 0.12)],
};
const voice = (c: Ctx, k: string) => once(k, () => VOICE[k]!(c));
const bits = (c: Ctx, k: Kind) => BITS[k].map((f, i) => once(`bit-${k}${i}`, () => f(c)));
const hallIr = (c: Ctx) => once('hall', () => {
  const ir = c.createBuffer(2, SR * 2.4, SR);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / SR;
      lp += (noise() - lp) * Math.max(0.08, 0.7 - t * 0.5);
      d[i] = lp * Math.exp(-2.9 * t) * (t < 0.012 ? 0 : 1);
    }
  }
  return ir;
});

export class Sound {
  on = true;
  volume = 1;
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private live: AudioScheduledSourceNode[] = [];

  private build(ctx: Ctx, t0: number, speed: number, sc: Score, from = 0): AudioScheduledSourceNode[] {
    const out: AudioScheduledSourceNode[] = [];
    const r = rng(5);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -13;
    comp.ratio.value = 7;
    comp.attack.value = 0.002;
    comp.release.value = 0.16;
    const master = ctx.createGain();
    master.gain.value = 0.72 * this.volume;
    comp.connect(master).connect(ctx.destination);
    this.out = master;
    const hall = ctx.createConvolver();
    hall.buffer = hallIr(ctx);
    const wet = ctx.createGain();
    wet.gain.value = 0.3;
    hall.connect(wet).connect(comp);
    const play = (b: AudioBuffer | string, at: number, gain: number, o: { rate?: number; pan?: number; send?: number; filter?: [BiquadFilterType, number, number, number?] } = {}) => {
      const s = ctx.createBufferSource();
      s.buffer = typeof b === 'string' ? voice(ctx, b) : b;
      s.playbackRate.value = (o.rate ?? 1) * (speed < 0.5 ? 0.62 : 1);
      let n: AudioNode = s;
      const when = Math.max(t0, t0 + (at - from) / speed);
      if (o.filter) {
        const f = ctx.createBiquadFilter();
        f.type = o.filter[0];
        f.Q.value = o.filter[3] ?? 0.8;
        f.frequency.setValueAtTime(o.filter[1], when);
        f.frequency.exponentialRampToValueAtTime(o.filter[2], when + s.buffer.duration * 0.9);
        n = n.connect(f);
      }
      const g = ctx.createGain();
      g.gain.value = gain;
      const p = ctx.createStereoPanner();
      p.pan.value = o.pan ?? 0;
      n.connect(g).connect(p);
      p.connect(comp);
      const sd = ctx.createGain();
      sd.gain.value = o.send ?? 0.5;
      p.connect(sd).connect(hall);
      s.start(when);
      out.push(s);
    };
    play('air', 0.3, 0.09, { filter: ['bandpass', 260, 800] });
    const coil = { Creature: 0.5, Robot: 0.2, Cyborg: 0.2 }[sc.attacker];
    play(`coil-${sc.attacker}`, 0.42, coil, { filter: ['lowpass', 420, sc.attacker === 'Creature' ? 1250 : 1900, 2.5], send: 0.35 });
    play('rush', HIT - 0.29, 0.5, { filter: ['bandpass', 500, 3400, 1.1], send: 0.2 });
    // Contact: weight first, then what was struck, then what struck it
    play(sc.attacker === 'Robot' ? 'hit-crush' : 'hit-low', HIT, 0.95, { send: 0.25 });
    play(`struck-${sc.struck}`, HIT, 0.5, { send: 0.7 });
    play(`struck-${sc.struck}2`, HIT + 0.006, 0.34, { pan: 0.15 });
    play(`mark-${sc.attacker}`, HIT, sc.attacker === 'Cyborg' ? 0.26 : 0.42, { filter: ['bandpass', 3600, 1500, 0.9], pan: -0.12 });
    if (sc.breaks.length) {
      // Cracks spreading, faster and faster
      for (let i = 0; i < 17; i++) {
        const k = (i / 16) ** 0.6;
        play('crackle', HIT + 0.09 + k * 0.265, 0.1 + 0.26 * k * r(), { rate: 0.6 + r() * 1.1, pan: (r() - 0.5) * 0.7, filter: ['bandpass', 1900 + r() * 2200, 900, 1.4] });
      }
      play('break-low', SNAP, 0.9, { send: 0.4 });
      play('air', SNAP, 0.28, { rate: 1.7, filter: ['lowpass', 5200, 240] });
      const kinds = [...new Set(sc.breaks)];
      for (const kind of kinds) {
        play(`break-${kind}`, SNAP, (kind === 'Creature' ? 0.75 : 0.55) / Math.sqrt(kinds.length), { send: 0.9 });
        // Plates and scrap raining down
        const list = bits(ctx, kind);
        for (let i = 0; i < 46 / kinds.length; i++) play(list[Math.floor(r() * 4)]!, SNAP + 0.5 + r() ** 1.5 * 1.5, 0.03 + 0.15 * r() ** 2, { rate: 0.75 + r() * 0.6, pan: (r() - 0.5) * 1.3, send: 0.6 });
      }
    }
    if (sc.land !== null) {
      play('land', sc.land, 0.62, { send: 0.2 });
      if (sc.attacker !== 'Creature') play('land-ring', sc.land, 0.13);
    }
    if (sc.core) play('core', SNAP + 0.15, 0.1, { send: 1.1 });
    return out;
  }

  /** Synthesize everything a little at a time, so the first battle doesn't stutter. */
  async warm(rest: () => Promise<void>): Promise<void> {
    const c = new OfflineAudioContext(2, 1, SR);
    for (const k of Object.keys(VOICE)) {
      voice(c, k);
      await rest();
    }
    for (const k of Object.keys(BITS) as Kind[]) {
      bits(c, k);
      await rest();
    }
    hallIr(c);
  }

  /** `from` = where in the clash playback starts, in seconds. */
  play(score: Score, speed = 1, from = 0): void {
    this.stop();
    if (!this.on || this.volume <= 0.001) return;
    this.ctx ??= new AudioContext({ sampleRate: SR });
    void this.ctx.resume().catch(() => {});
    this.live = this.build(this.ctx, this.ctx.currentTime + 0.02, speed, score, from);
  }
  stop(): void {
    if (this.ctx && this.out) this.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    for (const s of this.live) try { s.stop((this.ctx?.currentTime ?? 0) + 0.25); } catch { /* already over */ }
    this.live = [];
  }
  /** Loudness check: renders offline and reports peak and RMS per 100 ms. */
  async measure(score: Score): Promise<{ peak: number; rms: number[] }> {
    const o = new OfflineAudioContext(2, SR * 6, SR);
    this.build(o, 0, 1, score);
    this.out = null;
    const d = (await o.startRendering()).getChannelData(0);
    const w = SR / 10;
    const rms = Array.from({ length: 60 }, (_, i) => Math.sqrt(d.slice(i * w, (i + 1) * w).reduce((s, v) => s + v * v, 0) / w));
    return { peak: d.reduce((m, v) => Math.max(m, Math.abs(v)), 0), rms: rms.map((v) => +v.toFixed(3)) };
  }
}
