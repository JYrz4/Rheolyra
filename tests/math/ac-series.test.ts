import { expect, it } from 'vitest';
import { solveSeriesAc } from '../../src/tools/acSeries.ts';

it('solves a resonant series RLC circuit using RMS phasors', () => {
  const l = 0.1, c = 0.00001;
  const f = 1 / (2 * Math.PI * Math.sqrt(l * c));
  const result = solveSeriesAc(100, l, c, f, 12);
  expect(result.current).toBeCloseTo(0.12, 12);
  expect(result.phaseDeg).toBeCloseTo(0, 10);
  expect(result.active).toBeCloseTo(1.44, 12);
  expect(result.reactive).toBeCloseTo(0, 10);
});

it('preserves reactive-power sign and rejects invalid input', () => {
  expect(solveSeriesAc(100, 0, 0.00001, 50, 12).reactive).toBeLessThan(0);
  expect(solveSeriesAc(100, 1, 0.00001, 1000, 12).reactive).toBeGreaterThan(0);
  expect(() => solveSeriesAc(0, 0, 1, 50, 12)).toThrow();
});

it('calculates representable resonance without forming LC', () => {
  const high = solveSeriesAc(1, 1e200, 1e200, 1e-100, 0);
  expect(high.resonanceHz! / (1e-200 / (2 * Math.PI))).toBeCloseTo(1, 12);
  const low = solveSeriesAc(1, 1e-200, 1e-200, 1e100, 0);
  expect(low.resonanceHz! / (1e200 / (2 * Math.PI))).toBeCloseTo(1, 12);
  expect(() => solveSeriesAc(1, 1, 1, 1e308, 1)).toThrow(/rango/);
});

it('warns on reactance cancellation when damping is too small', () => {
  expect(solveSeriesAc(1e-12, 1, 1, 1 / (2 * Math.PI), 1).sensitive).toBe(true);
  expect(solveSeriesAc(1, 1, 1, 1 / (2 * Math.PI), 1).sensitive).toBe(false);
});
