import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { createComponent, createEmptyDiagram, createJunction, createWire } from '../../src/core/model/factory.ts';
import { generateResolution, solveLinearSystem, solveMNA } from '../../src/core/math/index.ts';
import { renderReductionSnapshotSvg } from '../../src/editor/symbols.ts';
import { rerouteTransformedTerminals, unchangedConnectivity } from '../../src/editor/transforms.ts';
import { pngDimensions } from '../../src/export/svgPngExport.ts';
import { computeCurrentDivider, computeEquivalentList, computeOhmWheel, computeVoltageDivider } from '../../src/tools/calculators.ts';
import { renderTablePanel } from '../../src/ui/panels/TablePanel.ts';

const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (markup: string, options: { contentType: string }) => { window: { document: Document; close(): void } };
};

const point = (x: number, y: number) => ({ x, y });
const end = (componentId: string, terminalId: string) => ({ componentId, terminalId });

function junctionFixture() {
  const d = createEmptyDiagram('Derivación fija');
  d.components = [
    createComponent('voltage_source', 160, 100, [], { id: 'V1', value: 12 }),
    createComponent('resistor', 420, 220, [], { id: 'R1', value: 100 }),
    createComponent('resistor', 600, 140, [], { id: 'R2', value: 100 }),
  ];
  d.wires = [
    createWire([point(380, 220), point(380, 100), point(120, 100)], end('R1', 'a'), end('V1', 'a')),
    createWire([point(380, 160), point(560, 160), point(560, 140)], undefined, end('R2', 'a')),
    createWire([point(200, 100), point(200, 300), point(460, 300), point(460, 220)], end('V1', 'b'), end('R1', 'b')),
    createWire([point(640, 140), point(640, 300), point(460, 300)], end('R2', 'b')),
  ];
  d.junctions = [createJunction(380, 160), createJunction(460, 300)];
  return d;
}

describe('Regresiones independientes de matemáticas y geometría', () => {
  it('mantiene 50 Ω y 240 mA al rotar repetidamente y mover varias resistencias', () => {
    let previous = junctionFixture();
    for (const rotation of [90, 180, 270, 0] as const) {
      const current = structuredClone(previous);
      current.components[1]!.rotation = rotation;
      rerouteTransformedTerminals(previous, current);
      expect(unchangedConnectivity(previous, current)).toBe(true);
      const solution = solveMNA(current);
      expect(solution.totalResistance).toBeCloseTo(50, 9);
      expect(solution.totalCurrent).toBeCloseTo(0.24, 10);
      previous = current;
    }
    const moved = structuredClone(previous);
    moved.components[1]!.y += 120;
    moved.components[2]!.y += 120;
    rerouteTransformedTerminals(previous, moved);
    expect(unchangedConnectivity(previous, moved)).toBe(true);
    expect(solveMNA(moved).totalCurrent).toBeCloseTo(0.24, 10);
  });

  it('el SVG usa exactamente los tres nodos del grafo de reducción', () => {
    const d = junctionFixture();
    d.components[0]!.designator = 'V1';
    d.components[1]!.designator = 'R2';
    d.components[2]!.designator = 'R3';
    d.components[1]!.value = d.components[2]!.value = 200;
    d.components.push(createComponent('resistor', 40, 100, [], { id: 'serie', designator: 'R1', value: 100 }));
    d.wires[0]!.toTerminal = end('serie', 'b');
    d.wires[0]!.points.at(-1)!.x = 80;
    // The audit diagram places the generator terminal and one end of the series resistor
    // on distinct geometric points even before assigning their explicit bindings.
    d.components[3]!.y = 20;
    d.wires[0]!.points = [point(380, 220), point(380, 20), point(80, 20)];
    d.wires[1]!.points[0]!.x = 380;
    d.wires.push(createWire([point(120, 100), point(0, 100), point(0, 20)], end('V1', 'a'), end('serie', 'a')));
    const step = generateResolution(d).seriesParallel!.steps[0]!;
    expect(step.resultResistance).toBe(100);
    expect(step.snapshotEdges).toHaveLength(2);
    expect(generateResolution(d).mna.totalResistance).toBeCloseTo(200, 10);
    const dom = new JSDOM(renderReductionSnapshotSvg(step), { contentType: 'image/svg+xml' });
    try {
      const document = dom.window.document;
      const connections = [...document.querySelectorAll('[data-branch]')].map((e) => [
        e.getAttribute('data-node-a'), e.getAttribute('data-node-b'),
      ]);
      expect(connections[0]).toEqual(step.snapshotSourceNodes.map(String));
      expect(connections.slice(1)).toEqual(step.snapshotEdges.map((edge) => [String(edge.nodeA), String(edge.nodeB)]));
      expect(document.querySelectorAll('[data-equivalent-node]')).toHaveLength(3);
      expect(connections[1]!.filter((id) => connections[2]!.includes(id) && !connections[0]!.includes(id))).toHaveLength(1);
    } finally { dom.window.close(); }
  });

  it('diferencia rango, inconsistencia y condicionamiento y registra una eliminación real', () => {
    const scaled = solveLinearSystem(Float64Array.of(1e-14), Float64Array.of(2e-14), 1, true);
    expect(scaled.solution?.[0]).toBe(2);
    expect(scaled.trace?.rowDivisors).toEqual([1e-14]);
    expect(solveLinearSystem(new Float64Array(9), Float64Array.of(1, 2, 3), 3)).toMatchObject({
      status: 'inconsistent', rankA: 0, rankAugmented: 1,
    });
    expect(solveLinearSystem(Float64Array.of(1, 1, 1, 1 + Number.EPSILON), Float64Array.of(2, 2), 2).status)
      .toBe('ill_conditioned');
    const result = solveLinearSystem(Float64Array.of(1, 1, 2, 5), Float64Array.of(3, 10), 2, true);
    expect(result.solution?.[0]).toBeCloseTo(5 / 3, 12);
    expect(result.solution?.[1]).toBeCloseTo(4 / 3, 12);
    expect(result.trace?.operations.some((operation) => operation.kind === 'eliminate')).toBe(true);
    expect(result.trace?.backSubstitution.map((operation) => operation.index)).toEqual([1, 0]);
  });

  it('conserva los datos y marca sólo la potencia desbordada como inválida', () => {
    const diagram = junctionFixture();
    diagram.components[0]!.value = 1e308;
    const solution = solveMNA(diagram);
    expect(solution.ok).toBe(false);
    const dom = new JSDOM('<div></div>', { contentType: 'text/html' });
    try {
      const table = dom.window.document.querySelector('div')!;
      renderTablePanel(table, solution, {
        selectedComponentId: null, unitPreference: 'auto',
        onSelectComponent() {}, onUnitPreferenceChange() {}, onCopyTable() {},
      });
      const statuses = [...table.querySelectorAll('[data-row-comp="V1"] .magnitude-origin')].map((cell) => cell.textContent);
      expect(statuses).toEqual(['No aplicable', 'Dato conocido', 'Indeterminado', 'Inválido']);
    } finally { dom.window.close(); }
  });

  it('R03: acota dimensiones, píxeles y conserva la proporción antes de rasterizar', () => {
    const size = pngDimensions(4500, 9000, 2);
    expect(size.width * size.height).toBeLessThanOrEqual(16_000_000);
    expect(size.height).toBeLessThanOrEqual(8192);
    expect(size.height / size.width).toBeCloseTo(2, 3);
    expect(() => pngDimensions(0, 9000, 2)).toThrow();
  });

  it('la inversa local distingue magnitudes extremas válidas del desbordamiento', () => {
    expect(computeOhmWheel({ v: 1e308, r: 1 }).ok).toBe(false);
    expect(computeOhmWheel({ v: 1e200, r: 1e200 })).toMatchObject({ ok: true, i: 1, p: 1e200 });
    const small = computeOhmWheel({ v: 2e-14, i: 1e-17 });
    expect(small.ok).toBe(true);
    if (small.ok) {
      expect(small.r).toBeCloseTo(2000, 11);
      expect(small.p / 2e-31).toBeCloseTo(1, 12);
    }
    expect(computeEquivalentList('1e308;1e308', 'series').ok).toBe(false);
    expect(computeVoltageDivider(10, 1e308, 1e308).vOutR2).toBe(5);
    expect(computeCurrentDivider(1, 1e308, 1e308).vShared).toBe(5e307);
  });

  it('la calculadora de Ley de Ohm preserva la ambigüedad de signos para R y P', () => {
    const res = computeOhmWheel({ r: 100, p: 1 });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.signAmbiguous).toBe(true);
      expect(res.signedPairs).toEqual([
        { v: 10, i: 0.1 },
        { v: -10, i: -0.1 },
      ]);
    }
  });
});
