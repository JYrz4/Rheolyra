import { describe, expect, it } from 'vitest';
import { solveMNA } from '../../src/core/math/mna.ts';
import { analyzeAcCircuit } from '../../src/core/math/acCircuit.ts';
import { currentFreeBranches } from '../../src/core/math/currentFree.ts';
import { oracleDiagram } from '../oracle/netlist.ts';

// Exact values come from tests/oracle/exact_check.py (rational arithmetic) or from the closed formula shown.
const source = (value: number) => ({ type: 'voltage_source' as const, a: 1, b: 0, value });
const r = (a: number, b: number, value: number) => ({ type: 'resistor' as const, a, b, value });

describe('RHE-300: extreme resistance ratios', () => {
  it.each([[1e-3, 1e6], [1e-3, 1e9], [1e-6, 1e9]])('keeps the series current with %d and %d ohm', (small, large) => {
    const s = solveMNA(oracleDiagram([source(12), r(1, 2, small), r(2, 0, large)]));
    const exact = 12 / (small + large);
    for (const branch of s.branchResults) expect(Math.abs(Math.abs(branch.current) / exact - 1)).toBeLessThan(1e-12);
    expect(s.conservation).toMatchObject({ kclPassed: true, kvlPassed: true, powerPassed: true });
  });
  it('leaves the matrix of an ordinary circuit unchanged', () => {
    const s = solveMNA(oracleDiagram([source(12), r(1, 2, 1), r(2, 0, 1e5)]));
    expect(s.matrixTrace?.unknownLabels.filter(label => label.startsWith('I('))).toHaveLength(1);
  });
});

describe('RHE-300: currents that are zero by topology', () => {
  it('reports an open circuit as open instead of an enormous resistance', () => {
    const s = solveMNA(oracleDiagram([source(12.3), r(1, 2, 330), r(2, 3, 470)]));
    expect(s.ok).toBe(true);
    expect(s.totalCurrent).toBe(0);
    expect(s.totalResistance).toBe(Infinity);
    expect(s.branchResults.every(branch => branch.current === 0)).toBe(true);
  });
  it('solves a DC circuit with dead branches that used to be rejected', () => {
    const s = solveMNA(oracleDiagram([source(33.76), r(2, 0, 54340), r(3, 0, 11.46),
      { type: 'voltage_source', a: 4, b: 3, value: 20.35 }, r(0, 4, 3.852e6)]));
    expect(s.ok).toBe(true);
    expect(s.branchResults[4]!.current).toBeCloseTo(-20.35 / (3.852e6 + 11.46), 18);
  });
  it('solves an AC circuit with a dangling resistor across an open switch', () => {
    const report = analyzeAcCircuit(oracleDiagram([{ type: 'ac_voltage_source', a: 1, b: 0, value: 32.67 },
      r(1, 2, 23380), { type: 'switch', a: 1, b: 2, value: 0, overrides: { closed: false } }], 66.39));
    expect(report.kind).toBe('ready');
  });
  it('separates bridges, unexcited loops and live loops', () => {
    const edge = (id: string, nodeA: number, nodeB: number, kind: 'passive' | 'source' | 'short' = 'passive') => ({ id, nodeA, nodeB, kind });
    expect([...currentFreeBranches([edge('v', 1, 0, 'source'), edge('live', 1, 0), edge('bridge', 1, 2),
      edge('x', 2, 3), edge('y', 3, 4), edge('z', 4, 2)])].sort()).toEqual(['bridge', 'x', 'y', 'z']);
    // Resistor bypassed by an ideal ammeter inside a live loop.
    expect([...currentFreeBranches([edge('v', 1, 0, 'source'), edge('load', 1, 2), edge('am', 2, 0, 'short'), edge('dead', 2, 0)])]).toEqual(['dead']);
  });
});

it('RHE-300: names an incompatible source loop once', () => {
  const s = solveMNA(oracleDiagram([source(5), source(6)]));
  expect(s.diagnostics.filter(d => d.code === 'INCOMPATIBLE_VOLTAGE_SOURCES')).toHaveLength(1);
});

// Independent rational reference from the adversarial seed 5 (RHE-301).
it('retains a small loop current even with a 9.685 V common-mode and 11 orders of R', () => {
  const s = solveMNA(oracleDiagram([
    {type:'voltage_source', a:1,b:0,value:9.685}, r(2,1,362.1), r(3,1,15.88), r(4,1,75890),
    r(5,4,0.002554), r(6,0,475700000), r(6,1,0.002791), {type:'voltmeter',a:2,b:4,value:0},
    r(6,4,108.3), r(5,1,77.14)
  ]));
  expect(s.ok).toBe(true);
  expect(Math.abs(s.branchResults[4]!.current / 3.0623345192524346e-13 - 1)).toBeLessThan(1e-10);
  expect(Math.abs(s.branchResults[8]!.current / (-3.065447397181246e-13) - 1)).toBeLessThan(1e-10);
  expect(s.conservation?.kclPassed).toBe(true);
});
