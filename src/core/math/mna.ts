import { solveSmallExactDc } from './exactDc.ts';
import { currentFreeBranches, type CurrentFreeEdge } from './currentFree.ts';
import { solveLinearSystem, type LinearOperationTrace } from './linearAlgebra.ts';
import type {
  CircuitComponent,
  CircuitDiagnostic,
  CircuitDiagram,
  ElectricalNetlist,
  NetlistBranch,
} from '../model/types.ts';
import { buildNetlist } from '../model/netlist.ts';

export type MagnitudeOrigin = 'Dato conocido' | 'Calculado' | 'No aplicable' | 'Indeterminado' | 'Inválido';
export type BranchQuantity = 'resistance' | 'voltage' | 'current' | 'power';

export function knownBranchMagnitudes(comp: CircuitComponent): Partial<Record<BranchQuantity, number>> {
  const open = comp.type === 'voltmeter' || (comp.type === 'switch' && comp.closed === false);
  const short = comp.type === 'ammeter' || (comp.type === 'switch' && comp.closed !== false);
  if (open) return { resistance: Infinity, current: 0 };
  if (short) return { resistance: 0, voltage: 0 };
  if (comp.type === 'resistor') return { resistance: comp.value };
  if (comp.type === 'voltage_source') return { voltage: comp.value };
  if (comp.type === 'current_source') return { current: comp.value };
  return {};
}

export interface BranchResult {
  componentId: string;
  designator: string;
  type: CircuitComponent['type'];
  nodeA: number;
  nodeB: number;
  resistance: number | null; // Ω for resistors; 0 for closed switch/ammeter; null for sources/open/voltmeter
  voltage: number;           // V_A - V_B (V)
  current: number;           // I flowing from nodeA -> nodeB inside the component (A)
  power: number;             // P = V * I (W). Passive convention: >0 absorbed, <0 delivered
  energyRole: 'absorbe' | 'entrega' | 'neutro';
  status: 'conocido' | 'calculado';
  origins: Record<BranchQuantity, MagnitudeOrigin>;
}

export interface ConservationCheck {
  kclPassed: boolean;
  kclMaxError: number;
  kvlPassed: boolean;
  kvlMaxError: number;
  powerPassed: boolean;
  powerDelivered: number;
  powerAbsorbed: number;
  powerError: number;
  relTolerance: number;
}

export interface MnaMatrixTrace {
  unknownLabels: string[];
  matrixA: number[][];
  vectorB: number[];
  solutionVector: number[];
  conditionEstimate: number;
  maxResidual: number;
  operations?: LinearOperationTrace;
}

export interface MnaSolution {
  ok: boolean;
  netlist: ElectricalNetlist;
  nodeVoltages: Map<number, number>;
  branchResults: BranchResult[];
  totalResistance: number | null;
  totalCurrent: number | null;
  totalPowerDelivered: number;
  totalPowerAbsorbed: number;
  conservation: ConservationCheck | null;
  diagnostics: CircuitDiagnostic[];
  matrixTrace?: MnaMatrixTrace;
  invalidBranchMagnitudes?: { componentId: string; quantities: BranchQuantity[] };
  errorSummary?: string;
}

/** Above this resistance ratio a resistor current becomes an unknown; ordinary circuits keep their matrix. */
const EXPLICIT_CURRENT_RATIO = 1e6;
const REL_TOL = 1e-7;

// Neumaier summation keeps small injections between opposing large currents.
function currentSum(terms: number[]): number {
  let sum = 0, correction = 0;
  for (const term of terms) {
    const next = sum + term;
    correction += Math.abs(sum) >= Math.abs(term) ? (sum - next) + term : (term - next) + sum;
    sum = next;
  }
  return sum + correction;
}

/**
 * Checks whether passive/active values are valid before assembling MNA.
 */
function validateComponentValues(netlist: ElectricalNetlist): CircuitDiagnostic[] {
  const errs: CircuitDiagnostic[] = [];
  for (const br of netlist.branches) {
    const c = br.component;
    if (!Number.isFinite(c.value)) {
      errs.push({
        code: 'INVALID_VALUE',
        severity: 'error',
        message: `${c.designator} tiene un valor no numérico o infinito.`,
        componentIds: [c.id],
      });
      continue;
    }
    if (c.type === 'resistor') {
      if (c.value <= 0) {
        errs.push({
          code: 'INVALID_VALUE',
          severity: 'error',
          message: `La resistencia ${c.designator} debe ser estrictamente positiva (> 0 Ω); valor actual: ${c.value} Ω.`,
          componentIds: [c.id],
        });
      }
    }
  }
  return errs;
}

/**
 * Checks ideal voltage source / closed switch / ammeter loops (KVL violations or singular redundant parallel V-sources),
 * and current-source cut-sets (KCL violations).
 */
function detectTopologicalConflicts(netlist: ElectricalNetlist): CircuitDiagnostic[] {
  const diags: CircuitDiagnostic[] = [];

  // 1. Check 0-ohm / voltage-source branches for loops or self-shorts
  // A branch is a "voltage constraint" if it's a voltage_source, closed switch, or ammeter
  interface VBranch {
    br: NetlistBranch;
    voltage: number; // V_A - V_B fixed by branch
  }
  const vBranches: VBranch[] = [];
  for (const br of netlist.branches) {
    if (br.component.type === 'voltage_source') {
      vBranches.push({ br, voltage: br.component.value });
    } else if (br.component.type === 'switch' && br.component.closed !== false) {
      vBranches.push({ br, voltage: 0 });
    } else if (br.component.type === 'ammeter') {
      vBranches.push({ br, voltage: 0 });
    }
  }

  // BFS/DFS per connected component of vBranches to assign potential differences and detect cycles
  const adj = new Map<number, Array<{ to: number; dv: number; br: NetlistBranch }>>();
  for (const vb of vBranches) {
    const { nodeA, nodeB } = vb.br;
    if (nodeA === nodeB) {
      if (vb.voltage !== 0) {
        diags.push({
          code: 'SHORT_CIRCUIT',
          severity: 'error',
          message: `Cortocircuito ideal en la fuente ${vb.br.component.designator} (${vb.voltage} V conectados al mismo nodo).`,
          componentIds: [vb.br.component.id],
        });
      }
      continue;
    }
    if (!adj.has(nodeA)) adj.set(nodeA, []);
    if (!adj.has(nodeB)) adj.set(nodeB, []);
    // V_nodeA - V_nodeB = voltage => V_nodeB = V_nodeA - voltage
    adj.get(nodeA)!.push({ to: nodeB, dv: -vb.voltage, br: vb.br });
    adj.get(nodeB)!.push({ to: nodeA, dv: vb.voltage, br: vb.br });
  }

  const reported = new Set<string>();
  const potential = new Map<number, number>();
  const parentEdge = new Map<number, string>();
  for (const startNode of adj.keys()) {
    if (potential.has(startNode)) continue;
    potential.set(startNode, 0);
    const queue = [startNode];
    while (queue.length > 0) {
      const u = queue.shift()!;
      const pu = potential.get(u)!;
      for (const edge of adj.get(u) ?? []) {
        const expectedPv = pu + edge.dv;
        if (!potential.has(edge.to)) {
          potential.set(edge.to, expectedPv);
          parentEdge.set(edge.to, edge.br.component.id);
          queue.push(edge.to);
        } else {
          // Cycle detected! Ignore traversing back along same edge
          if (parentEdge.get(u) === edge.br.component.id || reported.has(edge.br.component.id)) continue;
          reported.add(edge.br.component.id); // The closing branch is reached again from its other end.
          const existingPv = potential.get(edge.to)!;
          const mismatch = Math.abs(existingPv - expectedPv);
          if (mismatch > 16 * Number.EPSILON * Math.max(Math.abs(pu), Math.abs(existingPv), Math.abs(edge.dv))) {
            diags.push({
              code: 'INCOMPATIBLE_VOLTAGE_SOURCES',
              severity: 'error',
              message: `Lazo de fuentes de tensión o cortocircuito incompatible (diferencia de ${mismatch.toPrecision(4)} V en el lazo que incluye ${edge.br.component.designator}). Viola la Ley de Tensiones de Kirchhoff.`,
              componentIds: [edge.br.component.id],
            });
          } else {
            // Consistent loop of ideal voltage sources (or shorted 0V loop): current split is indeterminate!
            diags.push({
              code: 'INDETERMINATE_PARALLEL_VSOURCES',
              severity: 'error',
              message: `Lazo redundante de ramas ideales de tensión constante (incluye ${edge.br.component.designator}): la corriente circulante entre fuentes ideales en paralelo es matemáticamente indeterminada.`,
              componentIds: [edge.br.component.id],
            });
          }
        }
      }
    }
  }

  // 2. Check current sources in open circuit or incompatible current cut-sets
  // Build graph WITHOUT current sources, open switches, or voltmeters
  const passiveAdj = new Map<number, number[]>();
  for (const n of netlist.nodes) {
    passiveAdj.set(n.id, []);
  }
  for (const br of netlist.branches) {
    const t = br.component.type;
    if (t === 'current_source' || t === 'voltmeter') continue;
    if (t === 'switch' && br.component.closed === false) continue;
    passiveAdj.get(br.nodeA)?.push(br.nodeB);
    passiveAdj.get(br.nodeB)?.push(br.nodeA);
  }

  // Group nodes into islands connected by resistors / voltage sources / closed switches / ammeters
  const passiveIsland = new Map<number, number>();
  let pIsl = 0;
  for (const n of netlist.nodes) {
    if (passiveIsland.has(n.id)) continue;
    const stack = [n.id];
    passiveIsland.set(n.id, pIsl);
    while (stack.length > 0) {
      const u = stack.pop()!;
      for (const v of passiveAdj.get(u) ?? []) {
        if (!passiveIsland.has(v)) {
          passiveIsland.set(v, pIsl);
          stack.push(v);
        }
      }
    }
    pIsl++;
  }

  // Sum net current entering each passive island from current sources!
  // By KCL across any cut-set separating an island, net current entering must be 0!
  const islandNetCurrent = new Map<number, number>();
  const islandCurrentScale = new Map<number, number>();
  const islandSources = new Map<number, string[]>();
  for (const br of netlist.branches) {
    if (br.component.type !== 'current_source') continue;
    const islA = passiveIsland.get(br.nodeA)!;
    const islB = passiveIsland.get(br.nodeB)!;
    if (islA === islB) continue; // Returns within same island
    for (const island of [islA, islB]) {
      islandCurrentScale.set(island, Math.max(islandCurrentScale.get(island) ?? 0, Math.abs(br.component.value)));
    }
    islandNetCurrent.set(islA, (islandNetCurrent.get(islA) ?? 0) - br.component.value);
    islandNetCurrent.set(islB, (islandNetCurrent.get(islB) ?? 0) + br.component.value);
    islandSources.set(islA, [...(islandSources.get(islA) ?? []), br.component.id]);
    islandSources.set(islB, [...(islandSources.get(islB) ?? []), br.component.id]);
  }

  for (const [isl, netI] of islandNetCurrent.entries()) {
    if (Math.abs(netI) > (islandCurrentScale.get(isl) ?? 0) * 16 * Number.EPSILON * (islandSources.get(isl)?.length ?? 1)) {
      const compIds = islandSources.get(isl) ?? [];
      diags.push({
        code: compIds.length > 1 ? 'INCOMPATIBLE_CURRENT_SOURCES' : 'OPEN_CURRENT_SOURCE',
        severity: 'error',
        message:
          compIds.length > 1
            ? `Fuentes de corriente incompatibles en serie o corte cerrado (desbalance KCL de ${netI.toPrecision(4)} A).`
            : `Fuente de corriente en circuito abierto o aislada sin camino de retorno (desbalance KCL de ${netI.toPrecision(4)} A).`,
        componentIds: compIds,
      });
    }
  }

  return diags;
}

/**
 * Solves any DC linear resistive circuit using Modified Nodal Analysis (MNA).
 * Branch Sign Convention (uniform across ALL components):
 * - Voltage across branch: V = V(nodeA) - V(nodeB)
 * - Current through branch: I = current flowing internally from nodeA -> nodeB
 * - Power (passive convention): P = V * I.
 *   If P > 0 -> element ABSORBS energy (resistors always >= 0).
 *   If P < 0 -> element DELIVERS energy (active sources supplying power).
 * - Voltage source enforces: V(nodeA) - V(nodeB) = component.value
 * - Current source enforces: I(nodeA -> nodeB) = component.value (arrow points nodeA -> nodeB)
 */
export function solveMNA(circuit: CircuitDiagram | ElectricalNetlist, options: { trace?: boolean } = {}): MnaSolution {
  const netlist = 'nodes' in circuit ? circuit : buildNetlist(circuit);
  const diagnostics: CircuitDiagnostic[] = [...netlist.diagnostics];

  const acInput = ('acFrequencyHz' in circuit && circuit.acFrequencyHz !== undefined) ||
    netlist.branches.some(({ component }) => component.type === 'capacitor' || component.type === 'inductor' ||
      component.type === 'ac_voltage_source' || component.type === 'ac_current_source');
  if (acInput || netlist.nodes.length === 0 || netlist.branches.length === 0) {
    return {
      ok: false,
      netlist,
      nodeVoltages: new Map([[0, 0]]),
      branchResults: [],
      totalResistance: null,
      totalCurrent: null,
      totalPowerDelivered: 0,
      totalPowerAbsorbed: 0,
      conservation: null,
      diagnostics,
      errorSummary: acInput ? 'Selecciona el dominio AC para resolver este circuito.' : 'No hay suficientes componentes conectados para resolver el circuito.',
    };
  }

  const valErrors = validateComponentValues(netlist);
  diagnostics.push(...valErrors);
  if (valErrors.length > 0) {
    return {
      ok: false,
      netlist,
      nodeVoltages: new Map([[0, 0]]),
      branchResults: [],
      totalResistance: null,
      totalCurrent: null,
      totalPowerDelivered: 0,
      totalPowerAbsorbed: 0,
      conservation: null,
      diagnostics,
      errorSummary: valErrors.map((e) => e.message).join(' '),
    };
  }

  // Check resistor dynamic range (conductance ratio G_max / G_min) for IEEE-754 float64 precision loss
  let minR = Infinity;
  let maxR = 0;
  for (const br of netlist.branches) {
    if (br.component.type === 'resistor') {
      if (br.component.value < minR) minR = br.component.value;
      if (br.component.value > maxR) maxR = br.component.value;
    }
  }
  if (maxR > 0 && minR < Infinity) {
    const rRatio = maxR / minR;
    if (rRatio > 1e9) {
      diagnostics.push({
        code: 'ILL_CONDITIONED',
        severity: 'warning',
        message: `Relación elevada de resistencias (${rRatio.toExponential(2)}). El rango y el residuo se comprueban en el sistema equilibrado.`,
      });
    }
  }

  // Check if there are multiple floating islands with active components
  if (netlist.islandCount > 1) {
    // Check if secondary islands have no ground reference
    const connectedToZero = new Set<number>([0]);
    const adjAll = new Map<number, number[]>();
    for (const n of netlist.nodes) adjAll.set(n.id, []);
    for (const br of netlist.branches) {
      if (br.component.type === 'switch' && br.component.closed === false) continue;
      if (br.component.type === 'voltmeter') continue;
      adjAll.get(br.nodeA)?.push(br.nodeB);
      adjAll.get(br.nodeB)?.push(br.nodeA);
    }
    const st = [0];
    while (st.length > 0) {
      const u = st.pop()!;
      for (const v of adjAll.get(u) ?? []) {
        if (!connectedToZero.has(v)) {
          connectedToZero.add(v);
          st.push(v);
        }
      }
    }
    const floatingNodes = netlist.nodes.filter((n) => !connectedToZero.has(n.id)).map((n) => n.id);
    if (floatingNodes.length > 0) {
      diagnostics.push({
        code: 'FLOATING_NODE',
        severity: 'error',
        message: `Hay nodos o subcircuitos flotantes sin referencia a tierra (${floatingNodes.map((id) => `N${id}`).join(', ')}). Conecta los componentes o añade referencia de tierra común.`,
        nodeIds: floatingNodes,
      });
      return {
        ok: false,
        netlist,
        nodeVoltages: new Map([[0, 0]]),
        branchResults: [],
        totalResistance: null,
        totalCurrent: null,
        totalPowerDelivered: 0,
        totalPowerAbsorbed: 0,
        conservation: null,
        diagnostics,
        errorSummary: 'Existen nodos flotantes aislados de la referencia.',
      };
    }
  }

  const topoErrors = detectTopologicalConflicts(netlist);
  diagnostics.push(...topoErrors);
  const fatalTopo = topoErrors.filter((d) => d.severity === 'error');
  if (fatalTopo.length > 0) {
    return {
      ok: false,
      netlist,
      nodeVoltages: new Map([[0, 0]]),
      branchResults: [],
      totalResistance: null,
      totalCurrent: null,
      totalPowerDelivered: 0,
      totalPowerAbsorbed: 0,
      conservation: null,
      diagnostics,
      errorSummary: fatalTopo.map((e) => e.message).join(' '),
    };
  }

  // Non-ground nodes indexed 0 .. N-1
  const nonGroundNodes = netlist.nodes.filter((n) => n.id !== 0);
  const nodeIndex = new Map<number, number>();
  nonGroundNodes.forEach((n, idx) => nodeIndex.set(n.id, idx));
  const N = nonGroundNodes.length;

  // Branches that introduce an auxiliary branch-current unknown in MNA:
  // voltage_source, closed switch, ammeter
  // and any resistor so small next to the largest one that its drop is lost between two rounded potentials.
  const auxBranches: Array<{ br: NetlistBranch; fixedVoltage: number; seriesResistance?: number }> = [];
  for (const br of netlist.branches) {
    if (br.component.type === 'voltage_source') {
      auxBranches.push({ br, fixedVoltage: br.component.value });
    } else if (br.component.type === 'switch' && br.component.closed !== false) {
      auxBranches.push({ br, fixedVoltage: 0 });
    } else if (br.component.type === 'ammeter') {
      auxBranches.push({ br, fixedVoltage: 0 });
    } else if (br.component.type === 'resistor' && br.nodeA !== br.nodeB && br.nodeA !== 0 && br.nodeB !== 0 &&
      maxR / br.component.value > EXPLICIT_CURRENT_RATIO) {
      auxBranches.push({ br, fixedVoltage: 0, seriesResistance: br.component.value });
    }
  }
  const explicitResistors = new Set(auxBranches.filter((ab) => ab.seriesResistance !== undefined).map((ab) => ab.br.component.id));

  const M = auxBranches.length;
  const dim = N + M;

  const unknownLabels: string[] = [
    ...nonGroundNodes.map((n) => `V(${n.name})`),
    ...auxBranches.map((ab) => `I(${ab.br.component.designator})`),
  ];

  const A = new Float64Array(dim * dim);
  const b = new Float64Array(dim);

  // Stamp resistors (conductance G = 1 / R)
  for (const br of netlist.branches) {
    if (br.component.type !== 'resistor' || explicitResistors.has(br.component.id)) continue;
    const g = 1 / br.component.value;
    const ia = nodeIndex.get(br.nodeA);
    const ib = nodeIndex.get(br.nodeB);
    if (ia !== undefined) A[ia * dim + ia] = A[ia * dim + ia]! + g;
    if (ib !== undefined) A[ib * dim + ib] = A[ib * dim + ib]! + g;
    if (ia !== undefined && ib !== undefined) {
      A[ia * dim + ib] = A[ia * dim + ib]! - g;
      A[ib * dim + ia] = A[ib * dim + ia]! - g;
    }
  }

  // Stamp independent current sources: I flows nodeA -> nodeB internally,
  // so it LEAVES nodeA (+I on LHS of KCL => -I on RHS) and ENTERS nodeB (-I on LHS => +I on RHS)
  const injections = Array.from({ length: N }, (): number[] => []);
  for (const br of netlist.branches) {
    if (br.component.type !== 'current_source') continue;
    const val = br.component.value;
    const ia = nodeIndex.get(br.nodeA);
    const ib = nodeIndex.get(br.nodeB);
    if (ia !== undefined) injections[ia]!.push(-val);
    if (ib !== undefined) injections[ib]!.push(val);
  }
  injections.forEach((terms, i) => { b[i] = currentSum(terms); });

  // Stamp voltage-enforcing branches (voltage sources, closed switches, ammeters)
  // Unknown i_k flows nodeA -> nodeB internally:
  // KCL at nodeA: +i_k; KCL at nodeB: -i_k
  // Constraint row: V(nodeA) - V(nodeB) - R·i_k = fixedVoltage (R = 0 for ideal branches)
  auxBranches.forEach((ab, k) => {
    const rowCol = N + k;
    const ia = nodeIndex.get(ab.br.nodeA);
    const ib = nodeIndex.get(ab.br.nodeB);
    if (ia !== undefined) {
      A[ia * dim + rowCol] = A[ia * dim + rowCol]! + 1;
      A[rowCol * dim + ia] = A[rowCol * dim + ia]! + 1;
    }
    if (ib !== undefined) {
      A[ib * dim + rowCol] = A[ib * dim + rowCol]! - 1;
      A[rowCol * dim + ib] = A[rowCol * dim + ib]! - 1;
    }
    if (ab.seriesResistance !== undefined) A[rowCol * dim + rowCol] = -ab.seriesResistance;
    b[rowCol] = ab.fixedVoltage;
  });

  const linear = solveLinearSystem(A, b, dim, options.trace !== false && dim <= 12);

  if (linear.warning) {
    diagnostics.push({
      code: 'ILL_CONDITIONED',
      severity: 'warning',
      message: linear.warning,
    });
  }

  if (linear.status !== 'unique' || !linear.solution) {
    const code =
      linear.status === 'inconsistent'
        ? 'INCOMPATIBLE_VOLTAGE_SOURCES'
        : linear.status === 'ill_conditioned'
          ? 'ILL_CONDITIONED'
          : linear.status === 'out_of_range' ? 'OUT_OF_RANGE' : 'SINGULAR_SYSTEM';
    const msg =
      linear.status === 'inconsistent'
        ? 'Sistema matemáticamente incompatible: no existe solución única (posible contradicción de fuentes).'
        : linear.status === 'ill_conditioned'
          ? linear.warning ?? 'Sistema numéricamente mal condicionado; no es fiable presentar resultados.'
          : linear.status === 'out_of_range'
            ? 'La escala o magnitud del sistema está fuera del rango numérico representable.'
            : 'Sistema singular o indeterminado: faltan restricciones o existen lazos/nodos redundantes.';
    diagnostics.push({ code, severity: 'error', message: msg });
    return {
      ok: false,
      netlist,
      nodeVoltages: new Map([[0, 0]]),
      branchResults: [],
      totalResistance: null,
      totalCurrent: null,
      totalPowerDelivered: 0,
      totalPowerAbsorbed: 0,
      conservation: null,
      diagnostics,
      errorSummary: msg,
    };
  }

  const invalidMagnitude = (message: string, invalidBranchMagnitudes?: MnaSolution['invalidBranchMagnitudes']): MnaSolution => ({
    ok: false, netlist, nodeVoltages: new Map([[0, 0]]), branchResults: [],
    totalResistance: null, totalCurrent: null, totalPowerDelivered: 0, totalPowerAbsorbed: 0,
    conservation: null, diagnostics: [...diagnostics, { code: 'OUT_OF_RANGE', severity: 'error', message }],
    errorSummary: message, invalidBranchMagnitudes,
  });
  // Extreme dynamic range can leave very small local currents inaccurate even
  // with a good global backward error. For bounded small DC circuits derive
  // differences and currents independently from exact physical equations.
  const exact = maxR / minR > 1e8 ? solveSmallExactDc(netlist) : undefined;
  const sol = exact ? Float64Array.from([
    ...nonGroundNodes.map(n => exact.voltages.get(n.id)!),
    ...auxBranches.map(ab => exact.branches.get(ab.br.component.id)!.current),
  ]) : linear.solution;
  const nodeVoltages = exact?.voltages ?? new Map<number, number>([[0, 0]]);
  if (!exact) nonGroundNodes.forEach((n, idx) => { nodeVoltages.set(n.id, sol[idx]!); });
  if (exact) diagnostics.push({ code: 'ILL_CONDITIONED', severity: 'info',
    message: 'Red DC pequeña de escala extrema: diferencias y corrientes contrastadas con aritmética racional sobre las ecuaciones físicas; resultados finales redondeados a float64.' });

  // Build branch results
  const auxIndexByCompId = new Map<string, number>();
  auxBranches.forEach((ab, k) => auxIndexByCompId.set(ab.br.component.id, k));

  const currentFree = currentFreeBranches(netlist.branches.flatMap(({ component: c, nodeA, nodeB }): CurrentFreeEdge[] => {
    if (c.type === 'voltmeter' || (c.type === 'switch' && c.closed === false)) return [];
    if (c.type === 'current_source' && c.value === 0) return [];
    const kind = c.type === 'resistor' ? 'passive' : c.value !== 0 && (c.type === 'voltage_source' || c.type === 'current_source') ? 'source' : 'short';
    return [{ id: c.id, nodeA, nodeB, kind }];
  }));

  const branchResults: BranchResult[] = [];
  let totalPowerDelivered = 0;
  let totalPowerAbsorbed = 0;

  for (const br of netlist.branches) {
    const comp = br.component;
    const va = nodeVoltages.get(br.nodeA) ?? 0;
    const vb = nodeVoltages.get(br.nodeB) ?? 0;
    const zeroCurrent = currentFree.has(comp.id);
    let v = va - vb;

    let i = 0;
    let res: number | null = null;
    let status: 'conocido' | 'calculado' = 'calculado';

    if (comp.type === 'resistor') {
      res = comp.value;
      if (zeroCurrent) {
        v = 0;
      } else if (explicitResistors.has(comp.id)) {
        i = sol[N + auxIndexByCompId.get(comp.id)!]!;
        v = i * comp.value;
      } else {
        i = v / comp.value;
      }
    } else if (comp.type === 'voltage_source') {
      const k = auxIndexByCompId.get(comp.id)!;
      i = zeroCurrent ? 0 : sol[N + k]!;
      status = 'conocido';
    } else if (comp.type === 'current_source') {
      i = comp.value;
      status = 'conocido';
    } else if (comp.type === 'switch') {
      if (comp.closed === false) {
        i = 0;
        res = Infinity;
      } else {
        const k = auxIndexByCompId.get(comp.id)!;
        i = zeroCurrent ? 0 : sol[N + k]!;
        res = 0;
      }
    } else if (comp.type === 'ammeter') {
      const k = auxIndexByCompId.get(comp.id)!;
      i = zeroCurrent ? 0 : sol[N + k]!;
      res = 0;
    } else if (comp.type === 'voltmeter') {
      i = 0;
      res = Infinity;
    }

    const exactBranch = exact?.branches.get(comp.id);
    if (exactBranch) { v = exactBranch.voltage; i = exactBranch.current; }
    const p = v * i;
    if (![v, i, p].every(Number.isFinite)) {
      const computed = { voltage: v, current: i, power: p };
      const quantities = (['voltage', 'current', 'power'] as const).filter((kind) => !Number.isFinite(computed[kind]));
      return invalidMagnitude(`La tensión, intensidad o potencia de ${comp.designator} está fuera del rango numérico.`, {
        componentId: comp.id, quantities,
      });
    }
    let energyRole: BranchResult['energyRole'] = 'neutro';
    if (p > 0) {
      energyRole = 'absorbe';
      totalPowerAbsorbed += p;
    } else if (p < 0) {
      energyRole = 'entrega';
      totalPowerDelivered += -p;
    }

    const known = knownBranchMagnitudes(comp);
    branchResults.push({
      componentId: comp.id,
      designator: comp.designator,
      type: comp.type,
      nodeA: br.nodeA,
      nodeB: br.nodeB,
      resistance: res,
      voltage: v,
      current: i,
      power: p,
      energyRole,
      status,
      origins: {
        resistance: res === null || !Number.isFinite(res) ? 'No aplicable' : 'Dato conocido',
        voltage: known.voltage === undefined ? 'Calculado' : 'Dato conocido',
        current: known.current === undefined ? 'Calculado' : 'Dato conocido',
        power: 'Calculado',
      },
    });
  }

  // Conservation checks
  // 1. KCL at every node
  // Tolerances follow the scale of the circuit, never a fixed ampere or volt: a 1 A floor would accept
  // any error in a nanoampere circuit. The only allowance is the rounding of (Va - Vb) / R.
  const potentialScale = Math.max(...[...nodeVoltages.values()].map(Math.abs));
  let currentRounding = 0;
  for (const r of branchResults) {
    if (r.type === 'resistor' && !explicitResistors.has(r.componentId) && !currentFree.has(r.componentId)) {
      currentRounding += 8 * Number.EPSILON *
        (Math.abs(nodeVoltages.get(r.nodeA) ?? 0) + Math.abs(nodeVoltages.get(r.nodeB) ?? 0)) / r.resistance!;
    }
  }
  let kclMaxError = 0;
  const nodeCurrents = new Map(netlist.nodes.map(node => [node.id, [] as number[]]));
  for (const r of branchResults) {
    // Current leaves nodeA (+r.current) and enters nodeB (-r.current)
    nodeCurrents.get(r.nodeA)!.push(r.current);
    nodeCurrents.get(r.nodeB)!.push(-r.current);
  }
  let maxBranchCurrent = 0;
  for (const r of branchResults) {
    if (Math.abs(r.current) > maxBranchCurrent) maxBranchCurrent = Math.abs(r.current);
  }
  for (const terms of nodeCurrents.values()) {
    const sum = currentSum(terms);
    if (!Number.isFinite(sum)) return invalidMagnitude('El balance de corriente está fuera del rango numérico.');
    if (Math.abs(sum) > kclMaxError) kclMaxError = Math.abs(sum);
  }
  const kclPassed = kclMaxError <= REL_TOL * maxBranchCurrent + currentRounding;

  // 2. KVL branch voltage consistency against node potentials
  let kvlMaxError = 0;
  for (const r of branchResults) {
    const va = nodeVoltages.get(r.nodeA) ?? 0;
    const vb = nodeVoltages.get(r.nodeB) ?? 0;
    const err = Math.abs(r.voltage - (va - vb));
    if (err > kvlMaxError) kvlMaxError = err;
    if (r.type === 'voltage_source') {
      const comp = netlist.branches.find((br) => br.component.id === r.componentId)!.component;
      const srcErr = Math.abs(r.voltage - comp.value);
      if (srcErr > kvlMaxError) kvlMaxError = srcErr;
    }
  }
  const kvlPassed = kvlMaxError <= REL_TOL * potentialScale;

  // 3. Power conservation: sum(P_delivered) == sum(P_absorbed)
  if (![totalPowerDelivered, totalPowerAbsorbed, kvlMaxError].every(Number.isFinite)) {
    return invalidMagnitude('El balance de tensión o potencia está fuera del rango numérico.');
  }
  const powerError = Math.abs(totalPowerDelivered - totalPowerAbsorbed);
  const powerScale = Math.max(totalPowerDelivered, totalPowerAbsorbed);
  const powerPassed = powerError <= REL_TOL * powerScale + 2 * potentialScale * currentRounding;

  // Total equivalent resistance & current (well-defined when there is a single active source)
  const activeVSources = branchResults.filter((r) => r.type === 'voltage_source' && Math.abs(r.voltage) > 0);
  const activeISources = branchResults.filter((r) => r.type === 'current_source' && Math.abs(r.current) > 0);
  let totalResistance: number | null = null;
  let totalCurrent: number | null = null;

  if (activeVSources.length === 1 && activeISources.length === 0) {
    const vs = activeVSources[0]!;
    const iOut = -vs.current; // Current delivered out of positive terminal
    totalCurrent = Math.abs(iOut);
    if (iOut !== 0) {
      totalResistance = Math.abs(vs.voltage / iOut);
    } else {
      totalResistance = Infinity;
    }
  } else if (activeISources.length === 1 && activeVSources.length === 0) {
    const isrc = activeISources[0]!;
    totalCurrent = Math.abs(isrc.current);
    if (isrc.current !== 0) {
      totalResistance = Math.abs(isrc.voltage / isrc.current);
    }
  }

  if (totalResistance !== null && !Number.isFinite(totalResistance) && totalCurrent !== 0) {
    return invalidMagnitude('La resistencia equivalente calculada está fuera del rango numérico.');
  }

  // Convert A into 2D array for step-by-step display (cap matrix trace storage for huge > 40 dim circuits)
  let matrixTrace: MnaMatrixTrace | undefined;
  if (dim <= 40) {
    const mat2d: number[][] = [];
    for (let i = 0; i < dim; i++) {
      const rowArr: number[] = [];
      for (let j = 0; j < dim; j++) {
        rowArr.push(A[i * dim + j]!);
      }
      mat2d.push(rowArr);
    }
    matrixTrace = {
      unknownLabels,
      matrixA: mat2d,
      vectorB: Array.from(b),
      solutionVector: Array.from(sol),
      conditionEstimate: linear.conditionEstimate,
      maxResidual: linear.maxResidual,
      operations: exact ? undefined : linear.trace,
    };
  }

  return {
    ok: true,
    netlist,
    nodeVoltages,
    branchResults,
    totalResistance,
    totalCurrent,
    totalPowerDelivered,
    totalPowerAbsorbed,
    conservation: {
      kclPassed,
      kclMaxError,
      kvlPassed,
      kvlMaxError,
      powerPassed,
      powerDelivered: totalPowerDelivered,
      powerAbsorbed: totalPowerAbsorbed,
      powerError,
      relTolerance: REL_TOL,
    },
    diagnostics,
    matrixTrace,
  };
}
