import { solveLinearSystem } from './linearAlgebra.ts';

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

const add = (a: AcComplex, b: AcComplex): AcComplex => ({ re: a.re + b.re, im: a.im + b.im });
const subtract = (a: AcComplex, b: AcComplex): AcComplex => ({ re: a.re - b.re, im: a.im - b.im });
const multiply = (a: AcComplex, b: AcComplex): AcComplex => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re });

/**
 * Solves a connected linear network at one positive frequency.
 * Node 0 is the reference. Source and branch currents point from A to B.
 * Bounds the real-valued equivalent system to 256 unknowns.
 */
export function solveAcMna(branches: readonly AcBranch[], frequencyHz: number) {
  if (!Number.isFinite(frequencyHz) || frequencyHz <= 0 || !branches.length || branches.length > 512) {
    throw new Error('Frecuencia o número de ramas fuera del rango admitido.');
  }
  const supported = new Set(['resistor', 'capacitor', 'inductor', 'voltage_source', 'current_source']);
  const ids = new Set<string>();
  const nodes = new Set<number>([0]);
  for (const branch of branches) {
    if (!branch.id || !supported.has(branch.type) || ids.has(branch.id) || !Number.isSafeInteger(branch.nodeA) || branch.nodeA < 0 ||
        !Number.isSafeInteger(branch.nodeB) || branch.nodeB < 0 || !Number.isFinite(branch.value) ||
        !Number.isFinite(branch.phaseDeg ?? 0) ||
        ((branch.type === 'voltage_source' || branch.type === 'current_source') && branch.value < 0) ||
        (['resistor', 'capacitor', 'inductor'].includes(branch.type) && branch.value <= 0)) {
      throw new Error('Rama AC inválida.');
    }
    ids.add(branch.id);
    nodes.add(branch.nodeA);
    nodes.add(branch.nodeB);
  }
  const nodeIds = [...nodes].filter((id) => id !== 0).sort((a, b) => a - b);
  const indexes = new Map(nodeIds.map((id, i) => [id, i]));
  const sources = branches.filter((branch) => branch.type === 'voltage_source');
  const n = nodeIds.length + sources.length;
  const size = n * 2;
  if (size > 256 || size === 0) throw new Error('El circuito supera el límite del sistema AC.');
  const matrix = new Float64Array(size * size);
  const rhs = new Float64Array(size);
  const stamp = (row: number | undefined, col: number | undefined, value: AcComplex) => {
    if (row === undefined || col === undefined) return;
    matrix[row * size + col]! += value.re;
    matrix[row * size + col + n]! -= value.im;
    matrix[(row + n) * size + col]! += value.im;
    matrix[(row + n) * size + col + n]! += value.re;
  };
  const inject = (row: number | undefined, value: AcComplex) => {
    if (row === undefined) return;
    rhs[row]! += value.re;
    rhs[row + n]! += value.im;
  };
  const omega = 2 * Math.PI * frequencyHz;
  const admittance = (branch: AcBranch): AcComplex => {
    const value = branch.type === 'resistor' ? 1 / branch.value :
      branch.type === 'capacitor' ? omega * branch.value : -1 / (omega * branch.value);
    if (!Number.isFinite(value) || value === 0) throw new Error('Admitancia fuera del rango numérico.');
    return branch.type === 'resistor' ? { re: value, im: 0 } : { re: 0, im: value };
  };
  const phasor = (branch: AcBranch): AcComplex => {
    const phase = ((branch.phaseDeg ?? 0) % 360) * Math.PI / 180;
    return { re: branch.value * Math.cos(phase), im: branch.value * Math.sin(phase) };
  };
  for (const branch of branches) {
    const a = indexes.get(branch.nodeA), b = indexes.get(branch.nodeB);
    if (branch.type === 'voltage_source') {
      const row = nodeIds.length + sources.indexOf(branch);
      stamp(a, row, { re: 1, im: 0 });
      stamp(b, row, { re: -1, im: 0 });
      stamp(row, a, { re: 1, im: 0 });
      stamp(row, b, { re: -1, im: 0 });
      inject(row, phasor(branch));
    } else if (branch.type === 'current_source') {
      const current = phasor(branch);
      inject(a, { re: -current.re, im: -current.im });
      inject(b, current);
    } else {
      const y = admittance(branch);
      const negative = { re: -y.re, im: -y.im };
      stamp(a, a, y); stamp(b, b, y); stamp(a, b, negative); stamp(b, a, negative);
    }
  }
  if (!Number.isFinite(omega) || omega === 0 || ![...matrix, ...rhs].every(Number.isFinite)) throw new Error('Valores AC fuera del rango numérico.');
  const solved = solveLinearSystem(matrix, rhs, size);
  if (!solved.solution || solved.status !== 'unique') throw new Error('Sistema AC sin solución única fiable: ' + solved.status);
  const solution = solved.solution;
  const voltages = new Map<number, AcComplex>([[0, { re: 0, im: 0 }]]);
  nodeIds.forEach((id, i) => voltages.set(id, { re: solution[i]!, im: solution[i + n]! }));
  const results: AcBranchResult[] = branches.map((branch) => {
    const voltage = subtract(voltages.get(branch.nodeA)!, voltages.get(branch.nodeB)!);
    let current: AcComplex;
    if (branch.type === 'voltage_source') {
      const index = nodeIds.length + sources.indexOf(branch);
      current = { re: solution[index]!, im: solution[index + n]! };
    } else if (branch.type === 'current_source') {
      current = phasor(branch);
    } else current = multiply(voltage, admittance(branch));
    const power = multiply(voltage, { re: current.re, im: -current.im });
    if (![voltage.re, voltage.im, current.re, current.im, power.re, power.im].every(Number.isFinite)) {
      throw new Error('Magnitudes de rama AC fuera del rango numérico.');
    }
    return { id: branch.id, voltage, current, power };
  });
  const totalPower = results.reduce((sum, branch) => add(sum, branch.power), { re: 0, im: 0 });
  if (![totalPower.re, totalPower.im].every(Number.isFinite)) throw new Error('Potencia AC fuera del rango numérico.');
  return { voltages, branches: results, totalPower, maxResidual: solved.maxResidual, conditionEstimate: solved.conditionEstimate };
}
