import { expect, it } from 'vitest';
import { analyzeAcCircuit } from '../../src/core/math/acCircuit.ts';
import { solveAcMna, type AcBranch } from '../../src/core/math/acMna.ts';
import { AC_EXAMPLES, createAcExample } from '../../src/core/model/ac.ts';
import { editorGeometryError, inspectEditorGeometry } from '../../src/core/model/geometryBudget.ts';
import { parseValueWithUnit } from '../../src/core/units.ts';

it('detects local H3 sensitivity even when a separate source dominates the voltage scale', () => {
  const tank: AcBranch[] = [
    { id: 'i', type: 'current_source', nodeA: 0, nodeB: 1, value: 1e-26 },
    { id: 'r', type: 'resistor', nodeA: 1, nodeB: 0, value: 1e16 },
    { id: 'l', type: 'inductor', nodeA: 1, nodeB: 0, value: 1 },
    { id: 'c', type: 'capacitor', nodeA: 1, nodeB: 0, value: 1 },
  ];
  const voltage: AcBranch = { id: 'v', type: 'voltage_source', nodeA: 2, nodeB: 0, value: 1 };
  const f = 1 / (2 * Math.PI);
  const local = solveAcMna(tank, f), combined = solveAcMna([voltage, ...tank], f);
  expect(combined.voltages.get(1)).toEqual(local.voltages.get(1));
  expect(combined.diagnostics.balancedCondition).toBeCloseTo(1, 12);
  expect(combined.diagnostics.parameterSensitivity).toBe('high');
  expect(combined.diagnostics.parameterRoundoffIndicator).toBeGreaterThan(1e-7);
  expect(solveAcMna([voltage, ...tank.map(branch => branch.id === 'r' ? { ...branch, value: 10 } : branch)], f)
    .diagnostics.parameterSensitivity).toBe('ordinary');
});

it('resolves all examples through their drawn connections and keeps the sign of reactive power', () => {
  const examples = AC_EXAMPLES.map((_, index) => {
    const diagram = createAcExample(index);
    expect(editorGeometryError(inspectEditorGeometry(diagram))).toBeFalsy();
    const report = analyzeAcCircuit(diagram);
    if (report.kind !== 'ready') throw new Error(report.message);
    expect(report.result.diagnostics.relativeKcl).toBeLessThan(1e-10);
    expect(report.result.diagnostics.relativePowerImbalance).toBeLessThan(1e-10);
    return report;
  });
  const passiveQ = (index: number) => -examples[index]!.result.branches[0]!.power.im;
  expect(passiveQ(0)).toBeLessThan(0);
  expect(passiveQ(1)).toBeGreaterThan(0);
  expect(Math.abs(passiveQ(2))).toBeLessThan(1e-10);
  expect(examples[3]!.netlist.nodes).toHaveLength(4);
  expect(parseValueWithUnit('4,7 µF', 'capacitance')).toMatchObject({ ok: true, value: 4.7e-6 });
  expect(parseValueWithUnit('120 mH', 'inductance')).toMatchObject({ ok: true, value: 0.12 });
});
