// Builds a real diagram from an abstract netlist, so oracles exercise the same path as the editor.
import { createComponent, createEmptyDiagram, createWire } from '../../src/core/model/factory.ts';
import { getComponentTerminalSpecs, getLogicalPolarityOrder } from '../../src/core/model/terminals.ts';
import type { CircuitComponent, CircuitDiagram, ComponentType } from '../../src/core/model/types.ts';

export interface OraclePart {
  type: ComponentType; a: number; b: number; value?: number;
  overrides?: Partial<CircuitComponent>;
}
export function oracleDiagram(parts: OraclePart[], frequency?: number): CircuitDiagram {
  const diagram = createEmptyDiagram('Oráculo');
  if (frequency !== undefined) diagram.acFrequencyHz = frequency;
  const anchors = new Map<number, { componentId: string; terminalId: string }>();
  const connect = (node: number, componentId: string, terminalId: string) => {
    const anchor = anchors.get(node);
    const end = { componentId, terminalId };
    if (!anchor) { anchors.set(node, end); return; }
    const x = 9000 + 40 * diagram.wires.length;
    diagram.wires.push(createWire([{ x, y: 9000 }, { x, y: 9020 }], anchor, end));
  };
  const ground = createComponent('ground', 0, 0, []);
  diagram.components.push(ground);
  connect(0, ground.id, getComponentTerminalSpecs('ground')[0]!.id);
  parts.forEach((part, index) => {
    const component = createComponent(part.type, 0, 200 * (index + 1), diagram.components,
      { value: part.value, ...part.overrides, id: 'part-' + index });
    diagram.components.push(component);
    const order = getLogicalPolarityOrder(component);
    connect(part.a, component.id, order.posTerminalId);
    connect(part.b, component.id, order.negTerminalId);
  });
  return diagram;
}
