import { createComponent, createEmptyDiagram, createJunction, createWire } from '../core/model/factory.ts';
import type { CircuitDiagram } from '../core/model/types.ts';

export interface GlossaryTerm {
  term: string;
  symbol: string;
  unit: string;
  definition: string;
}

export const GLOSSARY_TERMS: GlossaryTerm[] = [
  {
    term: 'Diferencia de potencial (Tensión)',
    symbol: 'V',
    unit: 'V (voltio)',
    definition: 'La tensión entre A y B indica cuánta energía potencial eléctrica por unidad de carga cambia al comparar esos puntos. Al invertir el orden de los puntos cambia su signo.',
  },
  {
    term: 'Intensidad de corriente eléctrica',
    symbol: 'I',
    unit: 'A (amperio)',
    definition: 'La corriente mide la carga neta que cruza una sección por intervalo de tiempo. Su signo se mide respecto al sentido elegido (I = dQ/dt).',
  },
  {
    term: 'Resistencia eléctrica',
    symbol: 'R',
    unit: 'Ω (ohmio)',
    definition: 'En un resistor óhmico, R es el factor que relaciona la caída de tensión con la corriente. La razón R = V/I se puede calcular si I no es nula.',
  },
  {
    term: 'Potencia eléctrica',
    symbol: 'P',
    unit: 'W (vatio)',
    definition: 'La potencia mide la rapidez con que una rama intercambia energía (P = V · I). Si la corriente de referencia entra por el terminal positivo, P > 0 significa que la rama absorbe energía.',
  },
  {
    term: 'Nodo eléctrico',
    symbol: 'N',
    unit: '—',
    definition: 'Conjunto de puntos unidos por conductor ideal que comparten una tensión. Se trata como un solo punto al escribir las ecuaciones.',
  },
  {
    term: 'Lazo y malla',
    symbol: 'M',
    unit: '—',
    definition: 'Un lazo simple vuelve al punto de partida sin repetir otros nodos. En un dibujo plano, una malla es el lazo que encierra una región sin otros lazos dentro.',
  },
  {
    term: 'Ley de corrientes de Kirchhoff (KCL)',
    symbol: 'ΣI = 0',
    unit: 'A',
    definition: 'En un nodo, la corriente que entra y la que sale se equilibran. Con signos opuestos para ambas direcciones, la suma es cero.',
  },
  {
    term: 'Ley de tensiones de Kirchhoff (KVL)',
    symbol: 'ΣV = 0',
    unit: 'V',
    definition: 'Al recorrer un lazo, suma cada cambio de tensión con el signo del recorrido. La suma es cero al volver al punto de partida.',
  },
  {
    term: 'Teorema de Thévenin',
    symbol: 'Vth, Rth',
    unit: 'V, Ω',
    definition: 'En un puerto lineal con equivalente finito, usa la tensión en vacío como Vth y la resistencia vista desde el puerto como Rth, en serie con la fuente.',
  },
  {
    term: 'Teorema de Norton',
    symbol: 'IN, RN',
    unit: 'A, Ω',
    definition: 'El equivalente de Norton usa la corriente de cortocircuito IN y la misma resistencia del equivalente de Thévenin, conectada en paralelo.',
  },
];

export interface FormulaCard {
  title: string;
  latex: string;
  notes: string;
}

export const FORMULA_SHEET: FormulaCard[] = [
  { title: 'Ley de Ohm', latex: 'V = I \\cdot R,\\quad I = \\frac{V}{R},\\quad R = \\frac{V}{I}', notes: 'Usa una resistencia óhmica y referencias coherentes. Las formas de cociente requieren denominador distinto de cero.' },
  { title: 'Potencia eléctrica', latex: 'P = V \\cdot I = I^2 \\cdot R = \\frac{V^2}{R}', notes: 'Con la referencia pasiva, P = V · I. Los otros dos términos expresan esa potencia para un resistor óhmico. La unidad es el vatio.' },
  { title: 'Asociación en serie', latex: 'R_{eq} = \\sum_{k=1}^{n} R_k', notes: 'La corriente de la rama atraviesa todas las resistencias consecutivas si no hay derivaciones intermedias.' },
  { title: 'Asociación en paralelo', latex: '\\frac{1}{R_{eq}} = \\sum_{k=1}^{n} \\frac{1}{R_k},\\quad R_{1\\parallel 2} = \\frac{R_1 R_2}{R_1 + R_2}', notes: 'Las ramas comparten los dos nodos y la misma tensión. La expresión de la derecha vale para dos resistencias.' },
  { title: 'Divisor de tensión', latex: 'V_k = V_t \\cdot \\frac{R_k}{\\sum R_j}', notes: 'Distribuye la tensión de la cadena en proporción a sus resistencias. Si conectas una carga, recalcula la red.' },
  { title: 'Divisor de corriente', latex: 'I_1 = I_t \\cdot \\frac{R_2}{R_1 + R_2}', notes: 'En dos ramas resistivas en paralelo, la corriente de una rama es proporcional a la resistencia de la otra.' },
  { title: 'Conservación de potencia', latex: '\\sum P_{\\text{entregada}} = \\sum P_{\\text{absorbida}}', notes: 'En una red de corriente continua que satisface Kirchhoff, la potencia que aportan las ramas coincide con la que absorben las demás.' },
  { title: 'Equivalencia Thévenin-Norton', latex: 'V_{Th} = I_N \\cdot R_{Th},\\quad R_{Th} = R_N', notes: 'Compara equivalentes desde el mismo puerto y con referencias coherentes. Las expresiones corresponden al caso finito.' },
];

export interface PracticeExercise {
  id: string;
  title: string;
  prompt: string;
  expectedValue: number;
  kind: 'resistance' | 'voltage' | 'current' | 'power';
  unitHint: string;
  explanation: string;
}

export const PRACTICE_EXERCISES: PracticeExercise[] = [
  {
    id: 'prac-1',
    title: 'Corriente total en un circuito mixto',
    prompt: 'Recorre desde una fuente de 12 V una resistencia de 100 Ω hasta una bifurcación. Allí hay dos caminos de retorno, uno de 200 Ω y otro de 300 Ω. ¿Cuántos miliamperios salen de la fuente?',
    expectedValue: 12 / 220,
    kind: 'current',
    unitHint: 'mA',
    explanation: 'El retorno tiene R23 = (200·300)/(200+300) = 120 Ω. La resistencia total es 100 + 120 = 220 Ω. La fuente entrega 12/220 A, aproximadamente 54,545 mA.',
  },
  {
    id: 'prac-2',
    title: 'Tensión de un divisor sin carga',
    prompt: 'Conecta 1 kΩ y 2 kΩ en serie entre una alimentación de 15 V y tierra. Coloca la resistencia de 2 kΩ junto a tierra y mide la tensión del punto medio con un voltímetro ideal. ¿Qué valor obtienes en voltios?',
    expectedValue: 10,
    kind: 'voltage',
    unitHint: 'V',
    explanation: 'Por los dos resistores pasa la misma corriente, 15 V/3 kΩ = 5 mA. El tramo entre el punto medio y tierra mide 5 mA · 2 kΩ = 10 V.',
  },
  {
    id: 'prac-3',
    title: 'Medir para hallar una resistencia',
    prompt: 'En un ensayo en corriente continua mides 20 mA en un resistor y 0,48 W de potencia absorbida. Determina la resistencia en ohmios.',
    expectedValue: 1200,
    kind: 'resistance',
    unitHint: 'Ω',
    explanation: 'Expresa la corriente como 0,02 A. De P = I²·R resulta R = 0,48/(0,02)² = 1200 Ω, equivalente a 1,2 kΩ.',
  },
  {
    id: 'prac-4',
    title: 'Dos puntos al mismo potencial',
    prompt: 'Dibuja dos divisores con los mismos extremos, 10 V arriba y 0 V abajo. A la izquierda coloca 100 Ω y 200 Ω de arriba abajo. A la derecha coloca 150 Ω y 300 Ω. Entre sus puntos medios añade 500 Ω. ¿Qué diferencia de potencial hay entre esos puntos?',
    expectedValue: 0,
    kind: 'voltage',
    unitHint: 'V',
    explanation: 'Los dos divisores tienen la misma relación entre sus resistencias, 100/200 = 150/300. En vacío sus puntos medios quedan a igual potencial, por lo que unirlos a través de R5 no hace circular corriente. La tensión en R5 es 0 V.',
  },
];

/**
 * Builds optional curated academic examples for the "Ejemplos opcionales" library tab.
 * NEVER auto-loaded on startup so the workspace always starts clean and empty.
 */
export function buildCuratedExamples(): CircuitDiagram[] {
  // 1. Mandatory 12V Mixed Circuit: V1=12V, R1=100 Ω series with (R2=200 Ω || R3=300 Ω)
  const ex1 = createEmptyDiagram('Ejemplo 1: Circuito mixto 12 V (R1 + R2∥R3)');
  ex1.id = 'curated-ex-12v-mixed';
  ex1.description = 'Parte de una alimentación de 12 V. Calcula la resistencia de los dos caminos de retorno, 200 Ω y 300 Ω, y añade los 100 Ω del camino común.';
  ex1.difficulty = 'basico';
  ex1.tags = ['serie-paralelo', 'mixto', 'ley-de-ohm', 'obligatorio'];
  const v1 = createComponent('voltage_source', 100, 180, [], { designator: 'V1', value: 12, displayUnit: 'V', rotation: 270 });
  const r1 = createComponent('resistor', 240, 100, [v1], { designator: 'R1', value: 100, displayUnit: 'Ω', rotation: 0 });
  const r2 = createComponent('resistor', 340, 180, [v1, r1], { designator: 'R2', value: 200, displayUnit: 'Ω', rotation: 90 });
  const r3 = createComponent('resistor', 460, 180, [v1, r1, r2], { designator: 'R3', value: 300, displayUnit: 'Ω', rotation: 90 });
  const gnd1 = createComponent('ground', 100, 280, [v1, r1, r2, r3], { designator: 'GND1' });
  ex1.components = [v1, r1, r2, r3, gnd1];
  // V1 (rot 270): 'a'(+) at (100, 220)? Wait! rotateOffset(-40, 0, 270) = {x: 0, y: +40}! Wait:
  // Let's check rotateOffset(dx, dy, 270): {x: dy, y: -dx} => for (-40, 0): {x: 0, y: +40} (bottom!), for (+40, 0): {x: 0, y: -40} (top!).
  // So for '+' to be at TOP (y=140) and '-' at BOTTOM (y=220), rotation should be 90 with polarityFlipped=true OR rotation 270 with polarityFlipped=true!
  // Let's check: rotation=90: rotateOffset(-40,0,90)={0,-40} (TOP!), rotateOffset(40,0,90)={0,+40} (BOTTOM!).
  // Perfect! With rotation=90 and polarityFlipped=false, 'a'(+) is at TOP (100, 140) and 'b'(-) is at BOTTOM (100, 220).
  v1.rotation = 90;
  v1.y = 180; // 'a'(+)=(100,140), 'b'(-)=(100,220)
  r1.y = 140; // 'a'=(200,140), 'b'=(280,140)
  r2.x = 340; r2.y = 180; // 'a'=(340,140), 'b'=(340,220)
  r3.x = 460; r3.y = 180; // 'a'=(460,140), 'b'=(460,220)
  gnd1.x = 100; gnd1.y = 240; // 'gnd'=(100, 220) -> touches V1 'b'(-) directly!
  ex1.wires = [
    createWire([{ x: 100, y: 140 }, { x: 200, y: 140 }], { componentId: v1.id, terminalId: 'a' }, { componentId: r1.id, terminalId: 'a' }),
    createWire([{ x: 280, y: 140 }, { x: 340, y: 140 }], { componentId: r1.id, terminalId: 'b' }, { componentId: r2.id, terminalId: 'a' }),
    createWire([{ x: 340, y: 140 }, { x: 460, y: 140 }], { componentId: r2.id, terminalId: 'a' }, { componentId: r3.id, terminalId: 'a' }),
    createWire([{ x: 100, y: 220 }, { x: 340, y: 220 }], { componentId: v1.id, terminalId: 'b' }, { componentId: r2.id, terminalId: 'b' }),
    createWire([{ x: 340, y: 220 }, { x: 460, y: 220 }], { componentId: r2.id, terminalId: 'b' }, { componentId: r3.id, terminalId: 'b' }),
  ];
  ex1.junctions = [createJunction(340, 140), createJunction(340, 220)];

  // 2. Unbalanced Wheatstone Bridge (non-reducible)
  const ex2 = createEmptyDiagram('Ejemplo 2: Puente de Wheatstone desequilibrado');
  ex2.id = 'curated-ex-wheatstone';
  ex2.description = 'Compara la tensión de los dos nodos centrales del puente mediante nodos o mallas. La rama que los une impide reducir toda la red a asociaciones simples.';
  ex2.difficulty = 'intermedio';
  ex2.tags = ['wheatstone', 'nodos', 'mallas', 'no-reducible'];
  const wV = createComponent('voltage_source', 100, 200, [], { designator: 'V1', value: 10, displayUnit: 'V', rotation: 90 });
  const wR1 = createComponent('resistor', 240, 120, [wV], { designator: 'R1', value: 100, displayUnit: 'Ω', rotation: 0 });
  const wR2 = createComponent('resistor', 240, 280, [wV, wR1], { designator: 'R2', value: 200, displayUnit: 'Ω', rotation: 0 });
  const wR3 = createComponent('resistor', 400, 120, [wV, wR1, wR2], { designator: 'R3', value: 150, displayUnit: 'Ω', rotation: 0 });
  const wR4 = createComponent('resistor', 400, 280, [wV, wR1, wR2, wR3], { designator: 'R4', value: 400, displayUnit: 'Ω', rotation: 0 });
  const wR5 = createComponent('resistor', 320, 200, [wV, wR1, wR2, wR3, wR4], { designator: 'R5', value: 50, displayUnit: 'Ω', rotation: 90 });
  const wGnd = createComponent('ground', 100, 260, [wV, wR1, wR2, wR3, wR4, wR5], { designator: 'GND1' });
  // Fix bridge geometry cleanly:
  // Top bus y=120 from x=100 to x=480; wait: standard bridge has Node Left (V+) = (180,200), Node Top = (320,120), Node Bot = (320,280), Node Right (GND) = (460,200).
  // Even cleaner on orthogonal grid:
  // Top rail y=100: V1(+ at 100,160? wait V1 at (100,200) rot 90 has '+' at (100,160), '-' at (100,240)).
  // Left leg: (180,100) -- R1(h at 240,100 -> 200..280) -- NodeA(320,100) -- R3(h at 400,100 -> 360..440) -- (480,100)
  // Actually let's place R1,R2 vertical on left/right of bridge? Better:
  // Left diamond in orthogonal H-bridge form:
  // Top rail y=100 connected to V1(+): x=100..440.
  // Bottom rail y=300 connected to V1(-): x=100..440.
  // Left leg x=220: R1 at (220, 140) rot 90 [100..180], R2 at (220, 260) rot 90 [220..300]. Middle node A = (220, 200).
  // Right leg x=420: R3 at (420, 140) rot 90 [100..180], R4 at (420, 260) rot 90 [220..300]. Middle node B = (420, 200).
  // Bridge branch y=200: R5 at (320, 200) rot 0 [280..360] connecting (220,200) to (420,200)!
  wV.x = 100; wV.y = 200; wV.rotation = 90; // +:(100,160), -:(100,240)
  wGnd.x = 100; wGnd.y = 320; // gnd:(100,300)
  wR1.x = 220; wR1.y = 140; wR1.rotation = 90; // a:(220,100), b:(220,180)
  wR2.x = 220; wR2.y = 260; wR2.rotation = 90; // a:(220,220), b:(220,300)
  wR3.x = 420; wR3.y = 140; wR3.rotation = 90; // a:(420,100), b:(420,180)
  wR4.x = 420; wR4.y = 260; wR4.rotation = 90; // a:(420,220), b:(420,300)
  wR5.x = 320; wR5.y = 200; wR5.rotation = 0;  // a:(280,200), b:(360,200)
  ex2.components = [wV, wR1, wR2, wR3, wR4, wR5, wGnd];
  ex2.wires = [
    createWire([{ x: 100, y: 160 }, { x: 100, y: 100 }, { x: 220, y: 100 }], { componentId: wV.id, terminalId: 'a' }, { componentId: wR1.id, terminalId: 'a' }),
    createWire([{ x: 220, y: 100 }, { x: 420, y: 100 }], { componentId: wR1.id, terminalId: 'a' }, { componentId: wR3.id, terminalId: 'a' }),
    createWire([{ x: 100, y: 240 }, { x: 100, y: 300 }, { x: 220, y: 300 }], { componentId: wV.id, terminalId: 'b' }, { componentId: wR2.id, terminalId: 'b' }),
    createWire([{ x: 220, y: 300 }, { x: 420, y: 300 }], { componentId: wR2.id, terminalId: 'b' }, { componentId: wR4.id, terminalId: 'b' }),
    createWire([{ x: 220, y: 180 }, { x: 220, y: 220 }], { componentId: wR1.id, terminalId: 'b' }, { componentId: wR2.id, terminalId: 'a' }),
    createWire([{ x: 420, y: 180 }, { x: 420, y: 220 }], { componentId: wR3.id, terminalId: 'b' }, { componentId: wR4.id, terminalId: 'a' }),
    createWire([{ x: 220, y: 200 }, { x: 280, y: 200 }], undefined, { componentId: wR5.id, terminalId: 'a' }),
    createWire([{ x: 360, y: 200 }, { x: 420, y: 200 }], { componentId: wR5.id, terminalId: 'b' }, undefined),
  ];
  ex2.junctions = [
    createJunction(220, 100),
    createJunction(220, 300),
    createJunction(100, 300),
    createJunction(220, 200),
    createJunction(420, 200),
  ];

  // 3. Multi-source circuit for Superposition & Nodal & Thévenin
  const ex3 = createEmptyDiagram('Ejemplo 3: Red multifuente (Superposición y Nodos)');
  ex3.id = 'curated-ex-multisource';
  ex3.description = 'Calcula el aporte de la fuente de 12 V y el de la fuente de 20 mA por separado. Contrasta las contribuciones de ambas fuentes con el resultado nodal.';
  ex3.difficulty = 'intermedio';
  ex3.tags = ['superposicion', 'multifuente', 'nodos', 'thevenin'];
  const mV1 = createComponent('voltage_source', 100, 180, [], { designator: 'V1', value: 12, displayUnit: 'V', rotation: 90 });
  const mR1 = createComponent('resistor', 200, 120, [mV1], { designator: 'R1', value: 1000, displayUnit: 'kΩ', rotation: 0 });
  const mR2 = createComponent('resistor', 300, 180, [mV1, mR1], { designator: 'R2', value: 2000, displayUnit: 'kΩ', rotation: 90 });
  const mR3 = createComponent('resistor', 400, 120, [mV1, mR1, mR2], { designator: 'R3', value: 1000, displayUnit: 'kΩ', rotation: 0 });
  const mI1 = createComponent('current_source', 480, 180, [mV1, mR1, mR2, mR3], { designator: 'I1', value: 0.02, displayUnit: 'mA', rotation: 270 });
  // Note on mI1 rot 270: 'a' is at (480, 220), 'b' is at (480, 140), arrow points UP ('a'->'b', injecting 20 mA into top node y=140!)
  const mGnd = createComponent('ground', 300, 260, [mV1, mR1, mR2, mR3, mI1], { designator: 'GND1' });
  mV1.y = 180; // +:(100,140), -:(100,220)
  mR1.x = 200; mR1.y = 140; // a:(160,140), b:(240,140)
  mR2.x = 300; mR2.y = 180; // a:(300,140), b:(300,220)
  mR3.x = 400; mR3.y = 140; // a:(360,140), b:(440,140)
  mI1.x = 480; mI1.y = 180; // a:(480,220), b:(480,140)
  mGnd.x = 300; mGnd.y = 240; // gnd:(300,220)
  ex3.components = [mV1, mR1, mR2, mR3, mI1, mGnd];
  ex3.wires = [
    createWire([{ x: 100, y: 140 }, { x: 160, y: 140 }], { componentId: mV1.id, terminalId: 'a' }, { componentId: mR1.id, terminalId: 'a' }),
    createWire([{ x: 240, y: 140 }, { x: 300, y: 140 }], { componentId: mR1.id, terminalId: 'b' }, { componentId: mR2.id, terminalId: 'a' }),
    createWire([{ x: 300, y: 140 }, { x: 360, y: 140 }], { componentId: mR2.id, terminalId: 'a' }, { componentId: mR3.id, terminalId: 'a' }),
    createWire([{ x: 440, y: 140 }, { x: 480, y: 140 }], { componentId: mR3.id, terminalId: 'b' }, { componentId: mI1.id, terminalId: 'b' }),
    createWire([{ x: 100, y: 220 }, { x: 300, y: 220 }], { componentId: mV1.id, terminalId: 'b' }, { componentId: mR2.id, terminalId: 'b' }),
    createWire([{ x: 300, y: 220 }, { x: 480, y: 220 }], { componentId: mR2.id, terminalId: 'b' }, { componentId: mI1.id, terminalId: 'a' }),
  ];
  ex3.junctions = [createJunction(300, 140), createJunction(300, 220)];

  // 4. Dual voltage source (opposing sources -> negative current example)
  const ex4 = createEmptyDiagram('Ejemplo 4: Dos fuentes de tensión con corriente inversa');
  ex4.id = 'curated-ex-negative-current';
  ex4.description = 'Compara las fuentes enfrentadas de 5 V y 12 V a través de las ramas resistivas. Comprueba qué corrientes resultan negativas para la orientación elegida.';
  ex4.difficulty = 'basico';
  ex4.tags = ['mallas', 'signos', 'negativos', 'multifuente'];
  const nV1 = createComponent('voltage_source', 100, 180, [], { designator: 'V1', value: 5, displayUnit: 'V', rotation: 90 });
  const nR1 = createComponent('resistor', 200, 140, [nV1], { designator: 'R1', value: 100, displayUnit: 'Ω', rotation: 0 });
  const nR2 = createComponent('resistor', 300, 180, [nV1, nR1], { designator: 'R2', value: 250, displayUnit: 'Ω', rotation: 90 });
  const nV2 = createComponent('voltage_source', 420, 180, [nV1, nR1, nR2], { designator: 'V2', value: 12, displayUnit: 'V', rotation: 90 });
  const nGnd = createComponent('ground', 300, 240, [nV1, nR1, nR2, nV2], { designator: 'GND1' });
  ex4.components = [nV1, nR1, nR2, nV2, nGnd];
  ex4.wires = [
    createWire([{ x: 100, y: 140 }, { x: 160, y: 140 }], { componentId: nV1.id, terminalId: 'a' }, { componentId: nR1.id, terminalId: 'a' }),
    createWire([{ x: 240, y: 140 }, { x: 300, y: 140 }], { componentId: nR1.id, terminalId: 'b' }, { componentId: nR2.id, terminalId: 'a' }),
    createWire([{ x: 300, y: 140 }, { x: 420, y: 140 }], { componentId: nR2.id, terminalId: 'a' }, { componentId: nV2.id, terminalId: 'a' }),
    createWire([{ x: 100, y: 220 }, { x: 300, y: 220 }], { componentId: nV1.id, terminalId: 'b' }, { componentId: nR2.id, terminalId: 'b' }),
    createWire([{ x: 300, y: 220 }, { x: 420, y: 220 }], { componentId: nR2.id, terminalId: 'b' }, { componentId: nV2.id, terminalId: 'b' }),
  ];
  ex4.junctions = [createJunction(300, 140), createJunction(300, 220)];

  return [ex1, ex2, ex3, ex4];
}
