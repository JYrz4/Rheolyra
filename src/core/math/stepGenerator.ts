import type { CircuitDiagram } from '../model/types.ts';
import { formatLatexText, type DisplayUnitPreference, type QuantityKind } from '../units.ts';
import { formatDidacticQuantity, formatDidacticLatexQuantity, formatDidacticLatexNumber, formatDidacticCurrentSubstitution, formatDidacticVoltageSubstitution, formatPresentedQuantity, formatPresentedLatexQuantity, resultConversionNote, type PresentationFormat } from '../presentation.ts';
import { classroomTrace } from './classroomTrace.ts';
import { analyzeMesh, type MeshTrace } from './mesh.ts';
import { solveMNA, type MnaSolution } from './mna.ts';
import { analyzeNodal, type NodalTrace } from './nodal.ts';
import { analyzeSeriesParallel, type ReductionStep, type SeriesParallelTrace } from './seriesParallel.ts';
import { analyzeSuperposition, type SuperpositionTrace } from './superposition.ts';
import { computeTheveninNorton, type TheveninNortonResult } from './theveninNorton.ts';

export type ResolutionMethodId =
  | 'auto'
  | 'series_parallel'
  | 'nodal'
  | 'mesh'
  | 'superposition'
  | 'thevenin_norton'
  | 'mna';

export interface ResolutionSection {
  stepNumber: number; // 1..10
  title: string;
  summary: string;
  whyNote?: string;
  latexBlocks: string[];
  bullets: string[];
  reductionSnapshots?: ReductionStep[];
  reopenBlockStart?: number;
  matrixData?: {
    unknownLabels: string[];
    matrixA: number[][];
    vectorB: number[];
    solutionVector: number[];
  };
  superpositionSubcases?: SuperpositionTrace['subcases'];
  theveninResult?: TheveninNortonResult;
}

export interface ResolutionReport {
  ok: boolean;
  chosenMethod: Exclude<ResolutionMethodId, 'auto'>;
  chosenMethodLabel: string;
  applicableMethods: Array<{ id: Exclude<ResolutionMethodId, 'auto'>; label: string; applicable: boolean; reason: string }>;
  mna: MnaSolution;
  seriesParallel?: SeriesParallelTrace;
  nodal?: NodalTrace;
  mesh?: MeshTrace;
  superposition?: SuperpositionTrace;
  thevenin?: TheveninNortonResult;
  sections: ResolutionSection[];
}

export interface ResolutionOptions {
  method?: ResolutionMethodId;
  theveninNodes?: [number, number];
  unitPreference?: DisplayUnitPreference;
  presentation?: PresentationFormat;
  solution?: MnaSolution;
}

const METHOD_LABELS: Record<Exclude<ResolutionMethodId, 'auto'>, string> = {
  series_parallel: 'Reducción Serie-Paralelo y Ley de Ohm',
  nodal: 'Análisis por Nodos (KCL)',
  mesh: 'Análisis por Mallas (KVL)',
  superposition: 'Teorema de Superposición',
  thevenin_norton: 'Equivalentes de Thévenin y Norton',
  mna: 'Análisis Nodal Modificado (MNA)',
};

/**
 * Generates the mandatory 10-section academic resolution strictly derived from
 * real mathematical traces executed by the engine. Never generates fake explanations.
 */
function once<T>(compute: () => T): () => T {
  let memo: { value: T } | undefined;
  return () => (memo ??= { value: compute() }).value;
}

export function generateResolution(
  diagram: CircuitDiagram,
  options: ResolutionOptions = {},
): ResolutionReport {
  const mna = options.solution ?? solveMNA(diagram);
  const netlist = mna.netlist;
  const requested = options.method ?? 'auto';
  const compact = netlist.branches.length <= 30;
  const sp = analyzeSeriesParallel(netlist, mna);
  const nodalTrace = once(() => analyzeNodal(netlist, mna));
  const meshTrace = once(() => analyzeMesh(netlist, mna));
  const superpositionTrace = once(() => analyzeSuperposition(diagram, mna));
  const thTrace = once(() => {
    const pair = options.theveninNodes ?? [netlist.nodes.at(-1)?.id ?? 0, 0];
    return pair[0] !== pair[1] ? computeTheveninNorton(diagram, pair[0], pair[1], mna) : undefined;
  });
  const nodal: NodalTrace = compact || requested === 'nodal' || (requested === 'auto' && netlist.nodes.length <= 12)
    ? nodalTrace() : { applicable: mna.ok, reason: 'Ecuaciones nodales disponibles bajo demanda.', referenceNode: 'GND', equations: [], nodeVoltages: [] };
  const mesh: MeshTrace = compact || requested === 'mesh'
    ? meshTrace() : { applicable: mna.ok && !netlist.branches.some((b) => b.component.type === 'current_source' && b.component.value !== 0),
        reason: 'Se comprueba si hay ciclos al seleccionar mallas.', meshCount: 0, equations: [] };
  const sup = compact || requested === 'superposition'
    ? superpositionTrace() : { applicable: mna.ok && netlist.branches.filter((b) =>
        (b.component.type === 'voltage_source' || b.component.type === 'current_source') && b.component.value !== 0).length > 1,
        reason: 'Se verifican los subcasos al seleccionar superposición.', subcases: [], combinedBranches: [], powerWarning: '' };
  const thevenin = compact || requested === 'thevenin_norton' ? thTrace() : undefined;

  const applicableMethods: ResolutionReport['applicableMethods'] = [
    {
      id: 'series_parallel',
      label: METHOD_LABELS.series_parallel,
      applicable: sp.applicable,
      reason: sp.reason,
    },
    {
      id: 'nodal',
      label: METHOD_LABELS.nodal,
      applicable: nodal.applicable,
      reason: nodal.reason,
    },
    {
      id: 'mesh',
      label: METHOD_LABELS.mesh,
      applicable: mesh.applicable,
      reason: mesh.reason,
    },
    {
      id: 'superposition',
      label: METHOD_LABELS.superposition,
      applicable: sup.applicable,
      reason: sup.reason,
    },
    {
      id: 'thevenin_norton',
      label: METHOD_LABELS.thevenin_norton,
      applicable: Boolean(thevenin?.ok) || (!compact && requested !== 'thevenin_norton' && netlist.nodes.length >= 2),
      reason: thevenin?.reason ?? 'Requiere al menos dos nodos distintos.',
    },
    {
      id: 'mna',
      label: METHOD_LABELS.mna,
      applicable: mna.ok,
      reason: mna.ok ? 'Método matricial general aplicable a toda red lineal compatible.' : (mna.errorSummary ?? 'No resoluble.'),
    },
  ];

  // Choose method
  let chosenMethod: Exclude<ResolutionMethodId, 'auto'> = 'mna';
  if (requested !== 'auto') {
    const found = applicableMethods.find((m) => m.id === requested);
    if (found?.applicable) {
      chosenMethod = requested;
    } else if (sp.applicable) {
      chosenMethod = 'series_parallel';
    } else if (nodal.applicable) {
      chosenMethod = 'nodal';
    }
  } else {
    if (sp.applicable) {
      chosenMethod = 'series_parallel';
    } else if (nodal.applicable && netlist.nodes.length <= 12) {
      chosenMethod = 'nodal';
    } else {
      chosenMethod = 'mna';
    }
  }

  const resultFormat = options.presentation ?? options.unitPreference ?? 'auto';
  const fmt = (value: number, kind: QuantityKind) => formatPresentedQuantity(value, kind, resultFormat);
  const fmtLatex = (value: number, kind: QuantityKind) => formatPresentedLatexQuantity(value, kind, resultFormat);
  const resistors = diagram.components.filter((c) => c.type === 'resistor');
  const vSources = diagram.components.filter((c) => c.type === 'voltage_source');
  const iSources = diagram.components.filter((c) => c.type === 'current_source');

  // 1. Datos del enunciado
  const dataBullets = diagram.components
    .filter((c) => c.type !== 'ground')
    .map((c) => {
      if (c.type === 'resistor') return `${c.designator} = ${formatDidacticQuantity(c.value, 'resistance').full}`;
      if (c.type === 'voltage_source') return `${c.designator} = ${formatDidacticQuantity(c.value, 'voltage').full}`;
      if (c.type === 'current_source') return `${c.designator} = ${formatDidacticQuantity(c.value, 'current').full}`;
      if (c.type === 'switch') return `${c.designator} (Interruptor ${c.closed === false ? 'abierto' : 'cerrado'})`;
      if (c.type === 'ammeter') return `${c.designator} (Amperímetro ideal, 0 Ω)`;
      return `${c.designator} (Voltímetro ideal, ∞ Ω)`;
    });

  // 2. Identificación del circuito
  const topoKind = sp.applicable
    ? sp.steps.every((s) => s.kind === 'series')
      ? 'Circuito serie puro en corriente continua'
      : sp.steps.every((s) => s.kind === 'parallel')
        ? 'Circuito paralelo puro en corriente continua'
        : 'Circuito mixto (serie-paralelo) en corriente continua'
    : vSources.length + iSources.length > 1
      ? 'Red lineal DC multifuente'
      : 'Red resistiva acoplada (no reducible por serie-paralelo simple)';

  const idBullets = [
    `Topología detectada: ${topoKind}.`,
    `Nodos eléctricos: ${netlist.nodes.length} (${netlist.nodes.map((n) => n.name).join(', ')}).`,
    `Ramas activas/pasivas: ${netlist.branches.length} (${resistors.length} resistencia(s), ${vSources.length} fuente(s) de tensión, ${iSources.length} fuente(s) de corriente).`,
    ...mna.diagnostics.filter((d) => d.severity !== 'info').map((d) => `[${d.severity.toUpperCase()}] ${d.message}`),
  ];

  // If circuit failed to solve uniquely, return diagnostic-rich 10-step structure without inventing results
  if (!mna.ok) {
    const failSections: ResolutionSection[] = [
      {
        stepNumber: 1,
        title: 'Datos del enunciado',
        summary: `${diagram.components.length} componente(s) en el esquema.`,
        latexBlocks: [],
        bullets: dataBullets.length > 0 ? dataBullets : ['Sin componentes definidos.'],
      },
      {
        stepNumber: 2,
        title: 'Identificación del circuito',
        summary: 'El circuito presenta una condición que impide una solución única.',
        latexBlocks: [],
        bullets: idBullets,
      },
      {
        stepNumber: 3,
        title: 'Incógnitas',
        summary: 'Tensiones nodales, intensidades de rama y potencias.',
        latexBlocks: [],
        bullets: ['No calculables mientras persista el error topológico o numérico.'],
      },
      {
        stepNumber: 4,
        title: 'Método elegido y justificación',
        summary: 'Detección temprana mediante Análisis Nodal Modificado (MNA).',
        latexBlocks: [],
        bullets: [mna.errorSummary ?? 'No se ha generado ninguna solución ficticia.'],
      },
      {
        stepNumber: 5,
        title: 'Fórmulas generales',
        summary: 'Leyes de Kirchhoff y compatibilidad de red.',
        latexBlocks: ['\\sum I_{\\text{nodo}} = 0,\\qquad \\sum V_{\\text{lazo}} = 0'],
        bullets: [],
      },
      { stepNumber: 6, title: 'Sustitución de valores', summary: 'Detenida por inconsistencia o indeterminación.', latexBlocks: [], bullets: [] },
      { stepNumber: 7, title: 'Operaciones intermedias', summary: 'Sin operaciones válidas.', latexBlocks: [], bullets: [] },
      { stepNumber: 8, title: 'Resultados con unidades', summary: 'Sin solución única.', latexBlocks: [], bullets: [mna.errorSummary ?? 'Corrige el circuito y vuelve a resolver.'] },
      { stepNumber: 9, title: 'Interpretación de signos', summary: 'No aplicable sin solución.', latexBlocks: [], bullets: [] },
      { stepNumber: 10, title: 'Comprobación final', summary: 'Verificación fallida o no ejecutable.', latexBlocks: [], bullets: mna.diagnostics.map((d) => d.message) },
    ];
    return {
      ok: false,
      chosenMethod: 'mna',
      chosenMethodLabel: METHOD_LABELS.mna,
      applicableMethods,
      mna,
      seriesParallel: sp,
      get nodal() { return nodalTrace(); },
      get mesh() { return meshTrace(); },
      get superposition() { return superpositionTrace(); },
      get thevenin() { return thTrace(); },
      sections: failSections,
    };
  }

  // 3. Incógnitas
  const unknownsBullets: string[] = [];
  if (mna.totalResistance !== null && Number.isFinite(mna.totalResistance)) {
    unknownsBullets.push('Resistencia equivalente total (Rt) e intensidad total (It).');
  }
  unknownsBullets.push(
    `Tensiones en ${netlist.nodes.filter((n) => n.id !== 0).length} nodo(s) no referenciados.`,
    `Tensión V, intensidad I y potencia P en ${mna.branchResults.length} rama(s).`,
  );

  // 4. Método elegido y justificación
  const methodWhy =
    chosenMethod === 'series_parallel'
      ? 'La red tiene una única fuente independiente y todas las resistencias pueden agruparse iterativamente en serie y paralelo, lo que permite visualizar el circuito equivalente paso a paso.'
      : chosenMethod === 'nodal'
        ? 'El análisis por nodos (KCL) reduce la red a tensiones nodales independientes y resuelve con exactitud redes puente o multifuente.'
        : chosenMethod === 'mesh'
          ? 'El circuito consta de fuentes de tensión y resistencias formando mallas cerradas; las ecuaciones de malla (KVL) determinan directamente las corrientes circulantes.'
          : chosenMethod === 'superposition'
            ? 'Al existir múltiples fuentes independientes, la linealidad permite evaluar la contribución individual de cada fuente y sumar algebraicamente tensiones y corrientes.'
            : chosenMethod === 'thevenin_norton'
              ? `Determina el dipolo lineal equivalente entre los terminales ${thevenin?.nodeAName ?? ''} y ${thevenin?.nodeBName ?? ''}.`
              : 'El Análisis Nodal Modificado (MNA) formula simultáneamente las ecuaciones KCL y las restricciones de ramas de tensión en un sistema lineal único.';

  const classroom = chosenMethod === 'series_parallel' && compact ? classroomTrace(sp) : undefined;

  // 5, 6, 7: Formulas, Substitution, Intermediate operations tailored to chosenMethod
  const genFormulas: string[] = [];
  const subFormulas: string[] = [];
  const interLatex: string[] = [];
  const interBullets: string[] = [];

  if (chosenMethod === 'series_parallel' && sp.applicable) {
    genFormulas.push(
      'R_{\\text{serie}} = R_a + R_b,\\qquad \\frac{1}{R_{\\text{paralelo}}} = \\frac{1}{R_a} + \\frac{1}{R_b}',
      'I = \\frac{V}{R},\\qquad V = I \\cdot R,\\qquad P = V \\cdot I',
      ...sp.dividerFormulasLatex.slice(0, 4),
    );
    for (const st of sp.steps) {
      const texResLabel =
        st.resultLabel === 'Rt'
          ? 'R_t'
          : st.resultLabel.replace(/^R_?(.+)$/, 'R_{$1}');
      if (classroom?.reopen.length && st.kind === 'parallel' && st.operandResistances.length === 2) {
        const [r1, r2] = st.operandResistances.map(value => formatDidacticLatexQuantity(value, 'resistance'));
        const a = formatLatexText(st.operandLabels[0]!);
        const b = formatLatexText(st.operandLabels[1]!);
        subFormulas.push(texResLabel + ' = \\frac{' + a + '\\cdot ' + b + '}{' + a + ' + ' + b + '}'
          + ' \\approx \\frac{' + r1 + '\\cdot ' + r2 + '}{' + r1 + ' + ' + r2 + '}');
      } else {
        subFormulas.push(st.substitutionLatex);
      }
      interLatex.push(`${st.formulaLatex} \\implies ${texResLabel} \\approx ${formatDidacticLatexQuantity(st.resultResistance, 'resistance')}`);
      interBullets.push(
        `${st.kind === 'parallel' ? 'Paralelo' : 'Serie'} (${st.operandLabels.join(', ')}) ≈ ${formatDidacticQuantity(st.resultResistance, 'resistance').full}`,
      );
    }
    if (sp.sourceValue !== undefined && sp.totalResistance !== undefined && sp.totalCurrent !== undefined) {
      if (sp.sourceType === 'voltage_source') {
        interLatex.push(
          formatDidacticCurrentSubstitution(sp.sourceLabel ?? 'V', sp.sourceValue, sp.totalResistance, sp.totalCurrent),
        );
      } else {
        interLatex.push('V_t = I_t \\cdot R_t \\approx ' +
          formatDidacticLatexQuantity(sp.totalCurrent, 'current') + '\\cdot ' +
          formatDidacticLatexQuantity(sp.totalResistance, 'resistance') + ' \\approx ' +
          formatDidacticLatexQuantity(sp.totalCurrent * sp.totalResistance, 'voltage'));
      }
    }
    // For ordinary classroom circuits, reopen equivalents in actual dependency order.
    if (classroom?.reopen.length) {
      interLatex.push(...classroom.reopen);
      interBullets.push('Al volver al circuito original: en serie pasa la misma intensidad; en paralelo todas las ramas tienen la misma tensión. Aquí se muestran magnitudes; los signos de referencia aparecen en los resultados.');
    }
    // Keep the existing branch derivation where there is no reduction to reopen.
    for (const br of classroom?.reopen.length ? [] : mna.branchResults) {
      if (br.type === 'resistor') {
        subFormulas.push(
          formatDidacticVoltageSubstitution(br.designator, br.current, br.resistance!, br.voltage),
        );
      }
    }
  } else if (chosenMethod === 'nodal' && nodal.applicable) {
    genFormulas.push('\\sum_{k} I_{k,\\text{saliente}} = 0,\\qquad I_{ab} = \\frac{V_a - V_b}{R_{ab}}');
    for (const eq of nodal.equations) {
      genFormulas.push(eq.symbolicLatex);
      subFormulas.push(eq.numericLatex);
      interBullets.push(`${eq.nodeName}: ${eq.solvedValueText}`);
    }
    for (const nv of nodal.nodeVoltages.filter((n) => n.nodeId !== 0)) {
      interLatex.push(`V(${nv.nodeName}) \\approx ${formatDidacticLatexQuantity(nv.voltage, 'voltage')}`);
    }
  } else if (chosenMethod === 'mesh' && mesh.applicable) {
    genFormulas.push('\\sum_{\\text{malla}} V_k = 0,\\qquad [R][I_M] = [V]');
    for (const eq of mesh.equations) {
      genFormulas.push(eq.symbolicLatex);
      subFormulas.push(eq.numericLatex);
      interLatex.push(`I_{M${mesh.equations.indexOf(eq) + 1}} \\approx ${formatDidacticLatexQuantity(eq.meshCurrent, 'current')}`);
      interBullets.push(`${eq.meshName} [${eq.branchLabels.join(' → ')}]: I ≈ ${formatDidacticQuantity(eq.meshCurrent, 'current').full}`);
    }
  } else if (chosenMethod === 'superposition' && sup.applicable) {
    genFormulas.push(
      'I = \\sum_{k=1}^{n} I^{(k)},\\qquad V = \\sum_{k=1}^{n} V^{(k)}',
      'P = V_{\\text{total}} \\cdot I_{\\text{total}} \\neq \\sum P^{(k)}',
    );
    for (const sc of sup.subcases) {
      interBullets.push(
        `Subcaso ${sc.activeSourceLabel}: desactivadas [${sc.deactivatedNotes.join(', ')}]`,
      );
      for (const b of sc.solution.branchResults.filter((r) => r.type === 'resistor')) {
        subFormulas.push(
          `V_{${formatLatexText(b.designator)}}^{(${formatLatexText(sc.activeSourceLabel)})} \\approx ${formatDidacticLatexQuantity(b.voltage, 'voltage')},\\quad I_{${formatLatexText(b.designator)}}^{(${formatLatexText(sc.activeSourceLabel)})} \\approx ${formatDidacticLatexQuantity(b.current, 'current')}`,
        );
      }
    }
    for (const cb of sup.combinedBranches) {
      const sumI = cb.partialCurrents.map((v) => formatDidacticLatexQuantity(v, 'current')).join(' + ');
      const label = formatLatexText(cb.designator);
      const sumV = cb.partialVoltages.map((value) => formatDidacticLatexQuantity(value, 'voltage')).join(' + ');
      interLatex.push(
        `I_{${label}} \\approx ${sumI} \\approx ${formatDidacticLatexQuantity(cb.totalCurrent, 'current')}`,
        `V_{${label}} \\approx ${sumV} \\approx ${formatDidacticLatexQuantity(cb.totalVoltage, 'voltage')}`,
        `P_{${label}} = V_{${label}} I_{${label}} \\approx ${formatDidacticLatexQuantity(cb.totalPower, 'power')}`,
      );
    }
    interBullets.push(sup.powerWarning);
  } else if (chosenMethod === 'thevenin_norton' && thevenin?.ok) {
    genFormulas.push('V_{Th} = V_{oc}(A,B),\\quad I_N = I_{sc}(A\\to B),\\quad R_{Th} = V_{\\mathrm{prueba}} / I_{\\mathrm{prueba}}');
    if (thevenin.status === 'finite') genFormulas.push('V_{Th} = I_N R_{Th}');
    if (thevenin.vTh !== null) {
      subFormulas.push('V_{Th} = V(' + formatLatexText(thevenin.nodeAName) + ') - V(' +
        formatLatexText(thevenin.nodeBName) + ') \\approx ' + formatDidacticLatexQuantity(thevenin.vTh, 'voltage'));
    }
    if (thevenin.rTh !== null && Number.isFinite(thevenin.rTh)) {
      interLatex.push(`R_{Th} = R_N \\approx ${formatDidacticLatexQuantity(thevenin.rTh, 'resistance')}`);
    }
    if (thevenin.iN !== null) {
      interLatex.push(`I_N \\approx ${formatDidacticLatexQuantity(thevenin.iN, 'current')}`);
    }
    interBullets.push(thevenin.reason);
  } else {
    // MNA general
    genFormulas.push('\\begin{bmatrix} G & B \\\\ C & D \\end{bmatrix} \\begin{bmatrix} v \\\\ j \\end{bmatrix} = \\begin{bmatrix} i \\\\ e \\end{bmatrix}');
    if (mna.matrixTrace) {
      for (let i = 0; i < mna.matrixTrace.unknownLabels.length; i++) {
        const lbl = mna.matrixTrace.unknownLabels[i]!;
        const val = mna.matrixTrace.solutionVector[i]!;
        const kind = lbl.startsWith('V(') ? 'voltage' : 'current';
        interLatex.push(`${formatLatexText(lbl)} \\approx ${formatDidacticLatexQuantity(val, kind)}`);
      }
      interBullets.push(
        `Dimensión del sistema: ${mna.matrixTrace.unknownLabels.length}×${mna.matrixTrace.unknownLabels.length}, residuo máximo = ${mna.matrixTrace.maxResidual.toExponential(2)}, relación de pivotes equilibrados ≈ ${mna.matrixTrace.conditionEstimate.toExponential(2)}.`,
      );
    }
  }

  // 8. Resultados con unidades
  const resBullets: string[] = [];
  const conversions = new Set<string>();
  const addConversion = (value: number | null, kind: QuantityKind) => {
    const note = resultConversionNote(value, kind, resultFormat);
    if (note) conversions.add(note);
  };
  addConversion(mna.totalResistance, 'resistance');
  addConversion(mna.totalCurrent, 'current');
  if (mna.ok) addConversion(mna.totalPowerAbsorbed, 'power');
  for (const br of mna.branchResults) {
    addConversion(br.resistance, 'resistance'); addConversion(br.voltage, 'voltage');
    addConversion(br.current, 'current'); addConversion(br.power, 'power');
  }
  if (conversions.size) resBullets.push('Conversión de unidades (desde SI): ' + [...conversions].join('; ') + '.');
  if (mna.totalResistance !== null && Number.isFinite(mna.totalResistance)) {
    resBullets.push(`Rt ≈ ${fmt(mna.totalResistance, 'resistance').full}`);
  } else if (mna.totalResistance === Infinity) {
    resBullets.push('Rt = ∞: la fuente está en circuito abierto y no entrega corriente.');
  }
  if (mna.totalCurrent !== null) {
    resBullets.push(`It ≈ ${fmt(mna.totalCurrent, 'current').full}`);
  }
  for (const br of mna.branchResults) {
    const vStr = fmt(br.voltage, 'voltage').full;
    const iStr = fmt(br.current, 'current').full;
    const pStr = fmt(br.power, 'power').full;
    const role = br.energyRole === 'entrega' ? 'entrega' : br.energyRole === 'absorbe' ? 'absorbe' : 'neutra';
    resBullets.push(`${br.designator}: V ≈ ${vStr}, I ≈ ${iStr}, P ≈ ${pStr} (${role})`);
  }

  // 9. Interpretación de signos
  const signBullets: string[] = [
    'Convención pasiva uniforme: cada rama tiene definida su polaridad de referencia del terminal A (+) al terminal B (−). La intensidad I > 0 indica sentido real A → B; I < 0 indica que la corriente real circula en sentido contrario (B → A).',
  ];
  for (const br of mna.branchResults) {
    if (br.current < -1e-12) {
      signBullets.push(
        `${br.designator}: I ≈ ${fmt(br.current, 'current').full} (negativa respecto al sentido A → B; circula de ${br.nodeB === 0 ? 'GND' : 'N' + br.nodeB} hacia ${br.nodeA === 0 ? 'GND' : 'N' + br.nodeA}).`,
      );
    }
    if (br.energyRole === 'entrega') {
      signBullets.push(
        `${br.designator}: P ≈ ${fmt(br.power, 'power').full} (< 0 en convención pasiva) ⇒ ENTREGA ${fmt(-br.power, 'power').full} al circuito.`,
      );
    }
  }

  // 10. Comprobación final
  const cons = mna.conservation!;
  const checkBullets = [
    `Ley de corrientes de Kirchhoff (KCL): ${cons.kclPassed ? 'SUPERADA' : 'FALLIDA'} (error máx = ${cons.kclMaxError.toExponential(2)} A).`,
    `Ley de tensiones de Kirchhoff (KVL): ${cons.kvlPassed ? 'SUPERADA' : 'FALLIDA'} (error máx = ${cons.kvlMaxError.toExponential(2)} V).`,
    `Conservación de potencia: P_entregada ≈ ${formatDidacticQuantity(cons.powerDelivered, 'power').full}, P_absorbida ≈ ${formatDidacticQuantity(cons.powerAbsorbed, 'power').full} ⇒ ${cons.powerPassed ? 'SUPERADA' : 'FALLIDA'} (diferencia = ${cons.powerError.toExponential(2)} W; tol rel = ${cons.relTolerance}).`,
  ];

  const trace = chosenMethod === 'nodal' ? nodalTrace().matrixTrace : chosenMethod === 'mna' ? mna.matrixTrace
    : chosenMethod === 'mesh' ? meshTrace().matrixTrace : undefined;
  if (trace?.operations) {
    interBullets.unshift('Traza de la eliminación ejecutada; valores float64 en SI, operaciones numéricas aproximadas. Los índices de fila y columna comienzan en 1.');
    const op = trace.operations;
    interLatex.unshift(
      '\\text{Divisores de fila: } (' + op.rowDivisors.map((v) => formatDidacticLatexNumber(v)).join(',\\;') + ')',
      '\\text{Divisores de columna: } (' + op.columnDivisors.map((v) => formatDidacticLatexNumber(v)).join(',\\;') + ')',
      '\\text{Se resuelve } z_j=d_j x_j;\\quad x_j=z_j/d_j.',
      ...op.operations.map(({ kind, row, source, factor }) => kind === 'swap'
        ? 'F_{' + (row + 1) + '}\\leftrightarrow F_{' + (source + 1) + '}'
        : 'F_{' + (row + 1) + '}\\gets F_{' + (row + 1) + '} - (' +
          formatDidacticLatexNumber(factor!) + ') F_{' + (source + 1) + '}'),
      '\\left[\\begin{array}{' + 'r'.repeat(op.upper.length) + '|r}' +
        op.upper.map((row) => row.map((v) => formatDidacticLatexNumber(v)).join(' & ')).join(' \\\\ ') +
        '\\end{array}\\right]',
      ...op.backSubstitution.map(({ index, rhs, substitutedSum, divisor, scaledValue }) =>
        'z_{' + (index + 1) + '} \\approx \\frac{' + formatDidacticLatexNumber(rhs) + '- (' +
        formatDidacticLatexNumber(substitutedSum) + ')}{' + formatDidacticLatexNumber(divisor) + '} \\approx ' +
        formatDidacticLatexNumber(scaledValue) + ',\\quad ' +
        formatLatexText(trace.unknownLabels[index]!) + ' \\approx ' + formatDidacticLatexNumber(trace.solutionVector[index]!)),
    );
  } else if (chosenMethod === 'nodal' || chosenMethod === 'mna' || chosenMethod === 'mesh') {
    interBullets.unshift('Resumen numérico. La traza de operaciones individuales se registra para sistemas de hasta 12 incógnitas.');
  }

  const sections: ResolutionSection[] = [
    {
      stepNumber: 1,
      title: 'Datos del enunciado',
      summary: `Valores nominales de los ${dataBullets.length} elementos del circuito.`,
      whyNote: 'Reunir los datos con sus unidades SI evita errores de escala (kΩ, mA, mV) antes de plantear ecuaciones.',
      latexBlocks: [],
      bullets: dataBullets,
    },
    {
      stepNumber: 2,
      title: 'Identificación del circuito',
      summary: topoKind,
      whyNote: 'Reconocer nodos, mallas y tipo de acoplamiento determina qué métodos matemáticos son aplicables.',
      latexBlocks: [],
      bullets: idBullets,
    },
    {
      stepNumber: 3,
      title: 'Incógnitas',
      summary: 'Magnitudes eléctricas a determinar.',
      latexBlocks: [],
      bullets: unknownsBullets,
    },
    {
      stepNumber: 4,
      title: 'Método elegido y justificación',
      summary: METHOD_LABELS[chosenMethod],
      whyNote: methodWhy,
      latexBlocks: [],
      bullets: [
        methodWhy,
        ...applicableMethods
          .filter((m) => m.id !== chosenMethod && m.applicable)
          .map((m) => `Alternativa aplicable: ${m.label}.`),
      ],
    },
    {
      stepNumber: 5,
      title: 'Fórmulas generales',
      summary: 'Expresiones simbólicas aplicadas por el método.',
      whyNote: 'Las leyes físicas de Ohm y Kirchhoff garantizan la coherencia dimensional antes de sustituir números.',
      latexBlocks: genFormulas,
      bullets: [],
    },
    {
      stepNumber: 6,
      title: 'Sustitución de valores',
      summary: 'Sustituciones en unidades base SI (Ω, V, A, W), con los valores almacenados sin redondeo de presentación.',
      latexBlocks: subFormulas,
      bullets: [],
    },
    {
      stepNumber: 7,
      title: classroom?.reopen.length ? 'Reducir y volver al circuito original' : 'Operaciones intermedias',
      summary: classroom?.reopen.length ? 'Reduce de dentro hacia fuera, calcula la intensidad total y deshaz los equivalentes para obtener tensiones e intensidades de cada rama.' : 'Operaciones en SI con precisión del motor; ≈ indica resultados numéricos aproximados. La precisión de la tabla no interviene.',
      latexBlocks: interLatex,
      bullets: interBullets,
      reductionSnapshots: chosenMethod === 'series_parallel' ? sp.steps : undefined,
      reopenBlockStart: classroom?.reopen.length ? interLatex.length - classroom.reopen.length : undefined,
      matrixData: trace,
      superpositionSubcases: chosenMethod === 'superposition' ? sup.subcases : undefined,
      theveninResult: chosenMethod === 'thevenin_norton' ? thevenin : undefined,
    },
    {
      stepNumber: 8,
      title: 'Resultados con unidades',
      summary: 'Resultados calculados, expresados en las unidades y precisión seleccionadas; ≈ indica presentación numérica aproximada.',
      latexBlocks:
        mna.totalResistance !== null && Number.isFinite(mna.totalResistance) && mna.totalCurrent !== null
          ? [
              `R_t \\approx ${fmtLatex(mna.totalResistance, 'resistance')},\\quad I_t \\approx ${fmtLatex(mna.totalCurrent, 'current')},\\quad P_{\\text{abs}} \\approx ${fmtLatex(mna.totalPowerAbsorbed, 'power')}`,
            ]
          : [],
      bullets: resBullets,
    },
    {
      stepNumber: 9,
      title: 'Interpretación de signos',
      summary: 'Sentido físico de corrientes y balance energético entre fuentes y cargas.',
      whyNote: 'En fuentes, P < 0 bajo convención pasiva significa entrega real de potencia al resto del circuito.',
      latexBlocks: [],
      bullets: signBullets,
    },
    {
      stepNumber: 10,
      title: 'Comprobación final',
      summary:
        cons.kclPassed && cons.kvlPassed && cons.powerPassed
          ? 'Todas las leyes de conservación (KCL, KVL y Potencia) se cumplen dentro de tolerancia.'
          : 'Advertencia: alguna verificación superó la tolerancia.',
      latexBlocks: [
        ...(classroom?.checks ?? []),
        `P_{\\text{entregada}} \\approx ${formatDidacticLatexQuantity(cons.powerDelivered, 'power')} \\quad P_{\\text{absorbida}} \\approx ${formatDidacticLatexQuantity(cons.powerAbsorbed, 'power')}`,
      ],
      bullets: checkBullets,
    },
  ];

  return {
    ok: true,
    chosenMethod,
    chosenMethodLabel: METHOD_LABELS[chosenMethod],
    applicableMethods,
    mna,
    seriesParallel: sp,
    get nodal() { return nodalTrace(); },
    get mesh() { return meshTrace(); },
    get superposition() { return superpositionTrace(); },
    get thevenin() { return thTrace(); },
    sections,
  };
}
