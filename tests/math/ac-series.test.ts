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
