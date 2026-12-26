/** Short explanations of game keywords, shown under a card's text in the preview and hover caption. */
import type { CardDef } from '@psi-wars/engine';

export const KEYWORD_HELP: Record<string, string> = {
  'Lock-On': 'Before the dice in a blocked battle, pay the Lock-On cost: the enemy’s Physical die is fixed on face 1 (+1, no icons, no re-roll). Or use it when that enemy makes an ability roll, to choose the face. Once per Lock-On unit per battle.',
  Calibrate: 'Before rolling, replace that combat die with a fixed +2 (no icons). It can still be destroyed by an enemy Obliterate.',
  Protocol: 'A Robot operating mode. Chosen when the unit is created and again in each of your Creation phases; the active mode is public.',
  Mutate: 'Gain strength that lasts while the unit stays in play. Defy, Harden, Hatch and Inherit are all ways to mutate.',
  Defy: 'When this unit is Disoriented in a blocked battle and survives, its mind has fought it off: +1 permanent Psionic.',
  Harden: 'When neither side is destroyed in a blocked battle, this unit gains +1 permanent Physical.',
  Hatch: 'The number is how many blocked battles this unit must survive. The eggs on the card count them down; when the last one cracks, it gets the effect, once.',
  Inherit: 'When this unit is destroyed, choose another Creature you control: it gets all the permanent strength this unit gained from mutating and feasting.',
  Fade: 'Each time this unit attacks, is blocked and survives, it learns the card that blocked it. No card with that name can block it again, alone or in a Stack, for as long as it stays in play.',
  Fester: 'Combat damage from this unit, or the Stack it is in, does not heal at the end of the turn. It stays for as long as the wounded unit is in play, and always leaves it at least 1 Physical.',
  Malware: 'An affliction: the unit loses 1 Cyber at the start of each of its owner’s turns, down to 0. A unit with no Cyber to lose cannot catch it.',
  Leech: 'An affliction: the unit loses 1 Psionic at the start of each of its owner’s turns, down to 0. A unit with no Psionic to lose cannot catch it.',
  Reboot: 'In your Creation phase, deplete this unit: one of your Robots or Cyborgs (it can be this one) is rid of every affliction, and has back what they took.',
  Forge: 'Make a new Servo Harness (+1 Physical) and put it on a Robot or Cyborg you control that has no Equipment.',
  Afflictions: 'Malware, Leech and Fester: they stay on a unit until a card removes them (Reboot, Purge, Repair Circuit).',
  Feast: 'When this unit, or the Stack it is in, destroys an enemy unit in a blocked battle, it gets the effect written after the word. For a destroyed Stack, choose one member.',
  Cannibalize: 'Destroy another Creature or Cyborg you control as a cost. It goes to the discard pile with its Equipment.',
  Reanimated: 'Returned from the discard pile: +2 permanent Physical and −2 permanent Psionic (minimum 0). Not Mutate.',
  Relocate: 'Move this Equipment to another legal unit in your Creation phase, paying its Relocate cost (or free).',
  Reactive: 'A fast Power: play it in any priority window, on any turn, including in response to another card.',
  Creation: 'A Creation Power: only in your own Creation phase, with nothing waiting to resolve. Reactive Powers can respond to it.',
  Stack: 'A Cyborg joined with one non-Cyborg unit. They fight as one, adding their strengths; destroying the Stack destroys both. When it is hurt, its owner picks which card takes the damage first, and a card at 0 Physical lives as long as the Stack holds. They part at the end of the turn, once damage has healed.',
  Contain: 'The unit is set aside: it cannot attack, defend, or use or grant abilities until the card frees it.',
  Deplete: 'Use a ready card; it stays depleted until its controller\'s Replenish phase. Depleting Creation Units pays costs; a depleted Battle Unit cannot attack or defend, but its passive abilities still work.',
  Disoriented: 'Lost the Cyber or Psionic battle (or has 0 in it): it cannot destroy its opponent this battle.',
  Obliterate: 'Die face 6: destroys the opponent\'s die of the same type. As a number it counts as 4.',
  'Ability roll': 'A roll of the red die for a card ability (X values included). Numeric value: faces 1–5 as shown, face 6 = 4.',
  Burn: 'Destroy a ready Creation Unit of the listed type to pay.',
};

const PATTERNS: [string, RegExp][] = [
  ['Lock-On', /lock-on/i], ['Calibrate', /calibrat/i], ['Protocol', /protocol/i], ['Mutate', /\bmutate/i], ['Defy', /\bdefy:/i], ['Harden', /\bharden:/i], ['Hatch', /\bhatch \d/i], ['Inherit', /\binherit/i], ['Fade', /\bfade:/i], ['Fester', /\bfester/i], ['Malware', /\bmalware/i], ['Leech', /\bleech(?!es)/i], ['Reboot', /\breboot/i], ['Forge', /\bforge\b/i], ['Afflictions', /\baffliction/i], ['Feast', /\bfeast/i], ['Cannibalize', /cannibali/i],
  ['Reanimated', /reanimat/i], ['Relocate', /relocat/i], ['Reactive', /\breactive\b/i], ['Stack', /\bstack/i],
  ['Contain', /\bcontain/i], ['Deplete', /\bdeplete/i], ['Disoriented', /disorient/i], ['Obliterate', /obliterat/i],
  ['Ability roll', /ability roll|\bX\b/], ['Burn', /\bburn/i],
];

/** Keywords that matter for this card: its keyword list plus words in its text. */
export function keywordsFor(def: CardDef): string[] {
  const found = new Set<string>();
  for (const k of def.keywords ?? []) if (KEYWORD_HELP[k]) found.add(k);
  if (def.timing) found.add(def.timing);
  if (def.equip) found.add('Relocate');
  const text = `${def.text ?? ''} ${Object.values(def.protocols ?? {}).join(' ')}`;
  for (const [k, re] of PATTERNS) if (re.test(text)) found.add(k);
  if (Object.values(def.stats ?? {}).includes('X')) found.add('Ability roll');
  return [...found];
}
