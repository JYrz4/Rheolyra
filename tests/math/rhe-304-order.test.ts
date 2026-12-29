import { expect, it } from 'vitest';
import { solveMNA } from '../../src/core/math/mna.ts';
import { solveAcMna, type AcBranch } from '../../src/core/math/acMna.ts';
import { oracleDiagram } from '../oracle/netlist.ts';

function permutations<T>(values: readonly T[]): T[][] {
  return values.length === 0 ? [[]] : values.flatMap((v, i) => permutations(values.filter((_, j) => i !== j)).map(rest => [v, ...rest]));
}

it('DC preserves analytical load under every source and component order', () => {
  const parts = [
    { type: 'current_source' as const, a: 0, b: 1, value: 1e9 },
    { type: 'current_source' as const, a: 0, b: 1, value: 1e-8 },
    { type: 'current_source' as const, a: 1, b: 0, value: 1e9 },
    { type: 'resistor' as const, a: 1, b: 0, value: 1e9 },
  ];
  for (const order of permutations(parts)) {
    const result = solveMNA(oracleDiagram(order));
    expect(result.ok).toBe(true);
    expect(result.branchResults.find(r => r.type === 'resistor')!.voltage).toBeCloseTo(10, 12);
    expect(result.conservation).toMatchObject({ kclPassed: true, kvlPassed: true, powerPassed: true });
  }
});

it('AC preserves analytical quadrature load under every source and component order', () => {
  const parts: AcBranch[] = [
    { id: 'a', type: 'current_source', nodeA: 0, nodeB: 1, value: 1, phaseDeg: 0 },
    { id: 'b', type: 'current_source', nodeA: 0, nodeB: 1, value: 1, phaseDeg: 180 },
    { id: 'c', type: 'current_source', nodeA: 0, nodeB: 1, value: 1e-15, phaseDeg: 90 },
    { id: 'R', type: 'resistor', nodeA: 1, nodeB: 0, value: 1e15 },
  ];
  for (const order of permutations(parts)) {
    const result = solveAcMna(order, 50);
    expect(result.voltages.get(1)!.re).toBeCloseTo(0, 12);
    expect(result.voltages.get(1)!.im).toBeCloseTo(1, 12);
  }
});
