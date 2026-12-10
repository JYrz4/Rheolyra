import { describe, expect, it } from 'vitest';
import { createComponent, createEmptyDiagram, createWire } from '../../src/core/model/factory.ts';
import { getWorldTerminals } from '../../src/core/model/terminals.ts';
import type { CircuitDiagram } from '../../src/core/model/types.ts';
import { solveMNA } from '../../src/core/math/index.ts';
import { compactLongNumbers, normalizePresentation } from '../../src/core/presentation.ts';
import { planRotation, rerouteTransformedTerminals, transformIsSafe, visualConflicts } from '../../src/editor/transforms.ts';
import { buildCuratedExamples } from '../../src/tools/academicContent.ts';
import { migrateDiagramPayload } from '../../src/persistence/validator.ts';

/** Independent geometric oracle: diagonal segments, shared grid edges and wires over symbol bodies. */
function geometryIssues(d: CircuitDiagram): string[] {
  const issues = new Set<string>();
  const body = new Set<string>();
  for (const c of d.components) {
    const t = getWorldTerminals(c);
    if (t.length !== 2) continue;
    const [a, b] = t as [typeof t[0], typeof t[0]];
    const sx = Math.sign(b.x - a.x) * 20, sy = Math.sign(b.y - a.y) * 20;
    for (let x = a.x + sx, y = a.y + sy; x !== b.x || y !== b.y; x += sx, y += sy) body.add(`${x},${y}`);
  }
  const edges = new Set<string>();
  for (const w of d.wires) {
    for (let i = 0; i < w.points.length - 1; i++) {
      const a = w.points[i]!, b = w.points[i + 1]!;
      if (a.x !== b.x && a.y !== b.y) { issues.add('diagonal'); continue; }
      const sx = Math.sign(b.x - a.x) * 20, sy = Math.sign(b.y - a.y) * 20;
      for (let x = a.x, y = a.y; x !== b.x || y !== b.y; x += sx, y += sy) {
        const key = [x, y, x + sx, y + sy].join(), reverse = [x + sx, y + sy, x, y].join();
        if (edges.has(key) || edges.has(reverse)) issues.add('overlap');
        edges.add(key);
        if (body.has(`${x + sx},${y + sy}`)) issues.add('body');
      }
    }
  }
  return [...issues];
}

function branchSnapshot(d: CircuitDiagram) {
  const s = solveMNA(d);
  expect(s.ok).toBe(true);
  return new Map(s.branchResults.map((b) => [b.componentId, [b.voltage, b.current, b.power]]));
}

describe('Ohmnia 1.3 rotation and rerouting', () => {
  it('turns every example part four times each way, preserving every branch result and clean geometry', () => {
    for (const example of buildCuratedExamples()) {
      const reference = branchSnapshot(example);
      for (const part of example.components) {
        for (const direction of [1, -1] as const) {
          let diagram = example;
          for (let turn = 0; turn < 4; turn++) {
            const plan = planRotation(diagram, new Set([part.id]), direction);
            expect(plan, `${example.name} ${part.designator} ${direction} #${turn}`).not.toBeNull();
            expect(transformIsSafe(diagram, plan!.diagram)).toBe(true);
            diagram = plan!.diagram;
            expect(geometryIssues(diagram), `${example.name} ${part.designator}`).toEqual([]);
            // Every edited layout must survive the persistence validator unchanged.
            expect(migrateDiagramPayload(JSON.parse(JSON.stringify(diagram))).wires).toEqual(diagram.wires);
            const results = branchSnapshot(diagram);
            for (const [id, values] of reference) {
              results.get(id)!.forEach((v, i) => expect(v).toBeCloseTo(values[i]!, 12));
            }
          }
        }
      }
    }
  });

  it('rotates a whole circuit as a rigid group', () => {
    for (const example of buildCuratedExamples()) {
      const plan = planRotation(example, new Set(example.components.map((c) => c.id)), 1);
      expect(plan).not.toBeNull();
      expect(plan!.shifted).toBeNull();
      expect(solveMNA(plan!.diagram).totalPowerAbsorbed).toBeCloseTo(solveMNA(example).totalPowerAbsorbed, 12);
    }
  });

  it('uses the identical-looking orientation of a symmetric part instead of shorting two nodes', () => {
    const example = buildCuratedExamples()[0]!;
    const r2 = example.components.find((c) => c.designator === 'R2')!;
    const first = planRotation(example, new Set([r2.id]), 1)!;
    const second = planRotation(first.diagram, new Set([r2.id]), 1)!;
    expect(second.equivalent).toBe(true);
    expect(second.diagram.components.find((c) => c.id === r2.id)!.rotation).toBe(90);
  });

  it('never routes a moved tail through a component body', () => {
    const d = createEmptyDiagram('Obstáculo');
    d.components = [
      createComponent('resistor', 100, 100, [], { id: 'RA' }),
      createComponent('resistor', 260, 100, [], { id: 'RB' }),
      createComponent('resistor', 180, 100, [], { id: 'RM', designator: 'RM' }),
    ];
    // RA.b at (140,100) wired to RB.a at (220,100) around RM's body, via y = 60.
    d.wires = [createWire([{ x: 140, y: 100 }, { x: 140, y: 60 }, { x: 220, y: 60 }, { x: 220, y: 100 }],
      { componentId: 'RA', terminalId: 'b' }, { componentId: 'RB', terminalId: 'a' })];
    const moved = structuredClone(d);
    moved.components[0]!.y += 80;
    expect(rerouteTransformedTerminals(d, moved)).toBe(true);
    expect(transformIsSafe(d, moved)).toBe(true);
    expect(geometryIssues(moved)).toEqual([]);
  });

  it('refuses excessive aggregate routing work without changing the saved drawing', () => {
    const d = createEmptyDiagram('Trazado largo');
    d.components = [createComponent('resistor', 100, 100, [], { id: 'R1' })];
    d.wires = [
      createWire([{ x: 140, y: 100 }, { x: 220, y: 100 }], { componentId: 'R1', terminalId: 'b' }),
      createWire([{ x: 0, y: 400 }, { x: 1_000_000, y: 400 }]),
      createWire([{ x: 0, y: 420 }, { x: 1_000_000, y: 420 }]),
    ];
    const saved = structuredClone(d);
    const moved = structuredClone(d);
    moved.components[0]!.y += 20;
    expect(rerouteTransformedTerminals(d, moved)).toBe(false);
    expect(d).toEqual(saved);
  });

  it('flags a terminal dropped on the interior of a foreign wire', () => {
    const d = createEmptyDiagram('Contacto ambiguo');
    d.components = [createComponent('resistor', 100, 100, [], { id: 'R1' })];
    d.wires = [createWire([{ x: 0, y: 200 }, { x: 300, y: 200 }])];
    const moved = structuredClone(d);
    moved.components[0]!.y = 200;
    expect(visualConflicts(moved).size).toBeGreaterThan(0);
    expect(transformIsSafe(d, moved)).toBe(false);
  });
});

describe('Ohmnia 1.3 procedure digits', () => {
  it('abbreviates only long computed decimals, in TeX and plain text', () => {
    expect(compactLongNumbers('\\approx 0{,}05454545454545454\\,\\mathrm{A}', true)).toBe('\\approx 0{,}0545455\\,\\mathrm{A}');
    expect(compactLongNumbers('12\\,\\mathrm{V} 0{,}02 220', true)).toBe('12\\,\\mathrm{V} 0{,}02 220');
    expect(compactLongNumbers('0{,}000000123456789123', true)).toBe('1{,}23457\\times 10^{-7}');
    expect(compactLongNumbers('V ≈ 6,545454545454546 V; N1, N2; 1,5 kΩ', false)).toBe('V ≈ 6,54545 V; N1, N2; 1,5 kΩ');
  });

  it('keeps old stored preferences valid and defaults to abbreviated procedures', () => {
    expect(normalizePresentation({ precision: 3 }).stepDigits).toBe('compact');
    expect(normalizePresentation({ stepDigits: 'full' }).stepDigits).toBe('full');
    expect(normalizePresentation({ stepDigits: 'bogus' }).stepDigits).toBe('compact');
  });
});
