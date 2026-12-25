import { PRODUCT_NAME } from '../../branding.ts';
import katex from 'katex';
import type { ResolutionMethodId, ResolutionReport } from '../../core/math/stepGenerator.ts';
import { renderReductionSnapshotSvg } from '../../editor/symbols.ts';
import { type DisplayUnitPreference } from '../../core/units.ts';
import { compactLongNumbers, formatDidacticQuantity, formatDidacticNumber, statementValues, stepDigitsOf, type PresentationFormat } from '../../core/presentation.ts';

/** What each method does and when a student should pick it. */
export const METHOD_HELP: Record<ResolutionMethodId, string> = {
  auto: `${PRODUCT_NAME} elige el método más didáctico que el circuito admite: reducción serie-paralelo si es posible; si no, aplica el método general que admite el circuito.`,
  series_parallel: 'Agrupa resistencias en serie y en paralelo hasta una resistencia equivalente y vuelve atrás con la ley de Ohm. Solo sirve con una fuente y sin puentes.',
  nodal: 'Escribe la ley de corrientes (KCL) en cada nodo respecto a la referencia. Una fuente de tensión entre dos nodos forma un supernodo.',
  mesh: 'Asigna una corriente a cada malla y aplica la ley de tensiones (KVL). Conviene en circuitos planos con fuentes de tensión.',
  superposition: 'Resuelve con una sola fuente activa cada vez (las de tensión en cortocircuito, las de corriente abiertas) y suma los resultados. La potencia no se superpone.',
  thevenin_norton: 'Sustituye la red vista desde dos terminales por una fuente con su resistencia interna. Elige los terminales A y B.',
  mna: 'Método matricial general: plantea KCL en los nodos y las ecuaciones de las fuentes de tensión. Resuelve cualquier red lineal con solución única.',
};

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderLatex(tex: string): string {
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

export interface StepsPanelState {
  method: ResolutionMethodId;
  guidedMode: boolean;
  guidedVisibleSteps: number; // 1..10
  theveninNodes: [number, number];
  unitPref: DisplayUnitPreference;
  presentation?: PresentationFormat;
  examRevealSolution: boolean;
  isExamMode: boolean;
}

export function renderStepsPanel(
  container: HTMLElement,
  report: ResolutionReport,
  state: StepsPanelState,
  callbacks: {
    onMethodChange: (method: ResolutionMethodId) => void;
    onGuidedStepChange: (count: number) => void;
    onTheveninNodesChange: (a: number, b: number) => void;
    onRevealExamSolution: () => void;
    onStepDigitsChange?: (digits: 'compact' | 'full') => void;
    onOpenHelp?: () => void;
    onOpenExamples?: () => void;
  },
): void {
  if (report.mna.diagnostics.some((d) => d.code === 'EMPTY_CIRCUIT')) {
    container.innerHTML = `
      <section class="card getting-started" data-empty-guide>
        <h3>Empieza a construir tu circuito</h3>
        <ol>
          <li>Elige un componente en la paleta (Resistencia, Fuente V…) y haz clic en la cuadrícula. <kbd>R</kbd> lo gira antes de colocarlo.</li>
          <li>Une los terminales con <strong>Cable ortogonal (W)</strong>: clic en un terminal y clic en otro.</li>
          <li>Coloca una <strong>Tierra</strong> en el nodo de referencia y ajusta los valores en el inspector.</li>
        </ol>
        <p>La resolución paso a paso, la tabla y los diagnósticos aparecerán aquí al instante.</p>
        <div class="getting-started-actions">
          <button class="btn btn-primary" data-action="open-examples">Ver ejemplos resueltos</button>
          <button class="btn" data-action="open-help">Abrir la guía</button>
        </div>
      </section>`;
    container.querySelector('[data-action="open-examples"]')?.addEventListener('click', () => callbacks.onOpenExamples?.());
    container.querySelector('[data-action="open-help"]')?.addEventListener('click', () => callbacks.onOpenHelp?.());
    return;
  }

  if (state.isExamMode && !state.examRevealSolution) {
    container.innerHTML = `
      <div class="card">
        <h3>Modo Examen Activo</h3>
        <p style="color:var(--text-secondary)">El procedimiento detallado permanece oculto mientras introduces y compruebas tus propias respuestas en la pestaña <strong>Ejercicio / Examen</strong>.</p>
        <button class="btn btn-primary" data-action="reveal-exam-sol">Revelar solución completa paso a paso</button>
      </div>
    `;
    container.querySelector('[data-action="reveal-exam-sol"]')?.addEventListener('click', () => {
      callbacks.onRevealExamSolution();
    });
    return;
  }

  const full = stepDigitsOf(state.presentation) === 'full';
  const data = statementValues(report.mna.netlist.branches.map((b) => b.component));
  const shownTex = (tex: string) => (full ? tex : compactLongNumbers(tex, true, data));
  const shownText = (text: string) => (full ? text : compactLongNumbers(text, false, data));
  const selectedMethod = report.applicableMethods.find((m) => m.id === state.method);
  const methodHelp = `<p class="method-help" data-method-help>${esc(METHOD_HELP[state.method])}${
    selectedMethod && !selectedMethod.applicable ? ` <strong>No aplicable aquí:</strong> ${esc(selectedMethod.reason)}` : ''}</p>`;

  const methodOptions = [
    `<option value="auto" ${state.method === 'auto' ? 'selected' : ''}>Automático (${esc(report.chosenMethodLabel)})</option>`,
    ...report.applicableMethods.map(
      (m) =>
        `<option value="${m.id}" ${state.method === m.id ? 'selected' : ''} ${!m.applicable ? 'disabled' : ''}>${esc(m.label)}${!m.applicable ? ' (no aplicable)' : ''}</option>`,
    ),
  ].join('');

  const nodes = report.mna.netlist.nodes;
  const thSelector =
    state.method === 'thevenin_norton' || report.chosenMethod === 'thevenin_norton'
      ? `
        <div style="display:flex;gap:6px;align-items:center;margin-top:6px;flex-wrap:wrap">
          <span style="font-size:11.5px;color:var(--text-muted)">Terminales (A, B):</span>
          <select class="input-ctrl" style="width:auto" data-action="th-a" aria-label="Terminal A de Thévenin">
            ${nodes.map((n) => `<option value="${n.id}" ${n.id === state.theveninNodes[0] ? 'selected' : ''}>${esc(n.name)}</option>`).join('')}
          </select>
          <select class="input-ctrl" style="width:auto" data-action="th-b" aria-label="Terminal B de Thévenin">
            ${nodes.map((n) => `<option value="${n.id}" ${n.id === state.theveninNodes[1] ? 'selected' : ''}>${esc(n.name)}</option>`).join('')}
          </select>
        </div>
      `
      : '';

  const guidedBar = state.guidedMode
    ? `
      <div class="alert-banner" style="margin-bottom:10px;border-radius:6px;border:1px solid var(--accent-cyan);background:rgba(56,189,248,0.08)">
        <span>Aprendizaje guiado: mostrando <strong>${state.guidedVisibleSteps} de ${report.sections.length}</strong> pasos.</span>
        <div style="display:flex;gap:4px">
          <button class="btn" data-action="guided-prev" ${state.guidedVisibleSteps <= 1 ? 'disabled' : ''}>Anterior</button>
          <button class="btn btn-primary" data-action="guided-next" ${state.guidedVisibleSteps >= report.sections.length ? 'disabled' : ''}>Siguiente paso</button>
          <button class="btn" data-action="guided-all">Ver todo</button>
        </div>
      </div>
    `
    : '';

  const visibleSections = state.guidedMode
    ? report.sections.slice(0, state.guidedVisibleSteps)
    : report.sections;

  const pagedContent = new Map<number, { total: number; render: (start: number, end: number) => string; perPage: number }>();
  const paged = <T>(items: T[], render: (item: T) => string, label: string, perPage: number, inline = perPage) => {
    if (!items.length) return '';
    if (items.length <= inline) return items.map(render).join('');
    const id = pagedContent.size;
    pagedContent.set(id, { total: items.length, perPage, render: (start, end) => items.slice(start, end).map(render).join('') });
    return `<details data-procedure-page="${id}">
      <summary>${label} (${items.length})</summary>
      <div data-page-items></div>
      <button class="btn" type="button" data-page-prev>Anterior</button>
      <span data-page-status aria-live="polite"></span>
      <button class="btn" type="button" data-page-next>Siguiente</button>
    </details>`;
  };

  const cardsHtml = visibleSections
    .map((sec) => {
      const whyHtml =
        state.guidedMode && sec.whyNote
          ? `<div class="why-box"><strong>¿Por qué se aplica?</strong> ${esc(sec.whyNote)}</div>`
          : '';
      const mathBlock = (tex: string) => '<div class="katex-block" tabindex="0" role="group" aria-label="Expresión matemática desplazable">' + renderLatex(shownTex(tex)) + '</div>';
      const split = sec.reopenBlockStart ?? sec.latexBlocks.length;
      const latexHtml = paged(sec.latexBlocks.slice(0, split), mathBlock, 'Ver ecuaciones', 12);
      const reopenHtml = split < sec.latexBlocks.length
        ? '<h4>Volver a las ramas originales</h4>' + paged(sec.latexBlocks.slice(split), mathBlock, 'Ver cálculos de cada rama', 12) : '';

      const bullet = (value: string) => `<li style="margin-bottom:3px">${esc(shownText(value))}</li>`;
      const bulletsHtml = sec.bullets.length <= 16
        ? `<ul>${sec.bullets.map(bullet).join('')}</ul>`
        : paged(sec.bullets, (value) => `<p>${esc(shownText(value))}</p>`, 'Ver detalle', 16);
      const snapshotsHtml = paged(sec.reductionSnapshots ?? [], (step) => `<div class="mini-eq-wrap">
        <p>Reducción ${step.kind === 'parallel' ? 'en paralelo' : 'en serie'}:
          <strong>${esc(step.resultLabel)}</strong> ≈
          ${esc(shownText(formatDidacticQuantity(step.resultResistance, 'resistance').full))}</p>
        <p>${step.kind === 'parallel' ? 'Las ramas comparten los dos nodos.' : 'El nodo intermedio no tiene otra derivación.'}</p>
        <details><summary>Ver circuito antes de reducir</summary>
          ${renderReductionSnapshotSvg(step, report.seriesParallel?.sourceLabel, report.seriesParallel?.sourceType, true)}
        </details>
        ${renderReductionSnapshotSvg(step, report.seriesParallel?.sourceLabel, report.seriesParallel?.sourceType)}
      </div>`, 'Ver esquemas de reducción', 1, 4);

      let matrixHtml = '';
      if (sec.matrixData && sec.matrixData.matrixA.length <= 40) {
        const md = sec.matrixData;
        const rows = md.matrixA
          .map(
            (r, i) => `
            <tr>
              <th scope="row">F${i + 1}</th>
              ${r.map((v) => `<td class="num" title="${formatDidacticNumber(v)}">${shownText(formatDidacticNumber(v))}</td>`).join('')}
              <td class="num" style="border-left:2px solid var(--border-strong)" title="${formatDidacticNumber(md.vectorB[i]!)}">${shownText(formatDidacticNumber(md.vectorB[i]!))}</td>
            </tr>
          `,
          )
          .join('');
        matrixHtml = `
          <div class="mag-table-wrap" tabindex="0" role="region" aria-label="Tabla desplazable de magnitudes" style="margin-top:8px">
            <table class="mag-table">
              <caption>Matriz inicial del sistema</caption>
              <thead><tr><th>Ecuación</th>${md.unknownLabels.map((l) => `<th>${esc(l)}</th>`).join('')}<th>RHS</th></tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        `;
      }

      return `
        <section class="step-card" data-step-num="${sec.stepNumber}">
          <div class="step-card-header">
            <span class="step-num">${sec.stepNumber}</span>
            <span class="step-title">${esc(sec.title)}</span>
          </div>
          <p class="step-summary">${esc(shownText(sec.summary))}</p>
          ${whyHtml}
          ${latexHtml}
          ${snapshotsHtml}
          ${reopenHtml}
          ${matrixHtml}
          ${bulletsHtml}
        </section>
      `;
    })
    .join('');

  container.innerHTML = `
    <div style="margin-bottom:10px;padding:8px 10px;background:var(--bg-panel);border:1px solid var(--border-subtle);border-radius:6px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <label for="lesson-method" style="font-size:11.5px;color:var(--text-muted)">Método matemático:</label>
        <select class="input-ctrl" style="flex:1;min-width:210px" id="lesson-method" data-action="method-select">
          ${methodOptions}
        </select>
      </div>
      ${methodHelp}
      ${thSelector}
      <div class="step-digits-row">
        <label>Cifras en los cálculos
          <select class="input-ctrl" data-action="step-digits">
            <option value="compact" ${full ? '' : 'selected'}>6 significativas</option>
            <option value="full" ${full ? 'selected' : ''}>Todas (doble precisión)</option>
          </select>
        </label>
        <span>${full ? 'Se muestra cada valor tal como lo guarda el motor.' : 'Los valores calculados largos se abrevian; el motor conserva la doble precisión.'}</span>
      </div>
    </div>
    ${guidedBar}
    ${cardsHtml}
  `;

  container.querySelectorAll<HTMLDetailsElement>('[data-procedure-page]').forEach((details) => {
    const source = pagedContent.get(Number(details.dataset.procedurePage))!;
    const items = details.querySelector<HTMLElement>('[data-page-items]')!;
    const prev = details.querySelector<HTMLButtonElement>('[data-page-prev]')!;
    const next = details.querySelector<HTMLButtonElement>('[data-page-next]')!;
    const status = details.querySelector<HTMLElement>('[data-page-status]')!;
    let page = 0;
    const update = () => {
      const start = page * source.perPage;
      const end = Math.min(start + source.perPage, source.total);
      items.innerHTML = source.render(start, end);
      prev.disabled = page === 0;
      next.disabled = end === source.total;
      status.textContent = `${start + 1}–${end} de ${source.total}`;
    };
    details.addEventListener('toggle', () => { if (details.open && !items.hasChildNodes()) update(); });
    prev.addEventListener('click', () => { page--; update(); });
    next.addEventListener('click', () => { page++; update(); });
  });

  container.querySelector('[data-action="method-select"]')?.addEventListener('change', (ev) => {
    callbacks.onMethodChange((ev.target as HTMLSelectElement).value as ResolutionMethodId);
  });

  container.querySelector('[data-action="step-digits"]')?.addEventListener('change', (ev) => {
    callbacks.onStepDigitsChange?.((ev.target as HTMLSelectElement).value === 'full' ? 'full' : 'compact');
  });

  container.querySelector('[data-action="th-a"]')?.addEventListener('change', () => {
    const a = Number((container.querySelector('[data-action="th-a"]') as HTMLSelectElement).value);
    const b = Number((container.querySelector('[data-action="th-b"]') as HTMLSelectElement).value);
    callbacks.onTheveninNodesChange(a, b);
  });
  container.querySelector('[data-action="th-b"]')?.addEventListener('change', () => {
    const a = Number((container.querySelector('[data-action="th-a"]') as HTMLSelectElement).value);
    const b = Number((container.querySelector('[data-action="th-b"]') as HTMLSelectElement).value);
    callbacks.onTheveninNodesChange(a, b);
  });

  container.querySelector('[data-action="guided-prev"]')?.addEventListener('click', () => {
    callbacks.onGuidedStepChange(Math.max(1, state.guidedVisibleSteps - 1));
  });
  container.querySelector('[data-action="guided-next"]')?.addEventListener('click', () => {
    callbacks.onGuidedStepChange(Math.min(report.sections.length, state.guidedVisibleSteps + 1));
  });
  container.querySelector('[data-action="guided-all"]')?.addEventListener('click', () => {
    callbacks.onGuidedStepChange(report.sections.length);
  });
}
