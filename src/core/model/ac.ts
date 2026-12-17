import type { CircuitDiagram, ComponentType } from './types.ts';
import { createComponent, createEmptyDiagram, createJunction, createWire } from './factory.ts';

export const isAc = (diagram: CircuitDiagram) => diagram.acFrequencyHz !== undefined;
export const isSinusoidalSource = (type: ComponentType) => type === 'ac_voltage_source' || type === 'ac_current_source';
export const isAcOnly = (type: ComponentType) => isSinusoidalSource(type) || type === 'capacitor' || type === 'inductor';

export const AC_EXAMPLES = [
  'RC serie · desfase capacitivo', 'RL serie · desfase inductivo',
  'RLC serie · resonancia', 'Red mixta · filtro de dos nodos',
  'RC · filtro paso bajo', 'CR · filtro paso alto', 'RLC · filtro paso banda', 'RLC · filtro rechazo de banda',
] as const;

export function createAcExample(index: number): CircuitDiagram {
  const name = AC_EXAMPLES[index];
  if (name === undefined) throw new RangeError('Ejemplo AC desconocido.');
  if (index >= 4) return createFilterExample(index, name);
  const diagram = createEmptyDiagram(name);
  diagram.acFrequencyHz = index === 2 ? 1 / (2 * Math.PI * Math.sqrt(0.1 * 1e-5)) : 50;
  const source = createComponent('ac_voltage_source', 80, 160, [], { rotation: 90 });
  const resistor = createComponent('resistor', 200, 80);
  const capacitor = createComponent('capacitor', 440, 80);
  const inductor = createComponent('inductor', 320, 80);
  const ground = createComponent('ground', 80, 260);
  const ref = (component: typeof source, terminalId: string) => ({ componentId: component.id, terminalId });
  const wire = createWire;
  diagram.components = [source, resistor, ground];
  diagram.wires = [
    wire([{x:80,y:200},{x:80,y:240}], ref(source,'b'), ref(ground,'gnd')),
    wire([{x:80,y:120},{x:80,y:80},{x:160,y:80}], ref(source,'a'), ref(resistor,'a')),
  ];
  diagram.junctions.push(createJunction(80, 220));
  if (index === 3) {
    inductor.rotation = 90;
    inductor.y = 160;
    capacitor.rotation = 90;
    capacitor.y = 160;
    const second = createComponent('resistor', 380, 80, diagram.components);
    diagram.components.push(inductor, second, capacitor);
    diagram.junctions.push(createJunction(320, 80), createJunction(320, 220));
    diagram.wires.push(
      wire([{x:240,y:80},{x:340,y:80}], ref(resistor,'b'), ref(second,'a')),
      wire([{x:320,y:120},{x:320,y:80}], ref(inductor,'a')),
      wire([{x:420,y:80},{x:440,y:80},{x:440,y:120}], ref(second,'b'), ref(capacitor,'a')),
      wire([{x:320,y:200},{x:320,y:220},{x:80,y:220}], ref(inductor,'b')),
      wire([{x:440,y:200},{x:440,y:220},{x:320,y:220}], ref(capacitor,'b')),
    );
    return diagram;
  }
  const chain = index === 0 ? [capacitor] : index === 1 ? [inductor] : [inductor, capacitor];
  let previous = resistor;
  for (const component of chain) {
    diagram.components.push(component);
    diagram.wires.push(wire([{x:previous.x+40,y:80},{x:component.x-40,y:80}], ref(previous,'b'), ref(component,'a')));
    previous = component;
  }
  const end = previous.x + 60;
  diagram.wires.push(wire([{x:previous.x+40,y:80},{x:end,y:80},{x:end,y:220},{x:80,y:220}], ref(previous,'b')));
  return diagram;
}

function createFilterExample(index: number, name: string): CircuitDiagram {
  const d = createEmptyDiagram(name);
  d.acFrequencyHz = 50;
  const source = createComponent('ac_voltage_source', 80, 160, [], { rotation: 90, designator: 'IN', value: 1 });
  const ground = createComponent('ground', 80, 280);
  const types = index === 4 ? ['resistor', 'capacitor'] as const :
    index === 5 ? ['capacitor', 'resistor'] as const :
    index === 6 ? ['inductor', 'capacitor', 'resistor'] as const : ['resistor', 'inductor', 'capacitor'] as const;
  const chain = types.map((type, i) => createComponent(type, 200 + 160 * i, 80));
  const tail = chain.at(-1)!;
  const leftTap = chain[index === 7 ? 1 : chain.length - 1]!.x - 80;
  const rightTap = tail.x + 80;
  const meter = createComponent('voltmeter', (leftTap + rightTap) / 2, 160, [], { designator: 'OUT' });
  const terminal = (c: typeof source, terminalId: string) => ({ componentId: c.id, terminalId });
  d.components = [source, ...chain, meter, ground];
  d.wires = [
    createWire([{ x: 80, y: 120 }, { x: 80, y: 80 }, { x: 160, y: 80 }], terminal(source, 'a'), terminal(chain[0]!, 'a')),
    createWire([{ x: 80, y: 200 }, { x: 80, y: 260 }], terminal(source, 'b'), terminal(ground, 'gnd')),
    createWire([{ x: tail.x + 40, y: 80 }, { x: rightTap, y: 80 }, { x: rightTap, y: 220 }, { x: 80, y: 220 }], terminal(tail, 'b')),
    createWire([{ x: meter.x - 40, y: 160 }, { x: leftTap, y: 160 }, { x: leftTap, y: 80 }], terminal(meter, 'a')),
    createWire([{ x: meter.x + 40, y: 160 }, { x: rightTap, y: 160 }], terminal(meter, 'b')),
  ];
  chain.slice(1).forEach((part, i) => {
    const previous = chain[i]!;
    d.wires.push(createWire([{ x: previous.x + 40, y: 80 }, { x: part.x - 40, y: 80 }], terminal(previous, 'b'), terminal(part, 'a')));
  });
  d.junctions = [createJunction(80, 220), createJunction(leftTap, 80), createJunction(rightTap, 160)];
  return d;
}
