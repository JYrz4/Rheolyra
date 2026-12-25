import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { generateResolution } from '../../src/core/math/stepGenerator.ts';
import { solveMNA } from '../../src/core/math/mna.ts';
import { createComponent, createEmptyDiagram, createJunction, createWire } from '../../src/core/model/factory.ts';
import { buildNetlist } from '../../src/core/model/netlist.ts';

/**
 * Builds a synthetic resistive ladder with exact component count (10, 50, 100, 300).
 * 1 voltage source + 1 ground + N-2 resistors arranged in a ladder topology.
 */
function buildSyntheticLadder(totalComponents: number) {
  const d = createEmptyDiagram(`Ladder-${totalComponents}`);
  const v = createComponent('voltage_source', 100, 200, [], { designator: 'V1', value: 24, rotation: 90 });
  const g = createComponent('ground', 100, 260, [v]);
  d.components.push(v, g);

  const resistorCount = Math.max(2, totalComponents - 2);
  let prevTopX = 100;
  let prevTopY = 160;
  const botY = 240;

  // Build pairs of (series resistor, shunt resistor)
  let x = 200;
  for (let i = 0; i < resistorCount; i++) {
    const isShunt = i % 2 === 1 || i === resistorCount - 1;
    if (!isShunt) {
      const rSer = createComponent('resistor', x, prevTopY, d.components, {
        designator: `R${i + 1}`,
        value: 100 + (i % 7) * 50,
        rotation: 0,
      });
      d.components.push(rSer);
      d.wires.push(createWire([{ x: prevTopX, y: prevTopY }, { x: x - 40, y: prevTopY }]));
      prevTopX = x + 40;
      x += 120;
    } else {
      const rx = prevTopX;
      const rShunt = createComponent('resistor', rx, 200, d.components, {
        designator: `R${i + 1}`,
        value: 200 + (i % 5) * 100,
        rotation: 90,
      });
      d.components.push(rShunt);
      d.wires.push(createWire([{ x: 100, y: botY }, { x: rx, y: botY }]));
      d.junctions.push(createJunction(rx, prevTopY), createJunction(rx, botY));
      x += 40;
    }
  }

  return d;
}

describe('Performance Benchmarks (10, 50, 100, 300, 1000 components)', () => {
  it.each([10, 50, 100, 300, 1000])('solves %i-component ladder with auto method within strict latency budget and satisfies conservation', (count) => {
    const d = buildSyntheticLadder(count);
    expect(d.components).toHaveLength(count);

    const t0 = performance.now();
    const netlist = buildNetlist(d);
    const t1 = performance.now();
    const mna = solveMNA(netlist);
    const t2 = performance.now();
    const report = generateResolution(d, { method: 'auto' });
    const t3 = performance.now();

    const netlistMs = t1 - t0;
    const solveMs = t2 - t1;
    const reportMs = t3 - t2;

    console.info(
      `[BENCHMARK ${count} comp] nodes=${netlist.nodes.length} branches=${netlist.branches.length} netlist=${netlistMs.toFixed(2)}ms solve=${solveMs.toFixed(2)}ms report=${reportMs.toFixed(2)}ms`,
    );

    expect(mna.ok).toBe(true);
    expect(report.ok).toBe(true);
    expect(report.seriesParallel?.applicable).toBe(true);
    expect(report.chosenMethod).toBe('series_parallel');
    expect(report.seriesParallel?.totalResistance).toBeCloseTo(mna.totalResistance!, 7);
    const steps = report.seriesParallel!.steps;
    expect(steps.at(-1)?.resultLabel).toBe('Rt');
    for (const step of [steps[0], steps[Math.floor(steps.length / 2)], steps.at(-1)!]) {
      const before = step!.beforeSnapshotEdges;
      const after = step!.snapshotEdges;
      expect(step!.operandIds.every(id => before.some(e => e.id === id))).toBe(true);
      expect(after.some(e => e.id === step!.resultId)).toBe(true);
      expect(step!.operandIds.some(id => after.some(e => e.id === id))).toBe(false);
      expect(after).toHaveLength(before.length - step!.operandIds.length + 1);
    }

    expect(mna.conservation?.kclPassed).toBe(true);
    expect(mna.conservation?.kvlPassed).toBe(true);
    expect(mna.conservation?.powerPassed).toBe(true);
    expect(solveMs + reportMs).toBeLessThan(1000);
  });
});
