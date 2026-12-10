import { expect, it } from 'vitest';
import { createComponent, createWire } from '../../src/core/model/factory.ts';
import { inspectEditorGeometry } from '../../src/core/model/geometryBudget.ts';
import { buildNetlist } from '../../src/core/model/netlist.ts';
import { solveMNA } from '../../src/core/math/mna.ts';
import { resistorMesh } from '../fixtures/geometry.ts';

it('preserves the electrical topology and corner-to-corner solution of a 12×12 mesh', () => {
  const d = resistorMesh();
  const supply = createComponent('voltage_source', -100, 100, d.components, { rotation: 90, value: 12 });
  const ground = createComponent('ground', 1760, 1740, d.components, { rotation: 180 });
  d.components.push(supply, ground);
  d.wires.push(
    createWire([{ x: -100, y: 60 }, { x: -100, y: 0 }, { x: 0, y: 0 }]),
    createWire([{ x: -100, y: 140 }, { x: -100, y: 1780 }, { x: 1760, y: 1780 }, { x: 1760, y: 1760 }]),
  );
  expect(inspectEditorGeometry(d)).toMatchObject({ kind: 'ready', bridgeCount: 0 });
  const netlist = buildNetlist(d);
  expect(netlist.nodes).toHaveLength(144);
  expect(netlist.branches).toHaveLength(265);
  expect(netlist.hasExplicitGround).toBe(true);
  const result = solveMNA(netlist);
  expect(result.ok).toBe(true);
  const branch = result.branchResults.find((r) => r.componentId === supply.id)!;
  // Independent nodal Laplacian: 100 Ω per edge, fixed corner voltages 12 V and 0 V.
  expect(Math.abs(branch.current!)).toBeCloseTo(0.03700251752018639, 10);
});
