import { expect, it } from 'vitest';
import { createEmptyDiagram, createJunction, createWire } from '../../src/core/model/factory.ts';
import { inspectEditorGeometry } from '../../src/core/model/geometryBudget.ts';
import { buildWireSvgPath } from '../../src/editor/routing.ts';
import { crossingGrid, disjointElbows, resistorMesh } from '../fixtures/geometry.ts';

it('admits disjoint elbows and the exact 12×12 audit mesh without bridge marks', () => {
  const elbows = disjointElbows();
  const mesh = resistorMesh();
  expect(elbows.wires).toHaveLength(182);
  expect(mesh.wires).toHaveLength(528);
  expect(mesh.junctions).toHaveLength(144);
  expect(inspectEditorGeometry(elbows)).toMatchObject({ kind: 'ready', bridgeCount: 0 });
  expect(inspectEditorGeometry(mesh)).toMatchObject({ kind: 'ready', bridgeCount: 0 });
  const start = performance.now();
  expect(inspectEditorGeometry(disjointElbows(900))).toMatchObject({ kind: 'ready', bridgeCount: 0 });
  expect(performance.now() - start).toBeLessThan(1000);
});

it('bounds crossing materialization and comparison work separately', () => {
  expect(inspectEditorGeometry(crossingGrid(128, 256))).toMatchObject({ kind: 'ready', bridgeCount: 32_768 });
  expect(inspectEditorGeometry(crossingGrid(128, 257))).toEqual({ kind: 'bridges' });
  const costly = disjointElbows(1001);
  expect(inspectEditorGeometry(costly)).toEqual({ kind: 'work' });
});

it('marks nearby independent crossings and keeps explicit junctions as dots', () => {
  const d = createEmptyDiagram();
  d.wires.push(createWire([{ x: 0, y: 20 }, { x: 40, y: 20 }]));
  for (const x of [3, 5, 25]) d.wires.push(createWire([{ x, y: 0 }, { x, y: 40 }]));
  d.junctions.push(createJunction(25, 20));
  const result = inspectEditorGeometry(d);
  expect(result.kind).toBe('ready');
  if (result.kind !== 'ready') throw new Error('Expected to render this drawing');
  expect(result.bridgeCount).toBe(2);
  const path = buildWireSvgPath(d.wires[0]!, result.bridges.get(0));
  expect(path.match(/ A /g)).toHaveLength(2);
  expect(path).toContain('A 1 1');
});
