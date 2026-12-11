import { expect, it } from 'vitest';
import { solveAcMna, type AcBranch } from '../../src/core/math/acMna.ts';
import networks from './fixtures/ac-audit-sample.json';

it.each([6, 12])('checks ordinary AC results against sampled E9 networks (%i decades)', decades => {
  let ordinary = 0, warned = 0, refused = 0, maxError = 0, maxLocalError = 0;
  const refusalReasons: Record<string, number> = {};
  for (const network of networks.filter(item => item.decades === decades)) {
    let result: ReturnType<typeof solveAcMna>;
    try {
      result = solveAcMna(network.branches as AcBranch[], network.frequency);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (!/Precisión AC insuficiente|límite del sistema AC/.test(reason)) throw error;
      refusalReasons[reason] = (refusalReasons[reason] ?? 0) + 1;
      refused++;
      continue;
    }
    if (result.diagnostics.parameterSensitivity === 'high') {
      warned++;
      continue;
    }
    ordinary++;
    const scale = Math.max(...network.voltages.map(([re, im]) => Math.hypot(re!, im!)));
    let normError = 0;
    for (const [i, [re, im]] of network.voltages.entries()) {
      if (result.diagnostics.unresolvedVoltages.has(i + 1)) continue;
      const value = result.voltages.get(i + 1)!;
      const error = Math.hypot(value.re - re!, value.im - im!);
      normError = Math.max(normError, error / scale);
      if (Math.hypot(re!, im!) > 0) maxLocalError = Math.max(maxLocalError, error / Math.hypot(re!, im!));
    }
    maxError = Math.max(maxError, normError);
  }
  console.info('E9 sample', JSON.stringify({ decades, ordinary, warned, refused, maxError, maxLocalError, refusalReasons }));
  expect(ordinary).toBeGreaterThan(0);
  expect(maxError).toBeLessThan(1e-6);
  expect(maxLocalError).toBeLessThan(1e-6);
});

it('resolves passive tails at the exact potential of their connected node', () => {
  const branches: AcBranch[] = [
    {id:'v',type:'voltage_source',nodeA:1,nodeB:0,value:1,phaseDeg:30},
    {id:'load',type:'resistor',nodeA:1,nodeB:0,value:47},
    {id:'stub-r',type:'resistor',nodeA:1,nodeB:2,value:173},
    {id:'stub-l',type:'inductor',nodeA:3,nodeB:2,value:0.067},
    {id:'stub-c',type:'capacitor',nodeA:3,nodeB:4,value:1.75e-6},
  ];
  const result = solveAcMna(branches, 73);
  for (const node of [2,3,4]) {
    expect(result.voltages.get(node)).toBe(result.voltages.get(1));
    expect(result.diagnostics.voltageUncertainty.get(node)).toBe(result.diagnostics.voltageUncertainty.get(1));
  }
  for (const branch of result.branches.slice(2)) {
    expect(Math.hypot(branch.current.re, branch.current.im)).toBe(0);
    expect(Math.hypot(branch.voltage.re, branch.voltage.im)).toBe(0);
  }
  expect(result.diagnostics.relativeKcl).toBeLessThan(1e-12);

  // An externally excited leaf cannot be reduced to the same equipotential.
  const excited = solveAcMna([...branches, {id:'i',type:'current_source',nodeA:0,nodeB:4,value:0.001}], 73);
  expect(excited.voltages.get(4)).not.toEqual(excited.voltages.get(3));
});
