/**
 * The game's lettering. A set is one display font (names, numbers, buttons, titles) and one text font (rules,
 * hints), both free Google Fonts. Fonts drawn at the same size look very different in size, so each one is
 * scaled to match: switching sets changes the look, not the layout.
 */
interface Face {
  family: string;
  weights: number[];
  /** Percent, so that all sets look equally large. */
  adjust: number;
  /** Height of a capital, percent of the size: used to centre the letters in their line. Absent = leave as it is. */
  cap?: number;
}

export interface FontSet {
  id: string;
  name: string;
  note: string;
  display: Face;
  text: Face;
  /** How much longer a card name may be than in the original font before it has to shrink. */
  room: number;
}

const W = [400, 500, 600, 700, 800];
const sourceSans: Face = { family: 'Source Sans 3', weights: W, adjust: 104, cap: 66 };

export const FONT_SETS: FontSet[] = [
  { id: 'frontline', name: 'Frontline', note: 'Sleek and technical. The recommended one.', display: { family: 'Saira Semi Condensed', weights: [500, 600, 700, 800, 900], adjust: 107, cap: 69 }, text: sourceSans, room: 1.26 },
  { id: 'signal', name: 'Signal', note: 'Narrow and plain: the clearest at a glance.', display: { family: 'Barlow Condensed', weights: [500, 600, 700, 800, 900], adjust: 112, cap: 71 }, text: sourceSans, room: 1.38 },
  { id: 'neon', name: 'Neon', note: 'Squared and light, like a city terminal.', display: { family: 'Rajdhani', weights: [500, 600, 700], adjust: 116, cap: 65 }, text: sourceSans, room: 1.18 },
  { id: 'machine', name: 'Machine', note: 'Cut corners like a robot, with the easiest text to read.', display: { family: 'Chakra Petch', weights: [500, 600, 700], adjust: 103, cap: 70 }, text: { family: 'Atkinson Hyperlegible Next', weights: W, adjust: 99, cap: 67 }, room: 1.15 },
  { id: 'heavy', name: 'Heavy', note: 'Tall and military.', display: { family: 'Oswald', weights: [500, 600, 700], adjust: 94, cap: 81 }, text: { family: 'IBM Plex Sans', weights: [400, 500, 600, 700], adjust: 96, cap: 70 }, room: 1.48 },
  { id: 'saga', name: 'Saga', note: 'A storybook serif, closer to a fantasy card game.', display: { family: 'Kreon', weights: [500, 600, 700], adjust: 107, cap: 67 }, text: sourceSans, room: 1.3 },
  { id: 'classic', name: 'Classic', note: 'The lettering the game started with.', display: { family: 'Orbitron', weights: [500, 700, 800, 900], adjust: 100 }, text: { family: 'Exo 2', weights: W, adjust: 100 }, room: 1 },
];
export const DEFAULT_FONT = 'frontline';

/** Every font gets the same line height, with its capitals in the middle: labels sit centred in their buttons. */
function metrics(f: Face): string {
  if (!f.cap) return '';
  const line = (1.22 * 100 * 100) / f.adjust;
  return ` size-adjust: ${f.adjust}%; ascent-override: ${((line + f.cap) / 2).toFixed(1)}%; descent-override: ${((line - f.cap) / 2).toFixed(1)}%; line-gap-override: 0%;`;
}

const FALLBACK = "'Segoe UI', system-ui, sans-serif";
const byId = (id: string): FontSet => FONT_SETS.find((f) => f.id === id) ?? FONT_SETS.find((f) => f.id === DEFAULT_FONT)!;
let current = byId(DEFAULT_FONT);

export const fontSet = (): FontSet => current;
/** For text drawn on a canvas (the 3D cards). */
export const displayFont = (): string => `"${current.display.family}", sans-serif`;
export const textFont = (): string => `"${current.text.family}", sans-serif`;

const loads = new Map<string, Promise<void>>();

/** Fetch a set (once). Without a connection the system font stands in. */
export function loadFont(id: string): Promise<void> {
  const set = byId(id);
  const known = loads.get(set.id);
  if (known) return known;
  const faces = [set.display, set.text].filter((f, i, all) => all.findIndex((x) => x.family === f.family) === i);
  const url = `https://fonts.googleapis.com/css2?${faces.map((f) => `family=${f.family.replace(/ /g, '+')}:wght@${f.weights.join(';')}`).join('&')}&display=swap`;
  const load = (async () => {
    try {
      const css = await (await fetch(url)).text();
      const scaled = css.replace(/@font-face\s*\{[^}]*\}/g, (block) => {
        const f = faces.find((x) => block.includes(`'${x.family}'`));
        return f ? block.replace('{', `{${metrics(f)}`) : block;
      });
      const style = document.createElement('style');
      style.dataset.font = set.id;
      style.textContent = scaled;
      document.head.append(style);
      await Promise.allSettled(faces.flatMap((f) => [f.weights[0]!, f.weights[f.weights.length - 1]!].map((w) => document.fonts.load(`${w} 20px "${f.family}"`))));
    } catch {
      loads.delete(set.id);
    }
  })();
  loads.set(set.id, load);
  return load;
}

/** Everything on screen changes at once, when the new font has arrived. */
export async function applyFont(id: string): Promise<void> {
  const set = byId(id);
  current = set;
  await loadFont(set.id);
  if (current !== set) return;
  const root = document.documentElement;
  root.style.setProperty('--font-display', `'${set.display.family}', ${FALLBACK}`);
  root.style.setProperty('--font-ui', `'${set.text.family}', ${FALLBACK}`);
  root.style.setProperty('--name-room', String(set.room));
  root.dataset.font = set.id;
  window.dispatchEvent(new Event('fontchange'));
}
