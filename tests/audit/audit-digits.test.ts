// Independent regression checks for displayed numeric precision.
import { expect, it } from 'vitest';
import { createComponent, createEmptyDiagram, createWire } from '../../src/core/model/factory.ts';
import { generateResolution } from '../../src/core/math/stepGenerator.ts';
import { compactLongNumbers, statementValues } from '../../src/core/presentation.ts';
import { parseValueWithUnit } from '../../src/core/units.ts';

function series(sourceType: 'voltage_source' | 'current_source', sv: number, r: number) {
  const d = createEmptyDiagram('t');
  const s = createComponent(sourceType, 100, 200, [], { id: 'S', designator: sourceType === 'voltage_source' ? 'V1' : 'I1', value: sv, rotation: 90 });
  const R = createComponent('resistor', 200, 100, [], { id: 'R', designator: 'R1', value: r });
  const G = createComponent('ground', 100, 260, [], { id: 'G', designator: 'GND1' });
  d.components = [s, R, G];
  d.wires = [
    createWire([{ x: 100, y: 160 }, { x: 100, y: 100 }, { x: 160, y: 100 }], { componentId: 'S', terminalId: 'a' }, { componentId: 'R', terminalId: 'a' }),
    createWire([{ x: 240, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 240 }, { x: 100, y: 240 }], { componentId: 'R', terminalId: 'b' }, { componentId: 'S', terminalId: 'b' }),
  ];
  return d;
}

it('H3: statement data written with a power of ten stay exact in compact mode', () => {
  const keep = statementValues(series('current_source', 1.23456789e-7, 1000).components);
  expect(compactLongNumbers(String.raw`I_1 = 1{,}23456789\times 10^{-7}\,\mathrm{A}`, true, keep)).toBe(String.raw`I_1 = 1{,}23456789\times 10^{-7}\,\mathrm{A}`);
  expect(compactLongNumbers('I1 = 1,23456789e-7 A', false, keep)).toBe('I1 = 1,23456789e-7 A');
  // A computed value with a power of ten is still abbreviated, exponent kept.
  expect(compactLongNumbers(String.raw`2{,}46913578000001\times 10^{-4}`, true, keep)).toBe(String.raw`2{,}46914\times 10^{-4}`);
});

it('H4: a prefixed value is stored as the decimal typed, without binary multiplication artefacts', () => {
  for (const [typed, kind, expected] of [
    ['1,23456789 kΩ', 'resistance', 1234.56789], ['3,3 kΩ', 'resistance', 3300], ['0,1 µA', 'current', 1e-7],
    ['4,7 MΩ', 'resistance', 4.7e6], ['54,55 mA', 'current', 0.05455], ['1,5e3 mA', 'current', 1.5], ['-2,2 kΩ', 'resistance', -2200],
  ] as const) {
    const parsed = parseValueWithUnit(typed, kind);
    expect(parsed.ok && parsed.value, typed).toBe(expected);
  }
  const p = parseValueWithUnit('1,23456789 kΩ', 'resistance');
  const steps = JSON.stringify(generateResolution(series('voltage_source', 12, (p as { value: number }).value)));
  expect(steps).toContain('1234{,}56789');
  expect(steps).not.toContain('5678899999');
});
