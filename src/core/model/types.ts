/**
 * Independent electrical & schematic model for Rheolyra.
 * Graphic layout (x, y, rotation, wire points) is strictly decoupled from
 * electrical topology (Netlist built from explicit terminal bindings & junctions).
 */

export type AnalysisDomain = 'dc_resistive' | 'ac_phasor' | 'transient';

export type ComponentType =
  | 'resistor'
  | 'capacitor'
  | 'inductor'
  | 'ac_voltage_source'
  | 'ac_current_source'
  | 'voltage_source'
  | 'current_source'
  | 'switch'
  | 'ground'
  | 'ammeter'
  | 'voltmeter';

export type SymbolStandard = 'IEC' | 'ANSI';

export type RotationDeg = 0 | 90 | 180 | 270;

export interface Point {
  x: number;
  y: number;
}

export interface TerminalSpec {
  id: string; // e.g. 'a', 'b', 'pos', 'neg', 'gnd'
  label: string;
  offsetX: number; // Relative to component center at rotation=0
  offsetY: number;
}

export interface KnownOverrides {
  resistance?: number; // Ω
  voltage?: number;    // V (V_a - V_b or V_+ - V_-)
  current?: number;    // A (into terminal 0 / out of + depending on convention)
  power?: number;      // W
}

export interface CircuitComponent {
  id: string;          // Stable UUID
  designator: string;  // Editable label e.g. 'R1', 'V1', 'I1', 'S1', 'GND1', 'A1', 'VM1'
  type: ComponentType;
  x: number;
  y: number;
  rotation: RotationDeg;
  polarityFlipped?: boolean;
  /** Primary canonical SI value: Ω for resistor, V for voltage_source, A for current_source */
  value: number;
  /** Preferred display unit string (e.g. 'kΩ', 'V', 'mA') */
  displayUnit: string;
  /** For switch: true = closed (0 Ω), false = open (infinite Ω) */
  closed?: boolean;
  /** Optional known overrides for Exercise Mode / Inverse Solver */
  known?: KnownOverrides;
  /** Mark a parameter as an explicit unknown target in Exercise Mode */
  unknownTarget?: 'resistance' | 'voltage' | 'current' | 'power';
  /** Source phase in degrees for sinusoidal sources. */
  phaseDeg?: number;
  /** Future AC / transient extensibility metadata without active fake simulation */
  futureMeta?: {
    domain?: AnalysisDomain;
    phaseDeg?: number;
    frequencyHz?: number;
  };
}

export interface WireEndpoint {
  x: number;
  y: number;
  /** Explicit binding when attached to a component terminal */
  componentId?: string;
  terminalId?: string;
}

export interface CircuitWire {
  id: string;
  points: Point[]; // Orthogonal polyline points
  fromTerminal?: { componentId: string; terminalId: string };
  toTerminal?: { componentId: string; terminalId: string };
}

export interface JunctionEntity {
  id: string;
  x: number;
  y: number;
}

export interface CircuitDiagram {
  id: string;
  schemaVersion: number;
  name: string;
  description?: string;
  standard: SymbolStandard;
  /** Omitted on legacy DC projects. */
  acFrequencyHz?: number;
  components: CircuitComponent[];
  wires: CircuitWire[];
  junctions: JunctionEntity[];
  createdAt: string;
  updatedAt: string;
  revision: number;
  tags?: string[];
  difficulty?: 'basico' | 'intermedio' | 'avanzado';
}

export interface NetlistNode {
  id: number;          // 0 is reference ground
  name: string;        // '0 (GND)', 'N1', 'N2', ...
  isGround: boolean;
  connections: Array<{ componentId: string; terminalId: string }>;
  coordinates: Point[];
}

export interface NetlistBranch {
  component: CircuitComponent;
  nodeA: number; // Terminal 0 (+ or a)
  nodeB: number; // Terminal 1 (- or b), or nodeA for ground
}

export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export interface CircuitDiagnostic {
  code:
    | 'EMPTY_CIRCUIT'
    | 'DISCONNECTED_COMPONENT'
    | 'FLOATING_NODE'
    | 'NO_GROUND_AUTO_REF'
    | 'INVALID_VALUE'
    | 'SHORT_CIRCUIT'
    | 'OPEN_CURRENT_SOURCE'
    | 'INCOMPATIBLE_VOLTAGE_SOURCES'
    | 'INDETERMINATE_PARALLEL_VSOURCES'
    | 'INCOMPATIBLE_CURRENT_SOURCES'
    | 'SINGULAR_SYSTEM'
    | 'ILL_CONDITIONED'
    | 'OUT_OF_RANGE'
    | 'NO_ACTIVE_SOURCES'
    | 'OPEN_CIRCUIT_BRANCH'
    | 'CROSSING_NO_JUNCTION';
  severity: DiagnosticSeverity;
  message: string;
  componentIds?: string[];
  nodeIds?: number[];
}

export interface ElectricalNetlist {
  nodes: NetlistNode[];
  branches: NetlistBranch[];
  groundNodeId: number;
  hasExplicitGround: boolean;
  diagnostics: CircuitDiagnostic[];
  /** Map from "componentId:terminalId" -> nodeId */
  terminalToNode: Map<string, number>;
  /** Number of electrically isolated connected components (islands) */
  islandCount: number;
}
