import type { ElectricalNetlist } from '../model/types.ts';

// A deliberately bounded fallback for small, extremely poorly scaled DC
// circuits. Exact rationals represent the supplied IEEE-754 values (not the
// rounded decimal label). It is not a second unbounded solver or a new kind
// of circuit. The independent Python oracle remains separate.
type Q = { readonly n: bigint; readonly d: bigint };
const ZERO: Q = { n: 0n, d: 1n };
const ONE: Q = { n: 1n, d: 1n };
const NEG: Q = { n: -1n, d: 1n };
const abs = (n: bigint) => n < 0n ? -n : n;
function gcd(a: bigint, b: bigint): bigint {
  a = abs(a); b = abs(b);
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}
function q(n: bigint, d = 1n): Q {
  if (d === 0n) throw new RangeError('zero rational denominator');
  if (n === 0n) return ZERO;
  if (d < 0n) { n = -n; d = -d; }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}
const add = (a: Q, b: Q): Q => a.n === 0n ? b : b.n === 0n ? a : q(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a: Q, b: Q): Q => b.n === 0n ? a : q(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a: Q, b: Q): Q => a.n === 0n || b.n === 0n ? ZERO : q(a.n * b.n, a.d * b.d);
const div = (a: Q, b: Q): Q => q(a.n * b.d, a.d * b.n);
const negate = (a: Q): Q => ({ n: -a.n, d: a.d });

function fromFloat(value: number): Q {
  if (!Number.isFinite(value)) throw new RangeError('nonfinite exact input');
  if (value === 0) return ZERO;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const e = Number((bits >> 52n) & 0x7ffn);
  const sign = (bits >> 63n) !== 0n ? -1n : 1n;
  const n = sign * ((bits & ((1n << 52n) - 1n)) + (e ? 1n << 52n : 0n));
  const exponent = e ? e - 1023 - 52 : -1074;
  return exponent >= 0 ? q(n << BigInt(exponent)) : q(n, 1n << BigInt(-exponent));
}

// Convert only the final rational to float. Keep 60 leading bits on each
// integer so a large numerator and denominator cannot form Infinity/Infinity.
function toFloat(value: Q): number {
  if (value.n === 0n) return 0;
  const n = abs(value.n), d = value.d;
  const ns = Math.max(0, n.toString(2).length - 60);
  const ds = Math.max(0, d.toString(2).length - 60);
  const ratio = Number(n >> BigInt(ns)) / Number(d >> BigInt(ds));
  const exp = ns - ds;
  const scale = Math.max(-1022, Math.min(1023, exp));
  const valueRounded = (ratio * 2 ** (exp - scale)) * 2 ** scale;
  return value.n < 0n ? -valueRounded : valueRounded;
}

export interface ExactDcResult {
  voltages: Map<number, number>;
  branches: Map<string, { voltage: number; current: number }>;
}

export function solveSmallExactDc(netlist: ElectricalNetlist): ExactDcResult | undefined {
  const nodes = netlist.nodes.filter(n => n.id !== 0);
  const branches = netlist.branches;
  const N = nodes.length;
  const dim = N + branches.length;
  // Prevent a malicious/huge project from invoking expensive exact arithmetic.
  if (dim === 0 || dim > 32 || branches.length > 18) return undefined;
  const nodeIndex = new Map(nodes.map((n, idx) => [n.id, idx]));
  const m = Array.from({ length: dim }, () => Array<Q>(dim + 1).fill(ZERO));
  const addAt = (r: number, col: number, value: Q) => { m[r]![col] = add(m[r]![col]!, value); };
  for (const [k, br] of branches.entries()) {
    const row = N + k, c = br.component;
    const a = nodeIndex.get(br.nodeA), b = nodeIndex.get(br.nodeB);
    if (a !== undefined) addAt(a, row, ONE);
    if (b !== undefined) addAt(b, row, NEG);
    if (c.type === 'current_source' || c.type === 'voltmeter' || (c.type === 'switch' && c.closed === false)) {
      m[row]![row] = ONE;
      if (c.type === 'current_source') m[row]![dim] = fromFloat(c.value);
    } else {
      if (a !== undefined) addAt(row, a, ONE);
      if (b !== undefined) addAt(row, b, NEG);
      if (c.type === 'resistor') m[row]![row] = negate(fromFloat(c.value));
      else if (c.type === 'voltage_source') m[row]![dim] = fromFloat(c.value);
      else if (c.type !== 'ammeter' && c.type !== 'switch') return undefined;
    }
  }
  // Exact Gauss-Jordan on the physical KCL/branch equations; a missing
  // pivot still means no unique solution, never a synthetic magnitude.
  for (let col = 0; col < dim; col++) {
    let pivot = col;
    while (pivot < dim && m[pivot]![col]!.n === 0n) pivot++;
    if (pivot === dim) return undefined;
    if (pivot !== col) [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    const row = m[col]!, coefficient = row[col]!;
    for (let k = col; k <= dim; k++) row[k] = div(row[k]!, coefficient);
    for (let r = 0; r < dim; r++) {
      if (r === col) continue;
      const target = m[r]!, factor = target[col]!;
      if (factor.n === 0n) continue;
      target[col] = ZERO;
      for (let k = col + 1; k <= dim; k++) if (row[k]!.n !== 0n) target[k] = sub(target[k]!, mul(factor, row[k]!));
    }
  }
  const potentials = new Map<number, Q>([[0, ZERO]]);
  nodes.forEach((node, idx) => potentials.set(node.id, m[idx]![dim]!));
  const voltages = new Map([...potentials].map(([id, value]) => [id, toFloat(value)]));
  const results = new Map<string, { voltage: number; current: number }>();
  for (const [k, br] of branches.entries()) {
    const voltage = toFloat(sub(potentials.get(br.nodeA) ?? ZERO, potentials.get(br.nodeB) ?? ZERO));
    const current = toFloat(m[N + k]![dim]!);
    if (!Number.isFinite(voltage) || !Number.isFinite(current)) return undefined;
    results.set(br.component.id, { voltage, current });
  }
  if ([...voltages.values()].some(v => !Number.isFinite(v))) return undefined;
  return { voltages, branches: results };
}
