import katex from 'katex';
import { solveCircuitInverse } from '../../core/math/inverseSolver.ts';
import type { MnaSolution } from '../../core/math/mna.ts';
import type { CircuitDiagram } from '../../core/model/types.ts';
import { formatQuantity, parseValueWithUnit } from '../../core/units.ts';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface ExamAnswerInput {
  targetKey: string;
  rawInput: string;
  unit: string;
}

export function renderExerciseExamPanel(
  container: HTMLElement,
  diagram: CircuitDiagram,
  mna: MnaSolution,
  mode: 'exercise' | 'exam',
  examInputs: Record<string, { value: string; unit: string }>,
  callbacks: {
    onApplyInverseSolution: (componentId: string, newValue: number) => void;
    onUpdateComponentKnown: (componentId: string, knownV?: number, knownI?: number, unknownTarget?: 'resistance' | 'voltage' | undefined) => void;
    onExamInputsChange: (inputs: Record<string, { value: string; unit: string }>) => void;
  },
): void {
  if (mode === 'exercise') {
    const inv = solveCircuitInverse(diagram);
    const editableComps = diagram.components.filter((c) => c.type === 'resistor' || c.type === 'voltage_source');

    const compRows = editableComps
      .map((c) => {
        const isUnk = c.unknownTarget !== undefined;
        const kV = c.known?.voltage !== undefined ? String(c.known.voltage).replace('.', ',') : '';
        const kI = c.known?.current !== undefined ? String(c.known.current).replace('.', ',') : '';
        return `
          <div class="card" style="margin-bottom:8px;padding:9px 10px" data-inv-comp="${c.id}">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
              <strong>${esc(c.designator)} (${c.type === 'resistor' ? 'Resistencia' : 'Fuente V'})</strong>
              <label style="font-size:12px;display:flex;align-items:center;gap:4px">
                <input type="checkbox" data-inv-unk="${c.id}" ${isUnk ? 'checked' : ''}/>
                Marcar ${c.type === 'resistor' ? 'R' : 'V'} como incógnita
              </label>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
              <div class="field-group">
                <label>V conocida (ej. 5,45 V)</label>
                <input class="input-ctrl" aria-label="Tensión conocida de ${esc(c.designator)}" data-inv-v="${c.id}" value="${esc(kV)}" placeholder="Opcional"/>
              </div>
              <div class="field-group">
                <label>I conocida (ej. 54,55 mA)</label>
                <input class="input-ctrl" aria-label="Intensidad conocida de ${esc(c.designator)}" data-inv-i="${c.id}" value="${esc(kI)}" placeholder="Opcional"/>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    const invResultHtml = inv.ok
      ? `
        <div class="why-box" style="border-left-color:var(--accent-mint);background:rgba(52,211,153,0.1)">
          <strong>Resultado inverso (${esc(inv.unknownDesignator ?? '')}):</strong>
          ${esc(formatQuantity(inv.solvedValue!, inv.unitKind!).full)}
          ${inv.stepsLatex.map((tex) => `<div class="katex-block" tabindex="0" role="group" aria-label="Expresión matemática desplazable">${katex.renderToString(tex, { displayMode: true, throwOnError: false })}</div>`).join('')}
          <button class="btn btn-mint" data-action="apply-inverse">Aplicar valor al circuito</button>
        </div>
      `
      : `
        <div class="why-box" style="border-left-color:var(--accent-amber);background:rgba(251,191,36,0.1)">
          <strong>Estado del resolvedor inverso:</strong> ${esc(inv.message)}
        </div>
      `;

    container.innerHTML = `
      <h3 style="margin:0 0 6px">Resolución de ejercicio e incógnitas inversas</h3>
      <p style="font-size:12px;color:var(--text-secondary);margin-top:0">
        Introduce valores conocidos (V o I medidas, admite coma decimal española y prefijos como <code>mA</code> o <code>kΩ</code>) y marca una incógnita estructural (R o V) para despejarla de forma determinista.
      </p>
      ${invResultHtml}
      <div style="margin-top:10px">${compRows || '<p>Añade componentes al circuito primero.</p>'}</div>
      <button class="btn btn-primary" data-action="run-inverse-check">Comprobar / Calcular incógnita</button>
    `;

    container.querySelector('[data-action="apply-inverse"]')?.addEventListener('click', () => {
      if (inv.ok && inv.unknownComponentId && inv.solvedValue !== undefined) {
        callbacks.onApplyInverseSolution(inv.unknownComponentId, inv.solvedValue);
      }
    });

    container.querySelector('[data-action="run-inverse-check"]')?.addEventListener('click', () => {
      editableComps.forEach((c) => {
        const unkChecked = (container.querySelector(`[data-inv-unk="${c.id}"]`) as HTMLInputElement | null)?.checked ?? false;
        const rawV = (container.querySelector(`[data-inv-v="${c.id}"]`) as HTMLInputElement | null)?.value.trim() ?? '';
        const rawI = (container.querySelector(`[data-inv-i="${c.id}"]`) as HTMLInputElement | null)?.value.trim() ?? '';
        const parsedV = rawV ? parseValueWithUnit(rawV, 'voltage') : null;
        const parsedI = rawI ? parseValueWithUnit(rawI, 'current') : null;
        const unknownTarget = unkChecked ? (c.type === 'resistor' ? 'resistance' : 'voltage') : undefined;
        callbacks.onUpdateComponentKnown(
          c.id,
          parsedV && parsedV.ok ? parsedV.value : undefined,
          parsedI && parsedI.ok ? parsedI.value : undefined,
          unknownTarget,
        );
      });
    });
    return;
  }

  // EXAM MODE
  if (!mna.ok) {
    container.innerHTML = `<div class="card"><p>El circuito actual no tiene solución única válida para evaluar un examen.</p></div>`;
    return;
  }

  const resistors = mna.branchResults.filter((b) => b.type === 'resistor');
  const questions: Array<{ key: string; label: string; expected: number; kind: 'resistance' | 'voltage' | 'current'; defaultUnit: string; hint: string }> = [];

  if (mna.totalResistance !== null && Number.isFinite(mna.totalResistance)) {
    questions.push({
      key: 'Rt',
      label: 'Resistencia equivalente total (Rt)',
      expected: mna.totalResistance,
      kind: 'resistance',
      defaultUnit: 'Ω',
      hint: 'Reduce primero ramas en paralelo antes de sumar las ramas en serie.',
    });
  }
  if (mna.totalCurrent !== null) {
    questions.push({
      key: 'It',
      label: 'Intensidad total suministrada (It)',
      expected: mna.totalCurrent,
      kind: 'current',
      defaultUnit: 'mA',
      hint: 'Aplica la Ley de Ohm global It = V / Rt cuidando las unidades (A vs mA).',
    });
  }
  for (const r of resistors) {
    questions.push({
      key: `V_${r.componentId}`,
      label: `Tensión en ${r.designator}`,
      expected: Math.abs(r.voltage),
      kind: 'voltage',
      defaultUnit: 'V',
      hint: `Comprueba V = I · R sobre ${r.designator} o las tensiones nodales de sus extremos.`,
    });
    questions.push({
      key: `I_${r.componentId}`,
      label: `Intensidad por ${r.designator}`,
      expected: Math.abs(r.current),
      kind: 'current',
      defaultUnit: 'mA',
      hint: `Aplica I = V / R sobre ${r.designator} o el divisor de corriente.`,
    });
  }

  const rowsHtml = questions
    .map((q) => {
      const saved = examInputs[q.key] ?? { value: '', unit: q.defaultUnit };
      let feedback = '';
      if (saved.value.trim() !== '') {
        const parsed = parseValueWithUnit(`${saved.value} ${saved.unit}`, q.kind, q.defaultUnit);
        if (!parsed.ok) {
          feedback = `<div style="color:var(--accent-red);font-size:11.5px">${esc(parsed.error)}</div>`;
        } else {
          const tol = Math.max(1e-6, Math.abs(q.expected) * 0.01); // 1% academic tolerance
          const isCorrect = Math.abs(parsed.value - q.expected) <= tol;
          feedback = isCorrect
            ? `<div style="color:var(--accent-mint);font-size:11.5px;font-weight:600">✓ Correcto (dentro de tolerancia del 1 %).</div>`
            : `<div style="color:var(--accent-amber);font-size:11.5px">✗ Incorrecto. Pista: ${esc(q.hint)}</div>`;
        }
      }
      return `
        <div class="card" style="margin-bottom:8px;padding:8px 10px">
          <label style="font-size:12px;font-weight:600;display:block;margin-bottom:4px">${esc(q.label)}</label>
          <div style="display:flex;gap:6px">
            <input class="input-ctrl" aria-label="${esc(q.label)}" data-exam-val="${q.key}" value="${esc(saved.value)}" placeholder="Ej: 54,55"/>
            <select class="input-ctrl" style="width:80px" aria-label="Unidad: ${esc(q.label)}" data-exam-unit="${q.key}">
              ${(q.kind === 'resistance' ? ['Ω', 'kΩ', 'MΩ'] : q.kind === 'voltage' ? ['V', 'mV'] : ['mA', 'A', 'µA'])
                .map((u) => `<option value="${u}" ${u === saved.unit ? 'selected' : ''}>${u}</option>`)
                .join('')}
            </select>
          </div>
          ${feedback}
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <h3 style="margin:0 0 6px">Autoevaluación en Modo Examen</h3>
    <p style="font-size:12px;color:var(--text-secondary);margin-top:0">
      Introduce tus respuestas (magnitud con coma o punto decimal) y pulsa <strong>Comprobar respuestas</strong>. Los errores muestran pistas sin revelar el procedimiento completo.
    </p>
    ${rowsHtml}
    <button class="btn btn-primary" data-action="check-exam">Comprobar respuestas</button>
  `;

  container.querySelector('[data-action="check-exam"]')?.addEventListener('click', () => {
    const next: Record<string, { value: string; unit: string }> = {};
    for (const q of questions) {
      const val = (container.querySelector(`[data-exam-val="${q.key}"]`) as HTMLInputElement | null)?.value ?? '';
      const unit = (container.querySelector(`[data-exam-unit="${q.key}"]`) as HTMLSelectElement | null)?.value ?? q.defaultUnit;
      next[q.key] = { value: val, unit };
    }
    callbacks.onExamInputsChange(next);
  });
}
