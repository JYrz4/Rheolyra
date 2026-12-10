import type { ElectricalNetlist, NetlistBranch } from '../model/types.ts';
import type { MnaMatrixTrace, MnaSolution } from './mna.ts';
import { solveLinearSystem } from './linearAlgebra.ts';
import { formatLatexText } from '../units.ts';
import { formatDidacticLatexNumber } from '../presentation.ts';

export interface MeshEquation {
  meshName: string;
  branchLabels: string[];
  symbolicLatex: string;
  numericLatex: string;
  meshCurrent: number;
}

export interface MeshTrace {
  applicable: boolean;
  reason: string;
  meshCount: number;
  equations: MeshEquation[];
  meshMatrixR?: number[][];
  meshVectorV?: number[];
  meshCurrents?: number[];
  matrixTrace?: MnaMatrixTrace;
}

interface ActiveEdge {
  idx: number;
  br: NetlistBranch;
  u: number;
  v: number;
  resistance: number; // 0 for voltage_source / closed switch / ammeter
  voltageDrop: number; // V(u) - V(v) for source: +value if u===nodeA
}

/**
 * Fundamental-cycle (Loop/Mesh) Analysis using a spanning tree of the active graph.
 * Directly applicable when the active network contains resistors, voltage sources,
 * closed switches and ammeters (no independent current sources).
 * Cross-checks computed loop matrix solution against MNA.
 */
export function analyzeMesh(netlist: ElectricalNetlist, mna: MnaSolution): MeshTrace {
  if (!mna.ok) {
    return {
      applicable: false,
      reason: mna.errorSummary ?? 'El circuito no tiene solución única.',
      meshCount: 0,
      equations: [],
    };
  }

  const hasCurrentSources = netlist.branches.some(
    (b) => b.component.type === 'current_source' && Math.abs(b.component.value) > 0,
  );
  if (hasCurrentSources) {
    return {
      applicable: false,
      reason:
        'El circuito contiene fuentes de corriente independientes; en esta versión el análisis de mallas estándar se aplica directamente a circuitos con fuentes de tensión y resistencias (usa Nodos, MNA o Superposición).',
      meshCount: 0,
      equations: [],
    };
  }

  const activeBranches = netlist.branches.filter((b) => {
    if (b.component.type === 'voltmeter') return false;
    if (b.component.type === 'switch' && b.component.closed === false) return false;
    if (b.component.type === 'current_source') return false;
    return true;
  });

  // Remove degree-1 dangling branches iteratively (they carry zero loop current)
  let remaining = activeBranches.slice();
  let pruned = true;
  while (pruned) {
    pruned = false;
    const deg = new Map<number, number>();
    for (const b of remaining) {
      deg.set(b.nodeA, (deg.get(b.nodeA) ?? 0) + 1);
      deg.set(b.nodeB, (deg.get(b.nodeB) ?? 0) + 1);
    }
    const next = remaining.filter((b) => (deg.get(b.nodeA) ?? 0) > 1 && (deg.get(b.nodeB) ?? 0) > 1);
    if (next.length !== remaining.length) {
      remaining = next;
      pruned = true;
    }
  }

  if (remaining.length === 0) {
    return {
      applicable: false,
      reason: 'No hay mallas cerradas activas en el circuito.',
      meshCount: 0,
      equations: [],
    };
  }

  const edges: ActiveEdge[] = remaining.map((br, idx) => ({
    idx,
    br,
    u: br.nodeA,
    v: br.nodeB,
    resistance: br.component.type === 'resistor' ? br.component.value : 0,
    voltageDrop: br.component.type === 'voltage_source' ? br.component.value : 0,
  }));

  // Build spanning tree per connected component
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    if (!parent.has(x)) parent.set(x, x);
    let p = parent.get(x)!;
    if (p !== x) {
      p = find(p);
      parent.set(x, p);
    }
    return p;
  };

  const treeEdges: ActiveEdge[] = [];
  const chords: ActiveEdge[] = [];
  const treeAdj = new Map<number, Array<{ to: number; edge: ActiveEdge; forward: boolean }>>();

  for (const e of edges) {
    const ru = find(e.u);
    const rv = find(e.v);
    if (ru !== rv) {
      parent.set(rv, ru);
      treeEdges.push(e);
      if (!treeAdj.has(e.u)) treeAdj.set(e.u, []);
      if (!treeAdj.has(e.v)) treeAdj.set(e.v, []);
      // forward: u -> v
      treeAdj.get(e.u)!.push({ to: e.v, edge: e, forward: true });
      treeAdj.get(e.v)!.push({ to: e.u, edge: e, forward: false });
    } else {
      chords.push(e);
    }
  }

  if (chords.length === 0) {
    return {
      applicable: false,
      reason: 'No existen lazos cerrados (circuitos abiertos).',
      meshCount: 0,
      equations: [],
    };
  }

  // For each chord (u -> v), find unique path in tree from v back to u to form fundamental cycle
  // Cycle orientation: chord goes u -> v (direction +1), path goes v -> u
  type CycleEntry = { edge: ActiveEdge; dir: 1 | -1 };
  const cycles: CycleEntry[][] = [];

  for (const chord of chords) {
    if (chord.u === chord.v) {
      cycles.push([{ edge: chord, dir: 1 }]);
      continue;
    }

    const visited = new Set<number>([chord.v]);
    const prev = new Map<number, { from: number; edge: ActiveEdge; dir: 1 | -1 }>();
    const queue = [chord.v];
    let found = false;

    while (queue.length > 0 && !found) {
      const curr = queue.shift()!;
      for (const step of treeAdj.get(curr) ?? []) {
        if (!visited.has(step.to)) {
          visited.add(step.to);
          // step goes curr -> step.to. If step.forward is true, edge direction is u->v (same as curr->step.to), so dir = +1
          prev.set(step.to, { from: curr, edge: step.edge, dir: step.forward ? 1 : -1 });
          if (step.to === chord.u) {
            found = true;
            break;
          }
          queue.push(step.to);
        }
      }
    }

    const path: CycleEntry[] = [];
    let walk = chord.u;
    while (walk !== chord.v) {
      const p = prev.get(walk)!;
      path.push({ edge: p.edge, dir: p.dir });
      walk = p.from;
    }
    path.reverse();
    cycles.push([{ edge: chord, dir: 1 }, ...path]);
  }

  const M = cycles.length;
  const R = new Float64Array(M * M);
  const V = new Float64Array(M);

  // Assemble R * I_m = V
  // In cycle i, traversing edge e in direction dir (+1 means u->v = nodeA->nodeB):
  // Voltage drop across resistor in direction of loop = +dir * R_e * (sum of loop currents * their dir)
  // Voltage drop across voltage source (V_A - V_B = E): traversing A->B drops by +E (or rises by -E),
  // so sum(drops) = 0 => sum(R_ij * I_j) = - sum(dir * E_e)
  for (let i = 0; i < M; i++) {
    const edgeDirI = new Map<number, 1 | -1>();
    let rhs = 0;
    for (const item of cycles[i]!) {
      edgeDirI.set(item.edge.idx, item.dir);
      // Voltage source: V(nodeA) - V(nodeB) = E -> traversing A->B is a potential drop of +E
      // Wait: if E > 0, moving B->A (dir = -1) is a potential RISE of +E!
      rhs += -item.dir * item.edge.voltageDrop;
    }
    V[i] = rhs;

    for (let j = 0; j < M; j++) {
      let rij = 0;
      for (const itemJ of cycles[j]!) {
        const dirI = edgeDirI.get(itemJ.edge.idx);
        if (dirI !== undefined) {
          rij += dirI * itemJ.dir * itemJ.edge.resistance;
        }
      }
      R[i * M + j] = rij;
    }
  }

  const solved = solveLinearSystem(R, V, M, M <= 12);
  if (solved.status !== 'unique' || !solved.solution) {
    return {
      applicable: false,
      reason: 'El sistema de mallas resultó singular o indeterminado (verifica fuentes ideales en paralelo).',
      meshCount: M,
      equations: [],
    };
  }

  const meshCurrents = Array.from(solved.solution);
  const reconstructed = new Map<string, number>();
  for (const [index, cycle] of cycles.entries()) {
    for (const { edge, dir } of cycle) {
      const id = edge.br.component.id;
      reconstructed.set(id, (reconstructed.get(id) ?? 0) + dir * meshCurrents[index]!);
    }
  }
  const scale = mna.branchResults.reduce((max, br) => Math.max(max, Math.abs(br.current)), 0);
  if (mna.branchResults.some((br) => Math.abs(br.current - (reconstructed.get(br.componentId) ?? 0)) > 1e-8 * scale)) {
    return { applicable: false, reason: 'Las corrientes reconstruidas por mallas no coinciden con MNA.', meshCount: M, equations: [] };
  }
  const equations: MeshEquation[] = [];
  const meshMatrixR: number[][] = [];

  for (let i = 0; i < M; i++) {
    const rowR: number[] = [];
    const symTerms: string[] = [];
    const numTerms: string[] = [];

    for (let j = 0; j < M; j++) {
      const val = R[i * M + j]!;
      rowR.push(val);
      if (Math.abs(val) > 1e-12) {
        if (i === j) {
          const selfResLabels = cycles[i]!
            .filter((it) => it.edge.resistance > 0)
            .map((it) => it.edge.br.component.designator);
          const sumSym = selfResLabels.length > 0 ? `(${selfResLabels.map(formatLatexText).join(' + ')})` : '0';
          symTerms.push(`${sumSym} I_{M${i + 1}}`);
          numTerms.push(`${formatDidacticLatexNumber(val)}\\, I_{M${i + 1}}`);
        } else {
          const signStr = val >= 0 ? '+' : '-';
          const absVal = Math.abs(val);
          symTerms.push(`${signStr} R_{M${i + 1}${j + 1}} I_{M${j + 1}}`);
          numTerms.push(`${signStr} ${formatDidacticLatexNumber(absVal)}\\, I_{M${j + 1}}`);
        }
      }
    }
    meshMatrixR.push(rowR);

    const rhsSymbolic = cycles[i]!
      .filter((it) => it.edge.br.component.type === 'voltage_source')
      .map((it) => `${it.dir === -1 ? '+' : '-'}${formatLatexText(it.edge.br.component.designator)}`)
      .join(' ')
      .replace(/^\+/, '');

    equations.push({
      meshName: `Malla M${i + 1}`,
      branchLabels: cycles[i]!.map((c) => c.edge.br.component.designator),
      symbolicLatex: `${symTerms.join(' ').replace(/^\+ /, '')} = ${rhsSymbolic || '0'}`,
      numericLatex: `${numTerms.join(' ').replace(/^\+ /, '')} = ${formatDidacticLatexNumber(V[i]!)}\\text{ V}`,
      meshCurrent: meshCurrents[i]!,
    });
  }

  return {
    applicable: true,
    reason: `Análisis por ${M} malla(s) fundamental(es) mediante ley de tensiones de Kirchhoff (KVL).`,
    meshCount: M,
    equations,
    meshMatrixR,
    meshVectorV: Array.from(V),
    meshCurrents,
    matrixTrace: M <= 40 ? {
      unknownLabels: meshCurrents.map((_, index) => `I(M${index + 1})`), matrixA: meshMatrixR,
      vectorB: Array.from(V), solutionVector: meshCurrents,
      maxResidual: solved.maxResidual, conditionEstimate: solved.conditionEstimate, operations: solved.trace,
    } : undefined,
  };
}
