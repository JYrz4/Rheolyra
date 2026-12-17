import { expect, it } from 'vitest';
import { solveAcMna, type AcBranch } from '../../src/core/math/acMna.ts';
import fixture from './fixtures/ac-reference.json';

it('H1: accepts the 21-node reference network and matches the rational oracle', () => {
  const result = solveAcMna(fixture.branches as AcBranch[], fixture.frequencyHz);
  let error = 0, scale = 0;
  for (const [node, [re = 0, im = 0]] of Object.entries(fixture.expectedNodeVoltages)) {
    const actual = result.voltages.get(Number(node))!;
    error = Math.max(error, Math.hypot(actual.re - re, actual.im - im));
    scale = Math.max(scale, Math.hypot(re, im));
  }
  console.info('H1: relative voltage norm error =', error / scale);
  expect(error / scale).toBeLessThan(1e-9);
});

it('H2: resolves the small series drop and current against Ohm’s law', () => {
  const result = solveAcMna([
    { id: 'v', type: 'voltage_source', nodeA: 1, nodeB: 0, value: 1 },
    { id: 'rs', type: 'resistor', nodeA: 1, nodeB: 2, value: 1e-3 },
    { id: 'rl', type: 'resistor', nodeA: 2, nodeB: 0, value: 1e11 },
  ], 50);
  const reference = 1 / (1e11 + 1e-3);
  console.info('H2: relative series current error =', Math.abs(result.branches[1]!.current.re / reference - 1));
  for (const branch of result.branches.slice(1)) {
    expect(Math.hypot(branch.current.re / reference - 1, branch.current.im / reference)).toBeLessThan(1e-9);
  }
});

it('H3: flags extreme parallel resonance despite a well scaled linear system', () => {
  const result = solveAcMna([
    { id: 'i', type: 'current_source', nodeA: 0, nodeB: 1, value: 1e-6 },
    { id: 'r', type: 'resistor', nodeA: 1, nodeB: 0, value: 1e16 },
    { id: 'l', type: 'inductor', nodeA: 1, nodeB: 0, value: 1 },
    { id: 'c', type: 'capacitor', nodeA: 1, nodeB: 0, value: 1 },
  ], 1 / (2 * Math.PI));
  const voltage = result.voltages.get(1)!;
  // Rational reference for the exact IEEE-754 input frequency with high precision π.
  const oracleError = Math.hypot(voltage.re - 3.954e9, voltage.im + 4.889e9) / Math.hypot(3.954e9, 4.889e9);
  console.info('H3: relative voltage discrepancy versus reference =', oracleError);
  expect(result.diagnostics.parameterSensitivity).toBe('high');
  expect(result.diagnostics.balancedCondition).toBeCloseTo(1, 12);
});
