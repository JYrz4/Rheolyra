import { createComponent } from '../model/factory.ts';
import type { CircuitDiagram, ElectricalNetlist, NetlistBranch } from '../model/types.ts';
import { solveMNA, type MnaSolution } from './mna.ts';

export interface TheveninNortonResult {
  ok: boolean;
  status: 'finite' | 'short' | 'open' | 'incompatible' | 'undetermined' | 'numerical_error' | 'invalid_port';
  nodeAId: number;
  nodeBId: number;
  nodeAName: string;
  nodeBName: string;
  vTh: number | null;
  iN: number | null;
  rTh: number | null;
  isPureShort: boolean;
  isPureOpen: boolean;
  verificationPassed: boolean;
  reason: string;
}

function reachable(branches: NetlistBranch[], start: number): Set<number> {
  const adjacency = new Map<number, number[]>();
  for (const { nodeA, nodeB } of branches) {
    for (const [a, b] of [[nodeA, nodeB], [nodeB, nodeA]] as const) {
      const row = adjacency.get(a);
      if (row) row.push(b);
      else adjacency.set(a, [b]);
    }
  }
  const seen = new Set([start]);
  const queue = [start];
  for (const node of queue) {
    for (const next of adjacency.get(node) ?? []) {
      if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  return seen;
}

function diagnose(solution: MnaSolution): TheveninNortonResult['status'] {
  const codes = solution.diagnostics.filter(({ severity }) => severity === 'error').map(({ code }) => code);
  if (codes.some((code) => code === 'ILL_CONDITIONED' || code === 'OUT_OF_RANGE' || code === 'INVALID_VALUE')) return 'numerical_error';
  if (codes.some((code) => code === 'SHORT_CIRCUIT' || code.startsWith('INCOMPATIBLE') || code === 'OPEN_CURRENT_SOURCE')) return 'incompatible';
  return 'undetermined';
}

export function computeTheveninNorton(
  diagram: CircuitDiagram, nodeAId: number, nodeBId: number, baseMna?: MnaSolution,
): TheveninNortonResult {
  const mna = baseMna ?? solveMNA(diagram, { trace: false });
  const netlist = mna.netlist;
  const nodeA = netlist.nodes.find((n) => n.id === nodeAId);
  const nodeB = netlist.nodes.find((n) => n.id === nodeBId);
  const result = (
    status: TheveninNortonResult['status'], reason: string,
    vTh: number | null = null, iN: number | null = null, rTh: number | null = null,
  ): TheveninNortonResult => ({
    ok: status === 'finite' || status === 'open' || status === 'short',
    status, nodeAId, nodeBId,
    nodeAName: nodeA?.name ?? `N${nodeAId}`, nodeBName: nodeB?.name ?? `N${nodeBId}`,
    vTh, iN, rTh, isPureShort: status === 'short', isPureOpen: status === 'open',
    verificationPassed: status === 'finite' || status === 'short' || status === 'open',
    reason,
  });
  if (!nodeA || !nodeB || nodeAId === nodeBId) {
    return result('invalid_port', 'Selecciona dos nodos eléctricos distintos y válidos.');
  }

  const ideal = netlist.branches.filter(({ component: c }) =>
    c.type === 'voltage_source' || c.type === 'ammeter' || (c.type === 'switch' && c.closed !== false));
  const passive = [...ideal.map((branch) => ({ ...branch, component: { ...branch.component, value: 0 } })),
    ...netlist.branches.filter(({ component }) => component.type === 'resistor')];
  const region = reachable(passive, nodeAId);
  const isShort = reachable(ideal, nodeAId).has(nodeBId);
  const isOpen = !region.has(nodeBId);
  const vTh = mna.ok ? mna.nodeVoltages.get(nodeAId)! - mna.nodeVoltages.get(nodeBId)! : null;
  if (vTh !== null && !Number.isFinite(vTh)) return result('numerical_error', 'La tensión del puerto está fuera de rango.');
  if (mna.ok && isShort) {
    return result('short', 'Las restricciones ideales fijan la tensión del puerto. Rth = 0 Ω y la corriente de corto carece de valor finito determinado.', vTh, null, 0);
  }

  // The same physical nodes and terminal bindings are used in each port experiment.
  const shortProbe = createComponent('voltage_source', 0, 0, [], { designator: 'Sonda de 0 V', value: 0 });
  const shorted = solveMNA({
    ...netlist,
    branches: [...netlist.branches, { component: shortProbe, nodeA: nodeAId, nodeB: nodeBId }],
  }, { trace: false });
  const shortCurrent = shorted.branchResults.find((branch) => branch.componentId === shortProbe.id)?.current ?? null;
  if (isOpen && shorted.ok && shortCurrent !== null && (!mna.ok || vTh !== null)) {
    return result('open', 'El puerto carece de camino pasivo. Rth es infinita y la tensión en abierto no queda determinada.', null, shortCurrent, Infinity);
  }
  if (!mna.ok) return result(diagnose(mna), mna.errorSummary ?? 'La red base no tiene solución única.');
  if (!shorted.ok || shortCurrent === null) {
    return result(diagnose(shorted), shorted.errorSummary ?? 'No se pudo determinar la corriente de corto.', vTh);
  }

  const activeNodes = new Set(region);
  activeNodes.add(0);
  const branches = passive.filter((branch) => region.has(branch.nodeA) && region.has(branch.nodeB));
  if (!region.has(0)) {
    const reference = createComponent('voltage_source', 0, 0, [], { designator: 'Referencia de prueba', value: 0 });
    branches.push({ component: reference, nodeA: nodeBId, nodeB: 0 });
  }
  const test = createComponent('current_source', 0, 0, [], { designator: 'Sonda de 1 A', value: 1 });
  branches.push({ component: test, nodeA: nodeBId, nodeB: nodeAId });
  const testNetlist: ElectricalNetlist = {
    ...netlist, nodes: netlist.nodes.filter((node) => activeNodes.has(node.id)), branches, islandCount: 1, diagnostics: [],
  };
  if (!testNetlist.nodes.some((node) => node.id === 0)) {
    testNetlist.nodes.push({ id: 0, name: 'Referencia de prueba', isGround: true, connections: [], coordinates: [] });
  }
  const measured = solveMNA(testNetlist, { trace: false });
  if (!measured.ok) return result(diagnose(measured), measured.errorSummary ?? 'La sonda de resistencia no se pudo resolver.', vTh, shortCurrent);
  const rTh = measured.nodeVoltages.get(nodeAId)! - measured.nodeVoltages.get(nodeBId)!;
  const predicted = shortCurrent * rTh;
  const scale = Math.max(Math.abs(vTh!), Math.abs(predicted));
  if (!Number.isFinite(predicted) || !Number.isFinite(rTh) || rTh <= 0 ||
      Math.abs(vTh! - predicted) > Math.max(1e-7 * scale, Number.MIN_VALUE)) {
    return result('numerical_error', 'Las mediciones del puerto no satisfacen Vth = In · Rth.', vTh, shortCurrent, rTh);
  }
  return result('finite', 'Equivalente verificado mediante tres mediciones del puerto y Vth = In · Rth.', vTh, shortCurrent, rTh);
}
