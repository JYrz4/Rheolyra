import { formatDidacticLatexQuantity } from '../presentation.ts';
import { formatLatexText } from '../units.ts';
import type { ReductionStep, SeriesParallelTrace } from './seriesParallel.ts';

interface BranchMagnitude { voltage: number; current: number }

const name = (symbol: 'I' | 'V' | 'R', resistanceLabel: string, equivalent = false): string => {
  const match = (equivalent ? /^R_?(\d+|t)$/i : /^R(\d+)$/i).exec(resistanceLabel);
  if (!match && symbol === 'R') return formatLatexText(resistanceLabel);
  const sub = match?.[1] ?? formatLatexText(resistanceLabel);
  return symbol + '_{' + sub + '}';
};
const v = (n: number) => formatDidacticLatexQuantity(n, 'voltage');
const a = (n: number) => formatDidacticLatexQuantity(n, 'current');
const r = (n: number) => formatDidacticLatexQuantity(n, 'resistance');
const rootName = (s: ReductionStep, last: ReductionStep): string => s === last ? 'Rt' : s.resultLabel;

export function classroomTrace(trace: SeriesParallelTrace) {
  const reopen: string[] = [];
  const checks: string[] = [];
  const steps = trace.steps;
  const last = steps.at(-1);
  if (!trace.applicable || !last || trace.totalCurrent === undefined || trace.totalResistance === undefined) {
    return { reopen, checks };
  }
  const i = trace.totalCurrent;
  const u = trace.sourceType === 'voltage_source' && trace.sourceValue !== undefined
    ? Math.abs(trace.sourceValue) : i * trace.totalResistance;
  const eqIds = new Set(steps.map(step => step.resultId));
  const childName = (s: ReductionStep, kind: 'R' | 'V' | 'I', idx: number) => name(kind, s.operandLabels[idx]!, eqIds.has(s.operandIds[idx]!));
  const values = new Map<string, BranchMagnitude>([[last.resultId, { voltage: u, current: i }]]);
  for (const step of [...steps].reverse()) {
    const parent = values.get(step.resultId);
    if (!parent || !Number.isFinite(parent.voltage) || !Number.isFinite(parent.current)) continue;
    const label = rootName(step, last);
    const series = step.kind === 'series';
    if (series) {
      reopen.push(`${step.operandLabels.map((_, idx) => childName(step, 'I', idx)).join(' = ')} = ${name('I', label, true)} \\approx ${a(parent.current)}`);
    } else {
      reopen.push(`${step.operandLabels.map((_, idx) => childName(step, 'V', idx)).join(' = ')} = ${name('V', label, true)} \\approx ${v(parent.voltage)}`);
    }
    const parts: number[] = [];
    step.operandIds.forEach((id, idx) => {
      const resistance = step.operandResistances[idx]!;
      const child: BranchMagnitude = series
        ? { current: parent.current, voltage: parent.current * resistance }
        : { voltage: parent.voltage, current: parent.voltage / resistance };
      values.set(id, child);
      if (series) {
        reopen.push(`${childName(step, 'V', idx)} = ${name('I', label, true)}\\cdot ${childName(step, 'R', idx)} \\approx ${a(parent.current)}\\cdot ${r(resistance)} \\approx ${v(child.voltage)}`);
        parts.push(child.voltage);
      } else {
        reopen.push(`${childName(step, 'I', idx)} = \\frac{${name('V', label, true)}}{${childName(step, 'R', idx)}} \\approx \\frac{${v(parent.voltage)}}{${r(resistance)}} \\approx ${a(child.current)}`);
        parts.push(child.current);
      }
    });
    const kind = series ? 'V' : 'I';
    const fmt = series ? v : a;
    checks.push(`\\mathrm{${series ? 'KVL' : 'KCL'}}:\\quad ${name(kind, label, true)} = ${step.operandLabels.map((_, idx) => childName(step, kind, idx)).join(' + ')}:\\quad ${fmt(series ? parent.voltage : parent.current)} \\approx ${parts.map(fmt).join(' + ')}`);
  }
  // Enumerate a bounded set of source-return paths using the original elements.
  const byId = new Map(steps.map(step => [step.resultId, step]));
  const labels = new Map(steps.flatMap(step => step.operandIds.map((id, idx) => [id, step.operandLabels[idx]!] as const)));
  const paths = (id: string): string[][] => {
    const s = byId.get(id);
    if (!s) return [[id]];
    const children = s.operandIds.map(paths);
    if (s.kind === 'parallel') return children.flat().slice(0, 4);
    return children.reduce<string[][]>((acc, options) =>
      acc.flatMap(a => options.map(b => [...a, ...b])).slice(0, 4), [[]]);
  };
  for (const route of paths(last.resultId)) {
    if (route.length < 2 || route.some(id => !values.has(id))) continue;
    if (last.kind === 'series' && last.operandIds.every(id => !byId.has(id))) continue;
    const drops = route.map(id => values.get(id)!.voltage);
    checks.push('\\mathrm{KVL}\\;\\text{(fuente y camino original)}:\\quad V_t = '
      + route.map(id => name('V', labels.get(id)!)).join(' + ')
      + ':\\quad ' + v(u) + ' \\approx ' + drops.map(v).join(' + '));
  }
  return { reopen, checks };
}
