import { describe, expect, it } from 'vitest';
import { dieSvg } from '../src/render/dice';

describe('dice faces', () => {
  it('a Calibrated die (side 0) shows the +2 it is set to, for every ability', () => {
    for (const ab of ['cyber', 'psionic', 'physical'] as const) {
      const svg = dieSvg(ab, 0);
      expect(svg).toContain('>+2<');
      expect(svg).toContain('Calibrated');
    }
  });

  it('rolled faces keep their pips and icons', () => {
    expect(dieSvg('cyber', 3).match(/r="8\.5"/g)).toHaveLength(3);
    expect(dieSvg('cyber', 6)).toContain('<polygon');
    expect(dieSvg('cyber', 3)).not.toContain('+2');
  });
});
