// stdin: JSON list of {frequency?, parts}. stdout: engine results in the same order.
import { readFileSync } from 'node:fs';
import { analyzeAcCircuit } from '../../src/core/math/acCircuit.ts';
import { solveMNA } from '../../src/core/math/mna.ts';
import { oracleDiagram, type OraclePart } from './netlist.ts';

const cases = JSON.parse(readFileSync(0, 'utf8')) as Array<{ frequency?: number; parts: OraclePart[] }>;
const index = (id: string) => Number(id.slice(5));
const results = cases.map(({ frequency, parts }) => {
  const diagram = oracleDiagram(parts, frequency);
  if (frequency === undefined) {
    const s = solveMNA(diagram);
    if (!s.ok) return { error: s.errorSummary };
    return {
      checks: s.conservation && [s.conservation.kclPassed, s.conservation.kvlPassed, s.conservation.powerPassed],
      warned: s.diagnostics.some(d => d.code === 'ILL_CONDITIONED'),
      branches: s.branchResults.map(b => ({ k: index(b.componentId), v: [b.voltage, 0], i: [b.current, 0], p: [b.power, 0] })),
    };
  }
  const report = analyzeAcCircuit(diagram);
  if (report.kind !== 'ready') return { error: report.message };
  const flags = report.result.diagnostics;
  return {
    branches: report.result.branches.map(b => ({
      k: index(b.id),
      v: flags.unresolvedBranchVoltages.has(b.id) ? null : [b.voltage.re, b.voltage.im],
      i: flags.unresolvedBranchCurrents.has(b.id) ? null : [b.current.re, b.current.im],
      p: [b.power.re, b.power.im],
    })),
  };
});
process.stdout.write(JSON.stringify(results));
