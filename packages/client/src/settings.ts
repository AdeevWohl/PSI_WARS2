/**
 * Settings (build prompt §7): one model, persisted to localStorage, applied live with no restart.
 * Presentation settings become CSS variables / data attributes and timeline parameters.
 */
import { applyFont, DEFAULT_FONT } from './fonts';

export type Speed = 'instant' | 'fast' | 'normal' | 'cinematic';
export type Level3 = 'off' | 'subtle' | 'full';

export interface Settings {
  // Presentation — effects
  speed: Speed;
  flip3d: boolean;
  glow: 'off' | 'subtle' | 'full';
  shadows: 'off' | 'simple' | 'soft';
  particles: 'off' | 'reduced' | 'full';
  shake: Level3;
  dice: '3d' | '2d' | 'instant';
  reducedMotion: boolean;
  // Presentation — other
  zoomOnHover: boolean;
  zoomSize: number;
  boardBrightness: number;
  alwaysChips: boolean;
  uiScale: number;
  colorblind: boolean;
  autoReduce: boolean;
  /** Change Request 1, Part D: readability. */
  showcase: 'on' | 'opponents' | 'off';
  spotlight: boolean;
  /** Play each battle's outcome on the 3D battlefield. */
  battles3d: boolean;
  holdTime: 'short' | 'normal' | 'long';
  // Audio
  volMaster: number;
  volMusic: number;
  volSfx: number;
  placeholderSounds: boolean;
  // Gameplay
  startingHP: number;
  /** Which defaults this copy was saved under (see load). */
  version: number;
  diceVariant: 'standard' | 'noModifier';
  autoPass: boolean;
  trapWindowSec: number;
  fastWindows: boolean;
  turnTimer: 0 | 30 | 60 | 120;
  confirmEndPhase: boolean;
  logVerbosity: 'brief' | 'normal' | 'full';
  // Accessibility
  /** Lettering (see fonts.ts). */
  font: string;
  fontScale: number;
  highContrast: boolean;
}

export const SPEED_FACTOR: Record<Speed, number> = { instant: 0, fast: 0.6, normal: 1, cinematic: 1.6 };

const prefersReduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export const DEFAULTS: Settings = {
  speed: prefersReduced ? 'instant' : 'normal',
  flip3d: true,
  glow: 'full',
  shadows: 'soft',
  particles: prefersReduced ? 'off' : 'full',
  shake: prefersReduced ? 'off' : 'subtle',
  dice: prefersReduced ? 'instant' : '3d',
  reducedMotion: prefersReduced,
  zoomOnHover: true,
  zoomSize: 330,
  boardBrightness: 1,
  alwaysChips: false,
  uiScale: 1,
  colorblind: false,
  autoReduce: true,
  showcase: 'on',
  spotlight: true,
  battles3d: true,
  holdTime: 'normal',
  volMaster: 0.8,
  volMusic: 0.5,
  volSfx: 0.8,
  placeholderSounds: true,
  startingHP: 20, // same as data/rules.json
  version: 2,
  diceVariant: 'standard',
  autoPass: true,
  trapWindowSec: 3,
  fastWindows: false,
  turnTimer: 0,
  confirmEndPhase: false,
  logVerbosity: 'normal',
  font: DEFAULT_FONT,
  fontScale: 1,
  highContrast: false,
};

export const PRESETS: Record<'performance' | 'quality', Partial<Settings>> = {
  performance: { speed: 'instant', particles: 'off', shake: 'off', shadows: 'simple', glow: 'subtle', dice: 'instant', flip3d: false, battles3d: false },
  quality: { speed: 'cinematic', particles: 'full', shake: 'full', shadows: 'soft', glow: 'full', dice: '3d', flip3d: true, battles3d: true, reducedMotion: false },
};

const KEY = 'psiwars.settings';
type Listener = (s: Settings) => void;
const listeners = new Set<Listener>();

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<Settings>;
      // The default Lab HP went from 15 to 20: a copy saved before that still holds the old default.
      if ((saved.version ?? 1) < 2 && saved.startingHP === 15) saved.startingHP = DEFAULTS.startingHP;
      return { ...DEFAULTS, ...saved, version: DEFAULTS.version };
    }
  } catch {
    /* private mode / blocked storage: defaults */
  }
  return { ...DEFAULTS };
}

let current: Settings = load();

export function settings(): Settings {
  return current;
}

export function updateSettings(patch: Partial<Settings>, persist = true): void {
  current = { ...current, ...patch };
  if (patch.reducedMotion === true) current = { ...current, speed: 'instant', particles: 'off', shake: 'off', dice: 'instant' };
  if (persist) {
    try {
      localStorage.setItem(KEY, JSON.stringify(current));
    } catch {
      /* ignore */
    }
  }
  applySettings();
  for (const l of listeners) l(current);
}

export function resetSettings(): void {
  current = { ...DEFAULTS };
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  applySettings();
  for (const l of listeners) l(current);
}

export function onSettings(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Effective animation speed factor (0 = instant). */
export function speedFactor(): number {
  return current.reducedMotion ? 0 : SPEED_FACTOR[current.speed];
}

export function applySettings(): void {
  const root = document.documentElement;
  const s = current;
  root.style.setProperty('--speed', String(Math.max(speedFactor(), 0.001)));
  root.style.setProperty('--board-brightness', String(s.boardBrightness));
  root.style.setProperty('--font-scale', String(s.fontScale));
  void applyFont(s.font);
  root.dataset.glow = s.glow;
  root.dataset.shadows = s.shadows;
  root.dataset.cb = s.colorblind ? 'on' : 'off';
  root.dataset.contrast = s.highContrast ? 'high' : 'normal';
  root.dataset.flip = s.flip3d ? '3d' : 'fade';
  root.dataset.motion = speedFactor() === 0 ? 'none' : 'on';
  window.dispatchEvent(new Event('resize')); // re-fit the stage for UI scale
}
