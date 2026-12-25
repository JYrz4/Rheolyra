import type { AcCircuitReport } from '../../core/math/acCircuit.ts';
import { passiveImmittance } from '../../core/math/acCircuit.ts';
import type { AcComplex } from '../../core/math/acMna.ts';
import { abs } from '../../core/math/acLinear.ts';

const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const number = (value: number) => value === 0 ? '0' : Number(value.toPrecision(6)).toString();
const angle = (value: AcComplex) => abs(value) === 0 ? '—' : number(Math.atan2(value.im, value.re) * 180 / Math.PI);
const rectangular = (value: AcComplex) => number(value.re) + (value.im < 0 ? ' − j' : ' + j') + number(Math.abs(value.im));
const polar = (value: AcComplex) => number(abs(value)) + ' ∠ ' + angle(value);

const headings = ['Componente', 'Bornes A→B', '|V| RMS (V) ∠ °', '|I| RMS (A) ∠ °', 'Z (Ω)', 'Y (S)', 'P (W)', 'Q (var)', '|S| (VA)', 'Factor de potencia'];

function magnitudeRows(report: Extract<AcCircuitReport, {kind: 'ready'}>): string[][] {
  const values = new Map(report.result.branches.map(row => [row.id, row]));
  return report.netlist.branches.map(({component, nodeA, nodeB}) => {
    const row = values.get(component.id)!;
    const zi = passiveImmittance(component.type, component.value, report.frequency);
    const apparent = abs(row.power);
    const flags = report.result.diagnostics;
    const voltageUnresolved = flags.unresolvedBranchVoltages.has(row.id);
    const currentUnresolved = flags.unresolvedBranchCurrents.has(row.id);
    const powerUnresolved = voltageUnresolved || currentUnresolved;
    const uncertainty = apparent * ((flags.powerRelativeUncertainty.get(row.id) ?? 0) + 8 * Number.EPSILON);
    const power = (value: number, exactZero: boolean) => powerUnresolved ? '—' :
      exactZero || apparent === 0 ? '0' : Math.abs(value) <= uncertainty ? '—' : number(value);
    const p = power(row.power.re, component.type === 'capacitor' || component.type === 'inductor');
    return [
      component.designator, 'N' + nodeA + ' → N' + nodeB, voltageUnresolved ? '—' : polar(row.voltage), currentUnresolved ? '—' : polar(row.current),
      zi ? rectangular(zi.impedance) : '—', zi ? rectangular(zi.admittance) : '—',
      p, power(row.power.im, component.type === 'resistor'), powerUnresolved ? '—' : number(apparent),
      apparent && p !== '—' ? number(Math.min(1, Math.abs(row.power.re) / apparent)) : '—',
    ];
  });
}

function table(headers: string[], rows: string[][]) {
  return '<div class="ac-table-scroll" tabindex="0" role="region" aria-label="Tabla desplazable de corriente alterna"><table class="ac-table"><thead><tr>' + headers.map(cell =>
    '<th scope="col">' + escape(cell) + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map(row => '<tr>' + row.map(cell => '<td>' + escape(cell) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
}

export function acPanelHtml(report: AcCircuitReport, tab: 'steps' | 'table' | 'diagnostics' | 'mode_panel'): string {
  const title = '<h3>Corriente alterna · ' + number(report.frequency) + ' Hz</h3>';
  const notes = report.netlist.diagnostics.map(item => '<li>' + escape(item.message) + '</li>').join('');
  if (report.kind !== 'ready') {
    return title + '<p role="status">' + escape(report.message) + '</p>' + (tab === 'diagnostics' && notes ? '<ul>' + notes + '</ul>' : '');
  }
  if (tab === 'mode_panel') return title + '<p>Ejercicios inversos y exámenes automáticos disponibles en DC.</p>';
  const diagnostics = report.result.diagnostics;
  if (tab === 'diagnostics') {
    return title + '<p>Residuos relativos. KCL ' + number(diagnostics.relativeKcl) +
      ' · tensión ' + number(diagnostics.relativeVoltageResidual) + ' · potencia ' + number(diagnostics.relativePowerImbalance) +
      '.</p><p>Condición equilibrada ≈ ' + number(diagnostics.balancedCondition) +
      ' · indicador local máximo ≈ ' + number(diagnostics.parameterRoundoffIndicator) + '.</p><ul>' + notes + '</ul>';
  }
  const nodes = [...report.result.voltages].map(([id, value]) => report.result.diagnostics.unresolvedVoltages.has(id)
    ? ['N' + id, '—', '—'] : ['N' + id, rectangular(value), polar(value)]);
  if (tab === 'table') {
    const rows = magnitudeRows(report);
    return title + '<h4>Nodos respecto a N0</h4>' +
      table(['Nodo', 'Fasor (V RMS)', '|V| RMS (V) ∠ °'], nodes) +
      '<h4>Ramas e instrumentos</h4>' + table(headings.slice(0, 4), rows.map(row => row.slice(0, 4))) +
      '<h4>Impedancia y potencia</h4>' +
      table([headings[0]!, ...headings.slice(4)], rows.map(row => [row[0]!, ...row.slice(4)])) +
      '<p>— indica un valor no aplicable o indistinguible del cero a la precisión del cálculo.</p>';
  }
  const balances = report.netlist.nodes.filter(node => !node.isGround).map(node => {
    const terms = report.netlist.branches.flatMap(({ component, nodeA, nodeB }) =>
      nodeA === nodeB ? [] : nodeA === node.id ? ['+ I(' + component.designator + ')'] :
      nodeB === node.id ? ['− I(' + component.designator + ')'] : []);
    return ['N' + node.id, terms.join(' ') + ' = 0'];
  });
  return title + '<ol><li>Identificar los nodos y la referencia N0. Las corrientes se orientan de A hacia B.</li>' +
    '<li>Calcular ω = 2πf = ' + number(2 * Math.PI * report.frequency) + ' rad/s. Para R, L y C, Z es R, jωL y 1/(jωC), respectivamente.</li>' +
    '<li>Formar KCL con las admitancias Y = 1/Z. Cada fuente ideal de tensión añade Vₐ − Vᵦ = E y una corriente incógnita. ' +
    'En ramas de baja impedancia el sistema puede resolver I directamente con Vₐ − Vᵦ = ZI.</li>' +
    '<li>Resolver el sistema complejo con LU y reconstruir fasores de rama. Calcular S = V·conj(I), con signo pasivo para P y Q.</li>' +
    '<li>Comprobar el cierre eléctrico y la sensibilidad de las magnitudes antes de presentar la solución.</li></ol>' +
    table(['Nodo', 'Ecuación de corriente'], balances) + table(['Nodo', 'Fasor calculado (V RMS)', '|V| RMS (V) ∠ °'], nodes);
}

export function acCsv(report: Extract<AcCircuitReport, {kind: 'ready'}>): string {
  // Neutralize formula prefixes in the only editable text column.
  const safeLabel = (label: string) => /^[\s]*[=+@-]/.test(label) ? "'" + label : label;
  const quote = (value: string) => '"' + value.replace(/"/g, '""') + '"';
  return [['Frecuencia (Hz)', ...headings], ...magnitudeRows(report).map(row =>
    [String(report.frequency), safeLabel(row[0]!), ...row.slice(1)])].map(row => row.map(quote).join(',')).join('\r\n');
}
