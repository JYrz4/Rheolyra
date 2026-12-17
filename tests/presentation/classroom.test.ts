import katex from 'katex';
import { describe, expect, it } from 'vitest';
import { generateResolution } from '../../src/core/math/stepGenerator.ts';
import { createComponent, createEmptyDiagram, createWire } from '../../src/core/model/factory.ts';
import { getWorldTerminals } from '../../src/core/model/terminals.ts';
import { formatDidacticLatexQuantity } from '../../src/core/presentation.ts';
import { renderReductionSnapshotSvg } from '../../src/editor/symbols.ts';

function fixture(voltage: number, resistorEdges: [number, number, number][]) {
  const d = createEmptyDiagram('Prueba sintética de método escolar');
  const gnd = createComponent('ground', 100, 200);
  const source = createComponent('voltage_source', 320, 200, [], { value: voltage });
  d.components = [gnd, source, ...resistorEdges.map(([value], i) =>
    createComponent('resistor', 540 + i * 220, 200, [], { value, designator: 'R' + (i + 1) }))];
  for (const [j, c] of d.components.entries()) {
    const ns = j === 0 ? [0] : j === 1 ? [1, 0] : resistorEdges[j - 2]!.slice(1);
    for (const [k, t] of getWorldTerminals(c).entries()) {
      const n = ns[k]!;
      const y = 400 + n * 100;
      d.wires.push(createWire([t, { x: t.x, y }, { x: 4000, y }], { componentId: c.id, terminalId: t.terminalId }));
    }
  }
  return d;
}
const latex = (report: ReturnType<typeof generateResolution>, n: number) =>
  report.sections.find(s => s.stepNumber === n)!.latexBlocks;
describe('Procedimiento escolar por equivalentes', () => {
  it('keeps resistor identities, opens in reverse order and verifies real source loops', () => {
    const d = fixture(24, [[200,1,2], [400,2,0], [150,2,3], [250,3,0]]);
    const rep = generateResolution(d);
    expect(rep.chosenMethod).toBe('series_parallel');
    expect(rep.seriesParallel!.steps.map(s => s.resultLabel)).toEqual(['R_34','R_234','Rt']);
    expect(rep.mna.totalResistance).toBeCloseTo(400, 10);
    expect(rep.mna.totalCurrent).toBeCloseTo(.06, 10);
    const ops = latex(rep, 7).join('\n');
    for (const eq of [...latex(rep, 7), ...latex(rep, 10)]) {
      expect(() => katex.renderToString(eq, {throwOnError:true})).not.toThrow();
    }
    expect(ops.indexOf('I_{2} =')).toBeLessThan(ops.indexOf('V_{3} ='));
    expect(ops).toContain(formatDidacticLatexQuantity(.03, 'current'));
    expect(ops).toContain(formatDidacticLatexQuantity(4.5, 'voltage'));
    expect(ops).toContain('\\cdot R_{1}');
    const checks = latex(rep, 10);
    expect(checks.some(x => x.includes('KCL') && x.includes('I_{2} + I_{34}'))).toBe(true);
    expect(checks.some(x => x.includes('V_{1} + V_{3} + V_{4}'))).toBe(true);
    const step = rep.seriesParallel!.steps[0]!;
    expect(renderReductionSnapshotSvg(step, 'V1', 'voltage_source', true)).toContain('data-branch="R3"');
    expect(renderReductionSnapshotSvg(step)).not.toContain('data-branch="R3"');
  });
  it('shows different currents for unequal parallel resistors', () => {
    const rep = generateResolution(fixture(15, [[150,1,2],[330,2,3],[220,2,3],[100,3,0]]));
    expect(rep.chosenMethod).toBe('series_parallel');
    expect(rep.mna.totalResistance).toBeCloseTo(382, 10);
    expect(rep.mna.totalCurrent).toBeCloseTo(15/382, 10);
    const current = (label: string) => rep.mna.branchResults.find(b => b.designator === label)!.current;
    expect(current('R2')).toBeCloseTo(6/382, 11);
    expect(current('R3')).toBeCloseTo(9/382, 11);
    expect(latex(rep, 7).join(' ')).toContain('I_{2} =');
    expect(latex(rep, 10).join(' ')).toContain('I_{2} + I_{3}');
  });
  it('does not confuse similar or reserved names with an equivalent', () => {
    const d = fixture(12, [[100,1,2], [200,2,3], [300,3,0]]);
    d.components[2]!.designator = 'R_2';
    d.components[3]!.designator = 'R2';
    d.components[4]!.designator = 'Rt';
    const rep = generateResolution(d);
    const ops = latex(rep, 7).join(' ');
    expect(ops.match(/V_\{2\} = /g)).toHaveLength(1);
    expect(ops).toContain('componente');
    expect(rep.mna.totalResistance).toBeCloseTo(600, 10);
    for (const eq of [...latex(rep, 7), ...latex(rep, 10)]) {
      expect(() => katex.renderToString(eq, {throwOnError:true})).not.toThrow();
    }
  });
  it('keeps the nodal fallback for a non-reducible bridge', () => {
    const rep = generateResolution(fixture(12, [[100,1,2],[220,2,0],[330,1,3],[470,3,0],[150,2,3]]), {method:'series_parallel'});
    expect(rep.seriesParallel?.applicable).toBe(false);
    expect(rep.chosenMethod).toBe('nodal');
    expect(rep.mna.branchResults.find(b => b.designator === 'R5')!.current).toBeCloseTo(48/16505, 11);
    expect(latex(rep,10).join(' ')).not.toContain('camino original');
  });
});
