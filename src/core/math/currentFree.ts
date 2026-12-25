/** Branch as seen by the graph search. Opens and zero-valued current sources must be left out. */
export interface CurrentFreeEdge {
  id: string;
  nodeA: number;
  nodeB: number;
  kind: 'passive' | 'source' | 'short';
}

/**
 * Branches whose current is zero by topology alone: KCL over a cut makes every bridge carry 0 A, and
 * a biconnected block of resistors without an independent source has the all-zero solution.
 * Knowing them exactly avoids presenting the difference of two rounded potentials as a current.
 */
export function currentFreeBranches(edges: readonly CurrentFreeEdge[]): Set<string> {
  const free = new Set<string>();
  markFreeBlocks(edges, free);
  // Ends joined by an ideal short share one potential: a loop closed only through it is unexcited too.
  const parent = new Map<number, number>();
  const root = (node: number): number => {
    let current = node;
    while (parent.has(current)) current = parent.get(current)!;
    return current;
  };
  for (const edge of edges) {
    const a = root(edge.nodeA), b = root(edge.nodeB);
    if (edge.kind === 'short' && a !== b) parent.set(a, b);
  }
  if (parent.size) {
    markFreeBlocks(edges.filter(edge => edge.kind !== 'short')
      .map(edge => ({ ...edge, nodeA: root(edge.nodeA), nodeB: root(edge.nodeB) })), free);
  }
  return free;
}

/** Iterative Tarjan search: a long series chain must not exhaust the call stack. */
function markFreeBlocks(edges: readonly CurrentFreeEdge[], free: Set<string>): void {
  const incident = new Map<number, CurrentFreeEdge[]>();
  for (const edge of edges) {
    if (edge.nodeA === edge.nodeB) {
      if (edge.kind === 'passive') free.add(edge.id);
      continue;
    }
    for (const node of [edge.nodeA, edge.nodeB]) {
      if (!incident.has(node)) incident.set(node, []);
      incident.get(node)!.push(edge);
    }
  }
  const entry = new Map<number, number>();
  const lowest = new Map<number, number>();
  const open: CurrentFreeEdge[] = [];
  for (const start of incident.keys()) {
    if (entry.has(start)) continue;
    const path: Array<{ node: number; next: number; incoming?: CurrentFreeEdge }> = [{ node: start, next: 0 }];
    entry.set(start, entry.size);
    lowest.set(start, entry.get(start)!);
    while (path.length) {
      const frame = path.at(-1)!;
      const edge = incident.get(frame.node)![frame.next++];
      if (edge) {
        if (edge === frame.incoming) continue;
        const other = edge.nodeA === frame.node ? edge.nodeB : edge.nodeA;
        const seen = entry.get(other);
        if (seen === undefined) {
          open.push(edge);
          entry.set(other, entry.size);
          lowest.set(other, entry.get(other)!);
          path.push({ node: other, next: 0, incoming: edge });
        } else if (seen < entry.get(frame.node)!) {
          open.push(edge);
          lowest.set(frame.node, Math.min(lowest.get(frame.node)!, seen));
        }
        continue;
      }
      path.pop();
      const parent = path.at(-1);
      if (!parent) continue;
      lowest.set(parent.node, Math.min(lowest.get(parent.node)!, lowest.get(frame.node)!));
      if (lowest.get(frame.node)! < entry.get(parent.node)!) continue;
      const block = open.splice(open.lastIndexOf(frame.incoming!));
      if (block.length === 1 || block.every(member => member.kind !== 'source')) {
        for (const member of block) free.add(member.id);
      }
    }
  }
}
