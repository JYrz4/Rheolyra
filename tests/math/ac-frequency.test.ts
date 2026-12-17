import { expect, it } from 'vitest';
import { getLogicalPolarityOrder, getWorldTerminals } from '../../src/core/model/terminals.ts';
import { createAcExample } from '../../src/core/model/ac.ts';
import { analyzeAcCircuit } from '../../src/core/math/acCircuit.ts';
import { filterSummary, frequencyGrid, sweepCircuit, unwrapPhase, voltageTransfer, type SweepSpec } from '../../src/core/math/acFrequency.ts';
import { editorGeometryError, inspectEditorGeometry } from '../../src/core/model/geometryBudget.ts';

const fixture = (index: number) => {
  const diagram = createAcExample(index);
  const report = analyzeAcCircuit(diagram);
  const source = report.netlist.branches.find(b => b.component.designator === 'IN')!;
  const meter = report.netlist.branches.find(b => b.component.designator === 'OUT')!;
  const input = { kind: 'voltage', positive: source.nodeA, negative: source.nodeB } as const;
  const output = { kind: 'voltage', positive: meter.nodeA, negative: meter.nodeB } as const;
  const spec: SweepSpec = {start: 1, end: 10000, scale: 'log', count: 201, input, output, probes: [input, output]};
  return { diagram, spec };
};

it.each([4, 5])('matches the independent RC response and cutoff of filter %d', index => {
  const { diagram, spec } = fixture(index);
  expect(editorGeometryError(inspectEditorGeometry(diagram))).toBeFalsy();
  const fc = 1 / (2 * Math.PI * 100 * 1e-5);
  const points = sweepCircuit(diagram, spec);
  for (const point of points) {
    if (point.transfer.kind !== 'finite') throw new Error('Undefined RC response');
    const x = point.frequency / fc;
    const gain = (index === 4 ? 1 : x) / Math.hypot(1, x);
    const phase = (index === 4 ? -Math.atan(x) : Math.atan(1 / x)) * 180 / Math.PI;
    expect(point.transfer.db).toBeCloseTo(20 * Math.log10(gain), 8);
    expect(point.transfer.phase).toBeCloseTo(phase, 8);
  }
  expect(filterSummary(points, index === 4 ? 'low' : 'high', 'log')!.crossings[0]! / fc).toBeCloseTo(1, 2);
});

it.each([6, 7])('uses differential RLC output and estimates bandwidth for filter %d', index => {
  const { diagram, spec } = fixture(index);
  const summary = filterSummary(sweepCircuit(diagram, spec), index === 6 ? 'band' : 'notch', 'log')!;
  expect(editorGeometryError(inspectEditorGeometry(diagram))).toBeFalsy();
  expect(summary.width! / (100 / (2 * Math.PI * 0.1))).toBeCloseTo(1, 2);
  expect(summary.sampledCenter! / (1 / (2 * Math.PI * Math.sqrt(0.1 * 1e-5)))).toBeCloseTo(1, 1);
});

it('flags null references and keeps undefined samples as phase discontinuities', () => {
  const { diagram, spec } = fixture(4);
  expect(frequencyGrid({ ...spec, start: 5, end: 15, count: 3, scale: 'linear' })).toEqual([5, 10, 15]);
  expect(voltageTransfer({re: 1, im: 0}, {re: 0, im: 0}).kind).toBe('zero-output');
  const points = sweepCircuit(diagram, { ...spec, count: 3, input: { ...spec.input, positive: spec.input.negative } });
  expect(points.map(point => point.transfer.kind)).toEqual(['zero-input', 'zero-input', 'zero-input']);
  expect(unwrapPhase([170, -175, null, -170, 179])).toEqual([170, 185, null, -170, -181]);
  expect(filterSummary(points, 'low', 'log')).toBeNull();
});

it('preserves the passive reference and respects ideal meter polarity and rotation', () => {
  const { diagram } = fixture(4);
  const resistor = diagram.components.find(c => c.type === 'resistor')!;
  const capacitor = diagram.components.find(c => c.type === 'capacitor')!;
  expect(getLogicalPolarityOrder({ ...capacitor, polarityFlipped: true })).toEqual({posTerminalId:'a', negTerminalId:'b'});
  resistor.type = 'ammeter';
  const measure = () => {
    const report = analyzeAcCircuit(diagram);
    if (report.kind !== 'ready') throw new Error(report.message);
    return report.result.branches.find(branch => branch.id === resistor.id)!;
  };
  const expected = 2 * Math.PI * diagram.acFrequencyHz! * capacitor.value;
  expect(measure().current.im).toBeCloseTo(expected, 12);
  expect(measure().voltage.re).toBe(0);
  resistor.polarityFlipped = true;
  expect(measure().current.im).toBeCloseTo(-expected, 12);
  const rotated = getWorldTerminals({ ...resistor, rotation: 90 });
  expect(rotated[0]).toMatchObject({ label:'−', x:resistor.x, y:resistor.y-40 });
  expect(rotated[1]).toMatchObject({ label:'+', x:resistor.x, y:resistor.y+40 });
});
