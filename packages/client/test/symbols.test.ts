import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { costText } from '../src/render/symbols';

const flat = (t: string) => costText(t).map((p) => (typeof p === 'string' ? p : `<${p.types.join('')}${p.burn ? '!' : ''}>`)).join('');

describe('costs written as symbols', () => {
  it('reads as "price: effect"', () => {
    expect(flat('Once per Battle phase before its dice, pay P1: gain +1 Physical until end of turn.')).toBe('Once per Battle phase before its dice, <P>: gain +1 Physical until end of turn.');
    expect(flat('Lock-On (deplete G1).')).toBe('Lock-On <G>.');
    expect(flat('Relocate — deplete R/P 1.')).toBe('Relocate: <RP>.');
    expect(flat('pay G2: draw')).toBe('<G><G>: draw');
    expect(flat('destroyed to pay W, deplete it')).toBe('destroyed to pay <GBRP!>, deplete it');
    expect(flat('Pay 1 Bio-Acceleration or Material Animation, and destroy 1. Deal 3 damage.')).toBe('<RP><RP!>: Deal 3 damage.');
  });

  it('leaves no letter costs in any card text', () => {
    const cards = JSON.parse(readFileSync(resolve(__dirname, '../../../data/cards.json'), 'utf8'));
    const list = (Array.isArray(cards) ? cards : cards.cards) as { id: string; text?: string }[];
    expect(list.length).toBeGreaterThan(30);
    for (const c of list) {
      const words = costText(c.text ?? '').filter((p) => typeof p === 'string').join('');
      expect(words, c.id).not.toMatch(/\b[GBRP](\/[GBRP])?\s?\d\b|\b(pay|deplete) [GBRPW]\b/i);
    }
  });
});
