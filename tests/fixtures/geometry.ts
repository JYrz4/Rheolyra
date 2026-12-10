import { createComponent, createEmptyDiagram, createJunction, createWire } from '../../src/core/model/factory.ts';

export function disjointElbows(count = 182) {
  const d = createEmptyDiagram('Cables en L');
  for (let i = 0; i < count; i++) {
    const x = i * 100;
    d.wires.push(createWire([{ x, y: 0 }, { x: x + 40, y: 0 }, { x: x + 40, y: 60 }]));
  }
  return d;
}

export function resistorMesh(size = 12) {
  const d = createEmptyDiagram('Malla de resistencias');
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const x = col * 160, y = row * 160;
      d.junctions.push(createJunction(x, y));
      if (col + 1 < size) {
        d.components.push(createComponent('resistor', x + 80, y, d.components, { value: 100 }));
        d.wires.push(createWire([{ x, y }, { x: x + 40, y }]), createWire([{ x: x + 120, y }, { x: x + 160, y }]));
      }
      if (row + 1 < size) {
        d.components.push(createComponent('resistor', x, y + 80, d.components, { value: 100, rotation: 90 }));
        d.wires.push(createWire([{ x, y }, { x, y: y + 40 }]), createWire([{ x, y: y + 120 }, { x, y: y + 160 }]));
      }
    }
  }
  return d;
}

export function crossingGrid(rows: number, columns: number) {
  const d = createEmptyDiagram('Cruces sin unión');
  for (let i = 1; i <= rows; i++) {
    d.wires.push(createWire([{ x: 0, y: i * 4 }, { x: (columns + 1) * 4, y: i * 4 }]));
  }
  for (let i = 1; i <= columns; i++) {
    d.wires.push(createWire([{ x: i * 4, y: 0 }, { x: i * 4, y: (rows + 1) * 4 }]));
  }
  return d;
}
