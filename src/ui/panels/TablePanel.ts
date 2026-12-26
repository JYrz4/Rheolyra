import type { MnaSolution } from '../../core/math/mna.ts';
import { COMPONENT_LABELS, magnitudeRows } from '../../core/magnitudePresentation.ts';
import { BASE_UNITS, MAGNITUDE_KINDS, defaultPresentation, normalizePresentation, presetUnits, unitChoices, type MagnitudeKind, type PresentationPreferences, type UnitPreset } from '../../core/presentation.ts';
import type { DisplayUnitPreference } from '../../core/units.ts';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const KIND_LABELS = { resistance: 'Resistencia', voltage: 'Tensión', current: 'Intensidad', power: 'Potencia' } as const;
function option(value: string, label: string, selected: string): string {
  return `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`;
}
function currentPreset(prefs: PresentationPreferences): string {
  return (['auto', 'si', 'class'] as const).find((preset) => {
    const units = presetUnits(preset);
    return MAGNITUDE_KINDS.every((kind) => (prefs.units[kind] === 'base' ? BASE_UNITS[kind] : prefs.units[kind]) === (units[kind] === 'base' ? BASE_UNITS[kind] : units[kind]));
  }) ?? 'custom';
}
interface CommonOptions { selectedComponentId: string | null; onSelectComponent: (id: string) => void; onCopyTable: () => void }
type TableOptions = CommonOptions & ({ presentation: PresentationPreferences; onPresentationChange: (prefs: PresentationPreferences) => void } | {
  unitPreference: DisplayUnitPreference; onUnitPreferenceChange: (pref: DisplayUnitPreference) => void;
});
const tableState = new WeakMap<object, { prefs: PresentationPreferences; preset: string; options: TableOptions }>();
export function renderTablePanel(container: HTMLElement, solution: MnaSolution, options: TableOptions): void {
  const prefs = 'presentation' in options ? options.presentation : normalizePresentation({ ...defaultPresentation(), units: Object.fromEntries(MAGNITUDE_KINDS.map(k => [k, options.unitPreference === 'base' || unitChoices(k).includes(options.unitPreference) ? options.unitPreference : 'base'])) });
  const format = 'presentation' in options ? prefs : options.unitPreference;
  const detailsOpen = container.querySelector<HTMLDetailsElement>('[data-magnitude-details]')?.open ?? false;
  const activeElement = container.ownerDocument?.activeElement ?? null;
  const focused = activeElement && container.contains(activeElement) ? activeElement as HTMLElement : null;
  const focusAction = focused?.dataset?.action;
  const focusKind = focused?.dataset?.kind;
  const diagnostic = solution.ok ? '' : `<div class="card"><h3>Sin solución numérica verificable</h3><p style="color:var(--accent-amber)">${esc(solution.errorSummary ?? 'Revisa los diagnósticos del circuito.')}</p></div>`;
  const rowsHtml = magnitudeRows(solution, format).map((row) => {
    const total = row.id === null;
    const role = total ? 'P_ent = P_abs' : row.energyRole === 'entrega' ? '<span class="role-entrega">Entrega</span>' : row.energyRole === 'absorbe' ? '<span class="role-absorbe">Absorbe</span>' : row.energyRole ? 'Neutro' : '—';
    const cells = MAGNITUDE_KINDS.map((kind) => {
      const c = row.cells[kind];
      return `<td class="num">${esc(c.full)}<small class="magnitude-origin">${esc(c.origin)}</small></td>`;
    }).join('');
    const units = MAGNITUDE_KINDS.map(k => row.cells[k]).filter(c => c.formattedNumber !== '—').map(c => c.unit).join('/') || '—';
    return `<tr ${total ? 'style="background:rgba(56,189,248,0.08);font-weight:700"' : `class="is-row-clickable ${options.selectedComponentId === row.id ? 'is-row-active' : ''}" data-row-comp="${esc(row.id!)}"`}>
      <td><strong>${esc(row.designator)}</strong></td><td>${esc(total ? 'Red equivalente' : COMPONENT_LABELS[row.type] ?? row.type)}</td>${cells}<td>${esc(units)}</td><td>${role}</td></tr>`;
  }).join('');
  const preset = currentPreset(prefs);
  const minimum = prefs.precisionMode === 'decimals' ? 0 : 1;
  const precisionOptions = Array.from({length:13-minimum},(_,i) => option(String(i+minimum),String(i+minimum),String(prefs.precision))).join('');
  const unitValue = (kind: MagnitudeKind) => prefs.units[kind] === 'base' ? BASE_UNITS[kind] : prefs.units[kind];
  const copyLabel = `Copiar tabla${prefs.exportMode === 'si' ? ' (SI)' : ''}`;
  const tableHtml = `<table class="mag-table"><thead><tr><th>Identificador</th><th>Componente</th><th>Resistencia</th><th>Tensión</th><th>Intensidad</th><th>Potencia</th><th>Unidad</th><th>Estado</th></tr></thead><tbody>${rowsHtml}</tbody></table>`;
  tableState.set(container, { prefs, preset, options });
  // Controls stay in the DOM across data refreshes: a rebuild between mousedown and
  // mouseup (e.g. an inspector change committed on blur) would swallow the user's click.
  const shell = container.querySelector<HTMLElement>('[data-table-controls]');
  const diagnosticHost = container.querySelector<HTMLElement>('[data-table-diagnostic]');
  const tableHost = container.querySelector<HTMLElement>('.mag-table-wrap');
  if (shell && diagnosticHost && tableHost) {
    diagnosticHost.innerHTML = diagnostic;
    tableHost.innerHTML = tableHtml;
    const set = (action: string, value: string) => { const s = shell.querySelector<HTMLSelectElement>(`[data-action="${action}"]`); if (s && s.value !== value) s.value = value; };
    set('table-unit-preset', preset);
    for (const kind of MAGNITUDE_KINDS) { const s = shell.querySelector<HTMLSelectElement>(`[data-action="table-unit-kind"][data-kind="${kind}"]`); if (s && s.value !== unitValue(kind)) s.value = unitValue(kind); }
    set('table-precision-mode', prefs.precisionMode);
    const precision = shell.querySelector<HTMLSelectElement>('[data-action="table-precision"]');
    if (precision && precision.options[0]?.value !== String(minimum)) precision.innerHTML = precisionOptions;
    set('table-precision', String(prefs.precision));
    set('table-notation', prefs.notation);
    set('table-export-mode', prefs.exportMode);
    const copy = shell.querySelector('[data-action="copy-table"]');
    if (copy && copy.textContent !== copyLabel) copy.textContent = copyLabel;
  } else {
  container.innerHTML = `<div data-table-diagnostic>${diagnostic}</div>
    <div data-table-controls>
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;flex-wrap:wrap">
      <label>Unidades <select class="input-ctrl" style="width:auto" data-action="table-unit-preset" aria-label="Configuración rápida de unidades">
        ${option('custom', 'Personalizada', preset)}${option('auto', 'Automático', preset)}${option('si', 'SI (Ω, V, A, W)', preset)}${option('class', 'Clase (Ω, V, mA, mW)', preset)}
      </select></label>
      <button class="btn" data-action="copy-table" title="Copia CSV según el modo de exportación">${copyLabel}</button>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">
      ${MAGNITUDE_KINDS.map(kind => `<label style="flex:1 1 95px;min-width:0;font-size:11.5px">${KIND_LABELS[kind]}<select class="input-ctrl" data-action="table-unit-kind" data-kind="${kind}" aria-label="Unidad de ${KIND_LABELS[kind].toLowerCase()}">${unitChoices(kind).map(u => option(u, u === 'auto' ? 'Auto' : u, unitValue(kind))).join('')}</select></label>`).join('')}
    </div>
    <details data-magnitude-details ${detailsOpen ? 'open' : ''} style="margin-bottom:8px">
      <summary style="cursor:pointer;color:var(--text-muted);font-size:12px">Precisión, notación y exportación</summary>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px">
        <label style="flex:1 1 130px;font-size:11.5px">Precisión<select class="input-ctrl" data-action="table-precision-mode">${option('decimals','Decimales',prefs.precisionMode)}${option('significant','Cifras significativas',prefs.precisionMode)}</select></label>
        <label style="flex:1 1 60px;font-size:11.5px">Número de cifras<select class="input-ctrl" data-action="table-precision">${precisionOptions}</select></label>
        <label style="flex:1 1 110px;font-size:11.5px">Notación<select class="input-ctrl" data-action="table-notation">${option('decimal','Decimal',prefs.notation)}${option('scientific','Científica',prefs.notation)}${option('engineering','Ingeniería',prefs.notation)}</select></label>
        <label style="flex:1 1 140px;font-size:11.5px">Copia / CSV / informe<select class="input-ctrl" data-action="table-export-mode">${option('display','Como en la tabla',prefs.exportMode)}${option('si','SI sin redondeo',prefs.exportMode)}</select></label>
      </div>
      <p style="font-size:11.5px;color:var(--text-muted)">Auto elige un prefijo para cada valor. Decimales fija las posiciones tras la coma; cifras significativas conserva los dígitos útiles. Ingeniería usa exponentes múltiplos de 3. Si un valor no nulo se redondearía a cero o su representación decimal fuera demasiado larga, se muestra en científica. En límites numéricos puede usarse SI para evitar desbordamiento. Estas opciones no cambian el circuito ni sus cálculos. Los datos del enunciado y las operaciones de los pasos e informe usan SI sin redondeo de presentación; ≈ indica resultados aproximados.</p>
    </details>
    </div>
    <div class="mag-table-wrap" tabindex="0" role="region" aria-label="Tabla desplazable de magnitudes">${tableHtml}</div>
    <p style="font-size:11.5px;color:var(--text-muted);margin-top:8px">Haz clic en cualquier fila para resaltar y centrar el componente en el esquema. Convención pasiva: P &lt; 0 indica que la fuente entrega energía. — = sin valor numérico aplicable o verificable.</p>`;
  // Handlers read the latest render state: the controls outlive the render that created them.
  const current = () => tableState.get(container)!;
  const update = (patch: Partial<PresentationPreferences>) => {
    const { prefs: latest, options: opts } = current();
    if ('presentation' in opts) opts.onPresentationChange(normalizePresentation({ ...latest, ...patch }));
  };
  const bind = (action: string, fn: (s: HTMLSelectElement) => void) => container.querySelectorAll<HTMLSelectElement>(`[data-action="${action}"]`).forEach(s => s.addEventListener('change', () => fn(s)));
  bind('table-unit-preset', s => {
    const { preset: latestPreset, options: opts } = current();
    if (s.value === 'custom') { s.value = latestPreset; return; }
    if ('presentation' in opts) update({ units: presetUnits(s.value as UnitPreset) });
    else opts.onUnitPreferenceChange(s.value === 'si' ? 'base' : s.value === 'class' ? 'mA' : 'auto');
  });
  bind('table-unit-kind', s => {
    const { prefs: latest, options: opts } = current();
    const kind = s.dataset.kind as MagnitudeKind;
    if ('presentation' in opts) update({ units: { ...latest.units, [kind]: s.value } });
    else opts.onUnitPreferenceChange(s.value as DisplayUnitPreference);
  });
  bind('table-precision-mode', s => update({ precisionMode: s.value as PresentationPreferences['precisionMode'] }));
  bind('table-precision', s => update({ precision: Number(s.value) }));
  bind('table-notation', s => update({ notation: s.value as PresentationPreferences['notation'] }));
  bind('table-export-mode', s => update({ exportMode: s.value as PresentationPreferences['exportMode'] }));
  container.querySelector('[data-action="copy-table"]')?.addEventListener('click', () => current().options.onCopyTable());
  }
  container.querySelectorAll('tr[data-row-comp]').forEach(row => row.addEventListener('click', () => { const id = row.getAttribute('data-row-comp'); if (id) options.onSelectComponent(id); }));
  if (focusAction) Array.from(container.querySelectorAll<HTMLElement>('[data-action]')).find(el => el.dataset.action === focusAction && el.dataset.kind === focusKind)?.focus({ preventScroll: true });
}
