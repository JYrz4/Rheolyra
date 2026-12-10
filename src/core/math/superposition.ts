import type { CircuitDiagram } from '../model/types.ts';
import { solveMNA, type MnaSolution } from './mna.ts';

export interface SuperpositionSubcase {
  activeSourceId: string;
  activeSourceLabel: string;
  activeSourceType: 'voltage_source' | 'current_source';
  activeSourceValue: number;
  deactivatedNotes: string[];
  solution: MnaSolution;
}

export interface SuperpositionTrace {
  applicable: boolean;
  reason: string;
  subcases: SuperpositionSubcase[];
  combinedBranches: Array<{
    componentId: string;
    designator: string;
    partialVoltages: number[];
    totalVoltage: number;
    partialCurrents: number[];
    totalCurrent: number;
    totalPower: number;
  }>;
  powerWarning: string;
}

/**
 * Superposition theorem:
 * Solves one independent active source at a time (other voltage sources replaced by 0 V short,
 * other current sources opened/removed), then sums partial branch voltages and currents.
 */
export function analyzeSuperposition(diagram: CircuitDiagram, fullMna: MnaSolution): SuperpositionTrace {
  const powerWarning =
    'La potencia eléctrica (P = V·I = I²·R) NO es lineal: no puede sumarse por superposición. Se calcula únicamente a partir de la tensión e intensidad totales.';

  if (!fullMna.ok) {
    return {
      applicable: false,
      reason: fullMna.errorSummary ?? 'El circuito completo no tiene solución única.',
      subcases: [],
      combinedBranches: [],
      powerWarning,
    };
  }

  const activeSources = diagram.components.filter(
    (c) => (c.type === 'voltage_source' || c.type === 'current_source') && Math.abs(c.value) > 0,
  );

  if (activeSources.length < 2) {
    return {
      applicable: false,
      reason:
        activeSources.length === 0
          ? 'No hay fuentes independientes activas.'
          : 'Solo existe 1 fuente activa; la superposición aporta valor didáctico cuando hay 2 o más fuentes independientes.',
      subcases: [],
      combinedBranches: [],
      powerWarning,
    };
  }

  const subcases: SuperpositionSubcase[] = [];

  for (const activeSrc of activeSources) {
    const deactivatedNotes: string[] = [];
    const branches = fullMna.netlist.branches.map((branch) => {
      const c = branch.component;
      if (c.id === activeSrc.id || (c.type !== 'current_source' && c.type !== 'voltage_source')) return branch;
      deactivatedNotes.push(`${c.designator} ${c.type === 'current_source' ? 'abierta (0 A)' : 'cortocircuitada (0 V)'}`);
      // A zero-current source keeps the open branch's voltage and both terminal identities.
      return { ...branch, component: { ...c, value: 0 } };
    });
    const subSol = solveMNA({ ...fullMna.netlist, branches }, { trace: false });
    if (!subSol.ok) {
      return {
        applicable: false,
        reason: `Al activar solo ${activeSrc.designator}, el subcircuito quedó sin solución única (${subSol.errorSummary ?? 'singular'}).`,
        subcases: [],
        combinedBranches: [],
        powerWarning,
      };
    }

    subcases.push({
      activeSourceId: activeSrc.id,
      activeSourceLabel: activeSrc.designator,
      activeSourceType: activeSrc.type as 'voltage_source' | 'current_source',
      activeSourceValue: activeSrc.value,
      deactivatedNotes,
      solution: subSol,
    });
  }

  const subResults = subcases.map((subcase) => new Map(subcase.solution.branchResults.map((branch) => [branch.componentId, branch])));
  const combinedBranches = fullMna.branchResults.map((fullBr) => {
    const branches = subResults.map((results) => results.get(fullBr.componentId)!);
    const partialVoltages = branches.map((branch) => branch.voltage);
    const partialCurrents = branches.map((branch) => branch.current);

    const totalVoltage = partialVoltages.reduce((a, b) => a + b, 0);
    const totalCurrent = partialCurrents.reduce((a, b) => a + b, 0);

    return {
      componentId: fullBr.componentId,
      designator: fullBr.designator,
      partialVoltages,
      totalVoltage,
      partialCurrents,
      totalCurrent,
      totalPower: totalVoltage * totalCurrent,
    };
  });

  const close = (total: number, expected: number, contributions: number[]) =>
    Number.isFinite(total) && Math.abs(total - expected) <=
      1e-7 * Math.max(Math.abs(expected), ...contributions.map(Math.abs), Number.MIN_VALUE);
  const mismatch = combinedBranches.find((branch, index) => {
    const full = fullMna.branchResults[index]!;
    return !close(branch.totalVoltage, full.voltage, branch.partialVoltages) ||
      !close(branch.totalCurrent, full.current, branch.partialCurrents) || !Number.isFinite(branch.totalPower);
  });
  if (mismatch) {
    return { applicable: false, reason: `La suma de subcasos no coincide con MNA para ${mismatch.designator}.`, subcases, combinedBranches: [], powerWarning };
  }

  return {
    applicable: true,
    reason: `Principio de superposición aplicado sobre ${activeSources.length} fuentes independientes activas.`,
    subcases,
    combinedBranches,
    powerWarning,
  };
}
