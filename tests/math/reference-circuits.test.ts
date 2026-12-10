import { describe, expect, it } from 'vitest';
import {
  computeTheveninNorton,
  generateResolution,
  solveCircuitInverse,
  solveComponentInverse,
  solveMNA,
} from '../../src/core/math/index.ts';
import { createComponent, createEmptyDiagram, createJunction, createWire } from '../../src/core/model/factory.ts';
import { buildNetlist } from '../../src/core/model/netlist.ts';
import { parseValueWithUnit } from '../../src/core/units.ts';
import { buildResultsCsv, sanitizeCsvCell } from '../../src/export/csvExport.ts';

function buildMandatory12VMixedCircuit() {
  const d = createEmptyDiagram('Obligatorio 12V Mixto');
  const v1 = createComponent('voltage_source', 100, 180, [], { designator: 'V1', value: 12, rotation: 90 });
  const r1 = createComponent('resistor', 240, 140, [v1], { designator: 'R1', value: 100, rotation: 0 });
  const r2 = createComponent('resistor', 340, 180, [v1, r1], { designator: 'R2', value: 200, rotation: 90 });
  const r3 = createComponent('resistor', 460, 180, [v1, r1, r2], { designator: 'R3', value: 300, rotation: 90 });
  const gnd = createComponent('ground', 100, 240, [v1, r1, r2, r3], { designator: 'GND1' });
  d.components = [v1, r1, r2, r3, gnd];
  d.wires = [
    createWire([{ x: 100, y: 140 }, { x: 200, y: 140 }], { componentId: v1.id, terminalId: 'a' }, { componentId: r1.id, terminalId: 'a' }),
    createWire([{ x: 280, y: 140 }, { x: 340, y: 140 }], { componentId: r1.id, terminalId: 'b' }, { componentId: r2.id, terminalId: 'a' }),
    createWire([{ x: 340, y: 140 }, { x: 460, y: 140 }], { componentId: r2.id, terminalId: 'a' }, { componentId: r3.id, terminalId: 'a' }),
    createWire([{ x: 100, y: 220 }, { x: 340, y: 220 }], { componentId: v1.id, terminalId: 'b' }, { componentId: r2.id, terminalId: 'b' }),
    createWire([{ x: 340, y: 220 }, { x: 460, y: 220 }], { componentId: r2.id, terminalId: 'b' }, { componentId: r3.id, terminalId: 'b' }),
  ];
  d.junctions = [createJunction(340, 140), createJunction(340, 220)];
  return { d, v1, r1, r2, r3 };
}

describe('Mathematical Engine — Reference & Edge Cases', () => {
  it('solves the mandatory 12 V mixed circuit (R1=100 Ω series with R2=200 Ω || R3=300 Ω) with exact analytical precision', () => {
    const { d, v1, r1, r2, r3 } = buildMandatory12VMixedCircuit();
    const report = generateResolution(d, { method: 'series_parallel' });

    expect(report.ok).toBe(true);
    expect(report.chosenMethod).toBe('series_parallel');
    expect(report.seriesParallel?.applicable).toBe(true);
    expect(report.seriesParallel?.steps.length).toBe(2);

    // Independent analytical calculations:
    const expectedR23 = (200 * 300) / (200 + 300); // 120 Ω
    const expectedRt = 100 + 120; // 220 Ω
    const expectedIt = 12 / 220; // 0.054545454545... A
    const expectedV1 = expectedIt * 100; // 5.454545454545... V
    const expectedV23 = expectedIt * 120; // 6.545454545454... V
    const expectedI2 = expectedV23 / 200; // 0.032727272727... A
    const expectedI3 = expectedV23 / 300; // 0.021818181818... A
    const expectedP = 12 * expectedIt; // 0.654545454545... W

    expect(report.seriesParallel!.steps[0]!.resultResistance).toBeCloseTo(expectedR23, 12);
    expect(report.seriesParallel!.steps[1]!.resultResistance).toBeCloseTo(expectedRt, 12);
    expect(report.mna.totalResistance).toBeCloseTo(expectedRt, 12);
    expect(report.mna.totalCurrent).toBeCloseTo(expectedIt, 12);
    expect(report.mna.totalPowerAbsorbed).toBeCloseTo(expectedP, 12);
    expect(report.mna.totalPowerDelivered).toBeCloseTo(expectedP, 12);

    const brR1 = report.mna.branchResults.find((b) => b.componentId === r1.id)!;
    const brR2 = report.mna.branchResults.find((b) => b.componentId === r2.id)!;
    const brR3 = report.mna.branchResults.find((b) => b.componentId === r3.id)!;
    const brV1 = report.mna.branchResults.find((b) => b.componentId === v1.id)!;

    expect(brR1.voltage).toBeCloseTo(expectedV1, 12);
    expect(brR1.current).toBeCloseTo(expectedIt, 12);
    expect(brR2.voltage).toBeCloseTo(expectedV23, 12);
    expect(brR2.current).toBeCloseTo(expectedI2, 12);
    expect(brR3.voltage).toBeCloseTo(expectedV23, 12);
    expect(brR3.current).toBeCloseTo(expectedI3, 12);
    expect(brV1.energyRole).toBe('entrega');
    expect(brR1.energyRole).toBe('absorbe');

    // Conservation laws
    expect(report.mna.conservation?.kclPassed).toBe(true);
    expect(report.mna.conservation?.kvlPassed).toBe(true);
    expect(report.mna.conservation?.powerPassed).toBe(true);

    // Step-by-step report must have all 10 sections and match computed values
    expect(report.sections).toHaveLength(10);
    const step7Text = report.sections[6]!.bullets.join(' ') + ' ' + report.sections[6]!.latexBlocks.join(' ');
    expect(step7Text).toContain('120');
    expect(step7Text).toContain('220');
    // The didactic substitution keeps SI operands and the float64 result, not table rounding.
    const ohmStep = report.sections[6]!.latexBlocks.find((block) => block.startsWith('I_t = '));
    expect(ohmStep).toBeDefined();
    const currentMatch = ohmStep!.match(/\\frac\{12\\,\\mathrm\{V\}\}\{220\\,\\mathrm\{\\Omega\s*\}\}\s*\\approx\s*(\d+\{,\}\d+)\\,\\mathrm\{A\}$/);
    expect(currentMatch).not.toBeNull();
    const displayedCurrent = Number(currentMatch![1]!.replace('{,}', '.'));
    expect(displayedCurrent).toBeCloseTo(expectedIt, 15);
    expect(displayedCurrent).toBe(report.seriesParallel!.totalCurrent); // round-trip of stored SI value
  });

  it('solves pure series and pure parallel circuits accurately', () => {
    // Pure series: 24 V -> R1=1 kΩ, R2=3 kΩ => I = 6 mA, V1 = 6 V, V2 = 18 V
    const ds = createEmptyDiagram('Serie puro');
    const vs = createComponent('voltage_source', 100, 180, [], { designator: 'V1', value: 24, rotation: 90 });
    const r1 = createComponent('resistor', 200, 140, [vs], { designator: 'R1', value: 1000 });
    const r2 = createComponent('resistor', 320, 140, [vs, r1], { designator: 'R2', value: 3000 });
    const gnd = createComponent('ground', 100, 240, [vs, r1, r2]);
    ds.components = [vs, r1, r2, gnd];
    ds.wires = [
      createWire([{ x: 100, y: 140 }, { x: 160, y: 140 }]),
      createWire([{ x: 240, y: 140 }, { x: 280, y: 140 }]),
      createWire([{ x: 360, y: 140 }, { x: 360, y: 220 }, { x: 100, y: 220 }]),
    ];
    const solS = solveMNA(ds);
    expect(solS.ok).toBe(true);
    expect(solS.totalResistance).toBeCloseTo(4000, 9);
    expect(solS.totalCurrent).toBeCloseTo(0.006, 12);
    expect(solS.branchResults.find((b) => b.designator === 'R1')!.voltage).toBeCloseTo(6, 9);
    expect(solS.branchResults.find((b) => b.designator === 'R2')!.voltage).toBeCloseTo(18, 9);

    // Pure parallel: 10 V -> R1=100 Ω || R2=100 Ω => Rt=50 Ω, It=0.2 A
    const dp = createEmptyDiagram('Paralelo puro');
    const vp = createComponent('voltage_source', 100, 180, [], { designator: 'V1', value: 10, rotation: 90 });
    const p1 = createComponent('resistor', 220, 180, [vp], { designator: 'R1', value: 100, rotation: 90 });
    const p2 = createComponent('resistor', 320, 180, [vp, p1], { designator: 'R2', value: 100, rotation: 90 });
    const gp = createComponent('ground', 100, 240, [vp, p1, p2]);
    dp.components = [vp, p1, p2, gp];
    dp.wires = [
      createWire([{ x: 100, y: 140 }, { x: 220, y: 140 }, { x: 320, y: 140 }]),
      createWire([{ x: 100, y: 220 }, { x: 220, y: 220 }, { x: 320, y: 220 }]),
    ];
    dp.junctions = [createJunction(220, 140), createJunction(220, 220)];
    const solP = solveMNA(dp);
    expect(solP.ok).toBe(true);
    expect(solP.totalResistance).toBeCloseTo(50, 9);
    expect(solP.totalCurrent).toBeCloseTo(0.2, 12);
  });

  it('solves balanced and unbalanced Wheatstone bridge via Nodal, Mesh, and MNA while rejecting series-parallel', () => {
    const buildBridge = (r4Val: number) => {
      const d = createEmptyDiagram('Wheatstone');
      const v = createComponent('voltage_source', 100, 200, [], { designator: 'V1', value: 10, rotation: 90 });
      const r1 = createComponent('resistor', 220, 140, [v], { designator: 'R1', value: 100, rotation: 90 });
      const r2 = createComponent('resistor', 220, 260, [v, r1], { designator: 'R2', value: 200, rotation: 90 });
      const r3 = createComponent('resistor', 420, 140, [v, r1, r2], { designator: 'R3', value: 150, rotation: 90 });
      const r4 = createComponent('resistor', 420, 260, [v, r1, r2, r3], { designator: 'R4', value: r4Val, rotation: 90 });
      const r5 = createComponent('resistor', 320, 200, [v, r1, r2, r3, r4], { designator: 'R5', value: 50, rotation: 0 });
      const g = createComponent('ground', 100, 320, [v, r1, r2, r3, r4, r5]);
      d.components = [v, r1, r2, r3, r4, r5, g];
      d.wires = [
        createWire([{ x: 100, y: 160 }, { x: 100, y: 100 }, { x: 220, y: 100 }]),
        createWire([{ x: 220, y: 100 }, { x: 420, y: 100 }]),
        createWire([{ x: 100, y: 240 }, { x: 100, y: 300 }, { x: 220, y: 300 }]),
        createWire([{ x: 220, y: 300 }, { x: 420, y: 300 }]),
        createWire([{ x: 220, y: 180 }, { x: 220, y: 220 }]),
        createWire([{ x: 420, y: 180 }, { x: 420, y: 220 }]),
        createWire([{ x: 220, y: 200 }, { x: 280, y: 200 }]),
        createWire([{ x: 360, y: 200 }, { x: 420, y: 200 }]),
      ];
      d.junctions = [
        createJunction(220, 100),
        createJunction(220, 300),
        createJunction(100, 300),
        createJunction(220, 200),
        createJunction(420, 200),
      ];
      return { d, r5 };
    };

    // Balanced: 100/200 === 150/300 => V(R5)=0, I(R5)=0
    const bal = buildBridge(300);
    const repBal = generateResolution(bal.d, { method: 'nodal' });
    expect(repBal.ok).toBe(true);
    expect(repBal.seriesParallel?.applicable).toBe(false);
    expect(repBal.nodal?.applicable).toBe(true);
    expect(repBal.mesh?.applicable).toBe(true);
    const br5Bal = repBal.mna.branchResults.find((b) => b.componentId === bal.r5.id)!;
    expect(br5Bal.voltage).toBeCloseTo(0, 12);
    expect(br5Bal.current).toBeCloseTo(0, 12);

    // Unbalanced: R4=400 => hand KCL solution:
    // Node A (between R1=100, R2=200, R5=50): (Va-10)/100 + Va/200 + (Va-Vb)/50 = 0 => 0.035 Va - 0.02 Vb = 0.1
    // Node B (between R3=150, R4=400, R5=50): (Vb-10)/150 + Vb/400 + (Vb-Va)/50 = 0 => -0.02 Va + 0.0291666666667 Vb = 0.0666666666667
    // Solving 2x2: Va = 1020/149 V, Vb = 1040/149 V => V(R5) = Va - Vb = -20/149 V
    const unbal = buildBridge(400);
    const repUnbal = generateResolution(unbal.d, { method: 'mesh' });
    expect(repUnbal.ok).toBe(true);
    expect(repUnbal.chosenMethod).toBe('mesh');
    const br5Unbal = repUnbal.mna.branchResults.find((b) => b.componentId === unbal.r5.id)!;
    const expectedVR5 = (0.1 * (1 / 150 + 1 / 400 + 1 / 50) + 0.02 * (10 / 150)) /
      ((1 / 100 + 1 / 200 + 1 / 50) * (1 / 150 + 1 / 400 + 1 / 50) - 0.02 * 0.02) -
      ((1 / 100 + 1 / 200 + 1 / 50) * (10 / 150) + 0.02 * 0.1) /
      ((1 / 100 + 1 / 200 + 1 / 50) * (1 / 150 + 1 / 400 + 1 / 50) - 0.02 * 0.02);
    expect(br5Unbal.voltage).toBeCloseTo(expectedVR5, 9);
    expect(br5Unbal.current).toBeCloseTo(expectedVR5 / 50, 9);
    // Notice negative current wrt chosen A->B reference!
    expect(br5Unbal.current).toBeLessThan(0);
  });

  it('verifies multi-source circuits with Current Sources, Superposition, and Thévenin/Norton equivalents', () => {
    // Circuit: V1=12V on left, R1=1kΩ to node X, R2=2kΩ from X to GND, R3=1kΩ from X to node Y, I1=20 mA pushing into Y from GND
    // KCL at X: (Vx - 12)/1000 + Vx/2000 + (Vx - Vy)/1000 = 0
    // KCL at Y: (Vy - Vx)/1000 = 0.02 => Vy = Vx + 20
    // Substitute Vy: (Vx - 12) + 0.5 Vx + (-20) = 0 => 1.5 Vx = 32 => Vx = 21.333333333 V, Vy = 41.333333333 V
    const d = createEmptyDiagram('Multifuente');
    const v1 = createComponent('voltage_source', 100, 180, [], { designator: 'V1', value: 12, rotation: 90 });
    const r1 = createComponent('resistor', 200, 140, [v1], { designator: 'R1', value: 1000 });
    const r2 = createComponent('resistor', 300, 180, [v1, r1], { designator: 'R2', value: 2000, rotation: 90 });
    const r3 = createComponent('resistor', 400, 140, [v1, r1, r2], { designator: 'R3', value: 1000 });
    const i1 = createComponent('current_source', 480, 180, [v1, r1, r2, r3], { designator: 'I1', value: 0.02, rotation: 270 });
    const gnd = createComponent('ground', 300, 240, [v1, r1, r2, r3, i1]);
    d.components = [v1, r1, r2, r3, i1, gnd];
    d.wires = [
      createWire([{ x: 100, y: 140 }, { x: 160, y: 140 }]),
      createWire([{ x: 240, y: 140 }, { x: 300, y: 140 }]),
      createWire([{ x: 300, y: 140 }, { x: 360, y: 140 }]),
      createWire([{ x: 440, y: 140 }, { x: 480, y: 140 }]),
      createWire([{ x: 100, y: 220 }, { x: 300, y: 220 }]),
      createWire([{ x: 300, y: 220 }, { x: 480, y: 220 }]),
    ];
    d.junctions = [createJunction(300, 140), createJunction(300, 220)];

    const rep = generateResolution(d, { method: 'superposition' });
    expect(rep.ok).toBe(true);
    expect(rep.chosenMethod).toBe('superposition');
    expect(rep.superposition?.subcases).toHaveLength(2);

    const brR2 = rep.mna.branchResults.find((b) => b.componentId === r2.id)!;
    const expectedVx = 32 / 1.5;
    expect(brR2.voltage).toBeCloseTo(expectedVx, 9);

    // Check Superposition sum === MNA exact
    const supR2 = rep.superposition!.combinedBranches.find((b) => b.componentId === r2.id)!;
    expect(supR2.totalVoltage).toBeCloseTo(brR2.voltage, 9);
    expect(supR2.totalCurrent).toBeCloseTo(brR2.current, 9);

    // Thévenin & Norton between Node X (r2.nodeA) and GND (0)
    const th = computeTheveninNorton(d, brR2.nodeA, 0, rep.mna);
    expect(th.ok).toBe(true);
    expect(th.verificationPassed).toBe(true);
    expect(th.vTh).toBeCloseTo(expectedVx, 9);
    // Rth seen from X-GND: R1(1k) || R2(2k) because R3 is in series with open I1! => (1000*2000)/3000 = 666.666... Ω
    expect(th.rTh).toBeCloseTo(2000 / 3, 9);
    expect(th.iN).toBeCloseTo(expectedVx / (2000 / 3), 9);
  });

  it('detects open circuits, short circuits, incompatible sources, and singular parallel voltage sources without inventing answers', () => {
    // 1. Shorted voltage source
    const dShort = createEmptyDiagram('Short');
    const vShort = createComponent('voltage_source', 100, 180, [], { value: 9, rotation: 90 });
    const gShort = createComponent('ground', 100, 240, [vShort]);
    dShort.components = [vShort, gShort];
    dShort.wires = [createWire([{ x: 100, y: 140 }, { x: 140, y: 140 }, { x: 140, y: 220 }, { x: 100, y: 220 }])];
    const solShort = solveMNA(dShort);
    expect(solShort.ok).toBe(false);
    expect(solShort.diagnostics.some((d) => d.code === 'SHORT_CIRCUIT' || d.code === 'INCOMPATIBLE_VOLTAGE_SOURCES')).toBe(true);

    // 2. Incompatible voltage sources in parallel (12 V vs 5 V)
    const dInc = createEmptyDiagram('Incompatibles');
    const va = createComponent('voltage_source', 100, 180, [], { value: 12, rotation: 90 });
    const vb = createComponent('voltage_source', 220, 180, [va], { value: 5, rotation: 90 });
    const gInc = createComponent('ground', 100, 240, [va, vb]);
    dInc.components = [va, vb, gInc];
    dInc.wires = [
      createWire([{ x: 100, y: 140 }, { x: 220, y: 140 }]),
      createWire([{ x: 100, y: 220 }, { x: 220, y: 220 }]),
    ];
    const solInc = solveMNA(dInc);
    expect(solInc.ok).toBe(false);
    expect(solInc.diagnostics.some((d) => d.code === 'INCOMPATIBLE_VOLTAGE_SOURCES')).toBe(true);

    // 3. Identical parallel voltage sources (12 V vs 12 V -> indeterminate circulating current)
    const dId = createEmptyDiagram('Indeterminada');
    const v1 = createComponent('voltage_source', 100, 180, [], { value: 12, rotation: 90 });
    const v2 = createComponent('voltage_source', 220, 180, [v1], { value: 12, rotation: 90 });
    const gId = createComponent('ground', 100, 240, [v1, v2]);
    dId.components = [v1, v2, gId];
    dId.wires = [
      createWire([{ x: 100, y: 140 }, { x: 220, y: 140 }]),
      createWire([{ x: 100, y: 220 }, { x: 220, y: 220 }]),
    ];
    const solId = solveMNA(dId);
    expect(solId.ok).toBe(false);
    expect(solId.diagnostics.some((d) => d.code === 'INDETERMINATE_PARALLEL_VSOURCES')).toBe(true);

    // 4. Open current source
    const dOpenI = createEmptyDiagram('Open I');
    const isrc = createComponent('current_source', 100, 180, [], { value: 1, rotation: 90 });
    const gOpen = createComponent('ground', 100, 240, [isrc]);
    dOpenI.components = [isrc, gOpen];
    const solOpenI = solveMNA(dOpenI);
    expect(solOpenI.ok).toBe(false);
    expect(solOpenI.diagnostics.some((d) => d.code === 'OPEN_CURRENT_SOURCE')).toBe(true);

    // 5. Open switch stops current in single loop
    const dSw = createEmptyDiagram('Open switch');
    const vsw = createComponent('voltage_source', 100, 180, [], { value: 10, rotation: 90 });
    const sw = createComponent('switch', 200, 140, [vsw], { closed: false });
    const rsw = createComponent('resistor', 300, 180, [vsw, sw], { value: 100, rotation: 90 });
    const gsw = createComponent('ground', 100, 240, [vsw, sw, rsw]);
    dSw.components = [vsw, sw, rsw, gsw];
    dSw.wires = [
      createWire([{ x: 100, y: 140 }, { x: 160, y: 140 }]),
      createWire([{ x: 240, y: 140 }, { x: 300, y: 140 }]),
      createWire([{ x: 100, y: 220 }, { x: 300, y: 220 }]),
    ];
    const solSw = solveMNA(dSw);
    expect(solSw.ok).toBe(true);
    expect(solSw.branchResults.find((b) => b.componentId === rsw.id)!.current).toBeCloseTo(0, 12);
  });

  it('keeps crossing wires without a JunctionEntity electrically isolated, and connects them when JunctionEntity is present', () => {
    // Two independent horizontal/vertical wires crossing at (200, 200) without a junction
    const d = createEmptyDiagram('Cruce aislado');
    const v1 = createComponent('voltage_source', 100, 200, [], { value: 10, rotation: 90 });
    const r1 = createComponent('resistor', 300, 200, [v1], { value: 100, rotation: 90 });
    const g1 = createComponent('ground', 100, 260, [v1, r1]);
    d.components = [v1, r1, g1];
    // Horizontal wire across y=200 from x=140..260 (isolated test wire) + normal circuit around top/bottom
    d.wires = [
      createWire([{ x: 100, y: 160 }, { x: 300, y: 160 }]),
      createWire([{ x: 100, y: 240 }, { x: 300, y: 240 }]),
      // Wire crossing top wire at x=200 without junction
      createWire([{ x: 200, y: 120 }, { x: 200, y: 280 }]),
    ];
    const netNoJunc = buildNetlist(d);
    // Crossing wire is NOT connected to top or bottom rails!
    expect(netNoJunc.nodes).toHaveLength(2);

    // Add explicit junction at (200, 160) AND (200, 240) -> shorts top and bottom rails!
    d.junctions = [createJunction(200, 160), createJunction(200, 240)];
    const solShorted = solveMNA(d);
    expect(solShorted.ok).toBe(false);
  });

  it('handles extreme resistance ratios accurately and detects ill-conditioned matrices', () => {
    const { d, r2 } = buildMandatory12VMixedCircuit();
    r2.value = 1e-3; // 1 mΩ vs 300 Ω (ratio 3e5) -> well within float64 precision
    const solOk = solveMNA(d);
    expect(solOk.ok).toBe(true);
    expect(solOk.conservation?.powerPassed).toBe(true);

    // Extreme but well-equilibrated series/parallel circuit with independent analytical reference.
    const { d: dExt, r1: rExt1, r2: rExt2, r3: rExt3 } = buildMandatory12VMixedCircuit();
    rExt1.value = 1e9;
    rExt2.value = 1e-9;
    rExt3.value = 1e9;
    const solExt = solveMNA(dExt);
    expect(solExt.ok).toBe(true);
    expect(solExt.totalCurrent).toBeCloseTo(12e-9, 18);
    expect(solExt.diagnostics.some((x) => x.code === 'ILL_CONDITIONED' && x.severity === 'warning')).toBe(true);
  });

  it('handles inverse problems, detects insufficient/contradictory inputs, parses Spanish decimals, and sanitizes CSV', () => {
    // 1. Single component inverse
    const comp = createComponent('resistor', 0, 0, [], {
      designator: 'R1',
      known: { voltage: 5.45454545, current: 0.0545454545 },
    });
    const inv1 = solveComponentInverse(comp);
    expect(inv1.ok).toBe(true);
    expect(inv1.computed.resistance).toBeCloseTo(100, 5);

    // Insufficient
    const invIns = solveComponentInverse(createComponent('resistor', 0, 0, [], { known: { voltage: 5 } }));
    expect(invIns.ok).toBe(false);
    expect(invIns.status).toBe('insufficient');

    // Contradictory
    const invCon = solveComponentInverse(
      createComponent('resistor', 0, 0, [], { known: { voltage: 12, current: 2, resistance: 10 } }),
    );
    expect(invCon.ok).toBe(false);
    expect(invCon.status).toBe('contradictory');

    // 2. Network inverse: find R1 when R1 is unknown and V(R2) = 6.545454545 V in mandatory 12V circuit
    const { d, r1, r2 } = buildMandatory12VMixedCircuit();
    r1.value = 500; // Wrong guess
    r1.unknownTarget = 'resistance';
    r2.known = { voltage: 12 * (120 / 220) };
    const netInv = solveCircuitInverse(d);
    expect(netInv.ok).toBe(true);
    expect(netInv.solvedValue).toBeCloseTo(100, 3);

    // Impossible measurement (e.g. V(R2) = 15 V > 12 V source) -> contradictory
    r2.known = { voltage: 15 };
    const netCon = solveCircuitInverse(d);
    expect(netCon.ok).toBe(false);
    expect(netCon.status).toBe('contradictory');

    // 3. Spanish decimal parsing
    const p1 = parseValueWithUnit('54,545 mA', 'current');
    expect(p1.ok).toBe(true);
    if (p1.ok) expect(p1.value).toBeCloseTo(0.054545, 9);

    const p2 = parseValueWithUnit('1.200,5 Ω', 'resistance');
    expect(p2.ok).toBe(true);
    if (p2.ok) expect(p2.value).toBeCloseTo(1200.5, 9);

    const pBad = parseValueWithUnit('1,2,3 V', 'voltage');
    expect(pBad.ok).toBe(false);

    // 4. CSV formula-injection neutralization
    expect(sanitizeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(sanitizeCsvCell('+1+1')).toBe('"\'+1+1"');
    expect(sanitizeCsvCell('-0,0545')).toBe('"-0,0545"'); // strict negative number allowed

    const { d: dm } = buildMandatory12VMixedCircuit();
    const csv = buildResultsCsv(solveMNA(dm));
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('R1');
    expect(csv).toContain('TOTAL');
  });
});
