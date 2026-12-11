import { formatQuantity, formatLatexText, resolveUnit, UNIT_OPTIONS, type DisplayUnitPreference, type QuantityKind } from './units.ts';

export const MAGNITUDE_KINDS = ['resistance', 'voltage', 'current', 'power'] as const;
export type MagnitudeKind = typeof MAGNITUDE_KINDS[number];
export type UnitPreset = 'si' | 'auto' | 'class';
export type PrecisionMode = 'decimals' | 'significant';
export type NumberNotation = 'decimal' | 'scientific' | 'engineering';
export interface PresentationPreferences {
  units: Record<MagnitudeKind, DisplayUnitPreference>;
  precisionMode: PrecisionMode;
  precision: number;
  notation: NumberNotation;
  exportMode: 'display' | 'si';
  /** Digits of computed values inside procedures; the engine always keeps float64. */
  stepDigits: 'compact' | 'full';
}
export type PresentationFormat = PresentationPreferences | DisplayUnitPreference | 'si-exact';
export const PRESENTATION_STORAGE_KEY = 'ohmnia_magnitude_presentation_v1';
export const BASE_UNITS = { resistance: 'Ω', voltage: 'V', current: 'A', power: 'W', capacitance: 'F', inductance: 'H', dimensionless: '' } as const;

export function presetUnits(preset: UnitPreset): PresentationPreferences['units'] {
  if (preset === 'class') return { resistance: 'Ω', voltage: 'V', current: 'mA', power: 'mW' };
  if (preset === 'si') return { resistance: 'base', voltage: 'base', current: 'base', power: 'base' };
  return { resistance: 'auto', voltage: 'auto', current: 'auto', power: 'auto' };
}
export function defaultPresentation(): PresentationPreferences {
  return { units: presetUnits('auto'), precisionMode: 'significant', precision: 4, notation: 'decimal', exportMode: 'display', stepDigits: 'compact' };
}
export function unitChoices(kind: MagnitudeKind): DisplayUnitPreference[] {
  return ['auto', ...UNIT_OPTIONS[kind].map((u) => u.label as DisplayUnitPreference)];
}
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
export function normalizePresentation(input: unknown): PresentationPreferences {
  const defaults = defaultPresentation();
  const obj = record(input);
  const units = record(obj.units);
  for (const kind of MAGNITUDE_KINDS) {
    const pref = units[kind];
    if (pref === 'base' || (typeof pref === 'string' && unitChoices(kind).includes(pref as DisplayUnitPreference))) {
      defaults.units[kind] = pref as DisplayUnitPreference;
    }
  }
  if (obj.precisionMode === 'decimals' || obj.precisionMode === 'significant') defaults.precisionMode = obj.precisionMode;
  if (typeof obj.precision === 'number' && Number.isInteger(obj.precision)) {
    defaults.precision = Math.max(defaults.precisionMode === 'decimals' ? 0 : 1, Math.min(12, obj.precision));
  }
  if (obj.notation === 'decimal' || obj.notation === 'scientific' || obj.notation === 'engineering') defaults.notation = obj.notation;
  if (obj.exportMode === 'si' || obj.exportMode === 'display') defaults.exportMode = obj.exportMode;
  if (obj.stepDigits === 'compact' || obj.stepDigits === 'full') defaults.stepDigits = obj.stepDigits;
  return defaults;
}
export function loadPresentation(storage?: Pick<Storage, 'getItem'>): PresentationPreferences {
  try { return normalizePresentation(JSON.parse((storage ?? globalThis.localStorage).getItem(PRESENTATION_STORAGE_KEY) ?? 'null')); }
  catch { return defaultPresentation(); }
}
export function savePresentation(prefs: PresentationPreferences, storage?: Pick<Storage, 'setItem'>): boolean {
  try { (storage ?? globalThis.localStorage).setItem(PRESENTATION_STORAGE_KEY, JSON.stringify(normalizePresentation(prefs))); return true; }
  catch { return false; }
}
export function exportPresentation(prefs: PresentationPreferences): PresentationFormat {
  return prefs.exportMode === 'si' ? 'si-exact' : prefs;
}

// Move a decimal point in the *string*, rather than computing powers of ten that
// may overflow or underflow at IEEE-754 limits. Keeps significant trailing zeros.
function expand(mantissa: string, exponent: number): string {
  const negative = mantissa.startsWith('-');
  const unsigned = negative ? mantissa.slice(1) : mantissa;
  const [whole = '', fractional = ''] = unsigned.split('.');
  const digits = whole + fractional;
  const point = whole.length + exponent;
  const result = point <= 0 ? '0.' + '0'.repeat(-point) + digits
    : point >= digits.length ? digits + '0'.repeat(point - digits.length)
    : digits.slice(0, point) + '.' + digits.slice(point);
  return (negative ? '-' : '') + result;
}
function parts(exponential: string): [string, number] {
  const [mantissa = '0', exponent = '0'] = exponential.split('e');
  return [mantissa, Number(exponent)];
}
function expText(mantissa: string, exponent: number): string {
  return `${mantissa}e${exponent >= 0 ? '+' : ''}${exponent}`;
}
function fixedDecimal(value: number, precision: number): string {
  // toFixed falls back to exponential at 1e21; expand and append requested places.
  const fixed = value.toFixed(precision);
  if (!fixed.includes('e')) return fixed;
  const [m, e] = parts(fixed);
  const expanded = expand(m, e);
  return precision ? expanded + '.' + '0'.repeat(precision) : expanded;
}

export function formatPresentedNumber(value: number, prefs: Pick<PresentationPreferences, 'precisionMode' | 'precision' | 'notation'>): string {
  if (!Number.isFinite(value)) return '—';
  const significant = prefs.precisionMode === 'significant';
  const p = Math.max(significant ? 1 : 0, Math.min(12, Number.isInteger(prefs.precision) ? prefs.precision : 4));
  const clean = value === 0 ? 0 : value;
  let result: string;
  if (prefs.notation === 'decimal') {
    if (significant) {
      const [m, e] = parts(clean.toExponential(p - 1));
      result = expand(m, e);
    } else {
      result = fixedDecimal(clean, p);
      // Do not silently display a nonzero measurement as zero. Decimal mode
      // retains the requested number of places in an exponential fallback.
      if (clean !== 0 && Number(result) === 0) result = clean.toExponential(p);
    }
  } else if (prefs.notation === 'scientific') {
    result = clean.toExponential(significant ? p - 1 : p);
  } else {
    // Derive engineering exponent after rounding, including boundary carry.
    if (significant || clean === 0) {
      const [m, e] = parts(clean.toExponential(significant ? p - 1 : p));
      const eng = Math.floor(e / 3) * 3;
      result = expText(expand(m, e - eng), eng);
    } else {
      const [m, e] = parts(clean.toExponential());
      let eng = Math.floor(e / 3) * 3;
      let mantissa = Number(expand(m, e - eng)).toFixed(p);
      if (Math.abs(Number(mantissa)) >= 1000) {
        eng += 3;
        mantissa = (Number(mantissa) / 1000).toFixed(p);
      }
      result = expText(mantissa, eng);
    }
  }
  // Avoid a hundreds-character cell at IEEE-754 limits. Decimal remains
  // the default for ordinary values; extreme widths use scientific notation.
  if (prefs.notation === 'decimal' && result.length > 32) result = clean.toExponential(significant ? p - 1 : p);
  return result.replace('.', ',');
}

export interface PresentedQuantity { formattedNumber: string; unit: string; full: string }
export function formatPresentedQuantity(value: number | null | undefined, kind: QuantityKind, format: PresentationFormat = 'auto'): PresentedQuantity {
  const base = BASE_UNITS[kind];
  if (value == null || !Number.isFinite(value)) return { formattedNumber: '—', unit: base, full: '—' };
  if (format === 'si-exact') {
    const formattedNumber = String(value).replace('.', ',');
    return { formattedNumber, unit: base, full: base ? `${formattedNumber} ${base}` : formattedNumber };
  }
  if (typeof format === 'string') return formatQuantity(value, kind, { unitPreference: format });
  const pref = kind === 'dimensionless' ? 'base' : kind === 'capacitance' || kind === 'inductance' ? 'auto' : format.units[kind];
  let unit = { symbol: base as string, factor: 1 };
  if (pref === 'auto' && value !== 0) {
    const table = UNIT_OPTIONS[kind];
    let index = table.length - 1;
    while (index > 0 && Math.abs(value) < table[index]!.factor) index--;
    const selected = table[index];
    if (selected) unit = { symbol: selected.label, factor: selected.factor };
    // If display rounding crosses a prefix boundary, use the next prefix.
    const next = table[index + 1];
    if (next && Math.abs(value / unit.factor) >= 999) {
      const rounded = Number(formatPresentedNumber(value / unit.factor, format).replace(',', '.'));
      if (Math.abs(rounded) >= 1000) unit = { symbol: next.label, factor: next.factor };
    }
  } else if (pref !== 'auto' && pref !== 'base') {
    unit = resolveUnit(pref, kind) ?? unit;
  }
  let scaled = value / unit.factor;
  // Fixed units may be outside the floating-point range. Fall back to SI and
  // always expose the actual unit, not an infinity or false zero.
  if (!Number.isFinite(scaled) || (value !== 0 && scaled === 0)) { unit = { symbol: base, factor: 1 }; scaled = value; }
  const formattedNumber = formatPresentedNumber(scaled, format);
  return { formattedNumber, unit: unit.symbol, full: unit.symbol ? `${formattedNumber} ${unit.symbol}` : formattedNumber };
}

export function formatPresentedLatexQuantity(value: number | null | undefined, kind: QuantityKind, format: PresentationFormat = 'auto'): string {
  const { formattedNumber, unit } = formatPresentedQuantity(value, kind, format);
  if (formattedNumber === '—') return '\\text{Indeterminado}';
  const [m = '', e] = formattedNumber.split('e');
  const number = m.replace(',', '{,}') + (e === undefined ? '' : `\\times 10^{${Number(e)}}`);
  const texUnit = unit.replace(/Ω/g, '\\Omega ').replace(/[µμ]/g, '\\mu ');
  return texUnit ? `${number}\\,\\mathrm{${texUnit}}` : number;
}

/** Academic operands always use the stored SI number, independently of display preferences.
 * Shortest decimal round-trip of float64: not a claim of exact real arithmetic. */
export function formatDidacticQuantity(value: number | null | undefined, kind: QuantityKind): PresentedQuantity {
  return formatPresentedQuantity(value, kind, 'si-exact');
}
export function formatDidacticLatexQuantity(value: number | null | undefined, kind: QuantityKind): string {
  return formatPresentedLatexQuantity(value, kind, 'si-exact');
}
export function formatDidacticNumber(value: number): string {
  return formatDidacticQuantity(value, 'dimensionless').formattedNumber;
}
export function formatDidacticLatexNumber(value: number): string {
  return formatDidacticLatexQuantity(value, 'dimensionless');
}

/** Explicit, exact prefix conversion, using the unit actually shown (including SI fallback).
 * All accepted prefixes are integer powers of ten. No rounded measurement is reused. */
export function resultConversionNote(value: number | null | undefined, kind: QuantityKind, format: PresentationFormat): string | null {
  if (value == null || !Number.isFinite(value) || kind === 'dimensionless') return null;
  const unit = formatPresentedQuantity(value, kind, format).unit;
  const base = BASE_UNITS[kind];
  if (unit === base) return null;
  const resolved = resolveUnit(unit, kind);
  if (!resolved) return null;
  const exponent = Math.round(Math.log10(resolved.factor));
  // Unit definition, not an approximation; expand the small integer power exactly.
  const factor = expand('1', exponent).replace('.', ',');
  return `1 ${unit} = ${factor} ${base}`;
}

/** Total-current magnitude in a reducible circuit with a voltage source.
 * The result belongs to the numerical solution; do not imply exact real arithmetic. */
export function formatDidacticCurrentSubstitution(sourceLabel: string, voltage: number, resistance: number, current: number): string {
  return `I_t = \\frac{|${formatLatexText(sourceLabel)}|}{R_t} \\approx \\frac{${formatDidacticLatexQuantity(Math.abs(voltage), 'voltage')}}{${formatDidacticLatexQuantity(resistance, 'resistance')}} \\approx ${formatDidacticLatexQuantity(current, 'current')}`;
}

/** Branch voltage using the signed current from the numerical solution. */
export function formatDidacticVoltageSubstitution(designator: string, current: number, resistance: number, voltage: number): string {
  const label = formatLatexText(designator);
  return `V_{${label}} = I_{${label}} \\cdot ${label} \\approx (${formatDidacticLatexQuantity(current, 'current')}) \\cdot ${formatDidacticLatexQuantity(resistance, 'resistance')} \\approx ${formatDidacticLatexQuantity(voltage, 'voltage')}`;
}

export const COMPACT_SIGNIFICANT = 6;
const COMPACT_THRESHOLD = 8;

/**
 * Shortens computed decimals with more than 8 significant digits to 6 significant digits, in plain
 * text (`0,0327272727`) or KaTeX source (`0{,}0327272727`). Short operands such as 12 or 0,02 stay
 * exact, and so does every value in `keep` (the statement data). Presentation only: never feed
 * the result back into a calculation.
 */
export function compactLongNumbers(text: string, latex: boolean, keep: ReadonlySet<number> = new Set()): string {
  // The power of ten belongs to the number: 1,23456789×10^-7 is the datum 1.23456789e-7, not 1.23456789.
  const pattern = latex ? /(\d+)\{,\}(\d+)(?:\\times 10\^\{(-?\d+)\})?/g : /(\d+),(\d+)(?:e([+-]?\d+))?/g;
  return text.replace(pattern, (match, whole: string, fraction: string, power?: string) => {
    const value = Number(`${whole}.${fraction}e${power ?? 0}`);
    if ((whole + fraction).replace(/^0+/, '').length <= COMPACT_THRESHOLD || keep.has(value)) return match;
    // Keep the notation the text used: a mantissa with its power of ten stays in that form.
    const shown = power === undefined ? value : Number(`${whole}.${fraction}`);
    const [mantissa = '', exp] = shown.toPrecision(COMPACT_SIGNIFICANT).split('e');
    const exponent = power === undefined ? exp : String(Number(power) + Number(exp ?? 0));
    const trimmed = mantissa.includes('.') ? mantissa.replace(/0+$/, '').replace(/\.$/, '') : mantissa;
    const decimal = trimmed.replace('.', latex ? '{,}' : ',');
    if (exponent === undefined) return decimal;
    return latex ? `${decimal}\\times 10^{${Number(exponent)}}` : `${decimal}e${exponent}`;
  });
}

export function stepDigitsOf(format: PresentationFormat | undefined): 'compact' | 'full' {
  if (format === 'si-exact') return 'full';
  return typeof format === 'object' ? format.stepDigits : 'compact';
}

/** Statement data that procedures must always show exactly as entered (SI magnitudes). */
export function statementValues(components: ReadonlyArray<{ value: number; known?: object }>): Set<number> {
  const values = new Set<number>();
  for (const c of components) {
    values.add(Math.abs(c.value));
    for (const v of Object.values(c.known ?? {}) as unknown[]) if (typeof v === 'number') values.add(Math.abs(v));
  }
  return values;
}
