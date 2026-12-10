import type { CircuitDiagram, CircuitWire, Point } from '../core/model/types.ts';
import { getWorldTerminals, type WorldTerminal } from '../core/model/terminals.ts';

export const GRID_SIZE = 20;

export function snapToGrid(val: number, grid = GRID_SIZE): number {
  return Math.round(val / grid) * grid;
}

export function snapPoint(p: Point, grid = GRID_SIZE): Point {
  return { x: snapToGrid(p.x, grid), y: snapToGrid(p.y, grid) };
}

/**
 * Generates clean orthogonal Manhattan points between two endpoints.
 */
export function routeOrthogonal(start: Point, end: Point, horizontalFirst = true): Point[] {
  const s = { x: start.x, y: start.y };
  const e = { x: end.x, y: end.y };
  if (s.x === e.x && s.y === e.y) return [s, e];
  if (s.x === e.x || s.y === e.y) return [s, e];
  if (horizontalFirst) {
    return [s, { x: e.x, y: s.y }, e];
  }
  return [s, { x: s.x, y: e.y }, e];
}

export function simplifyOrthogonalPoints(points: Point[]): Point[] {
  if (points.length <= 2) return points;
  const out: Point[] = [points[0]!];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = out[out.length - 1]!;
    const curr = points[i]!;
    const next = points[i + 1]!;
    const colinearX = prev.x === curr.x && curr.x === next.x;
    const colinearY = prev.y === curr.y && curr.y === next.y;
    if (!colinearX && !colinearY) {
      out.push(curr);
    }
  }
  out.push(points[points.length - 1]!);
  return out;
}

export function findNearestTerminal(
  diagram: CircuitDiagram,
  worldPoint: Point,
  maxDist = 16,
): WorldTerminal | null {
  let best: WorldTerminal | null = null;
  let bestDist = maxDist;
  for (const comp of diagram.components) {
    for (const t of getWorldTerminals(comp)) {
      const d = Math.hypot(t.x - worldPoint.x, t.y - worldPoint.y);
      if (d <= bestDist) {
        bestDist = d;
        best = t;
      }
    }
  }
  return best;
}

/**
 * Checks if a world point lies on any existing wire segment (for placing junctions).
 */
export function findWireAtPoint(
  diagram: CircuitDiagram,
  p: Point,
  tolerance = 8,
): { wire: CircuitWire; projected: Point } | null {
  for (const w of diagram.wires) {
    for (let i = 0; i < w.points.length - 1; i++) {
      const a = w.points[i]!;
      const b = w.points[i + 1]!;
      if (Math.abs(a.y - b.y) < 1e-6) {
        // Horizontal segment
        const minX = Math.min(a.x, b.x);
        const maxX = Math.max(a.x, b.x);
        if (p.x >= minX - tolerance && p.x <= maxX + tolerance && Math.abs(p.y - a.y) <= tolerance) {
          return { wire: w, projected: { x: snapToGrid(p.x), y: a.y } };
        }
      } else if (Math.abs(a.x - b.x) < 1e-6) {
        // Vertical segment
        const minY = Math.min(a.y, b.y);
        const maxY = Math.max(a.y, b.y);
        if (p.y >= minY - tolerance && p.y <= maxY + tolerance && Math.abs(p.x - a.x) <= tolerance) {
          return { wire: w, projected: { x: a.x, y: snapToGrid(p.y) } };
        }
      }
    }
  }
  return null;
}

/**
 * Builds an SVG `d` path string for a wire, inserting semi-circular bridge hops
 * at unconnected crossings on horizontal segments so crossings are visually unambiguous.
 */
export function buildWireSvgPath(wire: CircuitWire, bridges?: ReadonlyMap<number, ReadonlySet<number>>): string {
  if (wire.points.length < 2) return '';
  const parts: string[] = [`M ${wire.points[0]!.x} ${wire.points[0]!.y}`];
  for (let i = 0; i + 1 < wire.points.length; i++) {
    const a = wire.points[i]!, b = wire.points[i + 1]!;
    const marks = bridges?.get(i);
    if (marks?.size) {
      const dir = b.x > a.x ? 1 : -1;
      const ordered = [...marks].sort((x, y) => dir * (x - y));
      for (let k = 0; k < ordered.length; k++) {
        const x = ordered[k]!;
        // Adjacent or near-end bridges still get a mark without doubling back along the wire.
        const radius = Math.min(6, Math.abs(x - (ordered[k - 1] ?? a.x)) / 2,
          Math.abs((ordered[k + 1] ?? b.x) - x) / 2);
        parts.push(`L ${x - dir * radius} ${a.y}`);
        parts.push(`A ${radius} ${radius} 0 0 ${dir > 0 ? 1 : 0} ${x + dir * radius} ${a.y}`);
      }
    }
    parts.push(`L ${b.x} ${b.y}`);
  }
  return parts.join(' ');
}
