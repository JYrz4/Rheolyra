import { expect, it } from 'vitest';
import { solveAcMna, type AcBranch, type AcComplex } from '../../src/core/math/acMna.ts';
import networks from './fixtures/ac-audit-sample.json';

const retainedRefusals = new Map([['12/70', 'N13'], ['12/80', 'N4'], ['12/100', 'N7']]);
const recovered = new Set(['6/0', '6/60', '6/80', '6/140', '12/90']);
const tolerance = 1e-6;
const magnitude = (z: AcComplex) => Math.hypot(z.re, z.im);
function relativeError(value: AcComplex, [re = 0, im = 0]: number[]) {
  const scale = Math.hypot(re, im);
  const error = Math.hypot(value.re - re, value.im - im);
  return scale === 0 && error === 0 ? 0 : error / scale;
}

it.each([6, 12])('preserves every accepted E9 case and checks the Decimal oracle (%i decades)', decades => {
  let presentable = 0;
  for (const network of networks.filter(item => item.decades === decades)) {
    const id = network.decades + '/' + network.index;
    let result: ReturnType<typeof solveAcMna>;
    try {
      result = solveAcMna(network.branches as AcBranch[], network.frequency);
    } catch (error) {
      const expected = retainedRefusals.get(id);
      const reason = error instanceof Error ? error.message : String(error);
      if (!expected || !reason.includes('KCL en ' + expected + ' (')) throw new Error(id + ': ' + reason);
      console.info('E9 case', JSON.stringify({ id, status: 'refused', reason }));
      continue;
    }
    expect(result.diagnostics.parameterSensitivity, id).toBe('ordinary');
    if (id === '12/120') {
      expect(result.diagnostics.unresolvedBranchVoltages.has('x3')).toBe(true);
      expect(result.diagnostics.unresolvedBranchCurrents.has('x3')).toBe(true);
      expect(magnitude(result.branches.find(branch => branch.id === 'x3')!.current)).toBeGreaterThan(0);
    }
    presentable++;
    const errors = { voltage: 0, current: 0, power: 0 };
    let omitted = 0;
    for (const [i, voltage] of network.voltages.entries()) {
      if (result.diagnostics.unresolvedVoltages.has(i + 1)) { omitted++; continue; }
      errors.voltage = Math.max(errors.voltage, relativeError(result.voltages.get(i + 1)!, voltage));
    }
    const refs = new Map(network.branchResults.map(branch => [branch.id, branch]));
    for (const branch of result.branches) {
      const ref = refs.get(branch.id)!;
      const vMasked = result.diagnostics.unresolvedBranchVoltages.has(branch.id);
      const iMasked = result.diagnostics.unresolvedBranchCurrents.has(branch.id);
      if (ref.structuralZero) {
        expect([magnitude(branch.voltage), magnitude(branch.current), magnitude(branch.power)], id + '/' + branch.id).toEqual([0, 0, 0]);
        continue;
      }
      if (!vMasked) errors.voltage = Math.max(errors.voltage, relativeError(branch.voltage, ref.voltage));
      if (!iMasked) errors.current = Math.max(errors.current, relativeError(branch.current, ref.current));
      if (!vMasked && !iMasked) errors.power = Math.max(errors.power, relativeError(branch.power, ref.power));
      if (vMasked || iMasked) omitted++;
    }
    console.info('E9 case', JSON.stringify({ id, status: recovered.has(id) ? 'recovered' : 'presentable', errors, omitted }));
    for (const [quantity, error] of Object.entries(errors)) expect(error, id + ' ' + quantity).toBeLessThan(tolerance);
  }
  expect(presentable).toBeGreaterThanOrEqual(decades === 6 ? 15 : 12);
});
