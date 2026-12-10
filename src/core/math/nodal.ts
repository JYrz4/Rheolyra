import type { ElectricalNetlist, NetlistBranch } from '../model/types.ts';
import { solveLinearSystem } from './linearAlgebra.ts';
import type { MnaSolution, MnaMatrixTrace } from './mna.ts';
import { formatLatexText } from '../units.ts';
import { formatDidacticLatexNumber, formatDidacticQuantity } from '../presentation.ts';

export interface NodalEquation {
  nodeName: string;
  isSupernode: boolean;
  symbolicLatex: string;
  numericLatex: string;
  solvedValueText: string;
}

export interface NodalTrace {
  applicable: boolean;
  reason: string;
  referenceNode: string;
  equations: NodalEquation[];
  matrixTrace?: MnaMatrixTrace;
  nodeVoltages: Array<{ nodeId: number; nodeName: string; voltage: number }>;
}

/**
 * Generates authentic KCL nodal equations (including supernodes for floating voltage sources)
 * corresponding directly to the solved MNA potentials.
 */
export function analyzeNodal(netlist: ElectricalNetlist, mna: MnaSolution): NodalTrace {
  if (!mna.ok) {
    return {
      applicable: false,
      reason: mna.errorSummary ?? 'No se puede aplicar análisis nodal a un circuito sin solución única.',
      referenceNode: '0 (GND)',
      equations: [],
      nodeVoltages: [],
    };
  }

  const nonGround = netlist.nodes.filter((n) => n.id !== 0);
  if (nonGround.length === 0) {
    return {
      applicable: false,
      reason: 'Solo existe el nodo de referencia.',
      referenceNode: '0 (GND)',
      equations: [],
      nodeVoltages: [{ nodeId: 0, nodeName: '0 (GND)', voltage: 0 }],
    };
  }

  // Group nodes connected by 0-ohm / voltage_source branches into supernodes
  const parent = new Map<number, number>();
  for (const n of netlist.nodes) parent.set(n.id, n.id);
  const find = (x: number): number => {
    while (parent.get(x) !== x) x = parent.get(x)!;
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  const vConstraintBranches: Array<{ br: NetlistBranch; dv: number }> = [];
  for (const br of netlist.branches) {
    if (br.component.type === 'voltage_source') {
      vConstraintBranches.push({ br, dv: br.component.value });
      union(br.nodeA, br.nodeB);
    } else if ((br.component.type === 'switch' && br.component.closed !== false) || br.component.type === 'ammeter') {
      vConstraintBranches.push({ br, dv: 0 });
      union(br.nodeA, br.nodeB);
    }
  }

  const groundRoot = find(0);
  const equations: NodalEquation[] = [];
  const dimension = nonGround.length;
  const columns = new Map(nonGround.map((node, column) => [node.id, column]));
  const matrix = new Float64Array(dimension * dimension);
  const rhs = new Float64Array(dimension);
  const displayedNodes: number[][] = [];
  const stamp = (node: number, value: number) => {
    const column = columns.get(node);
    if (column !== undefined) matrix[equations.length * dimension + column]! += value;
  };

  // 1. Constraint equations for voltage sources / closed switches
  for (const vc of vConstraintBranches) {
    if (vc.br.nodeA === vc.br.nodeB) continue;
    stamp(vc.br.nodeA, 1);
    stamp(vc.br.nodeB, -1);
    rhs[equations.length] = vc.dv;
    displayedNodes.push([vc.br.nodeA, vc.br.nodeB]);
    const nA = vc.br.nodeA === 0 ? '0' : `V_{${vc.br.nodeA}}`;
    const nB = vc.br.nodeB === 0 ? '0' : `V_{${vc.br.nodeB}}`;
    const sym =
      vc.br.component.type === 'voltage_source'
        ? `${nA} - ${nB} = ${formatLatexText(vc.br.component.designator)}`
        : `${nA} - ${nB} = 0`;
    const num = `${nA} - ${nB} = ${formatDidacticLatexNumber(vc.dv)}\\text{ V}`;
    equations.push({
      nodeName: `Restricción (${vc.br.component.designator})`,
      isSupernode: vc.br.nodeA !== 0 && vc.br.nodeB !== 0,
      symbolicLatex: sym,
      numericLatex: num,
      solvedValueText: '',
    });
  }

  // 2. KCL equations for each non-ground supernode
  const supernodeMembers = new Map<number, number[]>();
  for (const n of netlist.nodes) {
    const r = find(n.id);
    if (r === groundRoot) continue;
    const list = supernodeMembers.get(r) ?? [];
    list.push(n.id);
    supernodeMembers.set(r, list);
  }

  for (const members of supernodeMembers.values()) {
    const memberSet = new Set(members);
    const symTerms: string[] = [];
    const numTerms: string[] = [];

    for (const br of netlist.branches) {
      const aIn = memberSet.has(br.nodeA);
      const bIn = memberSet.has(br.nodeB);
      if (aIn === bIn) continue; // Internal to supernode or external to it

      if (br.component.type === 'resistor') {
        const inside = aIn ? br.nodeA : br.nodeB;
        const outside = aIn ? br.nodeB : br.nodeA;
        stamp(inside, 1 / br.component.value);
        stamp(outside, -1 / br.component.value);
        const vIn = `V_{${inside}}`;
        const vOut = outside === 0 ? '0' : `V_{${outside}}`;
        symTerms.push(`\\frac{${vIn}${outside === 0 ? '' : ` - ${vOut}`}}{${formatLatexText(br.component.designator)}}`);
        numTerms.push(
          `\\frac{${vIn}${outside === 0 ? '' : ` - ${vOut}`}}{${formatDidacticLatexNumber(br.component.value)}}`,
        );
      } else if (br.component.type === 'current_source') {
        // Branch current flows A -> B. Leaving supernode if A is in supernode (+), entering if B is in (-)
        const sign = aIn ? '+' : '-';
        rhs[equations.length]! -= (aIn ? 1 : -1) * br.component.value;
        symTerms.push(`${sign}${formatLatexText(br.component.designator)}`);
        numTerms.push(`${sign}${formatDidacticLatexNumber(br.component.value)}`);
      }
    }

    const label =
      members.length === 1
        ? `Nodo N${members[0]}`
        : `Supernodo (${members.map((m) => `N${m}`).join(', ')})`;

    if (symTerms.length > 0) {
      displayedNodes.push(members);
      equations.push({
        nodeName: label,
        isSupernode: members.length > 1,
        symbolicLatex: `${symTerms.join(' + ').replace(/\+ -/g, '- ')} = 0`,
        numericLatex: `${numTerms.join(' + ').replace(/\+ -/g, '- ')} = 0`,
        solvedValueText: '',
      });
    }
  }

  const solved = equations.length === dimension ? solveLinearSystem(matrix, rhs, dimension, dimension <= 12) : undefined;
  if (!solved?.solution || solved.status !== 'unique') {
    return { applicable: false, reason: 'Las ecuaciones nodales no dieron una solución fiable.', referenceNode: '0 (GND)', equations, nodeVoltages: [] };
  }
  const solution = solved.solution;
  const voltageOf = (node: number) => node === 0 ? 0 : solution[columns.get(node)!]!;
  const nodeVoltages = netlist.nodes.map((node) => ({ nodeId: node.id, nodeName: node.name, voltage: voltageOf(node.id) }));
  for (let row = 0; row < equations.length; row++) {
    equations[row]!.solvedValueText = displayedNodes[row]!.map((node) =>
      `V(N${node}) ≈ ${formatDidacticQuantity(voltageOf(node), 'voltage').full}`).join(', ');
  }
  const matrixTrace: MnaMatrixTrace | undefined = dimension <= 40 ? {
    unknownLabels: nonGround.map((node) => `V(N${node.id})`),
    matrixA: Array.from({ length: dimension }, (_, row) => Array.from(matrix.subarray(row * dimension, (row + 1) * dimension))),
    vectorB: Array.from(rhs), solutionVector: Array.from(solution),
    conditionEstimate: solved.conditionEstimate, maxResidual: solved.maxResidual, operations: solved.trace,
  } : undefined;

  return {
    applicable: true,
    reason: 'Análisis nodal (KCL + restricciones de fuentes de tensión) aplicable a toda red lineal.',
    referenceNode: '0 (GND)',
    equations,
    nodeVoltages,
    matrixTrace,
  };
}
