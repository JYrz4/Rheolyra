import { expect, it } from 'vitest';
import { createComponent, createEmptyDiagram } from '../../src/core/model/factory.ts';
import { buildNetlist } from '../../src/core/model/netlist.ts';

it('connects every coincident terminal through the representative at an endpoint and a junction', () => {
  const diagram = createEmptyDiagram();
  const first = createComponent('resistor', 40, 0, [], { designator: 'R1' });
  const second = createComponent('resistor', 40, 0, [first], { designator: 'R2' });
  const tap = createComponent('resistor', 40, 40, [first, second], { designator: 'R3' });
  diagram.components = [first, second, tap];
  diagram.wires = [{ id: 'lead', points: [{ x: 0, y: 0 }, { x: 0, y: 80 }] }];
  diagram.junctions = [{ id: 'tap', x: 0, y: 40 }];

  const { terminalToNode } = buildNetlist(diagram);
  const a = terminalToNode.get(first.id + ':a');
  expect(a).toBeDefined();
  expect(terminalToNode.get(second.id + ':a')).toBe(a);
  expect(terminalToNode.get(tap.id + ':a')).toBe(a);
  expect(terminalToNode.get(first.id + ':b')).not.toBe(a);
});
