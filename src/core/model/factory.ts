import type {
  CircuitComponent,
  CircuitDiagram,
  CircuitWire,
  ComponentType,
  JunctionEntity,
  Point,
  RotationDeg,
} from './types.ts';

export const CURRENT_SCHEMA_VERSION = 3;

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Deterministic-safe fallback for non-secure or test contexts
  const hex = () => Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
  return `${hex()}-${hex().slice(0, 4)}-4${hex().slice(1, 4)}-a${hex().slice(1, 4)}-${hex()}${hex().slice(0, 4)}`;
}

const DESIGNATOR_PREFIX: Record<ComponentType, string> = {
  resistor: 'R',
  capacitor: 'C', inductor: 'L', ac_voltage_source: 'V', ac_current_source: 'I',
  voltage_source: 'V',
  current_source: 'I',
  switch: 'S',
  ground: 'GND',
  ammeter: 'A',
  voltmeter: 'VM',
};

const DEFAULT_VALUES: Record<ComponentType, { value: number; unit: string }> = {
  resistor: { value: 100, unit: 'Ω' },
  capacitor: { value: 1e-5, unit: 'µF' },
  inductor: { value: 0.1, unit: 'mH' },
  ac_voltage_source: { value: 12, unit: 'V' },
  ac_current_source: { value: 0.01, unit: 'mA' },
  voltage_source: { value: 12, unit: 'V' },
  current_source: { value: 0.01, unit: 'mA' },
  switch: { value: 0, unit: '' },
  ground: { value: 0, unit: '' },
  ammeter: { value: 0, unit: 'A' },
  voltmeter: { value: 0, unit: 'V' },
};

export function nextDesignator(type: ComponentType, existing: ReadonlyArray<CircuitComponent>): string {
  const prefix = DESIGNATOR_PREFIX[type];
  const used = new Set(existing.map((c) => c.designator.toUpperCase()));
  let idx = 1;
  while (used.has(`${prefix}${idx}`.toUpperCase())) {
    idx++;
  }
  return `${prefix}${idx}`;
}

export function createComponent(
  type: ComponentType,
  x: number,
  y: number,
  existing: ReadonlyArray<CircuitComponent> = [],
  overrides: Partial<CircuitComponent> = {},
): CircuitComponent {
  const defaults = DEFAULT_VALUES[type];
  return {
    id: overrides.id ?? generateUuid(),
    designator: overrides.designator ?? nextDesignator(type, existing),
    type,
    x: Math.round(x / 20) * 20,
    y: Math.round(y / 20) * 20,
    rotation: (overrides.rotation ?? 0) as RotationDeg,
    polarityFlipped: overrides.polarityFlipped ?? false,
    value: overrides.value ?? defaults.value,
    displayUnit: overrides.displayUnit ?? defaults.unit,
    closed: type === 'switch' ? (overrides.closed ?? true) : overrides.closed,
    known: overrides.known,
    unknownTarget: overrides.unknownTarget,
    phaseDeg: overrides.phaseDeg,
    futureMeta: overrides.futureMeta,
  };
}

export function createWire(
  points: Point[],
  fromTerminal?: { componentId: string; terminalId: string },
  toTerminal?: { componentId: string; terminalId: string },
): CircuitWire {
  return {
    id: generateUuid(),
    points: points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })),
    fromTerminal,
    toTerminal,
  };
}

export function createJunction(x: number, y: number): JunctionEntity {
  return {
    id: generateUuid(),
    x: Math.round(x),
    y: Math.round(y),
  };
}

export function createEmptyDiagram(name = 'Circuito sin título'): CircuitDiagram {
  const now = new Date().toISOString();
  return {
    id: generateUuid(),
    schemaVersion: CURRENT_SCHEMA_VERSION,
    name,
    standard: 'IEC',
    components: [],
    wires: [],
    junctions: [],
    createdAt: now,
    updatedAt: now,
    revision: 1,
  };
}

export function cloneDiagram(diagram: CircuitDiagram): CircuitDiagram {
  return structuredClone(diagram);
}
