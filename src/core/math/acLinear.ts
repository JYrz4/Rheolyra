import type { AcComplex } from './acMna.ts';

export const complex = (re = 0, im = 0): AcComplex => ({ re, im });
export const abs = (z: AcComplex) => Math.hypot(z.re, z.im);
export const add = (a: AcComplex, b: AcComplex) => complex(a.re + b.re, a.im + b.im);
export const sub = (a: AcComplex, b: AcComplex) => complex(a.re - b.re, a.im - b.im);
export const mul = (a: AcComplex, b: AcComplex) => complex(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
export const scale = (z: AcComplex, k: number) => complex(z.re * k, z.im * k);
const divide = (a: AcComplex, b: AcComplex) => {
  const m = abs(b);
  return mul(complex(a.re / m, a.im / m), complex(b.re / m, -b.im / m));
};

export function complexSum(values: Iterable<AcComplex>): AcComplex {
  let sum = complex(), correction = complex();
  for (const value of values) {
    const next = add(sum, value);
    const error = (a: number, b: number, c: number) => Math.abs(a) >= Math.abs(b) ? (a - c) + b : (b - c) + a;
    correction = add(correction, complex(error(sum.re, value.re, next.re), error(sum.im, value.im, next.im)));
    sum = next;
  }
  return add(sum, correction);
}

/** Row and column equilibration followed by complex LU with partial pivoting by modulus. */
export function solveAcLinear(matrix: AcComplex[][], rhs: AcComplex[]) {
  const n = rhs.length;
  const rows = matrix.map(row => Math.max(...row.map(abs)));
  if (rows.some(k => k === 0)) throw new Error('Precisión AC insuficiente: fila nula tras el ensamblaje.');
  const rowScaled = matrix.map((row, i) => row.map(z => scale(z, 1 / rows[i]!)));
  const cols = rows.map((_, j) => Math.max(...rowScaled.map(row => abs(row[j]!))));
  if (cols.some(k => k === 0)) throw new Error('Precisión AC insuficiente: columna nula tras el ensamblaje.');
  const balanced = rowScaled.map(row => row.map((z, j) => scale(z, 1 / cols[j]!)));
  const lu = balanced.map(row => row.slice());
  const permutation = rows.map((_, i) => i);

  for (let k = 0; k < n; k++) {
    let pivot = k;
    for (let i = k + 1; i < n; i++) {
      if (abs(lu[i]![k]!) > abs(lu[pivot]![k]!)) pivot = i;
    }
    const diagonal = lu[pivot]![k]!;
    if (abs(diagonal) === 0) throw new Error('Precisión AC insuficiente: pivote complejo nulo.');
    [lu[pivot], lu[k]] = [lu[k]!, lu[pivot]!];
    [permutation[pivot], permutation[k]] = [permutation[k]!, permutation[pivot]!];
    for (let i = k + 1; i < n; i++) {
      const row = lu[i]!;
      const factor = divide(row[k]!, diagonal);
      row[k] = factor;
      for (let j = k + 1; j < n; j++) row[j] = sub(row[j]!, mul(factor, lu[k]![j]!));
    }
  }

  const solve = (b: AcComplex[]) => {
    const x = permutation.map(i => b[i]!);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < i; j++) x[i] = sub(x[i]!, mul(lu[i]![j]!, x[j]!));
    }
    for (let i = n - 1; i >= 0; i--) {
      for (let j = i + 1; j < n; j++) x[i] = sub(x[i]!, mul(lu[i]![j]!, x[j]!));
      x[i] = divide(x[i]!, lu[i]![i]!);
    }
    return x;
  };

  const b = rhs.map((z, i) => scale(z, 1 / rows[i]!));
  let x = solve(b);
  const residual = (candidate: AcComplex[]) => balanced.map((row, i) =>
    complexSum([b[i]!, ...row.map((z, j) => scale(mul(z, candidate[j]!), -1))]));
  const norm = (v: AcComplex[]) => Math.max(...v.map(abs));
  let error = residual(x);
  for (let i = 0; i < 2; i++) {
    const correction = solve(error);
    const refined = x.map((z, j) => add(z, correction[j]!));
    const next = residual(refined);
    if (!(norm(next) < norm(error))) break;
    x = refined;
    error = next;
  }

  // At this dimension, solving for all inverse columns gives the actual row sums
  // of the computed inverse rather than relying on a pivot ratio.
  const inverseRows = new Array<number>(n).fill(0);
  const inverseColumns = rows.map((_, j) => solve(rows.map((_, i) => complex(Number(i === j)))));
  for (const column of inverseColumns) {
    column.forEach((z, i) => { inverseRows[i]! += abs(z); });
  }
  const conditionEstimate = Math.max(...balanced.map(row => row.reduce((sum, z) => sum + abs(z), 0))) * Math.max(...inverseRows);
  const solution = x.map((z, i) => scale(z, 1 / cols[i]!));
  if (!Number.isFinite(conditionEstimate) || conditionEstimate * Number.EPSILON > 1e-5 ||
      solution.some(z => !Number.isFinite(abs(z)))) {
    throw new Error('Precisión AC insuficiente: sistema equilibrado mal condicionado.');
  }
  return { solution, conditionEstimate, rows, cols, inverseColumns };
}
