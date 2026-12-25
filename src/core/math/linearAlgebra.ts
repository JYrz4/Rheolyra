/** Dense elimination of a row- and column-equilibrated system. */
export type LinearSolveStatus = 'unique' | 'inconsistent' | 'singular' | 'ill_conditioned' | 'out_of_range';

export interface LinearOperationTrace {
  rowDivisors: number[];
  columnDivisors: number[];
  operations: Array<{ kind: 'swap' | 'eliminate'; row: number; source: number; factor?: number }>;
  upper: number[][];
  backSubstitution: Array<{ index: number; rhs: number; substitutedSum: number; divisor: number; scaledValue: number }>;
}

export interface LinearSolveResult {
  status: LinearSolveStatus;
  solution: Float64Array | null;
  maxResidual: number;
  conditionEstimate: number;
  rankA: number;
  rankAugmented: number;
  dimension: number;
  warning?: string;
  trace?: LinearOperationTrace;
}

export function solveLinearSystem(
  matrixA: Float64Array, vectorB: Float64Array, n: number, traceOperations = false,
): LinearSolveResult {
  const fail = (status: LinearSolveStatus, rankA = 0, rankAugmented = rankA, warning?: string): LinearSolveResult => ({
    status, solution: null, maxResidual: Infinity, conditionEstimate: Infinity, rankA, rankAugmented, dimension: n, warning,
  });
  if (n === 0) {
    return { status: 'unique', solution: new Float64Array(), maxResidual: 0,
      conditionEstimate: 1, rankA: 0, rankAugmented: 0, dimension: 0 };
  }

  const width = n + 1;
  const aug = new Float64Array(n * width);
  const rows = new Float64Array(n);
  const cols = new Float64Array(n);
  const rhsScale = new Float64Array(n);
  for (let row = 0; row < n; row++) {
    let largest = 0;
    for (let col = 0; col < n; col++) largest = Math.max(largest, Math.abs(matrixA[row * n + col]!));
    const divisor = largest || 1;
    const b = vectorB[row]! / divisor;
    if (!Number.isFinite(largest) || !Number.isFinite(b)) return fail('out_of_range');
    rows[row] = divisor;
    rhsScale[row] = Math.abs(b);
    aug[row * width + n] = b;
    for (let col = 0; col < n; col++) {
      const value = matrixA[row * n + col]! / divisor;
      aug[row * width + col] = value;
      cols[col] = Math.max(cols[col]!, Math.abs(value));
    }
  }
  for (let col = 0; col < n; col++) cols[col] ||= 1;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) aug[row * width + col]! /= cols[col]!;
  }

  const trace: LinearOperationTrace | undefined = traceOperations ? {
    rowDivisors: Array.from(rows), columnDivisors: Array.from(cols), operations: [], upper: [], backSubstitution: [],
  } : undefined;
  const equilibrated = Float64Array.from({ length: n * n }, (_, k) => aug[Math.floor(k / n) * width + k % n]!);
  // Row permutation and multipliers, kept to refine the solution with the same factorization.
  const order = Array.from({ length: n }, (_, row) => row);
  const lower = new Float64Array(n * n);
  const tolerance = 8 * Math.max(1, n) * Number.EPSILON;
  let rank = 0;
  let tinyPivot = false;
  let minPivot = Infinity;
  let maxPivot = 0;
  for (let col = 0; col < n; col++) {
    let pivotRow = rank;
    let pivotMagnitude = 0;
    for (let row = rank; row < n; row++) {
      const magnitude = Math.abs(aug[row * width + col]!);
      if (magnitude > pivotMagnitude) {
        pivotMagnitude = magnitude;
        pivotRow = row;
      }
    }
    if (!Number.isFinite(pivotMagnitude)) return fail('out_of_range', rank);
    if (pivotMagnitude <= tolerance) {
      tinyPivot ||= pivotMagnitude > 0;
      continue;
    }
    if (pivotRow !== rank) {
      for (let k = 0; k < width; k++) {
        const a = rank * width + k;
        const b = pivotRow * width + k;
        [aug[a], aug[b]] = [aug[b]!, aug[a]!];
      }
      [rhsScale[rank], rhsScale[pivotRow]] = [rhsScale[pivotRow]!, rhsScale[rank]!];
      [order[rank], order[pivotRow]] = [order[pivotRow]!, order[rank]!];
      for (let k = 0; k < rank; k++) {
        [lower[rank * n + k], lower[pivotRow * n + k]] = [lower[pivotRow * n + k]!, lower[rank * n + k]!];
      }
      trace?.operations.push({ kind: 'swap', row: rank, source: pivotRow });
    }
    minPivot = Math.min(minPivot, pivotMagnitude);
    maxPivot = Math.max(maxPivot, pivotMagnitude);
    const pivot = rank * width;
    for (let row = rank + 1; row < n; row++) {
      const offset = row * width;
      const factor = aug[offset + col]! / aug[pivot + col]!;
      if (factor === 0) continue;
      lower[row * n + col] = factor;
      aug[offset + col] = 0;
      for (let k = col + 1; k < width; k++) {
        if (aug[pivot + k] !== 0) aug[offset + k]! -= factor * aug[pivot + k]!;
      }
      rhsScale[row]! += Math.abs(factor) * rhsScale[rank]!;
      if (!Number.isFinite(aug[offset + n]!) || !Number.isFinite(rhsScale[row]!)) return fail('out_of_range', rank);
      trace?.operations.push({ kind: 'eliminate', row, source: rank, factor });
    }
    rank++;
  }

  if (rank < n) {
    const inconsistent = rhsScale.some((scale, row) =>
      row >= rank && Math.abs(aug[row * width + n]!) > tolerance * scale);
    if (tinyPivot) return fail('ill_conditioned', rank, rank + Number(inconsistent), 'Rango numérico incierto tras equilibrar el sistema.');
    return fail(inconsistent ? 'inconsistent' : 'singular', rank, rank + Number(inconsistent));
  }

  if (trace) {
    trace.upper = Array.from({ length: n }, (_, row) => Array.from(aug.subarray(row * width, (row + 1) * width)));
  }
  const scaled = new Float64Array(n);
  const solution = new Float64Array(n);
  for (let row = n - 1; row >= 0; row--) {
    const offset = row * width;
    const rhs = aug[offset + n]!;
    let substitutedSum = 0;
    for (let col = row + 1; col < n; col++) {
      if (aug[offset + col] !== 0) substitutedSum += aug[offset + col]! * scaled[col]!;
    }
    const divisor = aug[offset + row]!;
    const value = (rhs - substitutedSum) / divisor;
    scaled[row] = value;
    solution[row] = value / cols[row]!;
    if (!Number.isFinite(value) || !Number.isFinite(solution[row])) return fail('out_of_range', rank);
    trace?.backSubstitution.push({ index: row, rhs, substitutedSum, divisor, scaledValue: value });
  }

  refine(equilibrated, vectorB, rows, lower, aug, order, scaled, n);
  let largest = 0;
  for (let col = 0; col < n; col++) {
    solution[col] = scaled[col]! / cols[col]!;
    if (!Number.isFinite(solution[col])) return fail('out_of_range', rank);
    largest = Math.max(largest, Math.abs(scaled[col]!));
  }

  let maxResidual = 0;
  let maxRelativeError = 0;
  for (let row = 0; row < n; row++) {
    const b = vectorB[row]! / rows[row]!;
    let predicted = 0;
    // Backward error against |A||x| + |b|. A row whose exact terms are all zero only holds rounding noise.
    let errorScale = Math.abs(b);
    let rowPeak = 0;
    for (let col = 0; col < n; col++) {
      const coefficient = equilibrated[row * n + col]!;
      predicted += coefficient * scaled[col]!;
      rowPeak = Math.max(rowPeak, Math.abs(coefficient));
    }
    errorScale = Math.max(errorScale, rowPeak * largest);
    const difference = Math.abs(predicted - b);
    const residual = difference * rows[row]!;
    if (!Number.isFinite(residual) || !Number.isFinite(errorScale)) return fail('out_of_range', rank);
    maxResidual = Math.max(maxResidual, residual);
    if (errorScale) maxRelativeError = Math.max(maxRelativeError, difference / errorScale);
  }
  const conditionEstimate = maxPivot / minPivot;
  if (maxRelativeError > 64 * tolerance || conditionEstimate > 1e14) {
    return fail('ill_conditioned', rank, rank, 'Los pivotes o el residuo del sistema equilibrado impiden validar la solución.');
  }
  return {
    status: 'unique', solution, maxResidual, conditionEstimate, rankA: rank, rankAugmented: rank, dimension: n, trace,
    warning: conditionEstimate > 1e9 ? 'El sistema equilibrado presenta pivotes de magnitudes muy diferentes.' : undefined,
  };
}

/** Iterative refinement with a compensated residual; keeps the last improvement only. */
function refine(
  equilibrated: Float64Array, vectorB: Float64Array, rows: Float64Array, lower: Float64Array,
  upper: Float64Array, order: number[], x: Float64Array, n: number,
): void {
  const residualOf = (candidate: Float64Array) => {
    const residual = new Float64Array(n);
    let size = 0;
    for (let row = 0; row < n; row++) {
      let sum = vectorB[row]! / rows[row]!, correction = 0, reach = Math.abs(sum);
      for (let col = 0; col < n; col++) {
        const coefficient = equilibrated[row * n + col]!;
        if (coefficient === 0) continue;
        const term = -coefficient * candidate[col]!;
        const next = sum + term;
        correction += Math.abs(sum) >= Math.abs(term) ? (sum - next) + term : (term - next) + sum;
        sum = next;
        reach = Math.max(reach, Math.abs(term));
      }
      residual[row] = sum + correction;
      if (reach) size = Math.max(size, Math.abs(residual[row]!) / reach);
    }
    return { residual, size };
  };
  let current = residualOf(x);
  for (let pass = 0; pass < 3 && current.size > Number.EPSILON; pass++) {
    const delta = Float64Array.from(order, row => current.residual[row]!);
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < row; col++) delta[row]! -= lower[row * n + col]! * delta[col]!;
    }
    for (let row = n - 1; row >= 0; row--) {
      for (let col = row + 1; col < n; col++) delta[row]! -= upper[row * (n + 1) + col]! * delta[col]!;
      delta[row]! /= upper[row * (n + 1) + row]!;
    }
    const candidate = x.map((value, index) => value + delta[index]!);
    const next = residualOf(candidate);
    if (!(next.size < current.size)) return;
    x.set(candidate);
    current = next;
  }
}
