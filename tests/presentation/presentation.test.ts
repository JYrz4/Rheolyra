import { describe, expect, it } from 'vitest';
import { parseNumericToken, parseValueWithUnit, formatQuantity } from '../../src/core/units.ts';
import { defaultPresentation, exportPresentation, formatPresentedLatexQuantity, formatPresentedNumber, formatPresentedQuantity, loadPresentation, MAGNITUDE_KINDS, normalizePresentation, presetUnits, savePresentation, unitChoices } from '../../src/core/presentation.ts';

// The pure cases are also exercised independently by presentation.node.test.mjs.
describe('Magnitude presentation', () => {
  it('uses independent units and does not change the SI data', () => {
    const p = defaultPresentation();
    p.units = { resistance: 'kΩ', voltage: 'mV', current: 'µA', power: 'mW' };
    p.precisionMode = 'decimals'; p.precision = 2;
    const data = Object.freeze({ resistance: 1234.56, voltage: -2, current: 0.000004, power: 0.0025 });
    expect(MAGNITUDE_KINDS.map(k => formatPresentedQuantity(data[k], k, p).full)).toEqual(['1,23 kΩ', '-2000,00 mV', '4,00 µA', '2,50 mW']);
    expect(data.resistance).toBe(1234.56);
    expect(presetUnits('class')).toEqual({ resistance: 'Ω', voltage: 'V', current: 'mA', power: 'mW' });
    expect(presetUnits('si')).toEqual({ resistance: 'base', voltage: 'base', current: 'base', power: 'base' });
  });
  it('supports all prefixes in all magnitudes and parses comma decimal', () => {
    const units = ['Ω', 'V', 'A', 'W'];
    MAGNITUDE_KINDS.forEach((kind, i) => {
      for (const [prefix, factor] of [['n',1e-9],['µ',1e-6],['m',1e-3],['',1],['k',1e3],['M',1e6],['G',1e9]] as const) {
        const symbol = `${prefix}${units[i]}`;
        expect(unitChoices(kind)).toContain(symbol);
        const parsed = parseValueWithUnit(`1,25 ${symbol}`, kind);
        expect(parsed.ok).toBe(true);
        if (parsed.ok) expect(parsed.value / factor).toBeCloseTo(1.25, 12);
      }
    });
    expect(parseNumericToken('1.200,5')).toBe(1200.5);
    expect(parseNumericToken('1,2e-3')).toBe(0.0012);
    expect(parseValueWithUnit('1,2 mA', 'voltage').ok).toBe(false);
    expect(parseValueWithUnit('3 μA', 'current')).toEqual(parseValueWithUnit('3 uA', 'current'));
  });
  it('uses appropriate auto prefixes and handles carry at boundaries', () => {
    const p = defaultPresentation();
    expect(formatPresentedQuantity(0.000000001, 'power', p).unit).toBe('nW');
    expect(formatPresentedQuantity(-0.002, 'current', p).unit).toBe('mA');
    expect(formatPresentedQuantity(999.99, 'resistance', p).unit).toBe('kΩ');
    expect(formatPresentedQuantity(1e6, 'voltage', p).unit).toBe('MV');
    expect(formatPresentedQuantity(0, 'resistance', p).unit).toBe('Ω');
    // Legacy callers are intentionally unaffected by the extended automatic range.
    expect(formatQuantity(1e-9, 'power').unit).toBe('mW');
  });
  it('handles precision, notation, zero, signed values and engineering exponents', () => {
    const p = defaultPresentation();
    p.precisionMode = 'decimals'; p.precision = 2;
    expect(formatPresentedNumber(-12.3456, p)).toBe('-12,35');
    expect(formatPresentedNumber(-0, p)).toBe('0,00');
    expect(formatPresentedNumber(1e-9, p)).toBe('1,00e-9');
    p.notation = 'scientific'; expect(formatPresentedNumber(12345, p)).toBe('1,23e+4');
    p.notation = 'engineering'; expect(formatPresentedNumber(12345, p)).toBe('12,35e+3');
    expect(formatPresentedNumber(999.999, p)).toBe('1,00e+3');
    expect(formatPresentedNumber(0.000012345, p)).toBe('12,35e-6');
    p.precisionMode = 'significant'; p.precision = 3;
    expect(formatPresentedNumber(-999.999, p)).toBe('-1,00e+3');
    p.notation = 'decimal'; expect(formatPresentedNumber(0.0012345, p)).toBe('0,00123');
  });
  it('retains explicit unknowns and handles extreme IEEE-754 values without fabricated zero', () => {
    const p = defaultPresentation();
    for (const value of [null, undefined, NaN, Infinity, -Infinity]) expect(formatPresentedQuantity(value, 'power', p).full).toBe('—');
    p.units.current = 'nA';
    expect(formatPresentedQuantity(Number.MAX_VALUE, 'current', p).unit).toBe('A');
    p.units.current = 'GA';
    const tiny = formatPresentedQuantity(Number.MIN_VALUE, 'current', p);
    expect(tiny.unit).toBe('A');
    expect(tiny.formattedNumber).not.toMatch(/^0(?:,0+)?$/);
    expect(formatPresentedQuantity(Number.MIN_VALUE, 'current', 'si-exact').formattedNumber).toBe('5e-324');
    const original = -0.12345678901234567;
    expect(Number(formatPresentedQuantity(original, 'current', 'si-exact').formattedNumber.replace(',', '.'))).toBe(original);
    p.units.power = 'mW'; p.notation = 'engineering';
    expect(formatPresentedLatexQuantity(0.0025, 'power', p)).toContain('\\mathrm{mW}');
  });
  it('persists valid preferences, tolerates invalid/blocked storage and validates each field', () => {
    const p = defaultPresentation(); p.units.current = 'µA'; p.exportMode = 'si';
    const memory = new Map<string, string>();
    const storage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string,v: string) => { memory.set(k,v); } };
    expect(savePresentation(p, storage)).toBe(true);
    expect(loadPresentation(storage)).toEqual(p);
    expect(exportPresentation(p)).toBe('si-exact');
    expect(normalizePresentation({ units: { current:'kΩ', voltage:'mV' }, precisionMode:'significant', precision:0, notation:'bad' })).toMatchObject({ units: { current:'auto', voltage:'mV' }, precision:1, notation:'decimal' });
    expect(loadPresentation({getItem: () => '{bad'})).toEqual(defaultPresentation());
    expect(savePresentation(p,{setItem: () => { throw new Error('blocked'); }})).toBe(false);
  });
});
