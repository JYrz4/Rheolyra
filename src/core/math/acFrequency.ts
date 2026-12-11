import { abs, complex, sub } from './acLinear.ts';
import { prepareAcCircuit, type AcCircuitReport } from './acCircuit.ts';
import type { AcComplex } from './acMna.ts';
import type { CircuitDiagram } from '../model/types.ts';

export interface VoltageProbe { kind: 'voltage'; positive: number; negative: number }
export type AcProbe = VoltageProbe | { kind: 'current'; branch: string };
export type SweepScale = 'linear' | 'log';
export interface SweepSpec {
  start: number;
  end: number;
  count: number;
  scale: SweepScale;
  probes: AcProbe[];
  input: VoltageProbe;
  output: VoltageProbe;
}

export type Transfer =
  | { kind: 'finite'; db: number; phase: number }
  | { kind: 'zero-output' | 'zero-input' | 'unavailable' };

export interface FrequencyPoint {
  frequency: number;
  values: (AcComplex | null)[];
  transfer: Transfer;
  diagnostic?: string;
}

export const phaseOf = (z: AcComplex) => Math.atan2(z.im, z.re) * 180 / Math.PI;

/** Only returns readable quantities, including conservative checks for new differentials. */
export function readAcProbe(report: AcCircuitReport, probe: AcProbe): AcComplex | null {
  if (report.kind !== 'ready') return null;
  const { result } = report;
  if (probe.kind === 'current') {
    if (result.diagnostics.unresolvedBranchCurrents.has(probe.branch)) return null;
    return result.branches.find(branch => branch.id === probe.branch)?.current ?? null;
  }
  const { positive, negative } = probe;
  const va = result.voltages.get(positive), vb = result.voltages.get(negative);
  if (!va || !vb) return null;
  // Contracted passive leaves share the exact potential of their reference node.
  if (positive === negative || va === vb) return complex();
  const flags = result.diagnostics;
  if (flags.unresolvedVoltages.has(positive) || flags.unresolvedVoltages.has(negative)) return null;
  const value = sub(va, vb);
  const uncertainty = (flags.voltageUncertainty.get(positive) ?? Infinity) +
    (flags.voltageUncertainty.get(negative) ?? Infinity);
  const magnitude = abs(value);
  return Number.isFinite(magnitude) && uncertainty <= 1e-7 * magnitude ? value : null;
}

export function voltageTransfer(input: AcComplex | null, output: AcComplex | null): Transfer {
  if (!input || !output) return { kind: 'unavailable' };
  const inMagnitude = abs(input), outMagnitude = abs(output);
  if (inMagnitude === 0) return { kind: 'zero-input' };
  if (outMagnitude === 0) return { kind: 'zero-output' };
  const phase = phaseOf(output) - phaseOf(input);
  const db = 20 * (Math.log10(outMagnitude) - Math.log10(inMagnitude));
  return Number.isFinite(db) && Number.isFinite(phase) ?
    { kind: 'finite', db, phase: ((phase + 540) % 360) - 180 } : { kind: 'unavailable' };
}

export function frequencyGrid({ start, end, count, scale }: SweepSpec): number[] {
  if (!(start >= 1e-12 && end <= 1e12 && end > start) ||
      !Number.isInteger(count) || count < 2 || count > 256 || (scale !== 'linear' && scale !== 'log')) {
    throw new Error('Usa un intervalo creciente entre 10⁻¹² y 10¹² Hz y entre 2 y 256 puntos.');
  }
  const grid = Array.from({ length: count }, (_, i) => {
    if (i === 0) return start;
    if (i === count - 1) return end;
    const t = i / (count - 1);
    return scale === 'linear' ? start + t * (end - start) : Math.exp(Math.log(start) + t * (Math.log(end) - Math.log(start)));
  });
  if (grid.some((f, index) => index > 0 && f <= grid[index - 1]!)) throw new Error('El intervalo no distingue todos los puntos solicitados.');
  return grid;
}

export function sweepCircuit(diagram: CircuitDiagram, spec: SweepSpec, onProgress?: (done: number) => void): FrequencyPoint[] {
  if (spec.probes.length > 4) throw new Error('Selecciona hasta cuatro magnitudes para el barrido.');
  const frequencies = frequencyGrid(spec);
  const solve = prepareAcCircuit(diagram);
  return frequencies.map((frequency, index) => {
    const report = solve(frequency);
    const point = {
      frequency,
      diagnostic: report.kind === 'unavailable' ? report.message : undefined,
      values: spec.probes.map(probe => readAcProbe(report, probe)),
      transfer: voltageTransfer(readAcProbe(report, spec.input), readAcProbe(report, spec.output)),
    };
    if ((index + 1) % 16 === 0 || index === frequencies.length - 1) onProgress?.(index + 1);
    return point;
  });
}

/** Unwrap only within each consecutive run of finite phases. */
export function unwrapPhase(phases: (number | null)[]): (number | null)[] {
  let previous: number | null = null;
  return phases.map(phase => {
    if (phase === null) return previous = null;
    previous = previous === null ? phase : phase + 360 * Math.round((previous - phase) / 360);
    return previous;
  });
}

export type FilterKind = 'low' | 'high' | 'band' | 'notch';

export function filterSummary(points: FrequencyPoint[], kind: FilterKind, scale: SweepScale) {
  // A missing value prevents inferring a complete passband or unique crossings.
  if (points.length < 3 || points.some(point => point.transfer.kind !== 'finite')) return null;
  const gains = points.map(point => point.transfer.kind === 'finite' ? point.transfer.db : NaN);
  const peak = Math.max(...gains);
  const level = peak - 10 * Math.log10(2);
  const above = gains.map(gain => gain >= level);
  const crossings: number[] = [];
  for (let i = 1; i < gains.length; i++) {
    if (above[i] === above[i - 1]) continue;
    const a = points[i - 1]!.frequency, b = points[i]!.frequency;
    const t = (level - gains[i - 1]!) / (gains[i]! - gains[i - 1]!);
    crossings.push(scale === 'log' ? Math.exp(Math.log(a) + t * (Math.log(b) - Math.log(a))) : a + t * (b - a));
  }
  const left = above[0], right = above.at(-1);
  const oneCrossing = crossings.length === 1 && ((kind === 'low' && left && !right) || (kind === 'high' && !left && right));
  const twoCrossings = crossings.length === 2 && ((kind === 'band' && !left && !right) || (kind === 'notch' && left && right));
  if (!oneCrossing && !twoCrossings) return null;
  const extreme = kind === 'notch' ? Math.min(...gains) : peak;
  const extremeIndex = gains.indexOf(extreme);
  const uniqueInterior = extremeIndex > 0 && extremeIndex < gains.length - 1 && gains.lastIndexOf(extreme) === extremeIndex;
  return {
    crossings,
    width: twoCrossings ? crossings[1]! - crossings[0]! : null,
    sampledCenter: twoCrossings && uniqueInterior ? points[extremeIndex]!.frequency : null,
    level,
  };
}
