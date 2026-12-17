import { describe, expect, it } from 'vitest';
import { solveAcMna, type AcBranch, type AcComplex } from '../../src/core/math/acMna.ts';
import { solveSeriesAc } from '../../src/tools/acSeries.ts';

const near = (actual: AcComplex, re: number, im: number, digits = 9) => {
  expect(actual.re).toBeCloseTo(re, digits);
  expect(actual.im).toBeCloseTo(im, digits);
};

function conservation(branches: AcBranch[], frequency: number) {
  const result = solveAcMna(branches, frequency);
  const sum = new Map<number, AcComplex>();
  for (const [index, branch] of branches.entries()) {
    const current = result.branches[index]!.current;
    for (const [node, sign] of [[branch.nodeA, 1], [branch.nodeB, -1]] as const) {
      const previous = sum.get(node) ?? { re: 0, im: 0 };
      sum.set(node, { re: previous.re + sign * current.re, im: previous.im + sign * current.im });
    }
  }
  for (const current of sum.values()) near(current, 0, 0);
  near(result.totalPower, 0, 0);
  expect(result.diagnostics.relativeKcl).toBeLessThan(1e-9);
  return result;
}

describe('AC MNA independent analytical cases', () => {
  const f = 50;
  const w = 2 * Math.PI * f;

  it('solves parallel RC at equal conductance and susceptance', () => {
    const branches: AcBranch[] = [
      { id: 'v', type: 'voltage_source', nodeA: 1, nodeB: 0, value: 10 },
      { id: 'r', type: 'resistor', nodeA: 1, nodeB: 0, value: 100 },
      { id: 'c', type: 'capacitor', nodeA: 1, nodeB: 0, value: 1 / (w * 100) },
    ];
    const result = conservation(branches, f);
    near(result.branches[1]!.current, 0.1, 0);
    near(result.branches[2]!.current, 0, 0.1);
    near(result.branches[2]!.power, 0, -1);
    near(result.branches[0]!.current, -0.1, -0.1);
  });

  it('solves a three-node voltage divider with sources at 0 and 90 degrees', () => {
    const branches: AcBranch[] = [
      { id: 'v1', type: 'voltage_source', nodeA: 1, nodeB: 0, value: 10 },
      { id: 'v2', type: 'voltage_source', nodeA: 2, nodeB: 0, value: 10, phaseDeg: 90 },
      { id: 'r1', type: 'resistor', nodeA: 1, nodeB: 3, value: 100 },
      { id: 'r2', type: 'resistor', nodeA: 2, nodeB: 3, value: 100 },
      { id: 'r3', type: 'resistor', nodeA: 3, nodeB: 0, value: 100 },
    ];
    const result = conservation(branches, f);
    near(result.voltages.get(3)!, 10 / 3, 10 / 3);
    near(result.branches[4]!.current, 1 / 30, 1 / 30);
    near(result.branches[4]!.power, 2 / 9, 0);
  });

  it('stamps a phased current source with passive branch direction', () => {
    const branches: AcBranch[] = [
      { id: 'i', type: 'current_source', nodeA: 0, nodeB: 1, value: 0.2, phaseDeg: -90 },
      { id: 'r', type: 'resistor', nodeA: 1, nodeB: 0, value: 50 },
    ];
    const result = conservation(branches, f);
    near(result.voltages.get(1)!, 0, -10);
    near(result.branches[0]!.current, 0, -0.2);
    near(result.branches[1]!.power, 2, 0);
  });

  it.each([25, 50, 1 / (2 * Math.PI * Math.sqrt(0.1 * 0.00001)), 500])(
    'agrees with series RLC impedance and experiment at %f Hz', (frequency) => {
      const branches: AcBranch[] = [
        { id: 'v', type: 'voltage_source', nodeA: 1, nodeB: 0, value: 12 },
        { id: 'r', type: 'resistor', nodeA: 1, nodeB: 2, value: 100 },
        { id: 'l', type: 'inductor', nodeA: 2, nodeB: 3, value: 0.1 },
        { id: 'c', type: 'capacitor', nodeA: 3, nodeB: 0, value: 0.00001 },
      ];
      const result = conservation(branches, frequency);
      const x = 2 * Math.PI * frequency * 0.1 - 1 / (2 * Math.PI * frequency * 0.00001);
      const denominator = 100 ** 2 + x ** 2;
      const real = 12 * 100 / denominator, imaginary = -12 * x / denominator;
      near(result.branches[1]!.current, real, imaginary);
      const experiment = solveSeriesAc(100, 0.1, 0.00001, frequency, 12);
      expect(Math.hypot(real, imaginary)).toBeCloseTo(experiment.current, 10);
      expect(result.branches[1]!.power.re).toBeCloseTo(experiment.active, 9);
      expect(result.branches[2]!.power.im + result.branches[3]!.power.im).toBeCloseTo(experiment.reactive, 9);
      expect(Math.atan2(imaginary, real) * 180 / Math.PI).toBeCloseTo(experiment.phaseDeg, 9);
    },
  );

  it('rejects singular, incompatible, invalid and out-of-range systems', () => {
    const resistor: AcBranch = { id: 'r', type: 'resistor', nodeA: 1, nodeB: 2, value: 100 };
    expect(() => solveAcMna([resistor], f)).toThrow(/sin solución única/);
    const v: AcBranch = { id: 'v1', type: 'voltage_source', nodeA: 1, nodeB: 0, value: 10 };
    expect(() => solveAcMna([v, { ...v, id: 'v2', value: 5 }], f)).toThrow(/sin solución única/);
    expect(() => solveAcMna([{ ...resistor, value: 0 }], f)).toThrow();
    expect(() => solveAcMna([resistor, resistor], f)).toThrow();
    expect(() => solveAcMna([resistor], 0)).toThrow();
    expect(() => solveAcMna([{ ...resistor, type: 'bad' as AcBranch['type'] }], f)).toThrow();
    expect(() => solveAcMna([{ ...v, value: -1 }], f)).toThrow();
    expect(() => solveAcMna([{ ...v, phaseDeg: Infinity }], f)).toThrow();
    expect(() => solveAcMna([v], Number.MAX_VALUE)).toThrow();
    expect(() => solveAcMna([{ ...resistor, type: 'capacitor', value: Number.MIN_VALUE }], Number.MIN_VALUE)).toThrow();
    expect(() => solveAcMna(Array.from({ length: 513 }, (_, i) => ({ ...resistor, id: String(i) })), f)).toThrow();
    expect(() => solveAcMna(Array.from({ length: 129 }, (_, i) => ({ ...resistor, id: String(i), nodeA: i + 1, nodeB: 0 })), f)).toThrow();
  });

  it('normalizes large finite phases and handles zero amplitude', () => {
    const v: AcBranch = { id: 'v', type: 'voltage_source', nodeA: 1, nodeB: 0, value: 10, phaseDeg: 360000090 };
    const r: AcBranch = { id: 'r', type: 'resistor', nodeA: 1, nodeB: 0, value: 100 };
    near(conservation([v, r], f).voltages.get(1)!, 0, 10);
    near(conservation([{ ...v, value: 0 }, r], f).voltages.get(1)!, 0, 0);
  });
});
