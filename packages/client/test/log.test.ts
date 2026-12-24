import { describe, expect, it } from 'vitest';
import type { GameEvent } from '@psi-wars/shared';
import { eventLine, type Namer } from '../src/render/log';

const namer = { name: (u: string) => u, cardName: (c: string) => c } as unknown as Namer;
const line = (e: object) => eventLine(e as GameEvent, (s) => `P${s}`, namer, 0, 'normal')?.text;

describe('battle log lines', () => {
  it('describes a revived unit with and without strength changes', () => {
    const e = { type: 'UnitRevived', seat: 1, uid: 'u1', cardId: 'Hatchling' };
    expect(line({ ...e, mods: null })).toBe('P1 brought Hatchling back into play.');
    expect(line({ ...e, mods: { cyber: 0, psionic: -1, physical: 2 } })).toBe('P1 brought Hatchling back into play (+2 Physical, -1 Psionic).');
  });
  it('names the Lab a card was played on', () => {
    const e = { type: 'CardPlayed', uid: 'c1', cardId: 'Overload Strike' };
    expect(line({ ...e, seat: 0, target: 'lab:1' })).toBe("You played Overload Strike on P1's Lab.");
    expect(line({ ...e, seat: 1, target: 'lab:0' })).toBe('P1 played Overload Strike on your Lab.');
    expect(line({ ...e, seat: 1, target: 'Hatchling' })).toBe('P1 played Overload Strike on Hatchling.');
  });
});
