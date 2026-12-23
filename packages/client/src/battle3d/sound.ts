/** Layered, physically modelled sound for the attack. No recordings: struck metal, stone, air and weight. */
import { rng } from './fracture';
import { HIT, LAND_T, realAt } from './attack';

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

export class Sound {
  on = true;
  private ctx: AudioContext | null = null;
  private live: AudioScheduledSourceNode[] = [];

  private build(ctx: Ctx, t0: number, slow: number): AudioScheduledSourceNode[] {
    const out: AudioScheduledSourceNode[] = [];
    const r = rng(5);
    const comp = ctx.createDynamicsCompressor();
    Object.assign(comp.threshold, { value: -13 });
    comp.ratio.value = 7;
    comp.attack.value = 0.002;
    comp.release.value = 0.16;
    const master = ctx.createGain();
    master.gain.value = 0.72;
    comp.connect(master).connect(ctx.destination);
    const hall = ctx.createConvolver();
    const ir = ctx.createBuffer(2, SR * 2.4, SR);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / SR;
        lp += ((r() * 2 - 1) - lp) * Math.max(0.08, 0.7 - t * 0.5);
        d[i] = lp * Math.exp(-2.9 * t) * (t < 0.012 ? 0 : 1);
      }
    }
    hall.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.3;
    hall.connect(wet).connect(comp);
    const play = (b: AudioBuffer, at: number, gain: number, o: { rate?: number; pan?: number; send?: number; filter?: [BiquadFilterType, number, number, number?] } = {}) => {
      const s = ctx.createBufferSource();
      s.buffer = b;
      s.playbackRate.value = (o.rate ?? 1) * (slow < 1 ? 0.62 : 1);
      let n: AudioNode = s;
      const when = Math.max(t0, t0 + at / slow);
      if (o.filter) {
        const f = ctx.createBiquadFilter();
        f.type = o.filter[0];
        f.Q.value = o.filter[3] ?? 0.8;
        f.frequency.setValueAtTime(o.filter[1], when);
        f.frequency.exponentialRampToValueAtTime(o.filter[2], when + b.duration * 0.9);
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
    const noise = () => r() * 2 - 1;
    const air = make(ctx, 0.9, (t) => noise() * Math.sin(Math.min(1, t / 0.9) * Math.PI) ** 2);
    const rush = make(ctx, 0.3, (t) => noise() * (t / 0.3) ** 3);
    const crackle = make(ctx, 0.05, (t) => noise() * Math.exp(-t * 130));
    const boom = (f: number, drop: number, d: number, sec: number) => {
      let ph = 0;
      return make(ctx, sec, (t) => {
        ph += (2 * Math.PI * (f + drop * Math.exp(-t * 26))) / SR;
        return Math.tanh(Math.sin(ph) * 2.2) * Math.exp(-t * d) + noise() * 0.35 * Math.exp(-t * 70);
      });
    };
    // Throat: a low, uneven rattle that rises as it coils
    let ph = 0;
    let lp = 0;
    const growl = make(ctx, 1.05, (t) => {
      ph += (2 * Math.PI * (41 + t * 24 + 5 * Math.sin(t * 37))) / SR;
      const pulse = Math.max(0, Math.sin(ph)) ** 6;
      lp += (noise() - lp) * 0.16;
      return (pulse * 0.9 + lp * pulse * 2.4) * Math.sin(Math.min(1, t / 1.05) * Math.PI) ** 0.8;
    });
    const snap = HIT + 0.36;
    const land = realAt(LAND_T);
    play(air, 0.3, 0.09, { filter: ['bandpass', 260, 800] });
    play(growl, 0.42, 0.5, { filter: ['lowpass', 420, 1250, 2.5], send: 0.35 });
    play(rush, HIT - 0.29, 0.5, { filter: ['bandpass', 500, 3400, 1.1], send: 0.2 });
    // Contact: weight, then claws dragging through plate
    play(boom(44, 120, 7, 0.8), HIT, 0.95, { send: 0.25 });
    play(metal(ctx, 3, 173, 26, 5, 1.6), HIT, 0.5, { send: 0.7 });
    play(metal(ctx, 8, 411, 18, 11, 0.7), HIT + 0.006, 0.34, { pan: 0.15 });
    let sc = 0;
    const scrape = make(ctx, 0.34, (t) => {
      sc += (noise() - sc) * 0.5;
      return (sc * (0.55 + 0.45 * Math.sin(t * 830 + Math.sin(t * 91) * 7)) + 0.3 * Math.sin(t * (12800 - t * 9000))) * Math.exp(-t * 8);
    });
    play(scrape, HIT, 0.42, { filter: ['bandpass', 3600, 1500, 0.9], pan: -0.12 });
    // Cracks spreading, faster and faster
    for (let i = 0; i < 17; i++) {
      const k = (i / 16) ** 0.6;
      play(crackle, HIT + 0.09 + k * 0.265, 0.1 + 0.26 * k * r(), { rate: 0.6 + r() * 1.1, pan: (r() - 0.5) * 0.7, filter: ['bandpass', 1900 + r() * 2200, 900, 1.4] });
    }
    // The break
    play(boom(35, 85, 4.4, 1.3), snap, 0.9, { send: 0.4 });
    play(metal(ctx, 21, 96, 30, 3.1, 2.4), snap, 0.55, { send: 0.9 });
    play(air, snap, 0.28, { rate: 1.7, filter: ['lowpass', 5200, 240] });
    // Plates and scrap raining down
    const bits = [metal(ctx, 31, 620, 9, 15, 0.5), metal(ctx, 32, 990, 8, 19, 0.4), metal(ctx, 33, 1580, 7, 25, 0.3), metal(ctx, 34, 330, 11, 11, 0.7)];
    for (let i = 0; i < 46; i++) {
      const at = snap + 0.5 + r() ** 1.5 * 1.5;
      play(bits[Math.floor(r() * 4)]!, at, 0.03 + 0.15 * r() ** 2, { rate: 0.75 + r() * 0.6, pan: (r() - 0.5) * 1.3, send: 0.6 });
    }
    play(boom(56, 60, 13, 0.5), land, 0.62, { send: 0.2 });
    play(metal(ctx, 44, 142, 14, 15, 0.5), land, 0.13);
    // The core forgetting: a held tone that sags and loses its shimmer
    let cp = 0;
    const core = make(ctx, 2.6, (t) => {
      cp += (2 * Math.PI * (392 - 170 * (t / 2.6) ** 2)) / SR;
      return (Math.sin(cp) + 0.5 * Math.sin(cp * 2.01 + Math.sin(t * 9)) * (1 - t / 2.6) + 0.25 * Math.sin(cp * 3.02) * Math.exp(-t * 2)) * Math.min(1, t * 6) * (1 - t / 2.6) ** 1.6;
    });
    play(core, snap + 0.15, 0.1, { send: 1.1 });
    return out;
  }

  play(slow = 1): void {
    this.stop();
    if (!this.on) return;
    this.ctx ??= new AudioContext({ sampleRate: SR });
    void this.ctx.resume();
    this.live = this.build(this.ctx, this.ctx.currentTime + 0.02, slow);
  }
  stop(): void {
    for (const s of this.live) try { s.stop(); } catch { /* already over */ }
    this.live = [];
  }
  /** Loudness check: renders offline and reports peak and RMS per 100 ms. */
  async measure(): Promise<{ peak: number; rms: number[] }> {
    const o = new OfflineAudioContext(2, SR * 6, SR);
    this.build(o, 0, 1);
    const d = (await o.startRendering()).getChannelData(0);
    const w = SR / 10;
    const rms = Array.from({ length: 60 }, (_, i) => Math.sqrt(d.slice(i * w, (i + 1) * w).reduce((s, v) => s + v * v, 0) / w));
    return { peak: d.reduce((m, v) => Math.max(m, Math.abs(v)), 0), rms: rms.map((v) => +v.toFixed(3)) };
  }
}
