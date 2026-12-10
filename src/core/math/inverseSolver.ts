import { buildNetlist } from '../model/netlist.ts';
import type { CircuitComponent, CircuitDiagram } from '../model/types.ts';
import { formatLatexQuantity, formatLatexText, formatQuantity } from '../units.ts';
import { solveMNA, type BranchResult } from './mna.ts';

export interface InverseSingleResult {
  ok: boolean;
  status: 'solved' | 'insufficient' | 'contradictory' | 'invalid' | 'ambiguous';
  alternatives?: Array<{ voltage: number; current: number }>;
  componentId: string;
  designator: string;
  computed: {
    resistance?: number;
    voltage?: number;
    current?: number;
    power?: number;
  };
  stepsLatex: string[];
  message: string;
}

const TOL = 1e-6;

function differs(a: number, b: number): boolean {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) > TOL * Math.max(Math.abs(a), Math.abs(b));
}

/**
 * Deterministic inverse solver for a single resistor / load given 2+ known quantities among {R, V, I, P}.
 * Explicitly detects insufficient data and contradictory measurements.
 */
export function solveComponentInverse(comp: Pick<CircuitComponent, 'id' | 'designator' | 'type' | 'known'>): InverseSingleResult {
  const k = comp.known ?? {};
  const R = k.resistance;
  const V = k.voltage;
  const I = k.current;
  const P = k.power;

  const outOfRange: InverseSingleResult = {
    ok: false, status: 'invalid', componentId: comp.id, designator: comp.designator,
    computed: {}, stepsLatex: [], message: 'Las magnitudes quedan fuera del rango numérico.',
  };
  if ([R, V, I, P].some((value) => value !== undefined && !Number.isFinite(value))) return outOfRange;

  const hasR = R !== undefined && Number.isFinite(R);
  const hasV = V !== undefined && Number.isFinite(V);
  const hasI = I !== undefined && Number.isFinite(I);
  const hasP = P !== undefined && Number.isFinite(P);

  if (hasR && R! <= 0) {
    return {
      ok: false,
      status: 'invalid',
      componentId: comp.id,
      designator: comp.designator,
      computed: {},
      stepsLatex: [],
      message: `La resistencia conocida de ${comp.designator} debe ser positiva (> 0 Ω).`,
    };
  }
  if (hasP && P! < 0 && comp.type === 'resistor') {
    return {
      ok: false,
      status: 'contradictory',
      componentId: comp.id,
      designator: comp.designator,
      computed: {},
      stepsLatex: [],
      message: `Una resistencia pasiva (${comp.designator}) no puede tener potencia absorbida negativa.`,
    };
  }

  const count = [hasR, hasV, hasI, hasP].filter(Boolean).length;
  if (count < 2) {
    return {
      ok: false,
      status: 'insufficient',
      componentId: comp.id,
      designator: comp.designator,
      computed: {},
      stepsLatex: [],
      message: `Datos insuficientes para ${comp.designator}: se necesitan al menos 2 magnitudes conocidas entre R, V, I y P.`,
    };
  }

  let resR = R;
  let resV = V;
  let resI = I;
  let resP = P;
  const stepsLatex: string[] = [];

  if (hasV && hasI) {
    if (I === 0) {
      return {
        ok: false,
        status: 'invalid',
        componentId: comp.id,
        designator: comp.designator,
        computed: {},
        stepsLatex: [],
        message: `Con I = 0 A no es posible determinar R = V/I de forma única (circuito abierto o indeterminación 0/0).`,
      };
    }
    const calcR = V! / I!;
    if (calcR <= 0) {
      return {
        ok: false,
        status: 'contradictory',
        componentId: comp.id,
        designator: comp.designator,
        computed: {},
        stepsLatex: [],
        message: `Contradicción de signos en ${comp.designator}: V (${formatQuantity(V!, 'voltage').full}) e I (${formatQuantity(I!, 'current').full}) producen R ≤ 0 Ω.`,
      };
    }
    const calcP = V! * I!;
    if (hasR && differs(R!, calcR)) {
      return {
        ok: false,
        status: 'contradictory',
        componentId: comp.id,
        designator: comp.designator,
        computed: {},
        stepsLatex: [],
        message: `Contradicción: V/I = ${formatQuantity(calcR, 'resistance').full} no coincide con R conocida = ${formatQuantity(R!, 'resistance').full}.`,
      };
    }
    if (hasP && differs(P!, calcP)) {
      return {
        ok: false,
        status: 'contradictory',
        componentId: comp.id,
        designator: comp.designator,
        computed: {},
        stepsLatex: [],
        message: `Contradicción: V·I = ${formatQuantity(calcP, 'power').full} no coincide con P conocida = ${formatQuantity(P!, 'power').full}.`,
      };
    }
    resR = calcR;
    resP = calcP;
    stepsLatex.push(
      `R = \\frac{V}{I} = \\frac{${formatLatexQuantity(V!, 'voltage')}}{${formatLatexQuantity(I!, 'current')}} = ${formatLatexQuantity(calcR, 'resistance')}`,
      `P = V \\cdot I = ${formatLatexQuantity(V!, 'voltage')} \\cdot ${formatLatexQuantity(I!, 'current')} = ${formatLatexQuantity(calcP, 'power')}`,
    );
  } else if (hasV && hasR) {
    resI = V! / R!;
    resP = V! * resI;
    if (hasP && differs(P!, resP)) {
      return {
        ok: false,
        status: 'contradictory',
        componentId: comp.id,
        designator: comp.designator,
        computed: {},
        stepsLatex: [],
        message: `Contradicción: V²/R = ${formatQuantity(resP, 'power').full} no coincide con P conocida.`,
      };
    }
    stepsLatex.push(
      `I = \\frac{V}{R} = \\frac{${formatLatexQuantity(V!, 'voltage')}}{${formatLatexQuantity(R!, 'resistance')}} = ${formatLatexQuantity(resI, 'current')}`,
      `P = V \\cdot I = ${formatLatexQuantity(resP, 'power')}`,
    );
  } else if (hasI && hasR) {
    resV = I! * R!;
    resP = I! * resV;
    if (hasP && differs(P!, resP)) {
      return {
        ok: false,
        status: 'contradictory',
        componentId: comp.id,
        designator: comp.designator,
        computed: {},
        stepsLatex: [],
        message: `Contradicción: I²·R = ${formatQuantity(resP, 'power').full} no coincide con P conocida.`,
      };
    }
    stepsLatex.push(
      `V = I \\cdot R = ${formatLatexQuantity(I!, 'current')} \\cdot ${formatLatexQuantity(R!, 'resistance')} = ${formatLatexQuantity(resV, 'voltage')}`,
      `P = I^2 \\cdot R = ${formatLatexQuantity(resP, 'power')}`,
    );
  } else if (hasP && hasV) {
    if (V === 0) {
      return {
        ok: false,
        status: 'invalid',
        componentId: comp.id,
        designator: comp.designator,
        computed: {},
        stepsLatex: [],
        message: 'Con V = 0 V no se puede despejar I = P/V ni R = V²/P.',
      };
    }
    resI = P! / V!;
    resR = V! / resI;
    if (P === 0 || resR <= 0) {
      return {
        ok: false,
        status: 'contradictory',
        componentId: comp.id,
        designator: comp.designator,
        computed: {},
        stepsLatex: [],
        message: 'Los datos de P y V no definen una resistencia positiva finita.',
      };
    }
    stepsLatex.push(
      `I = \\frac{P}{V} = \\frac{${formatLatexQuantity(P!, 'power')}}{${formatLatexQuantity(V!, 'voltage')}} = ${formatLatexQuantity(resI, 'current')}`,
      `R = \\frac{V^2}{P} = ${formatLatexQuantity(resR, 'resistance')}`,
    );
  } else if (hasP && hasI) {
    if (I === 0) {
      return {
        ok: false,
        status: 'invalid',
        componentId: comp.id,
        designator: comp.designator,
        computed: {},
        stepsLatex: [],
        message: 'Con I = 0 A no se puede despejar V = P/I ni R = P/I².',
      };
    }
    resV = P! / I!;
    resR = resV / I!;
    if (resR <= 0) {
      return {
        ok: false,
        status: 'contradictory',
        componentId: comp.id,
        designator: comp.designator,
        computed: {},
        stepsLatex: [],
        message: 'Los datos de P e I producen una resistencia negativa o nula.',
      };
    }
    stepsLatex.push(
      `V = \\frac{P}{I} = \\frac{${formatLatexQuantity(P!, 'power')}}{${formatLatexQuantity(I!, 'current')}} = ${formatLatexQuantity(resV, 'voltage')}`,
      `R = \\frac{P}{I^2} = ${formatLatexQuantity(resR, 'resistance')}`,
    );
  } else if (hasP && hasR) {
    resI = Math.sqrt(P!) / Math.sqrt(R!);
    resV = Math.sqrt(P!) * Math.sqrt(R!);
    if (![resI, resV].every(Number.isFinite)) return outOfRange;
    if (P! > 0) {
      return {
        ok: false, status: 'ambiguous', componentId: comp.id, designator: comp.designator,
        computed: { resistance: R, power: P },
        alternatives: [{ voltage: resV, current: resI }, { voltage: -resV, current: -resI }],
        stepsLatex: [String.raw`I = \pm\sqrt{P/R},\qquad V = RI`],
        message: 'La potencia y la resistencia determinan los módulos. Se necesita una orientación para fijar el signo.',
      };
    }
    stepsLatex.push(
      `I = \\sqrt{\\frac{P}{R}} = ${formatLatexQuantity(resI, 'current')}\\quad (\\text{magnitud})`,
      `V = \\sqrt{P \\cdot R} = ${formatLatexQuantity(resV, 'voltage')}\\quad (\\text{magnitud})`,
    );
  }

  if (![resR, resV, resI, resP].every(Number.isFinite)) return outOfRange;
  return {
    ok: true,
    status: 'solved',
    componentId: comp.id,
    designator: comp.designator,
    computed: {
      resistance: resR,
      voltage: resV,
      current: resI,
      power: resP,
    },
    stepsLatex,
    message: `Incógnitas de ${comp.designator} resueltas correctamente.`,
  };
}

export interface NetworkInverseResult {
  ok: boolean;
  status: 'solved' | 'insufficient' | 'contradictory' | 'unsupported';
  unknownComponentId?: string;
  unknownDesignator?: string;
  solvedValue?: number;
  unitKind?: 'resistance' | 'voltage';
  message: string;
  stepsLatex: string[];
}

/**
 * Controlled inverse solver over a full circuit when ONE resistor's R (or ONE voltage source's V)
 * is marked as unknown (`unknownTarget`) and another component has a measured known constraint
 * (`known.voltage` or `known.current`).
 */
export function solveCircuitInverse(diagram: CircuitDiagram): NetworkInverseResult {
  const unknownComps = diagram.components.filter((c) => c.unknownTarget !== undefined);
  if (unknownComps.length === 0) {
    return {
      ok: false,
      status: 'insufficient',
      message: 'Marca primero qué componente tiene una incógnita (R o V) y qué magnitud medida conoces.',
      stepsLatex: [],
    };
  }
  if (unknownComps.length > 1) {
    return {
      ok: false,
      status: 'unsupported',
      message:
        'Para evitar sistemas simbólicos subdeterminados o no lineales, la resolución inversa de circuito admite una única incógnita estructural (R o V) a la vez.',
      stepsLatex: [],
    };
  }

  const target = unknownComps[0]!;
  const resistance = target.type === 'resistor' && target.unknownTarget === 'resistance';
  const voltage = target.type === 'voltage_source' && target.unknownTarget === 'voltage';
  if (!resistance && !voltage) return inverseFailure('unsupported', 'Sólo se admite una resistencia o fuente de tensión incógnita.');

  type Kind = 'voltage' | 'current' | 'power' | 'resistance';
  const kinds: Kind[] = ['voltage', 'current', 'power', 'resistance'];
  const observations = diagram.components.flatMap((component) => kinds.flatMap((kind) => {
    const value = component.known?.[kind];
    return value !== undefined ? [{ id: component.id, label: component.designator, kind, value }] : [];
  }));
  if (!observations.length) return inverseFailure('insufficient', 'Añade una magnitud medida para determinar la incógnita.');
  if (observations.some((measurement) => !Number.isFinite(measurement.value))) {
    return inverseFailure('contradictory', 'Una observación contiene un valor fuera del rango numérico.');
  }
  const netlist = buildNetlist(diagram);
  const simulate = (type: CircuitComponent['type'], value: number) => solveMNA({
    ...netlist, branches: netlist.branches.map((branch) => branch.component.id === target.id
      ? { ...branch, component: { ...branch.component, type, value } } : branch),
  }, { trace: false });

  const direct = new Set<number>();
  const known = target.known;
  if (resistance && known?.resistance !== undefined) direct.add(known.resistance);
  if (resistance && known?.voltage !== undefined && known.current) direct.add(known.voltage / known.current);
  if (voltage && known?.voltage !== undefined) direct.add(known.voltage);
  const probeTypes: Array<'current_source' | 'voltage_source'> = resistance
    ? ['current_source', 'voltage_source'] : ['voltage_source'];
  let simulated = false;
  let informative = direct.size > 0;
  let contradicted = false;

  for (const probe of probeTypes) {
    const zero = simulate(probe, 0), one = simulate(probe, 1);
    if (!zero.ok || !one.ok) continue;
    simulated = true;
    const base = new Map(zero.branchResults.map((branch) => [branch.componentId, branch]));
    const shifted = new Map(one.branchResults.map((branch) => [branch.componentId, branch]));
    const port = base.get(target.id)!, portShift = shifted.get(target.id)!;
    for (const observation of observations) {
      if (observation.kind === 'resistance') continue;
      const a = base.get(observation.id), b = shifted.get(observation.id);
      if (!a || !b) continue;
      const dv = b.voltage - a.voltage, di = b.current - a.current;
      const coefficients = observation.kind === 'power'
        ? [dv * di, a.voltage * di + a.current * dv, a.power - observation.value] as const
        : [0, observation.kind === 'voltage' ? dv : di, a[observation.kind] - observation.value] as const;
      const [quadratic, slope, constant] = coefficients;
      const scale = Math.max(Math.abs(a[observation.kind]), Math.abs(b[observation.kind]));
      if (Math.max(Math.abs(slope), Math.abs(quadratic)) <= 32 * Number.EPSILON * scale) {
        contradicted ||= Math.abs(constant) > 1e-7 * Math.max(scale, Math.abs(observation.value));
        continue;
      }
      informative = true;
      for (const parameter of polynomialRoots(quadratic, slope, constant)) {
        const v = port.voltage + parameter * (portShift.voltage - port.voltage);
        const i = port.current + parameter * (portShift.current - port.current);
        if (!resistance || i !== 0) direct.add(resistance ? v / i : parameter);
      }
    }
    // A one-dimensional equivalent port model is sufficient once both probe states were solved.
    break;
  }

  const verified: number[] = [];
  for (const candidate of direct) {
    if (!Number.isFinite(candidate) || (resistance && candidate <= 0)) continue;
    if (verified.some((value) => Math.abs(value - candidate) <= 1e-8 * Math.max(Math.abs(value), Math.abs(candidate)))) continue;
    const solution = simulate(target.type, candidate);
    if (!solution.ok) continue;
    const byId = new Map<string, BranchResult>(solution.branchResults.map((branch) => [branch.componentId, branch]));
    const scales = Object.fromEntries(kinds.map((kind) => [
      kind, solution.branchResults.reduce((largest, b) => Number.isFinite(b[kind]) ? Math.max(largest, Math.abs(b[kind]!)) : largest, 0),
    ])) as Record<Kind, number>;
    const matches = observations.every(({ id, kind, value }) => {
      const actual = byId.get(id)?.[kind];
      return actual !== null && actual !== undefined && Number.isFinite(actual) &&
        Math.abs(actual - value) <= 1e-7 * Math.max(Math.abs(actual), Math.abs(value)) + 32 * Number.EPSILON * scales[kind];
    });
    if (matches) verified.push(candidate);
  }
  if (verified.length !== 1) {
    if (verified.length > 1) return inverseFailure('insufficient', 'Hay varias soluciones compatibles con las observaciones.');
    if (!simulated && !direct.size) return inverseFailure('unsupported', 'La red no permite evaluar la respuesta de la incógnita con las sondas disponibles.');
    return (informative || contradicted)
      ? inverseFailure('contradictory', 'Ningún candidato satisface todas las observaciones en la red completa.')
      : inverseFailure('insufficient', 'Las observaciones disponibles no determinan la incógnita.');
  }
  const solvedValue = verified[0]!;
  const unitKind = resistance ? 'resistance' : 'voltage';
  return {
    ok: true, status: 'solved', unknownComponentId: target.id, unknownDesignator: target.designator,
    solvedValue, unitKind, message: 'Candidato comprobado en la red completa para todas las observaciones.',
    stepsLatex: [
      ...observations.map((observation) => formatLatexText(observation.label) + ':\\quad ' +
        formatLatexQuantity(observation.value, observation.kind)),
      formatLatexText(target.designator) + ' = ' + formatLatexQuantity(solvedValue, unitKind),
    ],
  };
}

function inverseFailure(status: NetworkInverseResult['status'], message: string): NetworkInverseResult {
  return { ok: false, status, message, stepsLatex: [] };
}

function polynomialRoots(quadratic: number, slope: number, constant: number): number[] {
  const scale = Math.max(Math.abs(quadratic), Math.abs(slope), Math.abs(constant));
  if (!Number.isFinite(scale) || !scale) return [];
  const a = quadratic / scale, b = slope / scale, c = constant / scale;
  if (!a) return b ? [-c / b] : [];
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return [];
  const q = -0.5 * (b + (b < 0 ? -1 : 1) * Math.sqrt(discriminant));
  return q ? [q / a, c / q] : [0];
}
