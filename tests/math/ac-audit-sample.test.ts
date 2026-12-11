import { expect, it } from 'vitest';
import { solveAcMna, type AcBranch } from '../../src/core/math/acMna.ts';
import networks from './fixtures/ac-audit-sample.json';

it.each([6, 12])('checks ordinary AC results against sampled E9 networks (%i decades)', decades => {
  let ordinary = 0, warned = 0, refused = 0, maxError = 0, maxLocalError = 0;
  const refusalReasons: Record<string, number> = {};
  for (const network of networks.filter(item => item.decades === decades)) {
    let result: ReturnType<typeof solveAcMna>;
    try {
      result = solveAcMna(network.branches as AcBranch[], network.frequency);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (!/Precisión AC insuficiente|límite del sistema AC/.test(reason)) throw error;
      refusalReasons[reason] = (refusalReasons[reason] ?? 0) + 1;
      refused++;
      continue;
    }
    if (result.diagnostics.parameterSensitivity === 'high') {
      warned++;
      continue;
    }
    ordinary++;
    const scale = Math.max(...network.voltages.map(([re, im]) => Math.hypot(re!, im!)));
    let normError = 0;
    for (const [i, [re, im]] of network.voltages.entries()) {
      if (result.diagnostics.unresolvedVoltages.has(i + 1)) continue;
      const value = result.voltages.get(i + 1)!;
      const error = Math.hypot(value.re - re!, value.im - im!);
      normError = Math.max(normError, error / scale);
      if (Math.hypot(re!, im!) > 0) maxLocalError = Math.max(maxLocalError, error / Math.hypot(re!, im!));
    }
    maxError = Math.max(maxError, normError);
  }
  console.info('E9 sample', JSON.stringify({ decades, ordinary, warned, refused, maxError, maxLocalError, refusalReasons }));
  expect(ordinary).toBeGreaterThan(0);
  expect(maxError).toBeLessThan(1e-6);
  expect(maxLocalError).toBeLessThan(1e-6);
});
