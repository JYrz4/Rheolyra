import { expect, it } from 'vitest';
import { solveMNA } from '../../src/core/math/mna.ts';
import { oracleDiagram } from '../oracle/netlist.ts';

it.each([[0, 1, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0], [0, 2, 1], [1, 0, 2]])(
  'KCL retains a small injection in order %i, %i, %i', (a, b, c) => {
    const sources = [1e9, 1e-8, -1e9];
    const parts = [a, b, c].map(index => {
      const current = sources[index]!;
      return { type: 'current_source' as const, a: current > 0 ? 0 : 1,
        b: current > 0 ? 1 : 0, value: Math.abs(current) };
    });
    const result = solveMNA(oracleDiagram([...parts, { type: 'resistor', a: 1, b: 0, value: 1e9 }]));
    expect(result.ok).toBe(true);
    // Opposite injections cancel. 10 nA through 1 GΩ gives 10 V and 100 nW.
    const load = result.branchResults.find(r => r.type === 'resistor')!;
    expect(load.voltage).toBeCloseTo(10, 12);
    expect(load.current).toBeCloseTo(1e-8, 20);
    expect(load.power).toBeCloseTo(1e-7, 18);
    expect(result.conservation!.kclMaxError).toBeLessThan(1e-20);
    expect(result.conservation).toMatchObject({ kclPassed: true, kvlPassed: true, powerPassed: true });
  },
);
