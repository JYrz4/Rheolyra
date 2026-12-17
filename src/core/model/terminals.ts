import type { CircuitComponent, ComponentType, Point, RotationDeg, TerminalSpec } from './types.ts';

/**
 * Canonical terminal geometry at rotation = 0.
 * Grid unit = 20 px; standard 2-terminal span = 80 px (-40 to +40).
 */
export function getComponentTerminalSpecs(type: ComponentType, polarityFlipped = false): TerminalSpec[] {
  switch (type) {
    case 'ground':
      return [{ id: 'gnd', label: 'GND', offsetX: 0, offsetY: -20 }];
    case 'ac_voltage_source':
    case 'ac_current_source':
    case 'voltage_source':
    case 'current_source': {
      const aLabel = (type === 'voltage_source' || type === 'ac_voltage_source') ? '+' : '→';
      const bLabel = (type === 'voltage_source' || type === 'ac_voltage_source') ? '−' : '←';
      if (!polarityFlipped) {
        return [
          { id: 'a', label: aLabel, offsetX: -40, offsetY: 0 },
          { id: 'b', label: bLabel, offsetX: 40, offsetY: 0 },
        ];
      }
      return [
        { id: 'a', label: bLabel, offsetX: -40, offsetY: 0 },
        { id: 'b', label: aLabel, offsetX: 40, offsetY: 0 },
      ];
    }
    case 'ammeter':
    case 'voltmeter':
      if (!polarityFlipped) {
        return [
          { id: 'a', label: '+', offsetX: -40, offsetY: 0 },
          { id: 'b', label: '−', offsetX: 40, offsetY: 0 },
        ];
      }
      return [
        { id: 'a', label: '−', offsetX: -40, offsetY: 0 },
        { id: 'b', label: '+', offsetX: 40, offsetY: 0 },
      ];
    case 'resistor':
    case 'switch':
    default:
      return [
        { id: 'a', label: '1', offsetX: -40, offsetY: 0 },
        { id: 'b', label: '2', offsetX: 40, offsetY: 0 },
      ];
  }
}

export function rotateOffset(dx: number, dy: number, rotation: RotationDeg): Point {
  switch (rotation) {
    case 0:
      return { x: dx, y: dy };
    case 90:
      return { x: -dy, y: dx };
    case 180:
      return { x: -dx, y: -dy };
    case 270:
      return { x: dy, y: -dx };
  }
}

export interface WorldTerminal {
  componentId: string;
  terminalId: string;
  label: string;
  x: number;
  y: number;
}

export function getWorldTerminals(component: CircuitComponent): WorldTerminal[] {
  const specs = getComponentTerminalSpecs(component.type, component.polarityFlipped);
  return specs.map((spec) => {
    const rot = rotateOffset(spec.offsetX, spec.offsetY, component.rotation);
    return {
      componentId: component.id,
      terminalId: spec.id,
      label: spec.label,
      x: Math.round(component.x + rot.x),
      y: Math.round(component.y + rot.y),
    };
  });
}

export function hasPolarity(type: ComponentType): boolean {
  return type === 'voltage_source' || type === 'current_source' || type === 'ac_voltage_source' ||
    type === 'ac_current_source' || type === 'voltmeter' || type === 'ammeter';
}

/**
 * Returns the logical positive/entry terminal index [posIdx, negIdx] considering polarityFlipped.
 */
export function getLogicalPolarityOrder(component: CircuitComponent): { posTerminalId: string; negTerminalId: string } {
  if (hasPolarity(component.type) && component.polarityFlipped) {
    return { posTerminalId: 'b', negTerminalId: 'a' };
  }
  return { posTerminalId: 'a', negTerminalId: 'b' };
}
