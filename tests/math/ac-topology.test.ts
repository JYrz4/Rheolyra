import { expect, it } from 'vitest';
import { solveAcMna, type AcBranch } from '../../src/core/math/acMna.ts';

it('matches a closed-form RC ladder under relabeling and reversed branch order', () => {
  const count = 60;
  const frequency = 1 / (2 * Math.PI);
  const conductance = 0.01;
  // Each node is connected to its successor by 100 ohms and to ground
  // through a 10 mF capacitor. Compute an independent series/parallel
  // reduction from the load, then use voltage division towards the load.
  const branches: AcBranch[] = [
    { id: 'v', type: 'voltage_source', nodeA: 0, nodeB: 1, value: 1, phaseDeg: 180 },
  ];
  for (let node = 1; node <= count; node++) {
    branches.push({ id: 'c' + node, type: 'capacitor', nodeA: node, nodeB: 0, value: conductance });
    if (node < count) branches.push({ id: 'r' + node, type: 'resistor', nodeA: node, nodeB: node + 1, value: 100 });
  }
  const divider = new Map<number, [number, number]>();
  let gr = 0, gi = conductance;
  for (let node = count; node > 1; node--) {
    const re = 1 + 100 * gr, im = 100 * gi;
    const d = re * re + im * im;
    divider.set(node, [re / d, -im / d]);
    gr = (1 - re / d) / 100;
    gi = conductance + im / (100 * d);
  }

  for (const permuted of [false, true]) {
    const label = (n: number) => permuted && n !== 0 ? 1000 - 3 * n : n;
    const input = permuted ? [...branches].reverse().map(b => ({ ...b, nodeA: label(b.nodeA), nodeB: label(b.nodeB) })) : branches;
    const result = solveAcMna(input, frequency);
    let vr = 1, vi = 0;
    for (let node = 1; node <= count; node++) {
      if (node > 1) {
        const [re, im] = divider.get(node)!;
        [vr, vi] = [vr * re - vi * im, vr * im + vi * re];
      }
      const voltage = result.voltages.get(label(node))!;
      expect(Math.hypot(voltage.re - vr, voltage.im - vi) / Math.hypot(vr, vi)).toBeLessThan(1e-9);
    }
    expect(result.diagnostics.relativeKcl).toBeLessThan(1e-9);
  }
});

it('distinguishes redundant constraints and current source cuts from range errors', () => {
  const voltage: AcBranch = { id: 'v', type: 'voltage_source', nodeA: 1, nodeB: 0, value: 1 };
  expect(() => solveAcMna([voltage, { ...voltage, id: 'duplicate' }], 50)).toThrow(/lazo/);
  expect(() => solveAcMna([{ ...voltage, nodeB: 1 }], 50)).toThrow(/lazo/);
  expect(() => solveAcMna([voltage, { ...voltage, id: 'i', type: 'current_source', nodeA: 2 }], 50)).toThrow(/corte/);
  expect(() => solveAcMna([{ ...voltage, type: 'resistor', nodeA: 0 }], 50)).toThrow(/sin incógnitas/);
});

it('allows a voltage source to absorb power from a phased current source', () => {
  const result = solveAcMna([
    { id: 'v', type: 'voltage_source', nodeA: 0, nodeB: 55, value: 2, phaseDeg: 30 },
    { id: 'i', type: 'current_source', nodeA: 55, nodeB: 0, value: 0.5, phaseDeg: 90 },
  ], 50);
  expect(result.branches[0]!.power.re).toBeCloseTo(0.5, 12);
  expect(result.branches[0]!.power.im).toBeCloseTo(-Math.sqrt(3) / 2, 12);
  expect(result.diagnostics.relativePowerImbalance).toBeLessThan(1e-14);
});
