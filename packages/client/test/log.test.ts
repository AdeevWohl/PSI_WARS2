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
});
