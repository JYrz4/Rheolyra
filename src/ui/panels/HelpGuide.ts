import { PRODUCT_NAME } from '../../branding.ts';
/** Built-in guide: getting started, editor, methods, results and fixes for each diagnostic. */

export const DIAGNOSTIC_REMEDIES: Record<string, string> = {
  EMPTY_CIRCUIT: 'Coloca componentes desde la paleta o carga un ejemplo en Biblioteca → Ejemplos opcionales.',
  NO_GROUND_AUTO_REF: `Añade una Tierra al nodo que quieras usar como 0 V. Sin ella, ${PRODUCT_NAME} toma como referencia el terminal negativo de la primera fuente.`,
  DISCONNECTED_COMPONENT: 'Une el terminal libre con un cable (W) o elimina el componente. Un terminal suelto deja su rama en circuito abierto.',
  CROSSING_NO_JUNCTION: 'Es solo un aviso: dos cables que se cruzan no se conectan. Si deben unirse, usa Unión explícita (J) sobre el cruce.',
  FLOATING_NODE: 'Algún grupo de componentes no tiene camino hasta la referencia. Conéctalo al resto del circuito o añade una Tierra común.',
  SHORT_CIRCUIT: 'Los dos terminales de la fuente están en el mismo nodo. Revisa los cables y las uniones alrededor de la fuente.',
  INCOMPATIBLE_VOLTAGE_SOURCES: 'Hay fuentes de tensión ideales en un lazo cuyas tensiones no suman cero. Añade una resistencia en serie o corrige los valores.',
  INDETERMINATE_PARALLEL_VSOURCES: 'Fuentes de tensión ideales en paralelo: la corriente que circula entre ellas no está determinada. Añade una resistencia en serie con una de ellas.',
  INVALID_VALUE: 'Selecciona el componente y corrige su valor en el inspector (por ejemplo 1,5 kΩ). Las resistencias deben ser mayores que 0 Ω.',
  OUT_OF_RANGE: 'El valor está fuera del rango admitido. Usa un prefijo adecuado (k, M, m, µ) o un valor físicamente razonable.',
  ILL_CONDITIONED: 'Hay resistencias de órdenes de magnitud muy distintos. El resultado se verifica, pero conviene revisar si los valores son los previstos.',
};

const SECTIONS: Array<{ id: string; title: string; html: string }> = [
  {
    id: 'start',
    title: 'Primeros pasos',
    html: `
      <ol>
        <li><strong>Coloca componentes.</strong> Elige Resistencia, Fuente V, Fuente I… en la paleta y haz clic en la cuadrícula. Pulsa <kbd>R</kbd> antes de hacer clic para colocarlo girado.</li>
        <li><strong>Conéctalos.</strong> Elige Cable ortogonal (<kbd>W</kbd>), haz clic en un terminal (círculo) y después en otro. Un clic en vacío añade una esquina.</li>
        <li><strong>Añade la referencia.</strong> Coloca una Tierra tocando el nodo que será 0 V.</li>
        <li><strong>Introduce valores.</strong> Selecciona un componente y escribe su valor en el inspector, con coma o punto y prefijo: <code>1,5 kΩ</code>, <code>12 V</code>, <code>20 mA</code>.</li>
        <li><strong>Lee la resolución.</strong> El panel derecho se actualiza al instante: Paso a paso, Tabla de magnitudes y Diagnósticos.</li>
      </ol>
      <p>¿Prefieres partir de algo hecho? Abre <strong>Biblioteca → Ejemplos opcionales</strong>. Guarda tu trabajo con <kbd>Ctrl</kbd>+<kbd>S</kbd>.</p>
      <p>La barra superior del lienzo indica en todo momento qué hacer con la herramienta activa.</p>`,
  },
  {
    id: 'editor',
    title: 'Editor y atajos',
    html: `
      <table class="mag-table"><tbody>
        <tr><td><kbd>V</kbd> / <kbd>Esc</kbd></td><td>Seleccionar. <kbd>Esc</kbd> también cancela un cable o quita la selección.</td></tr>
        <tr><td><kbd>W</kbd></td><td>Cable ortogonal. <kbd>H</kbd> alterna el codo horizontal/vertical. Doble clic deja el cable libre.</td></tr>
        <tr><td><kbd>Alt</kbd> + clic en terminal</td><td>Empieza un cable sin cambiar de herramienta.</td></tr>
        <tr><td><kbd>J</kbd></td><td>Unión explícita: conecta cables que se cruzan. Sin unión, un cruce no conecta (se dibuja con un puente).</td></tr>
        <tr><td><kbd>R</kbd> / <kbd>Mayús</kbd>+<kbd>R</kbd></td><td>Rota 90° en sentido horario / antihorario. Con varios componentes gira el grupo entero.</td></tr>
        <tr><td><kbd>Mayús</kbd> + flechas</td><td>Mueve la selección un cuadro.</td></tr>
        <tr><td>Flechas / <kbd>Intro</kbd></td><td>Recorre componentes y terminales; <kbd>Intro</kbd> selecciona o conecta.</td></tr>
        <tr><td><kbd>P</kbd></td><td>Invierte la polaridad o el sentido de referencia.</td></tr>
        <tr><td><kbd>Espacio</kbd></td><td>Abre o cierra el interruptor seleccionado.</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>A</kbd> · <kbd>Ctrl</kbd>+<kbd>D</kbd> · <kbd>Supr</kbd></td><td>Seleccionar todo · Duplicar · Eliminar.</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd></td><td>Deshacer / Rehacer.</td></tr>
        <tr><td>Rueda · botón central</td><td>Zoom · desplazar el lienzo.</td></tr>
      </tbody></table>
      <p><strong>Conexiones protegidas.</strong> Al mover o rotar, los cables se vuelven a trazar sin pasar por encima de los símbolos. Si un movimiento tocara otro nodo, ${PRODUCT_NAME} lo cancela y lo explica; al rotar puede desplazar el componente uno o dos cuadros para conservar las conexiones.</p>`,
  },
  {
    id: 'methods',
    title: 'Métodos de resolución',
    html: `
      <dl class="help-dl">
        <dt>Reducción serie-paralelo</dt><dd>Sustituye grupos en serie o en paralelo por sus resistencias equivalentes hasta obtener la resistencia vista por la fuente. El panel muestra los esquemas de cada sustitución.</dd>
        <dt>Nodos (KCL)</dt><dd>Elige una referencia y escribe el balance de corrientes en los nodos. Las incógnitas principales son sus tensiones respecto a la referencia.</dd>
        <dt>Mallas (KVL)</dt><dd>Asigna un sentido a cada corriente de malla y aplica el balance de tensión en los recorridos. En una rama compartida, combina las corrientes con sus signos.</dd>
        <dt>Superposición</dt><dd>En una red lineal, calcula la contribución de cada fuente independiente y suma tensiones y corrientes con sus signos. Calcula la potencia después, con los valores totales.</dd>
        <dt>Thévenin / Norton</dt><dd>Elige los dos terminales del puerto. La tensión en vacío, la corriente de cortocircuito y la resistencia vista desde ese puerto describen los equivalentes cuando son finitos.</dd>
        <dt>MNA</dt><dd>Combina las ecuaciones de corrientes de nodo con las restricciones de los elementos ideales. El motor calcula la solución cuando el sistema tiene rango suficiente y es numéricamente resoluble.</dd>
      </dl>
      <p>Un método no aplicable aparece desactivado y debajo del selector se explica el motivo. <strong>Aprendizaje guiado</strong> muestra los diez pasos uno a uno con su justificación; <strong>Modo examen</strong> oculta el procedimiento hasta que compruebas tus respuestas.</p>`,
  },
  {
    id: 'results',
    title: 'Interpretar resultados',
    html: `
      <ul>
        <li><strong>Signos.</strong> Cada componente tiene un sentido de referencia del terminal 1 (o +) al 2 (o −). Una corriente negativa circula en sentido contrario al de referencia; <kbd>P</kbd> invierte la referencia.</li>
        <li><strong>Potencia.</strong> Convenio pasivo: positiva absorbe, negativa entrega. La suma total es cero (balance de energía).</li>
        <li><strong>Origen de cada valor.</strong> La tabla indica si una magnitud es dato, calculada, indeterminada, inválida o no aplica.</li>
        <li><strong>Precisión.</strong> El motor calcula en doble precisión. La tabla redondea según tus preferencias; los pasos muestran 6 cifras significativas en los valores largos, o todas si lo eliges. Los valores redondeados nunca se reutilizan en los cálculos.</li>
        <li><strong>Comprobación.</strong> KCL/KVL/P = OK en la barra inferior confirma que se cumplen las leyes de Kirchhoff y el balance de potencia.</li>
      </ul>`,
  },
  {
    id: 'problems',
    title: 'Problemas frecuentes',
    html: `
      <dl class="help-dl">
        ${Object.entries({
          'Nodo flotante': DIAGNOSTIC_REMEDIES.FLOATING_NODE,
          'Terminal sin conectar': DIAGNOSTIC_REMEDIES.DISCONNECTED_COMPONENT,
          'Cruce sin unión': DIAGNOSTIC_REMEDIES.CROSSING_NO_JUNCTION,
          'Fuente en cortocircuito': DIAGNOSTIC_REMEDIES.SHORT_CIRCUIT,
          'Lazo de fuentes de tensión': DIAGNOSTIC_REMEDIES.INCOMPATIBLE_VOLTAGE_SOURCES,
          'Fuentes ideales en paralelo': DIAGNOSTIC_REMEDIES.INDETERMINATE_PARALLEL_VSOURCES,
          'Valor no válido': DIAGNOSTIC_REMEDIES.INVALID_VALUE,
          'Sin tierra': DIAGNOSTIC_REMEDIES.NO_GROUND_AUTO_REF,
        }).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}
        <dt>No puedo rotar o mover</dt><dd>El cambio tocaría otro nodo o dejaría piezas o cables superpuestos, y el esquema ya no se correspondería con el circuito. Deja más espacio alrededor, o selecciona el grupo completo y rótalo junto.</dd>
        <dt>Me equivoqué</dt><dd><kbd>Ctrl</kbd>+<kbd>Z</kbd> deshace. Las ediciones se protegen como borrador al instante; recupéralas en Biblioteca → Borradores.</dd>
      </dl>`,
  },
];

/** Accessible modal behaviour shared by Rheolyra dialogs: Escape, backdrop click and focus return. */
export function wireModal(backdrop: HTMLElement, close: () => void): () => void {
  const opener = document.activeElement as HTMLElement | null;
  const finish = () => {
    document.removeEventListener('keydown', onKey, true);
    close();
    opener?.focus?.();
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(); }
  };
  document.addEventListener('keydown', onKey, true);
  backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) finish(); });
  backdrop.querySelectorAll('[data-close-modal]').forEach((b) => b.addEventListener('click', finish));
  backdrop.querySelector<HTMLElement>('[data-close-modal]')?.focus();
  return finish;
}

export function openHelpGuide(root: HTMLElement, section = 'start'): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-card help-card" role="dialog" aria-modal="true" aria-labelledby="help-title">
      <div class="modal-header">
        <strong id="help-title">Guía de ${PRODUCT_NAME}</strong>
        <button class="btn" data-close-modal>Cerrar</button>
      </div>
      <div class="help-tabs" role="tablist" aria-label="Secciones de la guía">
        ${SECTIONS.map((s) => `<button class="mode-btn" role="tab" id="help-tab-${s.id}" aria-controls="help-panel" data-help-tab="${s.id}">${s.title}</button>`).join('')}
      </div>
      <div class="modal-body help-body" id="help-panel" role="tabpanel" tabindex="0"></div>
    </div>`;
  root.appendChild(backdrop);
  const panel = backdrop.querySelector<HTMLElement>('#help-panel')!;
  const tabs = [...backdrop.querySelectorAll<HTMLButtonElement>('[data-help-tab]')];
  const show = (id: string) => {
    const target = SECTIONS.find((s) => s.id === id) ?? SECTIONS[0]!;
    panel.innerHTML = target.html;
    panel.setAttribute('aria-labelledby', `help-tab-${target.id}`);
    for (const tab of tabs) {
      const active = tab.dataset.helpTab === target.id;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    }
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => show(tab.dataset.helpTab!));
    tab.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
      const next = tabs[(i + (ev.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]!;
      next.focus();
      show(next.dataset.helpTab!);
    });
  });
  show(section);
  wireModal(backdrop, () => backdrop.remove());
}
