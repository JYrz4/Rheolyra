// Independent audit of electrical results and editor geometry:
// independent overlapping-parts oracle, exhaustive subsets, dense meshes and acceptance floors.
import { describe, expect, it } from 'vitest';
import { createComponent, createEmptyDiagram, createJunction, createWire } from '../../src/core/model/factory.ts';
import type { CircuitDiagram } from '../../src/core/model/types.ts';
import { solveMNA } from '../../src/core/math/index.ts';
import { planRotation, rerouteTransformedTerminals, transformIsSafe } from '../../src/editor/transforms.ts';
import { buildCuratedExamples } from '../../src/tools/academicContent.ts';

// ---------- deterministic PRNG ----------
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

// ---------- ladder generator with known abstract topology ----------
interface Ladder { d: CircuitDiagram; topo: Array<{ id: string; a: number; b: number; r: number }>; v: number; nTop: number }
function ladder(n: number, rand: () => number, extreme = false): Ladder {
  const d = createEmptyDiagram('ladder');
  const v = 1 + Math.round(rand() * 99);
  const rv = () => 10 ** ((extreme ? -3 : 0) + rand() * (extreme ? 12 : 6));
  const V = createComponent('voltage_source', 100, 200, [], { id: 'V1', designator: 'V1', value: v, rotation: 90 });
  const G = createComponent('ground', 100, 320, [], { id: 'G', designator: 'GND1' });
  d.components.push(V, G);
  const topo: Ladder['topo'] = [];
  const xs = Array.from({ length: n }, (_, i) => 200 + i * 160);
  // node ids: top i -> i+1, bottom -> 0
  d.wires.push(createWire([{ x: 100, y: 160 }, { x: 100, y: 100 }, { x: xs[0]!, y: 100 }], { componentId: 'V1', terminalId: 'a' }));
  d.wires.push(createWire([{ x: 100, y: 240 }, { x: 100, y: 300 }], { componentId: 'V1', terminalId: 'b' }, { componentId: 'G', terminalId: 'gnd' }));
  d.wires.push(createWire([{ x: 100, y: 300 }, { x: xs[0]!, y: 300 }], { componentId: 'G', terminalId: 'gnd' }));
  for (let i = 0; i < n; i++) {
    const x = xs[i]!;
    const r = rv();
    const id = `RP${i}`;
    d.components.push(createComponent('resistor', x, 200, [], { id, designator: `R${2 * i + 1}`, value: r, rotation: 90 }));
    topo.push({ id, a: i + 1, b: 0, r });
    d.wires.push(createWire([{ x, y: 100 }, { x, y: 160 }], undefined, { componentId: id, terminalId: 'a' }));
    d.wires.push(createWire([{ x, y: 240 }, { x, y: 300 }], { componentId: id, terminalId: 'b' }));
    d.junctions.push(createJunction(x, 100), createJunction(x, 300));
    if (i < n - 1) {
      const sid = `RS${i}`, rs = rv();
      d.components.push(createComponent('resistor', x + 80, 100, [], { id: sid, designator: `R${2 * i + 2}`, value: rs }));
      topo.push({ id: sid, a: i + 1, b: i + 2, r: rs });
      // node point (x,100) -> RS.a at x+40 ; RS.b at x+120 -> next node x+160
      d.wires.push(createWire([{ x, y: 100 }, { x: x + 40, y: 100 }], undefined, { componentId: sid, terminalId: 'a' }));
      d.wires.push(createWire([{ x: x + 120, y: 100 }, { x: x + 160, y: 100 }], { componentId: sid, terminalId: 'b' }));
      d.wires.push(createWire([{ x, y: 300 }, { x: x + 160, y: 300 }]));
    }
  }
  return { d, topo, v, nTop: n };
}

// Independent dense Gaussian elimination with partial pivoting (not the product's solver).
function solveDense(A: number[][], b: number[]): number[] {
  const n = b.length, M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    [M[c], M[p]] = [M[p]!, M[c]!];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / M[c]![c]!;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return M.map((row, i) => row[n]! / row[i]!);
}

/** Node 1 is fixed at V (source + to node1, - to ground). Solve the others by nodal analysis. */
function referenceCurrents(l: Ladder): Map<string, number> {
  const N = l.nTop; // unknown nodes 2..N (node 1 known)
  const idx = (node: number) => node - 2;
  const size = N - 1;
  const volts = new Map<number, number>([[0, 0], [1, l.v]]);
  if (size > 0) {
    const A = Array.from({ length: size }, () => Array(size).fill(0));
    const b = Array(size).fill(0);
    for (const e of l.topo) {
      const g = 1 / e.r;
      for (const [p, q] of [[e.a, e.b], [e.b, e.a]] as const) {
        if (p < 2) continue;
        A[idx(p)]![idx(p)] += g;
        if (q >= 2) A[idx(p)]![idx(q)] -= g; else b[idx(p)] += g * volts.get(q)!;
      }
    }
    solveDense(A, b).forEach((x, i) => volts.set(i + 2, x));
  }
  return new Map(l.topo.map((e) => [e.id, Math.abs((volts.get(e.a)! - volts.get(e.b)!) / e.r)]));
}

const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-300);

describe('AUDIT math: MNA vs independent nodal solver on random ladders', () => {
  for (const extreme of [false, true]) {
    it(`random ladders (${extreme ? 'extreme 1 mΩ..1 GΩ' : '1 Ω..1 MΩ'})`, () => {
      const rand = rng(extreme ? 99 : 7);
      let worst = 0;
      const failures: string[] = [];
      for (let t = 0; t < 200; t++) {
        const l = ladder(1 + Math.floor(rand() * 8), rand, extreme);
        const s = solveMNA(l.d);
        if (!s.ok) { failures.push(`case ${t} not ok: ${s.errorSummary}`); continue; }
        const ref = referenceCurrents(l);
        for (const br of s.branchResults) {
          const expected = ref.get(br.componentId);
          if (expected === undefined) continue;
          const err = rel(Math.abs(br.current), expected);
          worst = Math.max(worst, err);
          if (err > 1e-6) failures.push(`case ${t} ${br.designator}: ${br.current} vs ${expected}`);
        }
        if (!s.conservation?.kclPassed || !s.conservation?.powerPassed) failures.push(`case ${t} conservation flagged`);
      }
      console.log(`[audit] worst relative branch-current error (${extreme ? 'extreme' : 'normal'}): ${worst.toExponential(2)}; failures ${failures.length}`);
      expect(failures.slice(0, 10)).toEqual([]);
    });
  }
});

import { issues, newIssues } from './oracle.ts';

function currents(d: CircuitDiagram) {
  const s = solveMNA(d);
  return new Map(s.branchResults.map((b) => [b.componentId, Math.abs(b.current)]));
}

// Preserve the deterministic case counts while giving slow hosts time to finish.
const sweepTimeout = 180_000;

describe('AUDIT editor: rotation/move fuzzing with an extended oracle', () => {
  it('generated ladders start clean', () => {
    const rand = rng(1);
    for (let n = 1; n <= 6; n++) expect([...issues(ladder(n, rand).d)]).toEqual([]);
  });

  it('single-part rotations on ladders: accepted plans never add misleading geometry nor change results', { timeout: sweepTimeout }, () => {
    const rand = rng(3);
    let accepted = 0, refused = 0;
    const bad: string[] = [];
    for (let n = 2; n <= 5; n++) {
      const l = ladder(n, rand);
      const ref = currents(l.d);
      for (const part of l.d.components) {
        for (const dir of [1, -1] as const) {
          let d = l.d;
          for (let k = 0; k < 4; k++) {
            const plan = planRotation(d, new Set([part.id]), dir);
            if (!plan) { refused++; break; }
            accepted++;
            const ni = newIssues(l.d, plan.diagram);
            if (ni.length) bad.push(`n=${n} ${part.designator} dir=${dir} turn ${k}: ${ni.join('; ')}`);
            const cur = currents(plan.diagram);
            for (const [id, v] of ref) if (rel(cur.get(id) ?? NaN, v) > 1e-9) bad.push(`n=${n} ${part.designator}: current changed`);
            d = plan.diagram;
          }
        }
      }
    }
    console.log(`[audit] ladder rotations accepted ${accepted}, refused ${refused}, bad ${bad.length}`);
    console.log(bad.slice(0, 15).join('\n'));
    expect(bad).toEqual([]);
  });

  it('random group rotations on ladders and curated examples', { timeout: sweepTimeout }, () => {
    const rand = rng(11);
    const bad: string[] = [];
    let accepted = 0, refused = 0;
    const bases = [...buildCuratedExamples(), ...[2, 3, 4].map((n) => ladder(n, rand).d)];
    for (const base of bases) {
      const ref = currents(base);
      for (let t = 0; t < 25; t++) {
        const sel = new Set(base.components.filter(() => rand() < 0.4).map((c) => c.id));
        if (sel.size < 2) continue;
        const plan = planRotation(base, sel, rand() < 0.5 ? 1 : -1);
        if (!plan) { refused++; continue; }
        accepted++;
        const ni = newIssues(base, plan.diagram);
        if (ni.length) bad.push(`${base.name} group ${sel.size}: ${ni.join('; ')}`);
        const cur = currents(plan.diagram);
        for (const [id, v] of ref) if (rel(cur.get(id) ?? NaN, v) > 1e-9) bad.push(`${base.name}: current changed`);
      }
    }
    console.log(`[audit] group rotations accepted ${accepted}, refused ${refused}, bad ${bad.length}`);
    console.log(bad.slice(0, 15).join('\n'));
    expect(bad).toEqual([]);
  });

  it('random moves (the arrow-key/drag path: reroute + transformIsSafe) never add misleading geometry', { timeout: sweepTimeout }, () => {
    const rand = rng(5);
    const bad: string[] = [];
    let accepted = 0, refused = 0;
    const bases = [...buildCuratedExamples(), ...[2, 3, 4, 5].map((n) => ladder(n, rand).d)];
    for (const base of bases) {
      const ref = currents(base);
      for (let t = 0; t < 120; t++) {
        const part = base.components[Math.floor(rand() * base.components.length)]!;
        const dx = (Math.floor(rand() * 11) - 5) * 20, dy = (Math.floor(rand() * 11) - 5) * 20;
        if (!dx && !dy) continue;
        const cand = structuredClone(base);
        const c = cand.components.find((x) => x.id === part.id)!;
        c.x += dx; c.y += dy;
        rerouteTransformedTerminals(base, cand);
        if (!transformIsSafe(base, cand)) { refused++; continue; }
        accepted++;
        const ni = newIssues(base, cand);
        if (ni.length) bad.push(`${base.name} move ${part.designator} (${dx},${dy}): ${ni.join('; ')}`);
        const cur = currents(cand);
        for (const [id, v] of ref) if (rel(cur.get(id) ?? NaN, v) > 1e-9) bad.push(`${base.name} move ${part.designator}: current changed`);
      }
    }
    console.log(`[audit] moves accepted ${accepted}, refused ${refused}, bad ${bad.length}`);
    console.log(bad.slice(0, 20).join('\n'));
    expect(bad).toEqual([]);
  });
});

describe('AUDIT editor performance', () => {
  it('worst-case rotation latency on large circuits', () => {
    const rand = rng(17);
    for (const n of [25, 75, 150]) {
      const l = ladder(n, rand);
      // A rung in the middle of a dense ladder: the turn in place hits the rails.
      const mid = l.d.components.find((c) => c.id === `RP${Math.floor(n / 2)}`)!;
      let t0 = performance.now();
      const plan = planRotation(l.d, new Set([mid.id]), 1);
      const single = performance.now() - t0;
      // A series resistor that cannot turn without touching rails.
      const series = l.d.components.find((c) => c.id === `RS${Math.floor(n / 2)}`)!;
      t0 = performance.now();
      const plan2 = planRotation(l.d, new Set([series.id]), 1);
      const series_ms = performance.now() - t0;
      // One drag frame moving a rung 2 cells right.
      const cand = structuredClone(l.d);
      cand.components.find((c) => c.id === mid.id)!.x += 40;
      t0 = performance.now();
      rerouteTransformedTerminals(l.d, cand);
      transformIsSafe(l.d, cand);
      const frame = performance.now() - t0;
      console.log(`[audit] ladder n=${n} (${l.d.components.length} parts, ${l.d.wires.length} wires): rotate rung ${single.toFixed(0)} ms (${plan ? 'ok' : 'refused'}), rotate series ${series_ms.toFixed(0)} ms (${plan2 ? 'ok' : 'refused'}), drag frame ${frame.toFixed(0)} ms`);
    }
  });
});

// ---------- Dense and exhaustive cases ----------

/** Dense mesh: rows × cols nodes 160 px apart, a resistor on every edge, source and ground on the left. */
function mesh(rows: number, cols: number, rand: () => number): CircuitDiagram {
  const d = createEmptyDiagram(`malla ${rows}x${cols}`);
  const x0 = 200, y0 = 100, node = (r: number, c: number) => ({ x: x0 + c * 160, y: y0 + r * 160 });
  let n = 0;
  const resistor = (x: number, y: number, rotation: 0 | 90) => {
    const id = `M${n++}`;
    d.components.push(createComponent('resistor', x, y, [], { id, designator: `R${n}`, value: 10 ** (1 + rand() * 4), rotation }));
    return id;
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = node(r, c);
      if (c < cols - 1) {
        const id = resistor(p.x + 80, p.y, 0);
        d.wires.push(createWire([p, { x: p.x + 40, y: p.y }], undefined, { componentId: id, terminalId: 'a' }));
        d.wires.push(createWire([{ x: p.x + 120, y: p.y }, { x: p.x + 160, y: p.y }], { componentId: id, terminalId: 'b' }));
      }
      if (r < rows - 1) {
        const id = resistor(p.x, p.y + 80, 90);
        d.wires.push(createWire([p, { x: p.x, y: p.y + 40 }], undefined, { componentId: id, terminalId: 'a' }));
        d.wires.push(createWire([{ x: p.x, y: p.y + 120 }, { x: p.x, y: p.y + 160 }], { componentId: id, terminalId: 'b' }));
      }
      d.junctions.push(createJunction(p.x, p.y));
    }
  }
  const top = node(0, 0), bottom = node(rows - 1, 0);
  d.components.push(createComponent('voltage_source', x0 - 120, y0 + 80, [], { id: 'V1', designator: 'V1', value: 12, rotation: 90 }));
  d.components.push(createComponent('ground', bottom.x, bottom.y + 20, [], { id: 'G', designator: 'GND1' }));
  d.wires.push(createWire([{ x: x0 - 120, y: y0 + 40 }, { x: x0 - 120, y: top.y }, top], { componentId: 'V1', terminalId: 'a' }));
  d.wires.push(createWire([{ x: x0 - 120, y: y0 + 120 }, { x: x0 - 120, y: bottom.y }, bottom], { componentId: 'V1', terminalId: 'b' }));
  return d;
}

function checkPlan(base: CircuitDiagram, after: CircuitDiagram, ref: Map<string, number>, label: string, bad: string[]) {
  const ni = newIssues(base, after);
  if (ni.length) bad.push(`${label}: ${ni.join('; ')}`);
  const cur = currents(after);
  for (const [id, v] of ref) if (rel(cur.get(id) ?? NaN, v) > 1e-9) bad.push(`${label}: current of ${id} changed`);
}

describe('Editor audit: exhaustive and dense transformations', () => {
  it('H1: every subset of every curated example, both directions, is clean or refused', { timeout: sweepTimeout }, () => {
    const bad: string[] = [];
    let accepted = 0, refused = 0;
    for (const ex of buildCuratedExamples()) {
      const ref = currents(ex);
      for (let mask = 1; mask < 1 << ex.components.length; mask++) {
        const sel = new Set(ex.components.filter((_, i) => mask & (1 << i)).map((c) => c.id));
        for (const dir of [1, -1] as const) {
          const plan = planRotation(ex, sel, dir);
          if (!plan) { refused++; continue; }
          accepted++;
          checkPlan(ex, plan.diagram, ref, `${ex.name.slice(0, 10)} [${ex.components.filter((c) => sel.has(c.id)).map((c) => c.designator)}] ${dir}`, bad);
        }
      }
    }
    console.log(`[audit] curated subsets accepted ${accepted}, refused ${refused}, bad ${bad.length}`);
    expect(bad.slice(0, 10)).toEqual([]);
    // Refusing is allowed only when no safe layout exists; most turns of these small circuits have one.
    expect(accepted / (accepted + refused)).toBeGreaterThan(0.75);
  });

  it('H1: the audited case (Example 3, V1+R2+GND1, Shift+R) is clean or refused', () => {
    const ex = buildCuratedExamples().find((e) => e.id === 'curated-ex-multisource')!;
    const sel = new Set(ex.components.filter((c) => ['V1', 'R2', 'GND1'].includes(c.designator)).map((c) => c.id));
    const plan = planRotation(ex, sel, -1);
    if (plan) expect(newIssues(ex, plan.diagram)).toEqual([]);
  });

  it('dense meshes: random moves, single and group rotations stay clean with a useful acceptance rate', { timeout: sweepTimeout }, () => {
    const rand = rng(2024);
    const bad: string[] = [];
    const stats: Record<"move" | "single" | "group", [number, number]> = { move: [0, 0], single: [0, 0], group: [0, 0] };
    for (const [rows, cols] of [[2, 3], [3, 3], [3, 4]] as const) {
      const base = mesh(rows, cols, rand);
      expect([...issues(base)], 'generated mesh is clean').toEqual([]);
      const ref = currents(base);
      for (let t = 0; t < 60; t++) {
        const part = base.components[Math.floor(rand() * base.components.length)]!;
        const kind = t % 3 === 0 ? 'move' : t % 3 === 1 ? 'single' : 'group';
        let after: CircuitDiagram | null = null;
        if (kind === 'move') {
          const cand = structuredClone(base);
          const c = cand.components.find((x) => x.id === part.id)!;
          c.x += (Math.floor(rand() * 7) - 3) * 20; c.y += (Math.floor(rand() * 7) - 3) * 20;
          rerouteTransformedTerminals(base, cand);
          after = transformIsSafe(base, cand) ? cand : null;
        } else {
          const sel = kind === 'single' ? new Set([part.id]) : new Set(base.components.filter(() => rand() < 0.3).map((c) => c.id));
          if (!sel.size) continue;
          after = planRotation(base, sel, rand() < 0.5 ? 1 : -1)?.diagram ?? null;
        }
        stats[kind][after ? 0 : 1]++;
        if (after) checkPlan(base, after, ref, `${base.name} ${kind} ${part.designator}`, bad);
      }
    }
    console.log(`[audit] dense mesh accepted/refused ${JSON.stringify(stats)}, bad ${bad.length}`);
    expect(bad.slice(0, 10)).toEqual([]);
    // A mesh rung can always turn if it may shift a few cells; never refuse everything.
    expect(stats.single[0]).toBeGreaterThan(stats.single[1]);
  });

  it('H5: refused rotations and drag frames stay interactive on large circuits', () => {
    const rand = rng(17);
    const l = ladder(150, rand);
    const series = l.d.components.find((c) => c.id === 'RS75')!;
    let t0 = performance.now();
    planRotation(l.d, new Set([series.id]), 1);
    const rotate = performance.now() - t0;
    const cand = structuredClone(l.d);
    cand.components.find((c) => c.id === 'RP75')!.x += 40;
    t0 = performance.now();
    rerouteTransformedTerminals(l.d, cand);
    transformIsSafe(l.d, cand);
    const frame = performance.now() - t0;
    console.log(`[audit] 301 parts: rotation ${rotate.toFixed(0)} ms, drag frame ${frame.toFixed(0)} ms`);
    // Generous regression budgets (measured ~25–40 ms on the development machine).
    expect(rotate).toBeLessThan(1500);
    expect(frame).toBeLessThan(500);
  });
});
