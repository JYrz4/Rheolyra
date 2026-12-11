import { abs, complex, scale } from './acLinear.ts';
import { solveAcMna, type AcBranch, type AcComplex, type AcResult } from './acMna.ts';
import { buildNetlist } from '../model/netlist.ts';
import type { CircuitDiagram, ElectricalNetlist } from '../model/types.ts';

export type AcCircuitReport =
  | { kind: 'ready'; frequency: number; netlist: ElectricalNetlist; result: AcResult }
  | { kind: 'unavailable'; frequency: number; netlist: ElectricalNetlist; message: string };

export function analyzeAcCircuit(diagram: CircuitDiagram): AcCircuitReport {
  return prepareAcCircuit(diagram)(diagram.acFrequencyHz ?? 0);
}

/** Build terminal connectivity once for a fixed snapshot. */
export function prepareAcCircuit(diagram: CircuitDiagram): (frequency: number) => AcCircuitReport {
  const netlist = buildNetlist(diagram);
  const unavailable = (frequency: number, message: string): AcCircuitReport => ({ kind: 'unavailable', frequency, netlist, message });
  if (!netlist.branches.length) return frequency => unavailable(frequency, 'Añade componentes y conéctalos para resolver el circuito AC.');
  const branches: AcBranch[] = [];
  for (const { component: c, nodeA, nodeB } of netlist.branches) {
    const base = { id: c.id, nodeA, nodeB, value: c.value };
    switch (c.type) {
      case 'resistor':
      case 'capacitor':
      case 'inductor':
        branches.push({ ...base, type: c.type });
        break;
      case 'ac_voltage_source':
      case 'ac_current_source':
        branches.push({ ...base, type: c.type === 'ac_voltage_source' ? 'voltage_source' : 'current_source', phaseDeg: c.phaseDeg });
        break;
      case 'ammeter':
        branches.push({ ...base, type: 'voltage_source', value: 0 });
        break;
      case 'switch':
        branches.push({ ...base, type: c.closed === false ? 'current_source' : 'voltage_source', value: 0 });
        break;
      case 'voltmeter':
        branches.push({ ...base, type: 'current_source', value: 0 });
        break;
      default:
        return frequency => unavailable(frequency, 'Sustituye las fuentes DC por fuentes sinusoidales para resolver en AC.');
    }
  }
  return frequency => {
    try {
      const result = solveAcMna(branches, frequency);
      if (result.diagnostics.parameterSensitivity === 'high') {
        return unavailable(frequency, 'Sensibilidad numérica alta. Se omiten todos los resultados AC porque no se puede acreditar su precisión.');
      }
      if (result.branches.some(branch => !Number.isFinite(abs(branch.power)))) {
        return unavailable(frequency, 'Potencia aparente fuera del rango numérico.');
      }
      return { kind: 'ready', frequency, netlist, result };
    } catch (error) {
      return unavailable(frequency, error instanceof Error ? error.message : 'El circuito AC no se pudo resolver.');
    }
  };
}

export function passiveImmittance(type: string, value: number, frequency: number): { impedance: AcComplex; admittance: AcComplex } | undefined {
  const omega = 2 * Math.PI * frequency;
  if (type === 'resistor') return { impedance: complex(value), admittance: complex(1 / value) };
  if (type !== 'capacitor' && type !== 'inductor') return undefined;
  const reactance = type === 'capacitor' ? -1 / (omega * value) : omega * value;
  return { impedance: complex(0, reactance), admittance: scale(complex(0, -1), 1 / reactance) };
}
