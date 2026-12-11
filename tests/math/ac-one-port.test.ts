import { expect, it } from 'vitest';
import { solveAcMna, type AcBranch } from '../../src/core/math/acMna.ts';

const source: AcBranch = { id: 'v', type: 'voltage_source', nodeA: 1, nodeB: 0, value: 10 };
const r = (id: string, nodeA: number, nodeB: number, value = 100): AcBranch =>
  ({ id, nodeA, nodeB, value, type: 'resistor' });
const passives = [r('link', 1, 2), r('edge', 2, 3), r('return', 3, 1)];
const transformer = (node: number) => node === 0 ? 0 : 99 - 7 * node;

it.each([false, true])('reduces a passive loop with one connection (permuted = %s)', permuted => {
  const network = [source, r('load', 1, 0), ...passives];
  const label = permuted ? transformer : (node: number) => node;
  const input = permuted ? [...network].reverse().map(b => ({
    ...b, nodeA: label(b.type === 'resistor' ? b.nodeB : b.nodeA), nodeB: label(b.type === 'resistor' ? b.nodeA : b.nodeB),
  })) : network;
  const result = solveAcMna(input, 73);
  for (const n of [2, 3]) {
    expect(result.voltages.get(label(n))).toBe(result.voltages.get(label(1)));
    expect(result.diagnostics.voltageUncertainty.get(label(n))).toBe(result.diagnostics.voltageUncertainty.get(label(1)));
  }
  for (const branch of result.branches.filter(b => passives.some(p => p.id === b.id))) {
    expect([branch.current, branch.voltage, branch.power].map(z => Math.hypot(z.re, z.im))).toEqual([0, 0, 0]);
  }
  expect(result.diagnostics.relativeKcl).toBeLessThan(1e-12);
});

it.each([0, 1e-12])('does not eliminate a singular or near-resonant ideal LC (offset %s)', offset => {
  const branches: AcBranch[] = [source, r('load', 1, 0),
    { id: 'l', type: 'inductor', nodeA: 1, nodeB: 2, value: 1 },
    { id: 'c', type: 'capacitor', nodeA: 1, nodeB: 2, value: 1 },
  ];
  expect(() => solveAcMna(branches, (1 + offset) / (2 * Math.PI))).toThrow(/modo interno singular o próximo a resonancia.*N1/);
  const offResonance = solveAcMna(branches, 1.01 / (2 * Math.PI));
  expect(offResonance.voltages.get(2)).toBe(offResonance.voltages.get(1));
});

it('keeps internal excitations and two-terminal subnetworks in the solve', () => {
  const excitation: AcBranch = { id: 'i', type: 'current_source', nodeA: 1, nodeB: 2, value: 0.001 };
  const excited = solveAcMna([source, ...passives, excitation], 73);
  // 100 ohms in parallel with 200 gives 200/3 ohms to the fixed node.
  expect(excited.voltages.get(2)!.re).toBeCloseTo(10 + 0.001 * 200 / 3, 12);
  const twoPorts = solveAcMna([source, ...passives, r('second-port', 2, 0)], 73);
  // The equivalent resistance from node 2 to the 10 V node is 200/3 ohms.
  expect(twoPorts.voltages.get(2)!.re).toBeCloseTo(6, 12);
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
