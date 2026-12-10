import { knownBranchMagnitudes, type MagnitudeOrigin, type MnaSolution } from './math/mna.ts';
import { BASE_UNITS, MAGNITUDE_KINDS, formatPresentedQuantity, type MagnitudeKind, type PresentationFormat, type PresentedQuantity } from './presentation.ts';

export interface MagnitudeCell extends PresentedQuantity { origin: MagnitudeOrigin }
export interface MagnitudeRow {
  id: string | null;
  designator: string;
  type: string;
  cells: Record<MagnitudeKind, MagnitudeCell>;
  energyRole: 'entrega' | 'absorbe' | 'neutro' | null;
}
export const COMPONENT_LABELS: Record<string, string> = {
  resistor: 'Resistencia', voltage_source: 'Fuente V', current_source: 'Fuente I',
  switch: 'Interruptor', ground: 'Tierra', ammeter: 'Amperímetro', voltmeter: 'Voltímetro',
};
function cell(value: number | null | undefined, kind: MagnitudeKind, origin: MagnitudeOrigin, format: PresentationFormat): MagnitudeCell {
  if (value === Infinity && kind === 'resistance' && origin === 'No aplicable') {
    return { formattedNumber: '∞', unit: 'Ω', full: '∞ Ω', origin };
  }
  if (origin === 'Inválido' || origin === 'No aplicable' || origin === 'Indeterminado' || value == null || !Number.isFinite(value)) {
    return { formattedNumber: '—', unit: BASE_UNITS[kind], full: '—', origin: origin === 'Calculado' || origin === 'Dato conocido' ? 'Indeterminado' : origin };
  }
  return { ...formatPresentedQuantity(value, kind, format), origin };
}
export function magnitudeRows(solution: MnaSolution, format: PresentationFormat): MagnitudeRow[] {
  const solved = new Map(solution.branchResults.map((result) => [result.componentId, result]));
  const rows: MagnitudeRow[] = solution.netlist.branches.map(({ component }) => {
    const result = solved.get(component.id);
    const known = result ? undefined : knownBranchMagnitudes(component);
    const invalid = solution.invalidBranchMagnitudes;
    const cells = {} as MagnitudeRow['cells'];
    for (const kind of MAGNITUDE_KINDS) {
      const value = result ? result[kind] : known?.[kind];
      let origin: MagnitudeOrigin = 'Indeterminado';
      if (result) origin = result.origins[kind];
      else if (invalid?.componentId === component.id && invalid.quantities.includes(kind)) origin = 'Inválido';
      else if (kind === 'resistance' && (value === undefined || (value === Infinity && component.type !== 'resistor'))) origin = 'No aplicable';
      else if (value != null) origin = Number.isFinite(value) && !(kind === 'resistance' && component.type === 'resistor' && value <= 0) ? 'Dato conocido' : 'Inválido';
      cells[kind] = cell(value, kind, origin, format);
    }
    return { id: component.id, designator: component.designator, type: component.type, cells, energyRole: result?.energyRole ?? null };
  });
  if (solution.totalResistance !== null && Number.isFinite(solution.totalResistance) && solution.totalCurrent !== null && Number.isFinite(solution.totalCurrent)) {
    rows.push({ id: null, designator: 'TOTAL', type: 'total', energyRole: null, cells: {
      resistance: cell(solution.totalResistance, 'resistance', 'Calculado', format),
      voltage: cell(null, 'voltage', 'No aplicable', format),
      current: cell(solution.totalCurrent, 'current', 'Calculado', format),
      power: cell(solution.totalPowerAbsorbed, 'power', Number.isFinite(solution.totalPowerAbsorbed) ? 'Calculado' : 'Indeterminado', format),
    } });
  }
  return rows;
}
