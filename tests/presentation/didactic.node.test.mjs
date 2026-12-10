import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultPresentation, presetUnits, formatDidacticQuantity, formatDidacticLatexQuantity, formatDidacticLatexNumber, formatPresentedQuantity, formatPresentedLatexQuantity, resultConversionNote, formatDidacticCurrentSubstitution, formatDidacticVoltageSubstitution } from '../../src/core/presentation.ts';
import { parseValueWithUnit } from '../../src/core/units.ts';

const V = 15, R = 220, I = V / R;
const prefs = (units, precisionMode, precision, notation = 'decimal') => ({ ...defaultPresentation(), units, precisionMode, precision, notation });

test('regression 15 V / 220 Ω: class profile at one significant figure cannot change operands', () => {
  const p = prefs(presetUnits('class'), 'significant', 1);
  assert.equal(formatPresentedQuantity(V, 'voltage', p).full, '20 V');
  assert.equal(formatPresentedQuantity(R, 'resistance', p).full, '200 Ω');
  assert.equal(formatPresentedQuantity(I, 'current', p).full, '70 mA');
  assert.equal(formatDidacticQuantity(V, 'voltage').full, '15 V');
  assert.equal(formatDidacticQuantity(R, 'resistance').full, '220 Ω');
  assert.equal(formatDidacticQuantity(I, 'current').full, '0,06818181818181818 A');
  assert.equal(formatDidacticLatexQuantity(V, 'voltage'), '15\\,\\mathrm{V}');
  assert.equal(formatDidacticLatexQuantity(R, 'resistance'), '220\\,\\mathrm{\\Omega }');
  assert.equal(formatPresentedLatexQuantity(I, 'current', p), '70\\,\\mathrm{mA}');
  assert.equal(resultConversionNote(I, 'current', p), '1 mA = 0,001 A');
});

test('all independent unit profiles, precision modes and notations preserve exact stored operands', () => {
  const sets = [presetUnits('class'), presetUnits('auto'), presetUnits('si'), { resistance: 'kΩ', voltage: 'mV', current: 'µA', power: 'µW' }, { resistance: 'MΩ', voltage: 'kV', current: 'nA', power: 'kW' }];
  for (const units of sets) for (const notation of ['decimal', 'scientific', 'engineering']) for (const [mode, n] of [['significant', 1], ['significant', 12], ['decimals', 0], ['decimals', 2], ['decimals', 12]]) {
    const p = prefs(units, mode, n, notation);
    for (const [value, kind] of [[V, 'voltage'], [R, 'resistance'], [I, 'current'], [-I, 'current'], [V*I, 'power']]) {
      const didactic = formatDidacticQuantity(value, kind);
      assert.equal(Number(didactic.formattedNumber.replace(',', '.')), value);
      const parsed = parseValueWithUnit(didactic.full, kind);
      assert.equal(parsed.ok, true);
      assert.equal(parsed.value, value);
      const actual = formatPresentedQuantity(value, kind, p);
      assert.notEqual(actual.full, '—');
      assert.equal(resultConversionNote(value, kind, p) === null, actual.unit === didactic.unit);
    }
  }
});

test('prefix conversion factors are exact definitions, including nano, micro, and mega', () => {
  const p = prefs({ resistance:'MΩ', voltage:'mV', current:'nA', power:'µW' }, 'significant', 1);
  assert.equal(resultConversionNote(R, 'resistance', p), '1 MΩ = 1000000 Ω');
  assert.equal(resultConversionNote(V, 'voltage', p), '1 mV = 0,001 V');
  assert.equal(resultConversionNote(I, 'current', p), '1 nA = 0,000000001 A');
  assert.equal(resultConversionNote(V*I, 'power', p), '1 µW = 0,000001 W');
  assert.equal(resultConversionNote(I, 'current', 'si-exact'), null);
  assert.equal(resultConversionNote(null, 'current', p), null);
  assert.equal(resultConversionNote(Number.MAX_VALUE, 'current', p), null); // SI fallback on overflow
});

test('didactic formatting handles tiny coefficients, large numbers, signs, zero and unknowns', () => {
  for (const n of [0, -0, -1.2345678901234567, 0.000123456789, 1e-310, Number.MIN_VALUE, Number.MAX_VALUE]) {
    const d = formatDidacticQuantity(n, 'dimensionless');
    assert.equal(Number(d.formattedNumber.replace(',', '.')), n === 0 ? 0 : n);
    assert.ok(!formatDidacticLatexNumber(n).includes('Indeterminado'));
  }
  assert.equal(formatDidacticLatexNumber(1e-9), '1\\times 10^{-9}');
  assert.equal(formatDidacticQuantity(null, 'current').full, '—');
  assert.equal(formatDidacticLatexQuantity(NaN, 'current'), '\\text{Indeterminado}');
});


test('the same substitution builders used by stepGenerator show original operands and approximate numerical results', () => {
  const equation = formatDidacticCurrentSubstitution('V1', V, R, I);
  assert.equal(equation, 'I_t = \\frac{|\\text{V1}|}{R_t} \\approx \\frac{15\\,\\mathrm{V}}{220\\,\\mathrm{\\Omega }} \\approx 0{,}06818181818181818\\,\\mathrm{A}');
  assert.equal(formatDidacticCurrentSubstitution('V1', -V, R, I), equation);
  const voltage = formatDidacticVoltageSubstitution('R1', -I, R, -V);
  assert.ok(voltage.includes('(-0{,}06818181818181818\\,\\mathrm{A})'));
  assert.ok(voltage.endsWith('\\approx -15\\,\\mathrm{V}'));
  assert.ok(!equation.includes('70\\,\\mathrm{mA}'));
});
