import { parseNumericToken } from '../core/units.ts';
import { solveComponentInverse } from '../core/math/inverseSolver.ts';

export function computeOhmWheel(inputs: {
  v?: number | null;
  i?: number | null;
  r?: number | null;
  p?: number | null;
}):
  | {
      ok: true;
      v: number;
      i: number;
      r: number;
      p: number;
      signAmbiguous?: boolean;
      signedPairs?: Array<{ v: number; i: number }>;
      formulas: string[];
    }
  | { ok: false; error: string } {
  const known = {
    voltage: inputs.v ?? undefined, current: inputs.i ?? undefined,
    resistance: inputs.r ?? undefined, power: inputs.p ?? undefined,
  };
  if (Object.values(known).filter((value) => value !== undefined).length !== 2) {
    return { ok: false, error: 'Introduce exactamente dos magnitudes conocidas.' };
  }
  const solved = solveComponentInverse({ id: 'ohm-wheel', designator: 'la resistencia', type: 'resistor', known });
  if (solved.status === 'ambiguous' && solved.alternatives?.length === 2) {
    const signedPairs = solved.alternatives.map(({ voltage, current }) => ({ v: voltage, i: current }));
    return {
      ok: true, v: signedPairs[0]!.v, i: signedPairs[0]!.i, r: known.resistance!, p: known.power!,
      signAmbiguous: true, signedPairs, formulas: solved.stepsLatex,
    };
  }
  if (!solved.ok) return { ok: false, error: solved.message };
  const { voltage, current, resistance, power } = solved.computed;
  return { ok: true, v: voltage!, i: current!, r: resistance!, p: power!, formulas: solved.stepsLatex };
}

export function computeEquivalentList(
  rawList: string,
  mode: 'series' | 'parallel',
): { ok: true; values: number[]; equivalent: number } | { ok: false; error: string } {
  const tokens = rawList
    .split(/[;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length < 2) {
    return { ok: false, error: 'Introduce al menos 2 resistencias separadas por punto y coma (;) o salto de línea.' };
  }
  const values: number[] = [];
  for (const tok of tokens) {
    const n = parseNumericToken(tok);
    if (n === null || n <= 0) {
      return { ok: false, error: `Valor de resistencia inválido: "${tok}" (debe ser > 0).` };
    }
    values.push(n);
  }
  const smallest = values.reduce((a, b) => Math.min(a, b));
  const equivalent = mode === 'series'
    ? values.reduce((a, b) => a + b, 0)
    : smallest / values.reduce((a, b) => a + smallest / b, 0);
  if (!Number.isFinite(equivalent) || equivalent <= 0) {
    return { ok: false, error: 'La resistencia equivalente queda fuera del rango numérico.' };
  }
  return { ok: true, values, equivalent };
}

export function computeVoltageDivider(vIn: number, r1: number, r2: number): {
  vOutR2: number;
  vR1: number;
  current: number;
} {
  const scale = Math.max(r1, r2);
  const a = r1 / scale, b = r2 / scale;
  const sum = a + b;
  const current = (vIn / sum) / scale;
  return {
    vOutR2: vIn * (b / sum),
    vR1: vIn * (a / sum),
    current,
  };
}

export function computeCurrentDivider(iTotal: number, r1: number, r2: number): {
  iR1: number;
  iR2: number;
  vShared: number;
} {
  const scale = Math.max(r1, r2);
  const a = r1 / scale, b = r2 / scale;
  const sum = a + b;
  const rEq = Math.min(r1, r2) / sum;
  const vShared = iTotal * rEq;
  return {
    iR1: iTotal * (b / sum),
    iR2: iTotal * (a / sum),
    vShared,
  };
}
