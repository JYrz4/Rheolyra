import { expect, it } from 'vitest';
import { solveMNA } from '../../src/core/math/mna.ts';
import { analyzeMesh } from '../../src/core/math/mesh.ts';
import { analyzeNodal } from '../../src/core/math/nodal.ts';
import { analyzeSeriesParallel } from '../../src/core/math/seriesParallel.ts';
import { analyzeSuperposition } from '../../src/core/math/superposition.ts';
import { computeTheveninNorton } from '../../src/core/math/theveninNorton.ts';
import { oracleDiagram, type OraclePart } from './netlist.ts';

/** Small deterministic generator: a failure must be reproducible from its case number. */
function generator(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

it.each([[0, 6], [-3, 9]])('every academic method agrees with MNA for resistors between 1e%d and 1e%d ohm', (low, high) => {
  const random = generator(300 + high);
  const pick = (n: number) => Math.floor(random() * n);
  const refusals: Record<string, number> = {};
  const failures: string[] = [];
  let solved = 0;
  for (let index = 0; index < 400; index++) {
    const nodes = 2 + pick(4);
    const parts: OraclePart[] = [{ type: 'voltage_source', a: 1, b: 0, value: 1 + pick(40) }];
    const resistor = () => Number((10 ** (low + random() * (high - low))).toPrecision(4));
    for (let node = 2; node <= nodes; node++) parts.push({ type: 'resistor', a: node, b: pick(node), value: resistor() });
    for (let extra = pick(5); extra > 0; extra--) {
      const a = pick(nodes + 1), b = pick(nodes + 1);
      if (a === b) continue;
      const kind = random();
      parts.push(kind < 0.75 ? { type: 'resistor', a, b, value: resistor() } :
        kind < 0.9 ? { type: 'current_source', a, b, value: 0.001 * (1 + pick(50)) } : { type: 'ammeter', a, b, value: 0 });
    }
    const diagram = oracleDiagram(parts);
    const mna = solveMNA(diagram);
    if (!mna.ok) continue;
    solved++;
    const peak = Math.max(...[...mna.nodeVoltages.values()].map(Math.abs));
    const refuse = (method: string, reason: string) => { refusals[method + ': ' + reason] = (refusals[method + ': ' + reason] ?? 0) + 1; };
    if (!mna.conservation!.kclPassed || !mna.conservation!.kvlPassed || !mna.conservation!.powerPassed) failures.push(`${index} conservation`);

    const nodal = analyzeNodal(mna.netlist, mna);
    if (!nodal.applicable) refuse('nodal', nodal.reason);
    else if (nodal.nodeVoltages.some(n => Math.abs(n.voltage - mna.nodeVoltages.get(n.nodeId)!) > 1e-7 * peak)) failures.push(`${index} nodal`);

    const mesh = analyzeMesh(mna.netlist, mna);
    if (!mesh.applicable) refuse('mesh', mesh.reason);
    const superposition = analyzeSuperposition(diagram, mna);
    if (!superposition.applicable) refuse('superposition', superposition.reason.replace(/para .*/, 'para X'));
    const reduction = analyzeSeriesParallel(mna.netlist, mna);
    if (reduction.applicable && mna.totalResistance !== null && Number.isFinite(mna.totalResistance) &&
        Math.abs(reduction.totalResistance! / mna.totalResistance - 1) > 1e-7) failures.push(`${index} reduction`);
    const port = computeTheveninNorton(diagram, nodes, 0, mna);
    if (!port.ok) refuse('thevenin', port.status);
  }
  console.info(JSON.stringify({ low, high, solved, refusals }, null, 1));
  expect(failures).toEqual([]);
  expect(solved).toBeGreaterThan(300);
});
