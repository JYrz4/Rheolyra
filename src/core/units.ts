/**
 * Canonical SI units, Spanish decimal parsing, and display formatting.
 * Internal calculations ALWAYS use canonical IEEE-754 float64 SI base units (Ω, V, A, W).
 * Rounding is performed strictly at presentation time.
 */

export type QuantityKind = 'resistance' | 'voltage' | 'current' | 'power' | 'capacitance' | 'inductance' | 'dimensionless';

export type DisplayUnitPreference = 'auto' | 'base' | `${'' | 'p' | 'n' | 'µ' | 'm' | 'k' | 'M' | 'G'}${'Ω' | 'V' | 'A' | 'W' | 'F' | 'H'}`;

export interface UnitDefinition {
  symbol: string;
  factor: number;
  kind: QuantityKind;
}

const PREFIX_FACTORS: Record<string, number> = {
  '': 1,
  'p': 1e-12,
  'n': 1e-9,
  'µ': 1e-6,
  'u': 1e-6,
  'μ': 1e-6, // Greek small letter mu (U+03BC) vs micro sign (U+00B5)
  'm': 1e-3,
  'k': 1e3,
  'K': 1e3,
  'M': 1e6,
  'G': 1e9,
};

const BASE_SYMBOL: Record<QuantityKind, string> = {
  resistance: 'Ω',
  voltage: 'V',
  current: 'A',
  power: 'W',
  capacitance: 'F', inductance: 'H',
  dimensionless: '',
};

const DISPLAY_PREFIXES = [ ['n', 1e-9], ['µ', 1e-6], ['m', 1e-3], ['', 1], ['k', 1e3], ['M', 1e6], ['G', 1e9] ] as const;
function optionsFor(kind: Exclude<QuantityKind, 'dimensionless'>): ReadonlyArray<{ label: string; factor: number }> {
  return DISPLAY_PREFIXES.map(([prefix, factor]) => ({ label: prefix + BASE_SYMBOL[kind], factor }));
}
export const UNIT_OPTIONS: Record<QuantityKind, ReadonlyArray<{ label: string; factor: number }>> = {
  resistance: optionsFor('resistance'), voltage: optionsFor('voltage'),
  current: optionsFor('current'), power: optionsFor('power'),
  capacitance: [{ label: 'pF', factor: 1e-12 }, ...optionsFor('capacitance')], inductance: optionsFor('inductance'),
  dimensionless: [{ label: '', factor: 1 }],
};

export interface ParsedValue {
  ok: true;
  value: number; // In canonical SI base unit
  rawNumber: number;
  unitSymbol: string;
  factor: number;
}

export interface ParseError {
  ok: false;
  error: string;
}

/**
 * Parses a numeric token supporting Spanish comma decimal ("5,45"),
 * Spanish thousands ("1.200" or "1.200,5"), other decimal dots ("5.45", "0.001"),
 * and scientific notation ("1,2e-3" or "1.200e-3"). For plain ambiguous grouped
 * dots the Spanish convention wins; use a decimal comma for three decimal digits.
 */
export function parseNumericToken(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Separate mantissa and optional exponent
  const expParts = trimmed.split(/[eE]/);
  if (expParts.length > 2) return null;
  let mantissa = expParts[0] ?? '';
  const expPart = expParts[1];

  if (!mantissa || mantissa === '+' || mantissa === '-') return null;

  let sign = '';
  if (mantissa.startsWith('+') || mantissa.startsWith('-')) {
    sign = mantissa[0]!;
    mantissa = mantissa.slice(1);
  }
  if (!mantissa) return null;

  const hasComma = mantissa.includes(',');
  const hasDot = mantissa.includes('.');

  let normalizedMantissa = mantissa;

  if (hasComma && hasDot) {
    const lastComma = mantissa.lastIndexOf(',');
    const lastDot = mantissa.lastIndexOf('.');
    if (lastComma > lastDot) {
      // Spanish format: 1.200,5 -> dots must be thousands separators
      const dotGroups = mantissa.slice(0, lastComma).split('.');
      if (dotGroups.some((g, idx) => (idx === 0 ? !/^\d{1,3}$/.test(g) : !/^\d{3}$/.test(g)))) {
        return null;
      }
      const frac = mantissa.slice(lastComma + 1);
      if (!/^\d+$/.test(frac)) return null;
      normalizedMantissa = dotGroups.join('') + '.' + frac;
    } else {
      // English format: 1,200.5 -> commas must be thousands separators
      const commaGroups = mantissa.slice(0, lastDot).split(',');
      if (commaGroups.some((g, idx) => (idx === 0 ? !/^\d{1,3}$/.test(g) : !/^\d{3}$/.test(g)))) {
        return null;
      }
      const frac = mantissa.slice(lastDot + 1);
      if (!/^\d+$/.test(frac)) return null;
      normalizedMantissa = commaGroups.join('') + '.' + frac;
    }
  } else if (hasComma) {
    const parts = mantissa.split(',');
    if (parts.length !== 2) return null;
    if (!/^\d*$/.test(parts[0]!) || !/^\d+$/.test(parts[1]!)) return null;
    if (parts[0] === '' && parts[1] === '') return null;
    normalizedMantissa = (parts[0] || '0') + '.' + parts[1];
  } else if (hasDot) {
    // Spanish grouping takes precedence for plain tokens with a non-zero
    // first group and groups of exactly three digits. Scientific notation
    // always uses its mantissa as a decimal, not as thousands grouping.
    if (expPart === undefined && /^[1-9]\d{0,2}(?:\.\d{3})+$/.test(mantissa)) {
      normalizedMantissa = mantissa.replace(/\./g, '');
    } else {
      const parts = mantissa.split('.');
      if (parts.length !== 2) return null;
      if (!/^\d*$/.test(parts[0]!) || !/^\d+$/.test(parts[1]!)) return null;
      normalizedMantissa = (parts[0] || '0') + '.' + parts[1];
    }
  } else {
    if (!/^\d+$/.test(mantissa)) return null;
  }

  let normalized = sign + normalizedMantissa;
  if (expPart !== undefined) {
    if (!/^[+-]?\d+$/.test(expPart)) return null;
    normalized += 'e' + expPart;
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return null;
  // Non-zero mantissas rounded to zero would fabricate a zero source or a
  // short/resistance. Exact zero, including signed zero, remains valid.
  if (parsed === 0 && /[1-9]/.test(normalizedMantissa)) return null;
  return parsed;
}

/**
 * Parses a value + optional unit string (e.g. "54,54 mA", "100 kΩ", "12V", "22 uA", resistor codes such as "4k7", "4R7" and "2M2").
 */
export function parseValueWithUnit(
  input: string,
  expectedKind: QuantityKind,
  defaultUnitSymbol?: string,
): ParsedValue | ParseError {
  const cleaned = input.trim();
  if (!cleaned) {
    return { ok: false, error: 'El valor no puede estar vacío.' };
  }

  // IEC/letter decimal marks are supported only in resistance values.
  // An explicit Ω suffix is allowed; the letter determines the scale.
  if (expectedKind === 'resistance') {
    const marked = cleaned.match(/^([+-]?\d+)([rRkKmMG])(\d+)\s*(?:Ω|ohmios?|ohms?)?$/i);
    if (marked) {
      const letter = marked[2]!;
      const prefix = letter === 'r' || letter === 'R' ? '' : letter === 'K' ? 'k' : letter;
      if (PREFIX_FACTORS[prefix] !== undefined) {
        return parseValueWithUnit(`${marked[1]},${marked[3]} ${prefix}Ω`, expectedKind);
      }
    }
  }

  // Match leading numeric expression (digits, separators, optional sign and exponent)
  const match = cleaned.match(/^([+-]?(?:\d[\d.,]*|[.,]\d+)(?:[eE][+-]?\d+)?)\s*(.*)$/);
  if (!match) {
    return { ok: false, error: `Formato numérico no válido: "${input}".` };
  }

  const numToken = match[1]!;
  const unitTokenRaw = (match[2] ?? '').trim();

  const rawNumber = parseNumericToken(numToken);
  if (rawNumber === null) {
    return { ok: false, error: `Número ambiguo o mal formado: "${numToken}".` };
  }

  const effectiveUnit = unitTokenRaw || defaultUnitSymbol || BASE_SYMBOL[expectedKind];
  const parsedUnit = resolveUnit(effectiveUnit, expectedKind);
  if (!parsedUnit) {
    return {
      ok: false,
      error: `Unidad no reconocida o incompatible para ${expectedKind}: "${effectiveUnit}".`,
    };
  }

  // Prefixes are powers of ten: shift the decimal exponent of what was typed instead of
  // multiplying, so 1,23456789 kΩ is stored as 1234.56789, not 1234.5678899999998.
  const exponent = Math.round(Math.log10(parsedUnit.factor));
  const [mantissa = '', typedExponent = '0'] = String(rawNumber).split('e');
  const value = Number(`1e${exponent}`) === parsedUnit.factor
    ? Number(`${mantissa}e${Number(typedExponent) + exponent}`)
    : rawNumber * parsedUnit.factor;
  if (!Number.isFinite(value) || (value === 0 && rawNumber !== 0)) {
    return { ok: false, error: 'El valor resultante queda fuera del rango numérico (desbordamiento o subdesbordamiento).' };
  }

  return {
    ok: true,
    value,
    rawNumber,
    unitSymbol: parsedUnit.symbol,
    factor: parsedUnit.factor,
  };
}

export function resolveUnit(
  unitStr: string,
  expectedKind: QuantityKind,
): { symbol: string; factor: number } | null {
  const trimmed = unitStr.trim();
  if (expectedKind === 'dimensionless') {
    return trimmed === '' ? { symbol: '', factor: 1 } : null;
  }

  const base = BASE_SYMBOL[expectedKind];
  if (!trimmed) {
    return { symbol: base, factor: 1 };
  }

  // Normalize "ohm", "ohms", "Ω", "ω"
  let normalized = trimmed
    .replace(/ohmios?/gi, 'Ω')
    .replace(/ohm/gi, 'Ω')
    .replace(/^u/, 'µ')
    .replace(/^μ/, 'µ');

  if (normalized === base) {
    return { symbol: base, factor: 1 };
  }

  // Allow prefix alone for resistance/voltage/current (e.g., "10k" -> 10 kΩ) or prefix + base
  let prefix = '';
  if (normalized.length === 1 && PREFIX_FACTORS[normalized] !== undefined) {
    prefix = normalized;
  } else if (normalized.endsWith(base) && normalized.length === base.length + 1) {
    prefix = normalized[0]!;
  } else if (
    expectedKind === 'resistance' &&
    (normalized.endsWith('Ω') || normalized.toLowerCase().endsWith('r'))
  ) {
    const candidate = normalized.slice(0, -1);
    if (PREFIX_FACTORS[candidate] !== undefined) {
      prefix = candidate;
    } else {
      return null;
    }
  } else {
    return null;
  }

  const factor = PREFIX_FACTORS[prefix];
  if (factor === undefined) return null;

  const displayPrefix = prefix === 'u' || prefix === 'μ' ? 'µ' : prefix === 'K' ? 'k' : prefix;
  return {
    symbol: `${displayPrefix}${base}`,
    factor,
  };
}

export interface FormatOptions {
  precision?: number;
  decimalSeparator?: ',' | '.';
  unitPreference?: DisplayUnitPreference;
  trimTrailingZeros?: boolean;
}

export function chooseAutoUnit(value: number, kind: QuantityKind): { symbol: string; factor: number } {
  const base = BASE_SYMBOL[kind];
  if (kind === 'dimensionless') return { symbol: '', factor: 1 };
  const abs = Math.abs(value);
  if (abs === 0) return { symbol: base, factor: 1 };

  const legacyRange = { resistance: [1e-3, 1e6], voltage: [1e-6, 1e3], current: [1e-6, 1], power: [1e-3, 1e3], capacitance: [1e-12, 1], inductance: [1e-9, 1e3] } as const;
  const [min, max] = legacyRange[kind];
  const table = UNIT_OPTIONS[kind].filter((u) => u.factor >= min && u.factor <= max);
  // Choose largest unit whose scaled value >= 1 (or smallest if all < 1)
  for (let i = table.length - 1; i >= 0; i--) {
    const entry = table[i]!;
    if (abs >= entry.factor * 0.999999) {
      return { symbol: entry.label, factor: entry.factor };
    }
  }
  const smallest = table[0]!;
  return { symbol: smallest.label, factor: smallest.factor };
}

export function formatNumber(
  value: number,
  options: { precision?: number; decimalSeparator?: ',' | '.'; trimTrailingZeros?: boolean } = {},
): string {
  if (!Number.isFinite(value)) return 'Indeterminado';
  const precision = options.precision ?? 4;
  const sep = options.decimalSeparator ?? ',';
  const trim = options.trimTrailingZeros ?? true;

  const clean = value;
  const abs = Math.abs(clean);

  let str: string;
  if (clean === 0) {
    str = '0';
  } else if (abs >= 1e6 || abs < 10 ** -precision) {
    str = clean.toPrecision(precision);
  } else {
    // Use significant digits or fixed decimals sensibly
    const fixed = Number(clean.toPrecision(Math.max(precision, 6)));
    str = fixed.toFixed(precision);
    if (trim && str.includes('.')) {
      str = str.replace(/\.?0+$/, '');
    }
  }

  return sep === ',' ? str.replace('.', ',') : str;
}

export function formatQuantity(
  value: number,
  kind: QuantityKind,
  options: FormatOptions = {},
): { formattedNumber: string; unit: string; full: string } {
  if (!Number.isFinite(value)) {
    return { formattedNumber: '—', unit: BASE_SYMBOL[kind], full: '—' };
  }

  let unitObj: { symbol: string; factor: number };
  const pref = options.unitPreference ?? 'auto';

  if (pref === 'auto') {
    unitObj = chooseAutoUnit(value, kind);
  } else if (pref === 'base') {
    unitObj = { symbol: BASE_SYMBOL[kind], factor: 1 };
  } else {
    const resolved = resolveUnit(pref, kind);
    unitObj = resolved ?? { symbol: BASE_SYMBOL[kind], factor: 1 };
  }

  let scaled = value / unitObj.factor;
  if (!Number.isFinite(scaled) || (value !== 0 && scaled === 0)) {
    unitObj = { symbol: BASE_SYMBOL[kind], factor: 1 };
    scaled = value;
  }
  const formattedNumber = formatNumber(scaled, options);
  const full = unitObj.symbol ? `${formattedNumber} ${unitObj.symbol}` : formattedNumber;
  return { formattedNumber, unit: unitObj.symbol, full };
}

/**
 * Formats a value specifically for LaTeX output (using comma decimal for Spanish academic style).
 */
export function formatLatexQuantity(value: number, kind: QuantityKind, precision = 4): string {
  const { formattedNumber, unit } = formatQuantity(value, kind, {
    precision,
    decimalSeparator: ',',
    unitPreference: 'auto',
  });
  const unitTex = unit.split(/([Ωµμ])/).filter(Boolean).map((part) => {
    if (part === 'Ω') return '\\Omega';
    if (part === 'µ' || part === 'μ') return '\\mu';
    return formatLatexText(part);
  }).join('');
  return unitTex ? `${latexDecimal(formattedNumber)}\\,${unitTex}` : latexDecimal(formattedNumber);
}

export function formatLatexText(value: string): string {
  const special: Record<string, string> = {
    '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '$': '\\$',
    '&': '\\&', '#': '\\#', '%': '\\%', '_': '\\_', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}',
  };
  return '\\text{' + Array.from(value, (character) => special[character] ?? character).join('') + '}';
}

function latexDecimal(value: string): string {
  const [mantissa, exponent] = value.split('e');
  const fixed = mantissa!.replace(',', '{,}');
  return exponent === undefined ? fixed : fixed + '\\times 10^{' + Number(exponent) + '}';
}

export function formatLatexNumber(value: number, precision = 4): string {
  return latexDecimal(formatNumber(value, { precision, decimalSeparator: ',' }));
}
