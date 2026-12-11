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
  const phase = ((branch.phaseDeg ?? 0) % 360) * Math.PI / 180;
  return complex(branch.value * Math.cos(phase), branch.value * Math.sin(phase));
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
  const nodeIds = [...nodes].filter(id => id !== 0 && !aliases.has(id)).sort((a, b) => a - b);
  const index = new Map(nodeIds.map((id, i) => [id, i]));

  const minima = new Map<number, number>();
  const elements = branches.map(branch => {
    const b = { ...branch, nodeA: aliases.get(branch.nodeA) ?? branch.nodeA,
      nodeB: aliases.get(branch.nodeB) ?? branch.nodeB };
    const a = index.get(b.nodeA), z = index.get(b.nodeB);
    if (!isPassive(b)) return { b, a, z, source: phasor(b) };
    const value = b.type === 'resistor' ? 1 / b.value :
      b.type === 'capacitor' ? omega * b.value : -1 / (omega * b.value);
    if (!inRange(value)) throw new Error('Admitancia fuera del rango numérico AC.');
    if (a !== z) {
      for (const node of [a, z]) {
        if (node !== undefined) minima.set(node, Math.min(minima.get(node) ?? Infinity, Math.abs(value)));
      }
    }
    return {
      b, a, z, y: b.type === 'resistor' ? complex(value) : complex(0, value),
      impedance: b.type === 'resistor' ? complex(1 / value) : complex(0, -1 / value),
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
  let voltageResidual = 0;
  const results = stamped.map(({ b, a, z, y, impedance, source, currentIndex }) => {
    const va = voltages.get(b.nodeA)!, vb = voltages.get(b.nodeB)!;
    const drop = sub(va, vb);
    const current = currentIndex !== undefined ? solved.solution[currentIndex]! :
      y ? mul(drop, y) : source!;
    const voltage = currentIndex !== undefined ? impedance ? mul(impedance, current) : source! : drop;
    const power = mul(voltage, complex(current.re, -current.im));
    if (![voltage, current, power].every(v => Number.isFinite(abs(v)))) {
      throw new Error('Magnitudes de rama AC fuera del rango numérico.');
    }
    if (a !== z) {
      if (a !== undefined) nodeCurrents[a]!.push(current);
      if (z !== undefined) nodeCurrents[z]!.push(scale(current, -1));
      if (currentIndex === undefined) {
        if (a !== undefined) perturbation[a]! += abs(current);
        if (z !== undefined) perturbation[z]! += abs(current);
      }
    }
    if (currentIndex !== undefined) {
      perturbation[currentIndex] = abs(voltage);
      const roundoff = 8 * Number.EPSILON * (abs(va) + abs(vb));
      voltageResidual = Math.max(voltageResidual,
        relative(Math.max(0, abs(sub(drop, voltage)) - roundoff), abs(drop) + abs(voltage)));
    }
    return { id: b.id, voltage, current, power };
  });

  const relativeKcl = Math.max(...nodeCurrents.map(currents => relative(abs(complexSum(currents)), sumMagnitudes(currents))));
  const powers = results.map(result => result.power);
  const totalPower = complexSum(powers);
  const relativePowerImbalance = relative(abs(totalPower), sumMagnitudes(powers));
  if (![relativeKcl, voltageResidual, relativePowerImbalance].every(residual => residual <= 1e-8)) {
    throw new Error('Precisión AC insuficiente: falta de cierre relativo de corriente, tensión o potencia.');
  }

  // First-order componentwise perturbation in the equation data, pushed through
  // the inverse of the balanced matrix. It uses branch contributions before
  // cancellation, so it remains informative for a one-node resonant tank.
  const weights = perturbation.map((value, j) => value / solved.rows[j]!);
  const inverseCoefficient = (column: AcComplex[], index: number | undefined) =>
    index === undefined ? complex() : scale(column[index]!, 1 / solved.cols[index]!);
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
    const dropSensitivity = currentIndex === undefined
      ? assess(relativeResponse(a, z, result.voltage), localVoltage, () => unresolvedBranchVoltages.add(b.id))
      : Number.EPSILON;
    const currentSensitivity = currentIndex === undefined ? branch.y ? dropSensitivity + Number.EPSILON : Number.EPSILON :
      assess(relativeResponse(currentIndex, undefined, result.current), localCurrent, () => unresolvedBranchCurrents.add(b.id));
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
