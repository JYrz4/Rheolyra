import type { MnaSolution } from '../core/math/mna.ts';
import { magnitudeRows } from '../core/magnitudePresentation.ts';
import { MAGNITUDE_KINDS, type PresentationFormat } from '../core/presentation.ts';

/** Neutralize spreadsheet formula injection; preserve strictly numeric negatives. */
export function sanitizeCsvCell(raw: string): string {
  const s = String(raw ?? '');
  const trimmed = s.trim();
  const isStrictNumeric = /^-?\d+(?:[.,]\d+)?(?:[eE][+-]?\d+)?$/.test(trimmed);
  const normalized = s.normalize('NFKC');
  const beginsWithControl = /^[\p{Zs}\p{Cf}]*\p{Cc}/u.test(normalized);
  const formula = /^[\s\p{Cc}\p{Cf}]*[=+\-@|]/u.test(normalized);
  const safe = beginsWithControl || (formula && !isStrictNumeric) ? "'" + s : s;
  return `"${safe.replace(/"/g, '""')}"`;
}
const TYPE_LABELS: Record<string, string> = {
  resistor: 'Resistencia', voltage_source: 'Fuente de tensión DC', current_source: 'Fuente de corriente DC',
  switch: 'Interruptor', ground: 'Tierra', ammeter: 'Amperímetro ideal', voltmeter: 'Voltímetro ideal',
};
export function buildResultsCsv(solution: MnaSolution, unitPreference: PresentationFormat = 'auto'): string {
  const rows: string[][] = [[
    'Identificador', 'Componente', 'Resistencia', 'Unidad_R', 'Tension', 'Unidad_V', 'Intensidad', 'Unidad_I', 'Potencia', 'Unidad_P',
    'Origen_R', 'Origen_V', 'Origen_I', 'Origen_P', 'Balance_Energetico',
  ]];
  for (const row of magnitudeRows(solution, unitPreference)) {
    rows.push([
      row.designator, row.id === null ? 'Equivalente total' : TYPE_LABELS[row.type] ?? row.type,
      ...MAGNITUDE_KINDS.flatMap(kind => [row.cells[kind].formattedNumber, row.cells[kind].unit]),
      ...MAGNITUDE_KINDS.map(kind => row.cells[kind].origin),
      row.id === null ? 'Balance neto = 0' : row.energyRole === 'entrega' ? 'Entrega energía' : row.energyRole === 'absorbe' ? 'Absorbe energía' : row.energyRole ? 'Neutro' : '—',
    ]);
  }
  // Retain original BOM, separator, quoting, headers and CRLF.
  return '\uFEFF' + rows.map(row => row.map(sanitizeCsvCell).join(';')).join('\r\n');
}
