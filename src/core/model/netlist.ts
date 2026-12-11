import { inspectEditorGeometry, roundedPointKey as pointKey } from './geometryBudget.ts';
import { getLogicalPolarityOrder, getWorldTerminals } from './terminals.ts';
import type {
  CircuitComponent,
  CircuitDiagnostic,
  CircuitDiagram,
  CircuitWire,
  ElectricalNetlist,
  NetlistBranch,
  NetlistNode,
  Point,
} from './types.ts';

export function pointOnSegment(px: number, py: number, a: Point, b: Point, eps = 1e-6): boolean {
  const minX = Math.min(a.x, b.x) - eps;
  const maxX = Math.max(a.x, b.x) + eps;
  const minY = Math.min(a.y, b.y) - eps;
  const maxY = Math.max(a.y, b.y) + eps;
  if (px < minX || px > maxX || py < minY || py > maxY) return false;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const cross = Math.abs((px - a.x) * dy - (py - a.y) * dx);
  return cross <= eps * (Math.abs(dx) + Math.abs(dy) + 1);
}

function pointOnWire(px: number, py: number, wire: CircuitWire): boolean {
  for (let i = 0; i < wire.points.length - 1; i++) {
    if (pointOnSegment(px, py, wire.points[i]!, wire.points[i + 1]!)) {
      return true;
    }
  }
  return false;
}

class UnionFind {
  private parent: number[];
  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
  }
  find(i: number): number {
    while (this.parent[i] !== i) {
      this.parent[i] = this.parent[this.parent[i]!]!;
      i = this.parent[i]!;
    }
    return i;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[rb] = ra;
  }
}

/**
 * Extracts an independent electrical netlist from the schematic diagram.
 * - Terminals connect via explicit wire endpoint bindings, coincident wire endpoints,
 *   coincident terminals, or explicit JunctionEntity points along wires.
 * - Two crossing wires WITHOUT a JunctionEntity remain electrically isolated.
 */
export function buildNetlist(diagram: CircuitDiagram, options: { crossings?: boolean } = {}): ElectricalNetlist {
  const diagnostics: CircuitDiagnostic[] = [];

  if (diagram.components.length === 0) {
    diagnostics.push({
      code: 'EMPTY_CIRCUIT',
      severity: 'info',
      message: 'El circuito está vacío. Añade componentes para comenzar el análisis.',
    });
    return {
      nodes: [],
      branches: [],
      groundNodeId: 0,
      hasExplicitGround: false,
      diagnostics,
      terminalToNode: new Map(),
      islandCount: 0,
    };
  }

  // Indexing items in Union-Find:
  // [0 .. T-1]: component terminals
  // [T .. T + 2*W - 1]: wire start (2*w) and wire end (2*w + 1)
  // [T + 2*W .. T + 2*W + J - 1]: explicit junctions
  const terminalList: Array<{
    key: string;
    component: CircuitComponent;
    terminalId: string;
    x: number;
    y: number;
  }> = [];
  const terminalIndexByKey = new Map<string, number>();
  const terminalsByCoord = new Map<string, number[]>();

  for (const comp of diagram.components) {
    const wTerms = getWorldTerminals(comp);
    for (const wt of wTerms) {
      const idx = terminalList.length;
      const tKey = `${comp.id}:${wt.terminalId}`;
      terminalList.push({
        key: tKey,
        component: comp,
        terminalId: wt.terminalId,
        x: wt.x,
        y: wt.y,
      });
      terminalIndexByKey.set(tKey, idx);
      const pk = pointKey(wt.x, wt.y);
      const arr = terminalsByCoord.get(pk) ?? [];
      arr.push(idx);
      terminalsByCoord.set(pk, arr);
    }
  }

  const T = terminalList.length;
  const W = diagram.wires.length;
  const J = diagram.junctions.length;
  const uf = new UnionFind(T + 2 * W + J);

  // 1. Direct touching terminals
  for (const indices of terminalsByCoord.values()) {
    for (let i = 1; i < indices.length; i++) {
      uf.union(indices[0]!, indices[i]!);
    }
  }

  // 2. Wire internal continuity + endpoint connections
  const wireEndpointsByCoord = new Map<string, number[]>();
  for (let wIdx = 0; wIdx < W; wIdx++) {
    const wire = diagram.wires[wIdx]!;
    if (wire.points.length < 2) continue;
    const startNode = T + 2 * wIdx;
    const endNode = T + 2 * wIdx + 1;
    // A wire is an ideal conductor between its own two ends
    uf.union(startNode, endNode);

    const pStart = wire.points[0]!;
    const pEnd = wire.points[wire.points.length - 1]!;

    // Explicit terminal bindings
    if (wire.fromTerminal) {
      const tidx = terminalIndexByKey.get(`${wire.fromTerminal.componentId}:${wire.fromTerminal.terminalId}`);
      if (tidx !== undefined) uf.union(startNode, tidx);
    }
    if (wire.toTerminal) {
      const tidx = terminalIndexByKey.get(`${wire.toTerminal.componentId}:${wire.toTerminal.terminalId}`);
      if (tidx !== undefined) uf.union(endNode, tidx);
    }

    // Each terminal bucket was already united in step 1. Attach its representative.
    const startTerminal = terminalsByCoord.get(pointKey(pStart.x, pStart.y))?.[0];
    const endTerminal = terminalsByCoord.get(pointKey(pEnd.x, pEnd.y))?.[0];
    if (startTerminal !== undefined) uf.union(startNode, startTerminal);
    if (endTerminal !== undefined) uf.union(endNode, endTerminal);

    // Coincident wire endpoints
    const kStart = pointKey(pStart.x, pStart.y);
    const listS = wireEndpointsByCoord.get(kStart) ?? [];
    listS.push(startNode);
    wireEndpointsByCoord.set(kStart, listS);

    const kEnd = pointKey(pEnd.x, pEnd.y);
    const listE = wireEndpointsByCoord.get(kEnd) ?? [];
    listE.push(endNode);
    wireEndpointsByCoord.set(kEnd, listE);
  }

  for (const wNodes of wireEndpointsByCoord.values()) {
    for (let i = 1; i < wNodes.length; i++) {
      uf.union(wNodes[0]!, wNodes[i]!);
    }
  }

  // 3. Explicit JunctionEntities connect any wire passing through them and any terminal at their coordinates
  for (let jIdx = 0; jIdx < J; jIdx++) {
    const junc = diagram.junctions[jIdx]!;
    const jNode = T + 2 * W + jIdx;

    const terminal = terminalsByCoord.get(pointKey(junc.x, junc.y))?.[0];
    if (terminal !== undefined) uf.union(jNode, terminal);

    for (let wIdx = 0; wIdx < W; wIdx++) {
      const wire = diagram.wires[wIdx]!;
      if (wire.points.length >= 2 && pointOnWire(junc.x, junc.y, wire)) {
        uf.union(jNode, T + 2 * wIdx);
      }
    }
  }

  // Identify ground roots
  const groundRoots = new Set<number>();
  for (let i = 0; i < T; i++) {
    if (terminalList[i]!.component.type === 'ground') {
      groundRoots.add(uf.find(i));
    }
  }

  const hasExplicitGround = groundRoots.size > 0;

  // Map UF roots (of terminals) to canonical electrical node IDs
  // Ground roots all map to node 0!
  const rootToNodeId = new Map<number, number>();
  let nextNodeId = 1;

  if (hasExplicitGround) {
    for (const gRoot of groundRoots) {
      rootToNodeId.set(gRoot, 0);
    }
  } else {
    // Auto-select reference node: prefer negative terminal of first voltage source, else first terminal of first component
    let refTermIdx = 0;
    const firstVSource = diagram.components.find((c) => c.type === 'voltage_source' || c.type === 'ac_voltage_source');
    if (firstVSource) {
      const { negTerminalId } = getLogicalPolarityOrder(firstVSource);
      const found = terminalIndexByKey.get(`${firstVSource.id}:${negTerminalId}`);
      if (found !== undefined) refTermIdx = found;
    }
    const refRoot = uf.find(refTermIdx);
    rootToNodeId.set(refRoot, 0);
    diagnostics.push({
      code: 'NO_GROUND_AUTO_REF',
      severity: 'info',
      message: 'No hay símbolo de tierra explícito; se tomó automáticamente un nodo de referencia (0 V).',
    });
  }

  for (let i = 0; i < T; i++) {
    const r = uf.find(i);
    if (!rootToNodeId.has(r)) {
      rootToNodeId.set(r, nextNodeId++);
    }
  }

  // Build NetlistNodes
  const nodeMap = new Map<number, NetlistNode>();
  const terminalToNode = new Map<string, number>();

  for (let i = 0; i < T; i++) {
    const t = terminalList[i]!;
    const nodeId = rootToNodeId.get(uf.find(i))!;
    terminalToNode.set(t.key, nodeId);

    let node = nodeMap.get(nodeId);
    if (!node) {
      node = {
        id: nodeId,
        name: nodeId === 0 ? '0 (GND)' : `N${nodeId}`,
        isGround: nodeId === 0,
        connections: [],
        coordinates: [],
      };
      nodeMap.set(nodeId, node);
    }
    node.connections.push({ componentId: t.component.id, terminalId: t.terminalId });
    node.coordinates.push({ x: t.x, y: t.y });
  }

  // Build branches (for 2-terminal components)
  const branches: NetlistBranch[] = [];
  for (const comp of diagram.components) {
    if (comp.type === 'ground') continue;
    const { posTerminalId, negTerminalId } = getLogicalPolarityOrder(comp);
    const nodeA = terminalToNode.get(`${comp.id}:${posTerminalId}`);
    const nodeB = terminalToNode.get(`${comp.id}:${negTerminalId}`);
    if (nodeA === undefined || nodeB === undefined) continue;
    branches.push({ component: comp, nodeA, nodeB });
  }

  // Check connectivity / floating islands / disconnected components
  // Build component adjacency graph over electrical nodes (ignoring open switches and ideal voltmeters)
  const nodeAdj = new Map<number, Set<number>>();
  for (const id of nodeMap.keys()) {
    nodeAdj.set(id, new Set());
  }
  for (const br of branches) {
    if (br.component.type === 'switch' && br.component.closed === false) continue;
    if (br.component.type === 'voltmeter') continue;
    nodeAdj.get(br.nodeA)?.add(br.nodeB);
    nodeAdj.get(br.nodeB)?.add(br.nodeA);
  }

  // Count islands among nodes
  const visitedNodes = new Set<number>();
  let islandCount = 0;
  for (const nodeId of nodeMap.keys()) {
    if (visitedNodes.has(nodeId)) continue;
    islandCount++;
    const stack = [nodeId];
    visitedNodes.add(nodeId);
    while (stack.length > 0) {
      const curr = stack.pop()!;
      for (const nxt of nodeAdj.get(curr) ?? []) {
        if (!visitedNodes.has(nxt)) {
          visitedNodes.add(nxt);
          stack.push(nxt);
        }
      }
    }
  }

  // Check degree-1 dangling terminals (connected to only 1 component terminal in a non-voltmeter/non-open-switch branch)
  const activeConnsPerNode = new Map<number, number>();
  for (const br of branches) {
    if (br.component.type === 'switch' && br.component.closed === false) continue;
    if (br.component.type === 'voltmeter') continue;
    activeConnsPerNode.set(br.nodeA, (activeConnsPerNode.get(br.nodeA) ?? 0) + 1);
    activeConnsPerNode.set(br.nodeB, (activeConnsPerNode.get(br.nodeB) ?? 0) + 1);
  }

  // Check completely disconnected components (either terminal has degree 0 in total node connections)
  for (const comp of diagram.components) {
    if (comp.type === 'ground') continue;
    const { posTerminalId, negTerminalId } = getLogicalPolarityOrder(comp);
    const nA = terminalToNode.get(`${comp.id}:${posTerminalId}`)!;
    const nB = terminalToNode.get(`${comp.id}:${negTerminalId}`)!;
    const degA = nodeMap.get(nA)?.connections.length ?? 0;
    const degB = nodeMap.get(nB)?.connections.length ?? 0;
    if (degA <= 1 || degB <= 1) {
      diagnostics.push({
        code: 'DISCONNECTED_COMPONENT',
        severity: 'warning',
        message: `${comp.designator} tiene al menos un terminal sin conectar o en circuito abierto.`,
        componentIds: [comp.id],
      });
    }
  }

  // Warn about non-connected wire crossings for clarity (info)
  const geometry = options.crossings === false ? undefined : inspectEditorGeometry(diagram);
  if (geometry?.kind === 'ready' && geometry.bridgeCount > 0) {
    diagnostics.push({
      code: 'CROSSING_NO_JUNCTION',
      severity: 'info',
      message: `Hay ${geometry.bridgeCount} cruce(s) de cables sin unión eléctrica explícita (aislados).`,
    });
  }

  const nodes = Array.from(nodeMap.values()).sort((a, b) => a.id - b.id);

  return {
    nodes,
    branches,
    groundNodeId: 0,
    hasExplicitGround,
    diagnostics,
    terminalToNode,
    islandCount,
  };
}
