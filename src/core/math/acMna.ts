import { currentFreeBranches } from './currentFree.ts';
import { abs, complex, complexSum, mul, scale, solveAcLinear, sub } from './acLinear.ts';

export interface AcComplex { re: number; im: number }
export interface AcBranch {
  id: string;
  type: 'resistor' | 'capacitor' | 'inductor' | 'voltage_source' | 'current_source';
  nodeA: number;
  nodeB: number;
  /** Ohms, farads, henries, or RMS source magnitude in SI. */
  value: number;
  /** Source phase in degrees. */
  phaseDeg?: number;
}

export interface AcBranchResult {
  id: string;
  voltage: AcComplex;
  current: AcComplex;
  /** Passive convention: S = V times conjugate(I), in VA. */
  power: AcComplex;
}

export interface AcResult {
  voltages: Map<number, AcComplex>;
  branches: AcBranchResult[];
  totalPower: AcComplex;
  diagnostics: {
    balancedCondition: number;
    parameterSensitivity: 'ordinary' | 'high';
    parameterRoundoffIndicator: number;
    unresolvedVoltages: Set<number>;
    voltageUncertainty: Map<number, number>;
    unresolvedBranchVoltages: Set<string>;
    unresolvedBranchCurrents: Set<string>;
    powerRelativeUncertainty: Map<string, number>;
    relativeKcl: number;
    relativeVoltageResidual: number;
    relativePowerImbalance: number;
  };
}

const supported = new Set(['resistor', 'capacitor', 'inductor', 'voltage_source', 'current_source']);
const isPassive = (b: AcBranch) => b.type !== 'voltage_source' && b.type !== 'current_source';
const inRange = (v: number) => Number.isFinite(v) && Math.abs(v) >= 1e-100 && Math.abs(v) <= 1e100;
const relative = (error: number, reference: number) => reference === 0 && error === 0 ? 0 : error / reference;
const sumMagnitudes = (values: AcComplex[]) => values.reduce((sum, v) => sum + abs(v), 0);
const phasor = (branch: AcBranch) => {
  // Reduce in degrees before converting to radians. Opposite sources then
  // share one residual angle and cardinal phases have exact zero components.
  const degrees = (branch.phaseDeg ?? 0) % 360;
  const quadrant = Math.round(degrees / 90);
  const residual = (degrees - 90 * quadrant) * Math.PI / 180;
  const x = branch.value * Math.cos(residual);
  const y = branch.value * Math.sin(residual);
  switch ((quadrant + 4) % 4) {
    case 1: return complex(-y, x);
    case 2: return complex(-x, -y);
    case 3: return complex(y, -x);
    default: return complex(x, y);
  }
};

function checkTopology(branches: readonly AcBranch[], nodes: number[]) {
  const parent = new Map(nodes.map(node => [node, node]));
  const root = (node: number) => {
    while (parent.get(node) !== node) node = parent.get(node)!;
    return node;
  };
  for (const b of branches) {
    if (b.type !== 'voltage_source') continue;
    const a = root(b.nodeA), z = root(b.nodeB);
    if (a === z) throw new Error('Sistema AC sin solución única: lazo de fuentes ideales de tensión.');
    parent.set(a, z);
  }
  for (const b of branches) {
    if (isPassive(b)) parent.set(root(b.nodeA), root(b.nodeB));
  }
  if (nodes.some(node => root(node) !== root(0))) {
    throw new Error('Sistema AC sin solución única: isla flotante o corte de fuentes ideales de corriente.');
  }
}

/** In an unexcited passive leaf, KCL imposes I = 0 and hence Vleaf = Vneighbour.
 * Eliminate those equations structurally instead of recreating zero as the difference
 * of two independently rounded potentials. Keep sources and loops in the solve.
 */
function passiveLeafAliases(branches: readonly AcBranch[], nodes: Set<number>): Map<number, number> {
  const edges = new Map([...nodes].map(node => [node, new Set<AcBranch>()]));
  for (const branch of branches) {
    edges.get(branch.nodeA)!.add(branch);
    edges.get(branch.nodeB)!.add(branch);
  }
  const parents = new Map<number, number>();
  const queue = [...nodes];
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i]!;
    const incident = edges.get(node)!;
    if (node === 0 || incident.size !== 1) continue;
    const branch = incident.values().next().value!;
    if (!isPassive(branch) || branch.nodeA === branch.nodeB) continue;
    const neighbour = branch.nodeA === node ? branch.nodeB : branch.nodeA;
    parents.set(node, neighbour);
    incident.clear();
    edges.get(neighbour)!.delete(branch);
    queue.push(neighbour);
  }
  // An entirely passive tree has a well-defined all-zero solution. Keep one
  // equation to preserve the existing no-unknowns behaviour for other inputs.
  if (parents.size === nodes.size - 1) return new Map();
  for (const [node, parent] of parents) {
    let root = parent;
    while (parents.has(root)) root = parents.get(root)!;
    parents.set(node, root);
  }
  return parents;
}

function admittance(b: AcBranch, omega: number): AcComplex {
  const value = b.type === 'resistor' ? 1 / b.value :
    b.type === 'capacitor' ? omega * b.value : -1 / (omega * b.value);
  if (!inRange(value)) throw new Error('Admitancia fuera del rango numérico AC.');
  return b.type === 'resistor' ? complex(value) : complex(0, value);
}

function certifiesHomogeneousMode(
  interior: Set<number>, edges: Set<AcBranch>, omega: number,
): boolean {
  const branches = [...edges].filter(b => b.nodeA !== b.nodeB);
  // R and only one reactance sign share an open half-plane after rotation.
  // Summing conjugate(V) times KCL then proves that every drop is zero.
  if (!branches.some(b => b.type === 'capacitor') || !branches.some(b => b.type === 'inductor')) return true;

  const ids = [...interior].sort((a, b) => a - b);
  const index = new Map(ids.map((id, i) => [id, i]));
  const n = ids.length;
  // This connected component has n interior vertices plus the port. If the
  // parallel groups form a tree, leaf KCL forces zero drop on each group
  // whose net admittance is certified nonzero, regardless of scale elsewhere.
  const parallel = new Map<string, AcComplex[]>();
  const gamma = 64 * Number.EPSILON * (n + branches.length);
  const terms = Array.from({ length: n }, () => Array.from({ length: n }, () => [] as AcComplex[]));
  const rowWeight = new Array<number>(n).fill(0);
  for (const b of branches) {
    const y = admittance(b, omega);
    const a = index.get(b.nodeA), z = index.get(b.nodeB);
    const key = Math.min(a ?? n, z ?? n) + ':' + Math.max(a ?? n, z ?? n);
    const group = parallel.get(key) ?? [];
    group.push(y);
    parallel.set(key, group);
    if (a !== undefined) {
      terms[a]![a]!.push(y);
      rowWeight[a]! += abs(y);
    }
    if (z !== undefined) {
      terms[z]![z]!.push(y);
      rowWeight[z]! += abs(y);
    }
    if (a !== undefined && z !== undefined) {
      terms[a]![z]!.push(scale(y, -1));
      terms[z]![a]!.push(scale(y, -1));
      rowWeight[a]! += abs(y);
      rowWeight[z]! += abs(y);
    }
  }
  if (parallel.size === n && [...parallel.values()].every(group =>
    gamma * sumMagnitudes(group) < 1e-6 * abs(complexSum(group)))) return true;
  const normalized = terms.map((row, i) => row.map(cell => scale(complexSum(cell), 1 / rowWeight[i]!)));
  try {
    const { rows, cols, inverseColumns } = solveAcLinear(normalized, ids.map(() => complex()));
    // Verify the inverse against the grounded, row-normalized matrix. Include
    // a margin for stamp and dot-product rounding relative to the uncancelled
    // row sums. A small ||I - C A||∞ with that margin rules out a null mode.
    return ids.every((_, i) => {
      const row = inverseColumns.map((column, j) => scale(column[i]!, 1 / cols[i]! / rows[j]!));
      let defect = gamma * sumMagnitudes(row);
      for (let j = 0; j < n; j++) {
        const product = complexSum(row.map((v, k) => mul(v, normalized[k]![j]!)));
        defect += abs(sub(complex(Number(i === j)), product));
      }
      return defect < 1e-6;
    });
  } catch {
    return false;
  }
}

/** Find cut vertices in the already connected, leaf-reduced graph. */
function articulationPorts(incident: Map<number, AcBranch[]>): Set<number> {
  const ports = new Set([0]);
  const entry = new Map<number, number>();
  let time = 0;
  const visit = (node: number, incoming?: AcBranch): number => {
    const start = ++time;
    entry.set(node, start);
    let earliest = start;
    for (const edge of incident.get(node)!) {
      if (edge === incoming) continue;
      const other = edge.nodeA === node ? edge.nodeB : edge.nodeA;
      const seen = entry.get(other);
      if (seen !== undefined) {
        earliest = Math.min(earliest, seen);
      } else {
        const child = visit(other, edge);
        if (child >= start) ports.add(node);
        earliest = Math.min(earliest, child);
      }
    }
    return earliest;
  };
  visit(0);
  return ports;
}

/** Find source-free grounded components separated by a single articulation. */
function reducePassiveOnePorts(
  branches: readonly AcBranch[], nodes: Set<number>, aliases: Map<number, number>, omega: number,
): void {
  const active = [...nodes].filter(node => !aliases.has(node));
  const incident = new Map(active.map(node => [node, [] as AcBranch[]]));
  for (const branch of branches) {
    const nodeA = aliases.get(branch.nodeA) ?? branch.nodeA;
    const nodeB = aliases.get(branch.nodeB) ?? branch.nodeB;
    if (nodeA === nodeB && isPassive(branch)) continue;
    const edge = { ...branch, nodeA, nodeB };
    incident.get(nodeA)!.push(edge);
    if (nodeA !== nodeB) incident.get(nodeB)!.push(edge);
  }
  const candidates: Array<{ port: number; interior: Set<number>; edges: Set<AcBranch> }> = [];
  const ports = articulationPorts(incident);
  for (const port of active) {
    if (!ports.has(port)) continue;
    const visited = new Set([port]);
    for (const start of active) {
      if (visited.has(start)) continue;
      const interior = new Set([start]);
      const edges = new Set<AcBranch>();
      const queue = [start];
      visited.add(start);
      for (let i = 0; i < queue.length; i++) {
        const node = queue[i]!;
        for (const edge of incident.get(node)!) {
          edges.add(edge);
          const other = edge.nodeA === node ? edge.nodeB : edge.nodeA;
          if (!visited.has(other)) {
            visited.add(other);
            interior.add(other);
            queue.push(other);
          }
        }
      }
      if (!interior.has(0) && [...edges].every(isPassive) &&
          [...edges].some(edge => edge.nodeA === port || edge.nodeB === port)) {
        candidates.push({ port, interior, edges });
      }
    }
  }
  candidates.sort((a, b) => b.interior.size - a.interior.size);
  for (const candidate of candidates) {
    const { port, interior, edges } = candidate;
    if (aliases.has(port) || [...interior].some(node => aliases.has(node))) continue;
    if (!certifiesHomogeneousMode(interior, edges, omega)) {
      throw new Error('Precisión AC insuficiente: modo interno singular o próximo a resonancia en la subred conectada en N' + port + '.');
    }
    // Preserve the existing all-zero solve when this would leave only ground.
    if (aliases.size + interior.size === nodes.size - 1) continue;
    for (const node of interior) aliases.set(node, port);
  }
  for (const [node, parent] of aliases) {
    let root = parent;
    while (aliases.has(root)) root = aliases.get(root)!;
    aliases.set(node, root);
  }
}

/** Linear RMS phasors at one positive frequency. Node 0 is reference; currents point A to B. */
export function solveAcMna(branches: readonly AcBranch[], frequencyHz: number): AcResult {
  const omega = 2 * Math.PI * frequencyHz;
  if (frequencyHz <= 0 || !inRange(omega) || !branches.length || branches.length > 512) {
    throw new Error('Frecuencia o número de ramas fuera del rango admitido.');
  }
  const ids = new Set<string>();
  const nodes = new Set([0]);
  for (const b of branches) {
    if (!b.id || !supported.has(b.type) || ids.has(b.id) ||
        [b.nodeA, b.nodeB].some(node => !Number.isSafeInteger(node) || node < 0) ||
        !Number.isFinite(b.phaseDeg ?? 0) || b.value < 0 ||
        (b.value === 0 ? isPassive(b) : !inRange(b.value))) {
      throw new Error('Rama AC inválida o fuera del rango numérico.');
    }
    ids.add(b.id);
    nodes.add(b.nodeA);
    nodes.add(b.nodeB);
  }
  if (nodes.size - 1 > 128) throw new Error('El circuito supera el límite del sistema AC.');
  checkTopology(branches, [...nodes]);
  const aliases = passiveLeafAliases(branches, nodes);
  reducePassiveOnePorts(branches, nodes, aliases, omega);
  const nodeIds = [...nodes].filter(id => id !== 0 && !aliases.has(id)).sort((a, b) => a - b);
  const index = new Map(nodeIds.map((id, i) => [id, i]));

  const minima = new Map<number, number>();
  const elements = branches.map(branch => {
    const b = { ...branch, nodeA: aliases.get(branch.nodeA) ?? branch.nodeA,
      nodeB: aliases.get(branch.nodeB) ?? branch.nodeB };
    const a = index.get(b.nodeA), z = index.get(b.nodeB);
    if (!isPassive(b)) return { b, a, z, source: phasor(b) };
    const y = admittance(b, omega);
    if (a !== z) {
      for (const node of [a, z]) {
        if (node !== undefined) minima.set(node, Math.min(minima.get(node) ?? Infinity, abs(y)));
      }
    }
    return {
      b, a, z, y,
      impedance: b.type === 'resistor' ? complex(1 / y.re) : complex(0, -1 / y.im),
    };
  });

  // Preserve the small branch drop through ZI when comparable incident currents
  // would otherwise depend on subtracting nearly equal nodal voltages.
  let size = nodeIds.length;
  const stamped = elements.map(element => {
    const { a, z, y, b } = element;
    const local = Math.min(minima.get(a ?? -1) ?? Infinity, minima.get(z ?? -1) ?? Infinity);
    const explicit = b.type === 'voltage_source' ||
      (y !== undefined && a !== undefined && z !== undefined && a !== z && abs(y) > 1e4 * local);
    return { ...element, currentIndex: explicit ? size++ : undefined };
  });
  if (size > 128) throw new Error('El circuito supera el límite de 128 incógnitas AC.');
  if (size === 0) throw new Error('Circuito AC sin incógnitas: todas las ramas están en referencia.');

  const entries = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => [] as AcComplex[]));
  const injected = Array.from({ length: size }, () => [] as AcComplex[]);
  const stamp = (i: number | undefined, j: number | undefined, value: AcComplex) => {
    if (i !== undefined && j !== undefined) entries[i]![j]!.push(value);
  };
  for (const { a, z, y, impedance, source, currentIndex, b } of stamped) {
    if (currentIndex !== undefined) {
      stamp(a, currentIndex, complex(1)); stamp(z, currentIndex, complex(-1));
      stamp(currentIndex, a, complex(1)); stamp(currentIndex, z, complex(-1));
      if (impedance) stamp(currentIndex, currentIndex, scale(impedance, -1));
      if (source) injected[currentIndex]!.push(source);
    } else if (b.type === 'current_source') {
      if (a !== undefined) injected[a]!.push(scale(source!, -1));
      if (z !== undefined) injected[z]!.push(source!);
    } else if (a !== z) {
      stamp(a, a, y!); stamp(z, z, y!);
      stamp(a, z, scale(y!, -1)); stamp(z, a, scale(y!, -1));
    }
  }
  const solved = solveAcLinear(entries.map(row => row.map(complexSum)), injected.map(complexSum));
  const voltages = new Map([[0, complex()]]);
  nodeIds.forEach((id, i) => voltages.set(id, solved.solution[i]!));

  const nodeCurrents = Array.from({ length: size }, () => [] as AcComplex[]);
  const perturbation = new Array<number>(size).fill(0);
  const currentFree = currentFreeBranches(branches
    .filter(b => b.type !== 'current_source' || b.value !== 0)
    .map(b => ({ id: b.id, nodeA: b.nodeA, nodeB: b.nodeB,
      kind: isPassive(b) ? 'passive' as const : b.value === 0 ? 'short' as const : 'source' as const })));
  // After a successful solve, a passive branch known to carry zero current
  // has exactly zero drop. Propagate ground only across proven equipotentials.
  const equal = new Map<number, number[]>();
  for (const { b } of stamped) {
    if (!(isPassive(b) && currentFree.has(b.id)) && !(b.type === 'voltage_source' && b.value === 0)) continue;
    for (const [from, to] of [[b.nodeA, b.nodeB], [b.nodeB, b.nodeA]] as const) {
      const adjacent = equal.get(from) ?? [];
      adjacent.push(to);
      equal.set(from, adjacent);
    }
  }
  const grounded = new Set([0]);
  for (const node of grounded) {
    voltages.set(node, complex());
    for (const other of equal.get(node) ?? []) grounded.add(other);
  }
  const potentialScale = Math.max(...[...voltages.values()].map(abs));
  const currentRounding = new Array<number>(size).fill(0);
  let powerRounding = 0;
  let voltageResidual = 0;
  let worstVoltageBranch = '';
  const results = stamped.map(({ b, a, z, y, impedance, source, currentIndex }) => {
    const va = voltages.get(b.nodeA)!, vb = voltages.get(b.nodeB)!;
    const drop = sub(va, vb);
    const zeroCurrent = currentFree.has(b.id);
    const current = zeroCurrent ? complex() : currentIndex !== undefined ? solved.solution[currentIndex]! :
      y ? mul(drop, y) : source!;
    const voltage = zeroCurrent && impedance ? complex() : currentIndex !== undefined ? impedance ? mul(impedance, current) : source! : drop;
    const power = mul(voltage, complex(current.re, -current.im));
    if (![voltage, current, power].every(v => Number.isFinite(abs(v)))) {
      throw new Error('Magnitudes de rama AC fuera del rango numérico.');
    }
    if (a !== z) {
      if (a !== undefined) nodeCurrents[a]!.push(current);
      if (z !== undefined) nodeCurrents[z]!.push(scale(current, -1));
      if (y && !zeroCurrent && currentIndex === undefined) {
        // Rounding of (Va - Vb)·Y: below it a nodal sum is noise, not a lack of closure.
        const rounding = 8 * Number.EPSILON * abs(y) * (abs(va) + abs(vb));
        if (a !== undefined) currentRounding[a]! += rounding;
        if (z !== undefined) currentRounding[z]! += rounding;
        powerRounding += rounding * (abs(va) + abs(vb));
      }
      if (currentIndex === undefined) {
        if (a !== undefined) perturbation[a]! += abs(current);
        if (z !== undefined) perturbation[z]! += abs(current);
      }
    }
    if (currentIndex !== undefined) {
      perturbation[currentIndex] = abs(voltage);
      const roundoff = 8 * Number.EPSILON * potentialScale;
      const residual = relative(Math.max(0, abs(sub(drop, voltage)) - roundoff), abs(drop) + abs(voltage));
      if (!Number.isFinite(residual)) throw new Error('Precisión AC insuficiente: residuo de tensión no finito en rama ' + b.id + '.');
      if (residual > voltageResidual) {
        voltageResidual = residual;
        worstVoltageBranch = b.id;
      }
    }
    return { id: b.id, voltage, current, power };
  });

  const kclByNode = nodeIds.map((_, i) => relative(Math.max(0, abs(complexSum(nodeCurrents[i]!)) - currentRounding[i]!), sumMagnitudes(nodeCurrents[i]!)));
  const relativeKcl = Math.max(0, ...kclByNode);
  const powers = results.map(result => result.power);
  const totalPower = complexSum(powers);
  const relativePowerImbalance = relative(Math.max(0, abs(totalPower) - powerRounding), sumMagnitudes(powers));
  const invalid = (residual: number) => !(residual <= 1e-8);
  const failures = [
    invalid(relativeKcl) ? 'KCL en N' + nodeIds[kclByNode.indexOf(relativeKcl)] + ' (' + relativeKcl.toExponential(3) + ')' : '',
    invalid(voltageResidual) ? 'tensión en rama ' + worstVoltageBranch + ' (' + voltageResidual.toExponential(3) + ')' : '',
    invalid(relativePowerImbalance) ? 'potencia compleja (' + relativePowerImbalance.toExponential(3) + ')' : '',
  ].filter(Boolean);
  if (failures.length) throw new Error('Precisión AC insuficiente: falta de cierre relativo de ' + failures.join(', ') + '.');

  // First-order componentwise perturbation in the equation data, pushed through
  // the inverse of the balanced matrix. It uses branch contributions before
  // cancellation, so it remains informative for a one-node resonant tank.
  const weights = perturbation.map((value, j) => value / solved.rows[j]!);
  const inverseCoefficient = (column: AcComplex[], index: number | undefined) =>
    index === undefined || (index < nodeIds.length && grounded.has(nodeIds[index]!))
      ? complex() : scale(column[index]!, 1 / solved.cols[index]!);
  const relativeResponse = (a: number | undefined, b: number | undefined, value: AcComplex) => {
    let bound = 0;
    for (const [j, column] of solved.inverseColumns.entries()) {
      bound += abs(sub(inverseCoefficient(column, a), inverseCoefficient(column, b))) * weights[j]!;
    }
    return { magnitude: abs(value), uncertainty: 8 * Number.EPSILON * bound };
  };
  let parameterRoundoffIndicator = 0;
  const unresolvedVoltages = new Set<number>();
  const voltageUncertainty = new Map<number, number>([[0, 0]]);
  const unresolvedBranchVoltages = new Set<string>();
  const unresolvedBranchCurrents = new Set<string>();
  const powerRelativeUncertainty = new Map<string, number>();
  const voltageScale = new Map<number, number>();
  for (const { b } of stamped) {
    const localScale = Math.max(abs(voltages.get(b.nodeA)!), abs(voltages.get(b.nodeB)!));
    for (const node of [b.nodeA, b.nodeB]) {
      if (node !== 0) voltageScale.set(node, Math.max(voltageScale.get(node) ?? 0, localScale));
    }
  }
  const assess = (
    { magnitude, uncertainty }: { magnitude: number; uncertainty: number }, scale: number, markUnresolved: () => void,
  ) => {
    const ratio = relative(uncertainty, magnitude);
    // A differential at the local zero floor can be omitted independently.
    // The local reference excludes other branches attached only to ground.
    if (ratio > 1e-7 && magnitude <= 1e-9 * scale && uncertainty <= 1e-12 * scale) {
      markUnresolved();
      return 0;
    }
    return Number.isFinite(ratio) ? ratio : Infinity;
  };
  nodeIds.forEach((id, i) => {
    const response = relativeResponse(i, undefined, voltages.get(id)!);
    voltageUncertainty.set(id, response.uncertainty);
    const sensitivity = assess(response, voltageScale.get(id) ?? 0,
      () => unresolvedVoltages.add(id));
    parameterRoundoffIndicator = Math.max(parameterRoundoffIndicator, sensitivity);
  });
  for (const [i, branch] of stamped.entries()) {
    const { a, z, currentIndex, source, b } = branch;
    const result = results[i]!;
    const localVoltage = Math.max(voltageScale.get(b.nodeA) ?? 0, voltageScale.get(b.nodeB) ?? 0);
    const localCurrent = Math.max(sumMagnitudes(nodeCurrents[a ?? -1] ?? []), sumMagnitudes(nodeCurrents[z ?? -1] ?? []));
    if (currentFree.has(b.id)) {
      powerRelativeUncertainty.set(b.id, 0); // Exact by topology, not a small computed value.
      continue;
    }
    const dropSensitivity = currentIndex === undefined
      ? assess(relativeResponse(a, z, result.voltage), localVoltage, () => unresolvedBranchVoltages.add(b.id))
      : Number.EPSILON;
    const currentSensitivity = currentIndex === undefined ? branch.y ? dropSensitivity + Number.EPSILON : Number.EPSILON :
      assess(relativeResponse(currentIndex, undefined, result.current), localCurrent, () => unresolvedBranchCurrents.add(b.id));
    // Even an auxiliary branch current can lose relative precision if its
    // constitutive equation subtracts voltages at their representability floor.
    // Keep an unproved small drop distinct from an exact, topological zero.
    if (branch.y && a !== z && a !== undefined && z !== undefined &&
        abs(result.voltage) <= 8 * Number.EPSILON *
          (abs(voltages.get(b.nodeA)!) + abs(voltages.get(b.nodeB)!))) {
      unresolvedBranchVoltages.add(b.id);
    }
    if (branch.y && unresolvedBranchVoltages.has(b.id)) unresolvedBranchCurrents.add(b.id);
    if (!source && currentIndex !== undefined && unresolvedBranchCurrents.has(b.id)) unresolvedBranchVoltages.add(b.id);
    // Relative perturbations in voltage and current also affect the complex power.
    const powerSensitivity = dropSensitivity + currentSensitivity;
    powerRelativeUncertainty.set(b.id, powerSensitivity);
    parameterRoundoffIndicator = Math.max(parameterRoundoffIndicator, dropSensitivity, currentSensitivity, powerSensitivity);
  }
  for (const [node, reference] of aliases) {
    voltages.set(node, voltages.get(reference)!);
    voltageUncertainty.set(node, voltageUncertainty.get(reference)!);
    if (unresolvedVoltages.has(reference)) unresolvedVoltages.add(node);
  }
  return {
    voltages, branches: results, totalPower,
    diagnostics: {
      balancedCondition: solved.conditionEstimate,
      parameterSensitivity: parameterRoundoffIndicator > 1e-7 ? 'high' : 'ordinary',
      parameterRoundoffIndicator, voltageUncertainty, unresolvedVoltages, unresolvedBranchVoltages, unresolvedBranchCurrents,
      powerRelativeUncertainty, relativeKcl, relativeVoltageResidual: voltageResidual, relativePowerImbalance,
    },
  };
}
