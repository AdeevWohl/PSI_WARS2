import type { CardDef } from '@psi-wars/engine';

/** Stands in for a card's rules where a Lab takes a card's place. Kept apart so the match screen can name it without loading the 3D code. */
export const LAB = { id: 'LAB', name: 'Lab', cardType: 'BattleUnit', unitType: 'Robot', art: '' } as unknown as CardDef;
