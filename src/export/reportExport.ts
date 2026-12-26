import katex from 'katex';
import type { CircuitDiagram } from '../core/model/types.ts';
import type { ResolutionReport } from '../core/math/stepGenerator.ts';
import { compactLongNumbers, MAGNITUDE_KINDS, statementValues, stepDigitsOf, type PresentationFormat } from '../core/presentation.ts';
import { COMPONENT_LABELS, magnitudeRows } from '../core/magnitudePresentation.ts';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderTex(tex: string): string {
  try {
    return katex.renderToString(tex, {
      displayMode: true,
      throwOnError: false,
      trust: false,
      maxSize: 500,
      maxExpand: 100,
    });
  } catch {
    return `<code>${esc(tex)}</code>`;
  }
}

/**
 * Generates clean HTML for the academic report containing all 8 required sections:
 * 1. Enunciado, 2. Circuito, 3. Valores conocidos, 4. Fórmulas, 5. Operaciones,
 * 6. Resultados, 7. Tabla de magnitudes, 8. Comprobaciones.
 */
export function buildAcademicReportHtml(
  diagram: CircuitDiagram,
  report: ResolutionReport,
  standaloneSvg: string,
  unitPreference: PresentationFormat = 'auto',
): string {
  const full = stepDigitsOf(unitPreference) === 'full';
  const data = statementValues(diagram.components);
  const tex = (source: string) => renderTex(full ? source : compactLongNumbers(source, true, data));
  const text = (source: string) => esc(full ? source : compactLongNumbers(source, false, data));
  const sec1 = report.sections.find((s) => s.stepNumber === 1);
  const sec5 = report.sections.find((s) => s.stepNumber === 5);
  const sec6 = report.sections.find((s) => s.stepNumber === 6);
  const sec7 = report.sections.find((s) => s.stepNumber === 7);
  const sec8 = report.sections.find((s) => s.stepNumber === 8);
  const sec9 = report.sections.find((s) => s.stepNumber === 9);
  const sec10 = report.sections.find((s) => s.stepNumber === 10);
  // Do not reformat operands or reconstruct reductions from display preferences.
  const calculation = [...(sec6?.latexBlocks ?? []), ...(sec7?.latexBlocks ?? [])];

  const tableRows = magnitudeRows(report.mna, unitPreference).map((row) => {
    const role = row.id === null ? 'P_ent = P_abs' : row.energyRole === 'entrega' ? 'Entrega' : row.energyRole === 'absorbe' ? 'Absorbe' : row.energyRole ? 'Neutro' : '—';
    const cells = MAGNITUDE_KINDS.map(kind => {
      const c = row.cells[kind];
      return `<td class="num">${esc(c.full)}<small class="magnitude-origin">${esc(c.origin)}</small></td>`;
    }).join('');
    return `<tr><td><strong>${esc(row.designator)}</strong></td><td>${esc(row.id === null ? 'Red equivalente' : COMPONENT_LABELS[row.type] ?? row.type)}</td>${cells}<td>${role}</td></tr>`;
  }).join('');

  return `
    <article class="academic-report">
      <header class="report-header">
        <div>
          <p class="report-kicker">RHEOLYRA — LABORATORIO INTERACTIVO DE ELECTRÓNICA</p>
          <h1>${esc(diagram.name)}</h1>
          <p class="report-meta">Método: <strong>${esc(report.chosenMethodLabel)}</strong> · Norma: ${esc(diagram.standard)} · Fecha: ${new Date().toLocaleDateString('es-ES')}</p>
        </div>
      </header>

      <section class="report-sec">
        <h2>1. Enunciado</h2>
        <p>${esc(diagram.description || 'Análisis completo de circuito lineal en corriente continua (DC) con verificación de leyes de Kirchhoff y balance energético.')}</p>
      </section>

      <section class="report-sec">
        <h2>2. Esquema del circuito</h2>
        <div class="report-svg-wrap">${standaloneSvg}</div>
      </section>

      <section class="report-sec">
        <h2>3. Valores conocidos</h2>
        <ul>${(sec1?.bullets ?? []).map((b) => `<li>${text(b)}</li>`).join('')}</ul>
      </section>

      <section class="report-sec">
        <h2>4. Fórmulas empleadas</h2>
        <div class="report-math-list">${(sec5?.latexBlocks ?? []).map(tex).join('')}</div>
      </section>

      <section class="report-sec">
        <h2>5. Sustitución y operaciones</h2>
        <p>Valores y operaciones en SI, independientes de la tabla. ≈ indica aproximación numérica. ${full ? 'Cada valor se muestra con la precisión completa del motor.' : 'Los valores calculados largos se abrevian a 6 cifras significativas; el motor opera en doble precisión.'}</p>
        <div class="report-math-list">${calculation.map(tex).join('')}</div>
        <ul>${(sec7?.bullets ?? []).map((b) => `<li>${text(b)}</li>`).join('')}</ul>
      </section>

      <section class="report-sec">
        <h2>6. Resultados e interpretación de signos</h2>
        <div class="report-math-list">${(sec8?.latexBlocks ?? []).map(tex).join('')}</div>
        <ul>${(sec8?.bullets ?? []).map((b) => `<li>${text(b)}</li>`).join('')}</ul>
        <ul>${(sec9?.bullets ?? []).map((b) => `<li>${text(b)}</li>`).join('')}</ul>
      </section>

      <section class="report-sec">
        <h2>7. Tabla de magnitudes</h2>
        <p>${unitPreference === 'si-exact' ? 'Unidades base SI, sin redondeo de presentación.' : 'Unidades y precisión de presentación seleccionadas.'} Los valores redondeados de esta tabla no se utilizan como operandos de las operaciones.</p>
        <table class="report-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Componente</th>
              <th>Resistencia</th>
              <th>Tensión</th>
              <th>Intensidad</th>
              <th>Potencia</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
      </section>

      <section class="report-sec">
        <h2>8. Comprobaciones de conservación</h2>
        <p>${text(sec10?.summary ?? '')}</p>
        <div class="report-math-list">${(sec10?.latexBlocks ?? []).map(tex).join('')}</div>
        <ul>${(sec10?.bullets ?? []).map((b) => `<li>${text(b)}</li>`).join('')}</ul>
      </section>
    </article>
  `;
}
