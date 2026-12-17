import type { CircuitDiagram, NetlistBranch } from '../../core/model/types.ts';
import type { AcCircuitReport } from '../../core/math/acCircuit.ts';
import { abs } from '../../core/math/acLinear.ts';
import { filterSummary, frequencyGrid, phaseOf, readAcProbe, unwrapPhase, type AcProbe,
  type FilterKind, type FrequencyPoint, type SweepScale, type SweepSpec, type VoltageProbe } from '../../core/math/acFrequency.ts';
import type { AcComplex } from '../../core/math/acMna.ts';
import { parseNumericToken } from '../../core/units.ts';

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c]!);
const fmt = (n: number) => Number(n.toPrecision(5)).toString();
const colors = ['#39b9f1', '#f5ad5f', '#69e4ab', '#c19ffc'];
type Series = { label: string; color: string; values: (number | null)[] };
type Vector = { label: string; color: string; z: AcComplex | null };

function phasorPlot(title: string, unit: string, vectors: Vector[]) {
  const max = Math.max(0, ...vectors.map(v => v.z ? abs(v.z) : 0));
  const direction = (z: AcComplex) => max ? [100 + 75 * (z.re / max), 100 - 75 * (z.im / max)] : [100, 100];
  const plot = vectors.flatMap(v => {
    if (!v.z || abs(v.z) === 0) return [];
    const [x, y] = direction(v.z);
    return ['<line x1="100" y1="100" x2="' + x + '" y2="' + y + '" stroke="' + v.color + '" stroke-width="2"/>' +
      '<circle cx="' + x + '" cy="' + y + '" r="3" fill="' + v.color + '"><title>' + esc(v.label) + '</title></circle>'];
  }).join('');
  return '<figure class="ac-figure"><figcaption>' + title + '</figcaption><svg viewBox="0 0 200 200" role="img" aria-label="' + title +
    '"><circle cx="100" cy="100" r="75" fill="none" stroke="currentColor" opacity=".3"/>' +
    '<path d="M17 100H183 M100 17V183" stroke="currentColor" opacity=".35"/>' +
    '<text x="177" y="115">Re</text><text x="107" y="23">Im</text>' + plot + '</svg><p>Radio de referencia: ' +
    (max ? fmt(max) + ' ' + unit : '—') + '</p><ul>' + vectors.map(v =>
      '<li><span style="color:' + v.color + '">' + esc(v.label) + '</span> · ' + (v.z === null ? 'Omitido' :
        fmt(abs(v.z)) + ' ' + unit + (abs(v.z) ? ' ∠ ' + fmt(phaseOf(v.z)) + '°' : ' · fase indefinida')) + '</li>').join('') + '</ul></figure>';
}

function linePlot(title: string, frequencies: number[], lines: Series[], scale: SweepScale) {
  const x = (n: number) => 62 + 390 * n / (frequencies.length - 1);
  const values = lines.flatMap(line => line.values.filter((value): value is number => value !== null && Number.isFinite(value)));
  if (!values.length) return '<p>' + title + ' · sin puntos definidos.</p>';
  const yScale = Math.max(1e-300, ...values.map(Math.abs));
  const min = Math.min(...values) / yScale, max = Math.max(...values) / yScale;
  const y = (v: number) => max === min ? 87 : 157 - 140 * ((v / yScale) - min) / (max - min);
  const paths = lines.map(line => {
    let move = true;
    const dots: string[] = [];
    const path = line.values.map((value, i) => {
      if (value === null || !Number.isFinite(value)) { move = true; return ''; }
      const xx = x(i), yy = y(value);
      const step = (move ? 'M' : 'L') + xx + ' ' + yy;
      dots.push('<circle cx="' + xx + '" cy="' + yy + '" r="2" fill="' + line.color +
        '"><title>' + esc(line.label) + ' · ' + fmt(frequencies[i]!) + ' Hz · ' + fmt(value) + '</title></circle>');
      move = false;
      return step;
    }).join(' ');
    return '<path d="' + path + '" fill="none" stroke="' + line.color + '" stroke-width="1.5"/>' + dots.join('');
  }).join('');
  return '<figure class="ac-figure ac-lineplot"><figcaption>' + title + '</figcaption><svg viewBox="0 0 475 185" role="img" aria-label="' + title + '">' +
    '<path d="M62 15V157H452" fill="none" stroke="currentColor" opacity=".4"/><text x="4" y="22">' + fmt(max * yScale) +
    '</text><text x="4" y="157">' + fmt(min * yScale) + '</text><text x="62" y="177">' + fmt(frequencies[0]!) +
    ' Hz</text><text x="452" y="177" text-anchor="end">' + fmt(frequencies.at(-1)!) + ' Hz</text>' + paths +
    '</svg><p>' + (scale === 'log' ? 'Escala logarítmica · ' : 'Escala lineal · ') + lines.map(line => '<span style="color:' + line.color + '">' + esc(line.label) + '</span>').join(' · ') + '</p></figure>';
}

const sweepControls = ['ac-start', 'ac-end', 'ac-count', 'ac-scale', 'ac-filter'] as const;
const voltageControls = ['ac-in-plus', 'ac-in-minus', 'ac-out-plus', 'ac-out-minus'] as const;
const currentControls = ['ac-current-1', 'ac-current-2'] as const;
export type AcFrequencyState = {
  sweep?: string[]; topology?: string; voltages?: string[]; currents?: Array<string | null>;
};
export function mountAcFrequencyPanel(host: HTMLElement, diagram: CircuitDiagram, report: AcCircuitReport, state: AcFrequencyState = {}): () => void {
  const nodes = report.netlist.nodes;
  const nodeOptions = (selected: number) => nodes.map(node =>
    '<option value="' + node.id + '"' + (node.id === selected ? ' selected' : '') + '>N' + node.id + '</option>').join('');
  const input = report.netlist.branches.find(b => b.component.type === 'ac_voltage_source');
  const output = report.netlist.branches.find(b => b.component.type === 'voltmeter' && b.component.designator === 'OUT');
  const nodeSelect = (id: string, label: string, selected: number) => '<label for="' + id + '">' + label +
    '<select class="input-ctrl" id="' + id + '">' + nodeOptions(selected) + '</select></label>';
  const currentTitle = (branch: NetlistBranch) => 'I(' + branch.component.designator + ') N' + branch.nodeA + '→N' + branch.nodeB;
  const currentOptions = '<option value="">Ninguna</option>' + report.netlist.branches.map((b, i) => '<option value="' + i + '">' +
    esc(currentTitle(b)) + '</option>').join('');
  if (nodes.length < 2) {
    host.innerHTML = '<p>Añade un circuito AC con al menos dos nodos.</p>';
    return () => {};
  }
  host.innerHTML = '<h3>Fasores y respuesta en frecuencia</h3>' +
    '<p>Se comparan las tensiones diferenciales y hasta dos corrientes. Bode calcula Vsal/Vent con todas las fuentes activas, ' +
    'a sus fases y amplitudes configuradas. En redes con varias fuentes es una relación de la respuesta observada.</p>' +
    '<div class="ac-control-grid">' +
    nodeSelect('ac-in-plus', 'Entrada +', input?.nodeA ?? nodes[1]!.id) +
    nodeSelect('ac-in-minus', 'Entrada −', input?.nodeB ?? 0) +
    nodeSelect('ac-out-plus', 'Salida +', output?.nodeA ?? nodes.at(-1)!.id) +
    nodeSelect('ac-out-minus', 'Salida −', output?.nodeB ?? 0) +
    '<label>Corriente 1<select class="input-ctrl" id="ac-current-1">' + currentOptions + '</select></label>' +
    '<label>Corriente 2<select class="input-ctrl" id="ac-current-2">' + currentOptions + '</select></label></div>' +
    '<div id="ac-phasors" class="ac-phasors"></div><h4>Barrido y Bode</h4>' +
    '<div class="ac-control-grid"><label>Inicio (Hz)<input class="input-ctrl" id="ac-start" value="10" inputmode="decimal"></label>' +
    '<label>Fin (Hz)<input class="input-ctrl" id="ac-end" value="10000" inputmode="decimal"></label>' +
    '<label>Puntos<input class="input-ctrl" id="ac-count" value="101" inputmode="numeric"></label>' +
    '<label>Escala<select class="input-ctrl" id="ac-scale"><option value="log">Logarítmica</option><option value="linear">Lineal</option></select></label>' +
    '<label>Estimación de filtro<select class="input-ctrl" id="ac-filter"><option value="">Sin estimación</option>' +
    '<option value="low">Paso bajo</option><option value="high">Paso alto</option><option value="band">Paso banda</option>' +
    '<option value="notch">Rechazo de banda</option></select></label></div>' +
    '<div class="ac-actions"><button class="btn btn-primary" id="ac-run-sweep">Ejecutar barrido</button>' +
    '<button class="btn" id="ac-cancel-sweep" disabled>Cancelar barrido</button></div>' +
    '<p id="ac-sweep-status" role="status"></p><div id="ac-sweep-output"></div>';
  const field = (id: string) => host.querySelector<HTMLInputElement | HTMLSelectElement>('#' + id)!;
  const status = host.querySelector('#ac-sweep-status')!;
  const sweepOutput = host.querySelector('#ac-sweep-output')!;
  const run = host.querySelector<HTMLButtonElement>('#ac-run-sweep')!;
  const cancel = host.querySelector<HTMLButtonElement>('#ac-cancel-sweep')!;
  const topology = JSON.stringify(nodes.map(n => [n.id, n.isGround, n.connections
    .map(c => JSON.stringify([c.componentId, c.terminalId])).sort()]));
  const restore = (id: string, value: string | undefined) => {
    const input = field(id);
    if (value !== undefined && (input.tagName === 'INPUT' || Array.from((input as HTMLSelectElement).options).some(o => o.value === value))) {
      input.value = value;
    }
  };
  if (report.netlist.branches.length) field('ac-current-1').value = '0';
  if (state.sweep) sweepControls.forEach((id, i) => restore(id, state.sweep![i]));
  if (state.topology === topology) {
    voltageControls.forEach((id, i) => restore(id, state.voltages?.[i]));
    currentControls.forEach((id, i) => {
      const componentId = state.currents?.[i];
      if (componentId === undefined) return;
      const index = report.netlist.branches.findIndex(branch => branch.component.id === componentId);
      restore(id, index < 0 ? '' : String(index));
    });
  } else if (state.topology) {
    status.textContent = 'Cambió la conexión del circuito. Revisa las sondas antes de repetir el barrido.';
  }
  const saveControls = () => {
    state.sweep = sweepControls.map(id => field(id).value);
    state.topology = topology;
    state.voltages = voltageControls.map(id => field(id).value);
    state.currents = currentControls.map(id => {
      const value = field(id).value;
      return value ? report.netlist.branches[Number(value)]?.component.id ?? null : null;
    });
  };
  let renderCompleted: (() => void) | null = null;
  let worker: Worker | null = null;
  let revision = 0;
  const stop = () => {
    revision++;
    worker?.terminate();
    worker = null;
    run.disabled = false;
    cancel.disabled = true;
  };

  const references = () => {
    const voltage = (id: string): VoltageProbe => ({
      kind: 'voltage', positive: Number(field(id + '-plus').value), negative: Number(field(id + '-minus').value),
    });
    const inputProbe = voltage('ac-in'), outputProbe = voltage('ac-out');
    const label = (name: string, p: VoltageProbe) => name + ' N' + p.positive + ' − N' + p.negative;
    const probes: AcProbe[] = [inputProbe, outputProbe];
    const labels = [label('Entrada', inputProbe), label('Salida', outputProbe)];
    for (const id of ['ac-current-1', 'ac-current-2']) {
      const value = field(id).value;
      if (!value) continue;
      const branch = report.netlist.branches[Number(value)]!;
      if (probes.some(p => p.kind === 'current' && p.branch === branch.component.id)) continue;
      probes.push({ kind: 'current', branch: branch.component.id });
      labels.push(currentTitle(branch));
    }
    return { inputProbe, outputProbe, probes, labels };
  };
  const drawPhasors = () => {
    const { probes, labels } = references();
    const vectors = probes.map((probe, i) => ({ label: labels[i]!, color: colors[i]!, z: readAcProbe(report, probe) }));
    host.querySelector('#ac-phasors')!.innerHTML = (report.kind === 'ready' ?
      '<p>Fasores a ' + fmt(report.frequency) + ' Hz</p>' :
      '<p>' + esc(report.message) + ' Puedes explorar otras frecuencias en el barrido.</p>') +
      phasorPlot('Tensiones', 'V RMS', vectors.slice(0, 2)) +
      (vectors.length > 2 ? phasorPlot('Corrientes', 'A RMS', vectors.slice(2)) : '');
  };

  const invalidate = () => {
    saveControls();
    renderCompleted = null;
    stop();
    sweepOutput.textContent = '';
    status.textContent = '';
    drawPhasors();
  };
  host.querySelectorAll('select').forEach(element => element.addEventListener('change', () => {
    if (element.id !== 'ac-filter') { invalidate(); return; }
    saveControls();
    renderCompleted?.();
  }));
  host.querySelectorAll('input').forEach(element => element.addEventListener('input', () => {
    const running = worker !== null;
    saveControls();
    renderCompleted = null;
    stop();
    sweepOutput.textContent = '';
    status.textContent = running ? 'Barrido cancelado al editar el intervalo o la resolución.' : '';
  }));
  cancel.addEventListener('click', () => {
    renderCompleted = null;
    stop();
    sweepOutput.textContent = '';
    status.textContent = 'Barrido cancelado.';
  });

  run.addEventListener('click', () => {
    saveControls();
    renderCompleted = null;
    stop();
    sweepOutput.textContent = '';
    const request = revision;
    const { inputProbe, outputProbe, probes, labels } = references();
    const spec: SweepSpec = {
      start: parseNumericToken(field('ac-start').value) ?? NaN,
      end: parseNumericToken(field('ac-end').value) ?? NaN,
      count: parseNumericToken(field('ac-count').value) ?? NaN,
      scale: field('ac-scale').value as SweepScale, input: inputProbe, output: outputProbe, probes,
    };
    const started = performance.now();
    try {
      frequencyGrid(spec);
      worker = new Worker(new URL('../../core/math/acSweep.worker.ts', import.meta.url), { type: 'module' });
      run.disabled = true;
      cancel.disabled = false;
      status.textContent = 'Preparando barrido…';
      worker.addEventListener('error', () => {
        if (revision !== request) return;
        stop();
        status.textContent = 'No se pudo ejecutar el barrido en segundo plano.';
      });
      worker.addEventListener('message', (event: MessageEvent<
        { kind: 'progress'; done: number } | { kind: 'error'; message: string } |
        { kind: 'complete'; points: FrequencyPoint[]; elapsed: number }
      >) => {
        if (revision !== request) return;
        const data = event.data;
        if (data.kind === 'progress') {
          status.textContent = 'Resolviendo ' + data.done + ' de ' + spec.count + ' puntos…';
          return;
        }
        stop();
        if (data.kind === 'error') { status.textContent = data.message; return; }
        const { points, elapsed } = data;
        const frequencies = points.map(p => p.frequency);
        const series = probes.map((_, i) => ({
          label: labels[i]!, color: colors[i]!, values: points.map(p => p.values[i] ? abs(p.values[i]!) : null),
        }));
        const finite = points.filter(p => p.transfer.kind === 'finite').length;
        const zeroInput = points.filter(p => p.transfer.kind === 'zero-input').length;
        const zeroOutput = points.filter(p => p.transfer.kind === 'zero-output').length;
        const diagnostics = new Map<string, number>();
        for (const point of points) {
          if (point.diagnostic) diagnostics.set(point.diagnostic, (diagnostics.get(point.diagnostic) ?? 0) + 1);
        }
        renderCompleted = () => {
          const filter = field('ac-filter').value as FilterKind | '';
          const summary = filter ? filterSummary(points, filter, spec.scale) : null;
          sweepOutput.innerHTML = linePlot('Tensiones (V RMS)', frequencies, series.slice(0, 2), spec.scale) +
          (series.length > 2 ? linePlot('Corrientes (A RMS)', frequencies, series.slice(2), spec.scale) : '') +
          linePlot('Bode · ganancia (dB)', frequencies, [{ label: '20 log₁₀ |Vsal/Vent|', color: colors[0]!,
            values: points.map(p => p.transfer.kind === 'finite' ? p.transfer.db : null) }], spec.scale) +
          linePlot('Bode · fase (°)', frequencies, [{ label: 'Fase de Vsal/Vent', color: colors[1]!,
            values: unwrapPhase(points.map(p => p.transfer.kind === 'finite' ? p.transfer.phase : null)) }], spec.scale) +
          '<p>Bode: ' + finite + ' puntos finitos, ' + zeroInput + ' con entrada nula, ' + zeroOutput +
          ' con salida nula (−∞ dB, fase indefinida) y ' + (points.length - finite - zeroInput - zeroOutput) +
          ' no disponibles. Las trazas se interrumpen en los puntos omitidos.</p>' +
          (diagnostics.size ? '<ul aria-label="Diagnósticos del barrido">' + [...diagnostics].map(([message, count]) =>
            '<li>' + count + ' muestra(s): ' + esc(message) + '</li>').join('') + '</ul>' : '') +
          (filter ? '<p>' + (summary ? 'Cortes estimados: ' + summary.crossings.map(f => fmt(f) + ' Hz').join(' y ') +
            ' a −3 dB del máximo muestreado.' +
            (summary.width !== null ? ' Ancho estimado: ' + fmt(summary.width) + ' Hz.' : '') +
            (summary.sampledCenter !== null ? ' Extremo muestreado: ' + fmt(summary.sampledCenter) + ' Hz.' : '') :
            'No se pueden identificar cortes únicos del tipo elegido en este intervalo.') +
            ' Los cortes se interpolan en la escala de frecuencia elegida entre muestras válidas.</p>' : '');
        };
        renderCompleted();
        // Measure after the browser has had a frame to lay out the plotted result.
        const renderedRevision = revision;
        status.textContent = 'Barrido completado · ' + points.length + ' puntos.';
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (revision !== renderedRevision || !status.isConnected) return;
          status.textContent = 'Barrido completado · ' + points.length + ' puntos · ' +
            fmt(performance.now() - started) + ' ms hasta presentar (' + fmt(elapsed) + ' ms de cálculo).';
        }));
      });
      worker.postMessage({ diagram, spec });
    } catch (error) {
      stop();
      status.textContent = error instanceof Error ? error.message : 'El barrido no se pudo iniciar.';
    }
  });
  drawPhasors();
  return () => { saveControls(); stop(); };
}
