import { solveSeriesAc } from '../../tools/acSeries.ts';
import katex from 'katex';
import { formatQuantity, parseNumericToken, parseValueWithUnit, type QuantityKind } from '../../core/units.ts';
import { FORMULA_SHEET, GLOSSARY_TERMS, PRACTICE_EXERCISES } from '../../tools/academicContent.ts';
import {
  computeCurrentDivider,
  computeEquivalentList,
  computeOhmWheel,
  computeVoltageDivider,
} from '../../tools/calculators.ts';
import { decode4Bands, decode5Bands, renderResistorColorSvg, RESISTOR_COLORS } from '../../tools/resistorColors.ts';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderToolsPanel(container: HTMLElement): void {
  const digitColors = RESISTOR_COLORS.filter((c) => c.digit !== undefined);
  const multColors = RESISTOR_COLORS.filter((c) => c.multiplier !== undefined);
  const tolColors = RESISTOR_COLORS.filter((c) => c.tolerance !== undefined);

  const mkOpts = (list: typeof RESISTOR_COLORS, def: string) =>
    list.map((c) => `<option value="${c.id}" ${c.id === def ? 'selected' : ''}>${esc(c.label)}</option>`).join('');

  container.innerHTML = `
    <h2 style="margin:0 0 12px">Herramientas complementarias de laboratorio</h2>
    <section class="card" aria-labelledby="ac-title">
      <h3 id="ac-title">Experimento de corriente alterna · RLC serie</h3>
      <p>Régimen sinusoidal permanente. La fuente es la referencia de fase y sus valores son eficaces (RMS).</p>
      <div class="cards-grid">
        <label>Resistencia R (Ω)<input class="input-ctrl" id="ac-r" type="number" value="100" min="0"></label>
        <label>Inductancia L (H)<input class="input-ctrl" id="ac-l" type="number" value="0.1" min="0"></label>
        <label>Capacidad C (F)<input class="input-ctrl" id="ac-c" type="number" value="0.00001" min="0"></label>
        <label>Frecuencia (Hz)<input class="input-ctrl" id="ac-f" type="number" value="50" min="0"></label>
        <label>Tensión RMS (V)<input class="input-ctrl" id="ac-v" type="number" value="12" min="0"></label>
      </div>
      <button class="btn btn-primary" id="ac-calculate">Calcular fasores</button>
      <div id="ac-result" role="status" aria-live="polite"></div>
    </section>
    <div class="cards-grid">
      <!-- 1. Resistor color code -->
      <section class="card">
        <h3>Código de colores de resistencias (4 y 5 bandas)</h3>
        <div style="margin-bottom:6px">
          <select class="input-ctrl" id="rc-mode" aria-label="Número de bandas" style="width:auto">
            <option value="4">4 bandas</option>
            <option value="5">5 bandas</option>
          </select>
        </div>
        <div id="rc-svg-host" style="margin:6px 0"></div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:5px">
          <select class="input-ctrl" id="rc-b1" aria-label="Primera banda">${mkOpts(digitColors, 'brown')}</select>
          <select class="input-ctrl" id="rc-b2" aria-label="Segunda banda">${mkOpts(digitColors, 'black')}</select>
          <select class="input-ctrl" id="rc-b3" aria-label="Tercera banda" style="display:none">${mkOpts(digitColors, 'black')}</select>
          <select class="input-ctrl" id="rc-mult" aria-label="Banda multiplicadora">${mkOpts(multColors, 'brown')}</select>
          <select class="input-ctrl" id="rc-tol" aria-label="Banda de tolerancia">${mkOpts(tolColors, 'gold')}</select>
        </div>
        <div id="rc-out" style="margin-top:8px;font-family:var(--font-mono);color:var(--accent-mint);font-weight:700"></div>
      </section>

      <!-- 2. Unit & Prefix Converter -->
      <section class="card">
        <h3>Conversor de unidades y prefijos eléctricos</h3>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:8px">
          <div class="field-group">
            <label for="conv-kind">Magnitud</label>
            <select class="input-ctrl" id="conv-kind">
              <option value="resistance">Resistencia (Ω, kΩ, MΩ)</option>
              <option value="voltage">Tensión (mV, V, kV)</option>
              <option value="current">Corriente (µA, mA, A)</option>
              <option value="power">Potencia (mW, W, kW)</option>
            </select>
          </div>
          <div class="field-group">
            <label for="conv-input">Valor con prefijo (ej. 4,7 kΩ)</label>
            <input class="input-ctrl" id="conv-input" value="4,7 kΩ"/>
          </div>
        </div>
        <div id="conv-out" style="font-family:var(--font-mono);font-size:12px"></div>
      </section>

      <!-- 3. Ohm & Power Calculator -->
      <section class="card">
        <h3>Calculadora de Ley de Ohm y Potencia</h3>
        <p style="font-size:11.5px;color:var(--text-secondary);margin-top:0">Introduce exactamente 2 magnitudes (en V, A, Ω, W).</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
          <div class="field-group"><label for="ohm-v">Tensión V (V)</label><input class="input-ctrl" id="ohm-v" placeholder="12"/></div>
          <div class="field-group"><label for="ohm-i">Intensidad I (A)</label><input class="input-ctrl" id="ohm-i" placeholder=""/></div>
          <div class="field-group"><label for="ohm-r">Resistencia R (Ω)</label><input class="input-ctrl" id="ohm-r" placeholder="220"/></div>
          <div class="field-group"><label for="ohm-p">Potencia P (W)</label><input class="input-ctrl" id="ohm-p" placeholder=""/></div>
        </div>
        <button class="btn btn-primary" id="ohm-calc-btn" style="margin-top:8px">Calcular</button>
        <div id="ohm-out" style="margin-top:8px;font-family:var(--font-mono);font-size:12px"></div>
      </section>

      <!-- 4. Equivalent Resistance -->
      <section class="card">
        <h3>Resistencia equivalente rápida</h3>
        <div class="field-group" style="margin-bottom:6px">
          <label for="eq-list">Valores en Ω separados por ; (ej. 200; 300)</label>
          <input class="input-ctrl" id="eq-list" value="200; 300"/>
        </div>
        <div style="display:flex;gap:6px">
          <button class="btn btn-primary" id="eq-series">Serie</button>
          <button class="btn btn-mint" id="eq-parallel">Paralelo</button>
        </div>
        <div id="eq-out" style="margin-top:8px;font-family:var(--font-mono);font-weight:700;color:var(--accent-mint)"></div>
      </section>

      <!-- 5. Dividers -->
      <section class="card">
        <h3>Divisor de tensión y de corriente</h3>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:5px;margin-bottom:8px">
          <div class="field-group"><label for="div-src">V_in / I_t</label><input class="input-ctrl" id="div-src" value="12"/></div>
          <div class="field-group"><label for="div-r1">R1 (Ω)</label><input class="input-ctrl" id="div-r1" value="100"/></div>
          <div class="field-group"><label for="div-r2">R2 (Ω)</label><input class="input-ctrl" id="div-r2" value="200"/></div>
        </div>
        <div style="display:flex;gap:6px">
          <button class="btn btn-primary" id="div-v-btn">Divisor tensión</button>
          <button class="btn" id="div-i-btn">Divisor corriente</button>
        </div>
        <div id="div-out" style="margin-top:8px;font-family:var(--font-mono);font-size:12px"></div>
      </section>

      <!-- 6. Practice exercises -->
      <section class="card">
        <h3>Ejercicios de práctica verificables</h3>
        ${PRACTICE_EXERCISES.map(
          (ex) => `
          <div style="border-top:1px solid var(--border-subtle);padding-top:6px;margin-top:6px">
            <strong style="font-size:12.5px">${esc(ex.title)}</strong>
            <p style="font-size:11.5px;color:var(--text-secondary);margin:3px 0">${esc(ex.prompt)}</p>
            <div style="display:flex;gap:5px">
              <input class="input-ctrl" data-prac-in="${ex.id}" aria-label="Respuesta (${ex.unitHint})" placeholder="Respuesta (${ex.unitHint})"/>
              <button class="btn" data-prac-check="${ex.id}">Verificar</button>
            </div>
            <div data-prac-msg="${ex.id}" style="font-size:11.5px;margin-top:3px"></div>
          </div>
        `,
        ).join('')}
      </section>
    </div>

    <!-- Formula Sheet -->
    <h3 style="margin:18px 0 8px">Formulario técnico</h3>
    <div class="cards-grid">
      ${FORMULA_SHEET.map(
        (f) => `
        <div class="card">
          <h3>${esc(f.title)}</h3>
          <div class="katex-block" tabindex="0" role="group" aria-label="Expresión matemática desplazable">${katex.renderToString(f.latex, { displayMode: true, throwOnError: false, trust: false, maxSize: 500, maxExpand: 100 })}</div>
          <p style="font-size:11.5px;color:var(--text-muted);margin:0">${esc(f.notes)}</p>
        </div>
      `,
      ).join('')}
    </div>

    <!-- Glossary -->
    <h3 style="margin:18px 0 8px">Glosario eléctrico</h3>
    <div class="card">
      <input class="input-ctrl" id="gloss-search" aria-label="Filtrar término del glosario" placeholder="Filtrar término..." style="max-width:280px;margin-bottom:8px"/>
      <div id="gloss-list">
        ${GLOSSARY_TERMS.map(
          (g) => `
          <div data-gloss-item style="padding:5px 0;border-bottom:1px solid var(--border-subtle)">
            <strong>${esc(g.term)}</strong> <span class="badge">${esc(g.symbol)}</span> <span class="badge">${esc(g.unit)}</span>
            <div style="font-size:12px;color:var(--text-secondary)">${esc(g.definition)}</div>
          </div>
        `,
        ).join('')}
      </div>
    </div>
  `;

  container.querySelector('#ac-calculate')?.addEventListener('click', () => {
    const output = container.querySelector<HTMLElement>('#ac-result')!;
    const number = (id: string) => {
      const field = container.querySelector<HTMLInputElement>(id)!;
      return field.value.trim() ? field.valueAsNumber : NaN;
    };
    try {
      const r = number('#ac-r');
      const result = solveSeriesAc(r, number('#ac-l'), number('#ac-c'), number('#ac-f'), number('#ac-v'));
      if (result.sensitive) {
        output.textContent = 'Sensibilidad alta cerca de la resonancia. Se omiten las cifras del experimento.';
        return;
      }
      const fmt = (value: number) => value.toPrecision(5);
      output.textContent = 'XL = ' + fmt(result.xl) + ' Ω; XC = ' + fmt(result.xc) + ' Ω; Z = ' + fmt(r) + ' + j(' + fmt(result.x) + ') Ω; |Z| = ' + fmt(result.magnitude) + ' Ω. I = ' + fmt(result.current) + ' A RMS ∠ ' + fmt(result.phaseDeg) + '°. P = ' + fmt(result.active) + ' W; Q = ' + fmt(result.reactive) + ' var; S = ' + fmt(result.apparent) + ' VA; factor de potencia = ' + fmt(result.powerFactor) + '. ' + (result.resonanceHz === null ? 'Sin resonancia LC.' : 'Resonancia ideal: ' + fmt(result.resonanceHz) + ' Hz.');
    } catch (error) {
      output.textContent = error instanceof Error ? error.message : 'No se pudo calcular.';
    }
  });


  container.querySelectorAll('#ac-title ~ div input').forEach(field => field.addEventListener('input', () => {
    container.querySelector('#ac-result')!.textContent = '';
  }));

  // Wire up Resistor Color Code
  const updateColorCode = () => {
    const mode = (container.querySelector('#rc-mode') as HTMLSelectElement).value;
    const b1 = (container.querySelector('#rc-b1') as HTMLSelectElement).value;
    const b2 = (container.querySelector('#rc-b2') as HTMLSelectElement).value;
    const b3El = container.querySelector('#rc-b3') as HTMLSelectElement;
    const mult = (container.querySelector('#rc-mult') as HTMLSelectElement).value;
    const tol = (container.querySelector('#rc-tol') as HTMLSelectElement).value;
    b3El.style.display = mode === '5' ? 'block' : 'none';

    const ids = mode === '4' ? [b1, b2, mult, tol] : [b1, b2, b3El.value, mult, tol];
    const hexes = ids.map((id) => RESISTOR_COLORS.find((c) => c.id === id)?.hex ?? '#000');
    container.querySelector('#rc-svg-host')!.innerHTML = renderResistorColorSvg(hexes);

    const decoded = mode === '4' ? decode4Bands(b1, b2, mult, tol) : decode5Bands(b1, b2, b3El.value, mult, tol);
    const out = container.querySelector('#rc-out')!;
    if (!decoded) {
      out.textContent = 'Combinación inválida';
    } else {
      const f = formatQuantity(decoded.ohms, 'resistance').full;
      const minF = formatQuantity(decoded.minOhms, 'resistance').full;
      const maxF = formatQuantity(decoded.maxOhms, 'resistance').full;
      out.textContent = `${f} ± ${decoded.tolerancePct}% (${minF} – ${maxF})`;
    }
  };
  ['#rc-mode', '#rc-b1', '#rc-b2', '#rc-b3', '#rc-mult', '#rc-tol'].forEach((sel) => {
    container.querySelector(sel)?.addEventListener('change', updateColorCode);
  });
  updateColorCode();

  // Wire up Unit Converter
  const updateConv = () => {
    const kind = (container.querySelector('#conv-kind') as HTMLSelectElement).value as QuantityKind;
    const raw = (container.querySelector('#conv-input') as HTMLInputElement).value;
    const out = container.querySelector('#conv-out')!;
    const parsed = parseValueWithUnit(raw, kind);
    if (!parsed.ok) {
      out.innerHTML = `<span style="color:var(--accent-red)">${esc(parsed.error)}</span>`;
      return;
    }
    const prefsByKind: Record<QuantityKind, string[]> = {
      resistance: ['mΩ', 'Ω', 'kΩ', 'MΩ'],
      voltage: ['µV', 'mV', 'V', 'kV'],
      current: ['µA', 'mA', 'A'],
      power: ['mW', 'W', 'kW'],
      capacitance: ['pF', 'nF', 'µF', 'F'], inductance: ['µH', 'mH', 'H'],
      dimensionless: [''],
    };
    out.innerHTML = prefsByKind[kind]
      .map((u) => `<div>${esc(formatQuantity(parsed.value, kind, { unitPreference: u as never }).full)}</div>`)
      .join('');
  };
  container.querySelector('#conv-kind')?.addEventListener('change', updateConv);
  container.querySelector('#conv-input')?.addEventListener('input', updateConv);
  updateConv();

  // Wire up Ohm Wheel
  container.querySelector('#ohm-calc-btn')?.addEventListener('click', () => {
    const parseOpt = (id: string) => {
      const val = (container.querySelector(id) as HTMLInputElement).value.trim();
      if (!val) return null;
      return parseNumericToken(val);
    };
    const v = parseOpt('#ohm-v');
    const i = parseOpt('#ohm-i');
    const r = parseOpt('#ohm-r');
    const p = parseOpt('#ohm-p');
    const res = computeOhmWheel({ v, i, r, p });
    const out = container.querySelector('#ohm-out')!;
    if (!res.ok) {
      out.innerHTML = `<span style="color:var(--accent-amber)">${esc(res.error)}</span>`;
      return;
    }
    const formulas = res.formulas.map((formula) => {
      const math = katex.renderToString(formula, { throwOnError: false, trust: false, maxSize: 500, maxExpand: 100 });
      return `<div>${math}</div>`;
    }).join('');
    if (res.signAmbiguous && res.signedPairs?.length === 2) {
      const pos = res.signedPairs[0]!;
      const neg = res.signedPairs[1]!;
      out.innerHTML = `
        <div>|V| = ${esc(formatQuantity(res.v, 'voltage').full)} · |I| = ${esc(formatQuantity(res.i, 'current').full)} · R = ${esc(formatQuantity(res.r, 'resistance').full)} · P = ${esc(formatQuantity(res.p, 'power').full)}</div>
        <div>Soluciones compatibles de polaridad: (+V, +I) = (${esc(formatQuantity(pos.v, 'voltage').full)}, ${esc(formatQuantity(pos.i, 'current').full)}) y (−V, −I) = (${esc(formatQuantity(neg.v, 'voltage').full)}, ${esc(formatQuantity(neg.i, 'current').full)})</div>
        <div style="color:var(--text-muted)">R y P determinan las magnitudes. Para elegir la polaridad hace falta otro dato.</div>
        ${formulas}
      `;
      return;
    }
    out.innerHTML = `
      <div>V = ${esc(formatQuantity(res.v, 'voltage').full)} · I = ${esc(formatQuantity(res.i, 'current').full)}</div>
      <div>R = ${esc(formatQuantity(res.r, 'resistance').full)} · P = ${esc(formatQuantity(res.p, 'power').full)}</div>
      ${formulas}
    `;
  });

  // Wire up Equivalent Resistance
  const runEq = (mode: 'series' | 'parallel') => {
    const list = (container.querySelector('#eq-list') as HTMLInputElement).value;
    const res = computeEquivalentList(list, mode);
    const out = container.querySelector('#eq-out')!;
    out.textContent = res.ok
      ? `Req (${mode === 'series' ? 'serie' : 'paralelo'}) = ${formatQuantity(res.equivalent, 'resistance').full}`
      : res.error;
  };
  container.querySelector('#eq-series')?.addEventListener('click', () => runEq('series'));
  container.querySelector('#eq-parallel')?.addEventListener('click', () => runEq('parallel'));

  // Wire up Dividers
  const runDiv = (type: 'v' | 'i') => {
    const src = parseNumericToken((container.querySelector('#div-src') as HTMLInputElement).value);
    const r1 = parseNumericToken((container.querySelector('#div-r1') as HTMLInputElement).value);
    const r2 = parseNumericToken((container.querySelector('#div-r2') as HTMLInputElement).value);
    const out = container.querySelector('#div-out')!;
    if (src === null || r1 === null || r2 === null || r1 <= 0 || r2 <= 0) {
      out.textContent = 'Valores inválidos (R1 y R2 > 0).';
      return;
    }
    if (type === 'v') {
      const d = computeVoltageDivider(src, r1, r2);
      if (!Object.values(d).every(Number.isFinite)) {
        out.textContent = 'Las magnitudes quedan fuera del rango numérico.';
        return;
      }
      out.textContent = `V(R1) = ${formatQuantity(d.vR1, 'voltage').full} | V(R2) = ${formatQuantity(d.vOutR2, 'voltage').full} | I = ${formatQuantity(d.current, 'current').full}`;
    } else {
      const d = computeCurrentDivider(src, r1, r2);
      if (!Object.values(d).every(Number.isFinite)) {
        out.textContent = 'Las magnitudes quedan fuera del rango numérico.';
        return;
      }
      out.textContent = `I(R1) = ${formatQuantity(d.iR1, 'current').full} | I(R2) = ${formatQuantity(d.iR2, 'current').full} | V = ${formatQuantity(d.vShared, 'voltage').full}`;
    }
  };
  container.querySelector('#div-v-btn')?.addEventListener('click', () => runDiv('v'));
  container.querySelector('#div-i-btn')?.addEventListener('click', () => runDiv('i'));

  // Wire up Practice checks
  container.querySelectorAll('[data-prac-check]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-prac-check')!;
      const ex = PRACTICE_EXERCISES.find((x) => x.id === id)!;
      const raw = (container.querySelector(`[data-prac-in="${id}"]`) as HTMLInputElement).value;
      const msgEl = container.querySelector(`[data-prac-msg="${id}"]`)!;
      const parsed = parseValueWithUnit(raw, ex.kind, ex.unitHint);
      if (!parsed.ok) {
        msgEl.innerHTML = `<span style="color:var(--accent-red)">${esc(parsed.error)}</span>`;
        return;
      }
      const tol = Math.max(1e-6, Math.abs(ex.expectedValue) * 0.01);
      if (Math.abs(parsed.value - ex.expectedValue) <= tol) {
        msgEl.innerHTML = `<span style="color:var(--accent-mint)">✓ Correcto. ${esc(ex.explanation)}</span>`;
      } else {
        msgEl.innerHTML = `<span style="color:var(--accent-amber)">✗ Revisa el cálculo o la unidad (${esc(ex.unitHint)}).</span>`;
      }
    });
  });

  // Wire up Glossary search
  container.querySelector('#gloss-search')?.addEventListener('input', (ev) => {
    const q = (ev.target as HTMLInputElement).value.trim().toLowerCase();
    container.querySelectorAll('[data-gloss-item]').forEach((el) => {
      const txt = (el.textContent ?? '').toLowerCase();
      (el as HTMLElement).style.display = !q || txt.includes(q) ? 'block' : 'none';
    });
  });
}
