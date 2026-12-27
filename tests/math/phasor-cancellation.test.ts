import { expect, it } from 'vitest';
import { solveAcMna, type AcBranch } from '../../src/core/math/acMna.ts';

const source = (id: string, phaseDeg: number, value = 1): AcBranch =>
  ({ id, type: 'current_source', nodeA: 0, nodeB: 1, phaseDeg, value });
const load: AcBranch = { id: 'R', nodeA: 1, nodeB: 0, type: 'resistor', value: 1e15 };

it.each([0, 90, -90, 30, -135, 360])('opposite sources at %i degrees leave no load power', angle => {
  const result = solveAcMna([source('a', angle), source('b', angle + 180), load], 50);
  const branch = result.branches.find(b => b.id === 'R')!;
  expect(Math.hypot(branch.voltage.re, branch.voltage.im)).toBe(0);
  expect(branch.power.re).toBe(0);
});

it('preserves a small independent quadrature signal', () => {
  const result = solveAcMna([source('a', 0), source('b', 180), source('c', 90, 1e-15), load], 50);
  expect(result.voltages.get(1)!.im).toBeCloseTo(1, 12);
});
