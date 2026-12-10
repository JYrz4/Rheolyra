import type { CircuitDiagram, Point } from './types.ts';

export const MAX_COMPONENTS_PER_DIAGRAM = 1000;
export const MAX_WIRES_PER_DIAGRAM = 3000;
export const MAX_JUNCTIONS_PER_DIAGRAM = 2000;
export const MAX_POINTS_PER_WIRE = 500;
const MAX_BRIDGE_MARKS = 32_768;

interface Segment {
  wire: number;
  index: number;
  axis: number;
  lo: number;
  hi: number;
}

export type EditorGeometry =
  | { kind: 'work' | 'bridges' }
  | { kind: 'ready'; bridgeCount: number; bridges: Map<number, Map<number, Set<number>>> };

/** Bounds electrical junction checks and the worst-case number of segment comparisons. */
function exceedsGeometryWork(diagram: CircuitDiagram): boolean {
  if (diagram.components.length > MAX_COMPONENTS_PER_DIAGRAM ||
      diagram.wires.length > MAX_WIRES_PER_DIAGRAM ||
      diagram.junctions.length > MAX_JUNCTIONS_PER_DIAGRAM) return true;
  let segments = 0;
  let comparisons = 0;
  for (const wire of diagram.wires) {
    if (wire.points.length > MAX_POINTS_PER_WIRE) return true;
    const count = Math.max(0, wire.points.length - 1);
    comparisons += segments * count;
    segments += count;
    if (segments > 12_000 || comparisons + segments * diagram.junctions.length > 2_000_000) return true;
  }
  return false;
}

export function roundedPointKey(x: number, y: number): string {
  return `${Math.round(x)},${Math.round(y)}`;
}

/**
 * Computes only actual graphical bridges between different wires. A bridge belongs to the
 * horizontal segment that must draw it. Explicit junctions stay dots and never consume this budget.
 * A partial map is never returned, so callers cannot silently render missing bridges.
 */
export function inspectEditorGeometry(diagram: CircuitDiagram): EditorGeometry {
  if (exceedsGeometryWork(diagram)) return { kind: 'work' };
  const horizontal: Segment[] = [];
  const vertical: Segment[] = [];
  const add = (segments: Segment[], wire: number, index: number, axis: number, a: number, b: number) =>
    segments.push({ wire, index, axis, lo: Math.min(a, b) + 1, hi: Math.max(a, b) - 1 });
  diagram.wires.forEach(({ points }, wire) => {
    for (let index = 0; index + 1 < points.length; index++) {
      const a: Point = points[index]!, b: Point = points[index + 1]!;
      const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
      if (dy < 1e-6 && dx > 1e-6) add(horizontal, wire, index, a.y, a.x, b.x);
      if (dx < 1e-6 && dy > 1e-6) add(vertical, wire, index, a.x, a.y, b.y);
    }
  });
  const junctions = new Set(diagram.junctions.map(({ x, y }) => roundedPointKey(x, y)));
  const bridges = new Map<number, Map<number, Set<number>>>();
  let bridgeCount = 0;
  vertical.sort((a, b) => a.axis - b.axis);
  for (const h of horizontal) {
    // Skip disjoint x ranges without comparing every horizontal with every vertical.
    let start = 0, end = vertical.length;
    while (start < end) {
      const mid = (start + end) >>> 1;
      if (vertical[mid]!.axis <= h.lo) start = mid + 1;
      else end = mid;
    }
    for (let i = start; i < vertical.length && vertical[i]!.axis < h.hi; i++) {
      const v = vertical[i]!;
      if (h.wire === v.wire ||
          h.axis <= v.lo || h.axis >= v.hi || junctions.has(roundedPointKey(v.axis, h.axis))) continue;
      let wire = bridges.get(h.wire);
      if (!wire) bridges.set(h.wire, wire = new Map());
      let marks = wire.get(h.index);
      if (!marks) wire.set(h.index, marks = new Set());
      if (marks.has(v.axis)) continue;
      if (++bridgeCount > MAX_BRIDGE_MARKS) return { kind: 'bridges' };
      marks.add(v.axis);
    }
  }
  return { kind: 'ready', bridges, bridgeCount };
}

export function editorGeometryError(geometry: EditorGeometry): string | undefined {
  if (geometry.kind === 'work') return 'El circuito supera el presupuesto de geometría del editor.';
  if (geometry.kind === 'bridges') return 'El circuito supera el límite de representación de cruces sin unión del editor.';
}
