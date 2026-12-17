import { createJunction, createWire } from '../core/model/factory.ts';
import { buildNetlist, pointOnSegment } from '../core/model/netlist.ts';
import { getWorldTerminals, rotateOffset, type WorldTerminal } from '../core/model/terminals.ts';
import type { CircuitComponent, CircuitDiagram, CircuitWire, Point } from '../core/model/types.ts';

const GRID = 20;
// Shared by all obstacle builds in a single move or rotation attempt.
const MAX_ROUTING_GRID_VISITS = 100_000;
const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const pointKey = (point: Point) => `${point.x},${point.y}`;
const terminalKey = (terminal: { componentId: string; terminalId: string }) =>
  `${terminal.componentId}:${terminal.terminalId}`;
const edgeKey = (a: Point, b: Point) => {
  const ka = pointKey(a), kb = pointKey(b);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
};
const onGrid = (p: Point) => p.x % GRID === 0 && p.y % GRID === 0;

function orthogonal(from: Point, to: Point): Point[] {
  const start = { x: from.x, y: from.y }, end = { x: to.x, y: to.y };
  return start.x === end.x || start.y === end.y ? [start, end] : [start, { x: end.x, y: start.y }, end];
}

/** Removes repeated points and collinear interior vertices. */
export function simplifyRoute(points: Point[]): Point[] {
  const unique = points.filter((p, i) => !i || !samePoint(p, points[i - 1]!));
  const out: Point[] = [];
  for (const p of unique) {
    while (out.length >= 2) {
      const a = out[out.length - 2]!, b = out[out.length - 1]!;
      const collinear = (a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y);
      // Only drop b when it lies between a and p; a reversal must stay visible to the checks.
      const between = collinear && (Math.min(a.x, p.x) <= b.x && b.x <= Math.max(a.x, p.x)) &&
        (Math.min(a.y, p.y) <= b.y && b.y <= Math.max(a.y, p.y));
      if (!between) break;
      out.pop();
    }
    out.push({ x: p.x, y: p.y });
  }
  if (out.length === 1) out.push({ ...out[0]! });
  return out;
}

interface GridVisitBudget { remaining: number }

/** Visits grid points, or refuses the whole segment if it cannot be traversed safely. */
function walkSegment(a: Point, b: Point, budget: GridVisitBudget, visit: (p: Point, prev: Point | null) => void): boolean {
  if ((a.x !== b.x && a.y !== b.y) || !onGrid(a) || !onGrid(b)) return true;
  if (![a.x, a.y, b.x, b.y].every(Number.isSafeInteger)) return false;
  const dx = b.x - a.x, dy = b.y - a.y;
  const steps = (Math.abs(dx) + Math.abs(dy)) / GRID;
  if (!Number.isSafeInteger(steps) || steps >= budget.remaining) return false;
  budget.remaining -= steps + 1;
  const sx = Math.sign(dx) * GRID, sy = Math.sign(dy) * GRID;
  let prev: Point | null = null;
  for (let i = 0; i <= steps; i++) {
    const p = { x: a.x + i * sx, y: a.y + i * sy };
    visit(p, prev);
    prev = p;
  }
  return true;
}

interface Obstacles {
  /** Points a route may not touch, except as its goal. */
  blocked: Set<string>;
  /** Grid edges already used by a wire: running along them would overlap. */
  edges: Set<string>;
  /** Interior points of wires: a route may cross them straight, never turn or stop there. */
  lines: Set<string>;
}

function addPolyline(obstacles: Obstacles, points: Point[], budget: GridVisitBudget): boolean {
  points.forEach((p) => obstacles.blocked.add(pointKey(p)));
  for (let i = 0; i < points.length - 1; i++) {
    if (!walkSegment(points[i]!, points[i + 1]!, budget, (p, prev) => {
      obstacles.lines.add(pointKey(p));
      if (prev) obstacles.edges.add(edgeKey(prev, p));
    })) return false;
  }
  return true;
}

function buildObstacles(diagram: CircuitDiagram, budget: GridVisitBudget, skipWireId?: string): Obstacles | null {
  const obstacles: Obstacles = { blocked: new Set(), edges: new Set(), lines: new Set() };
  for (const component of diagram.components) {
    const terminals = getWorldTerminals(component);
    terminals.forEach((t) => obstacles.blocked.add(pointKey(t)));
    // The symbol body spans the axis between both terminals; a wire there would look like a short.
    if (terminals.length === 2) {
      if (!walkSegment(terminals[0]!, terminals[1]!, budget, (p) => obstacles.blocked.add(pointKey(p)))) return null;
    } else obstacles.blocked.add(pointKey(component));
  }
  for (const wire of diagram.wires) {
    if (wire.id !== skipWireId && !addPolyline(obstacles, wire.points, budget)) return null;
  }
  for (const junction of diagram.junctions) obstacles.blocked.add(pointKey(junction));
  return obstacles;
}

const DIRECTIONS: Point[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];

class MinHeap<T> {
  private items: Array<{ f: number; value: T }> = [];
  get size(): number { return this.items.length; }
  push(f: number, value: T): void {
    const items = this.items;
    items.push({ f, value });
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (items[parent]!.f <= items[i]!.f) break;
      [items[parent], items[i]] = [items[i]!, items[parent]!];
      i = parent;
    }
  }
  pop(): T {
    const items = this.items;
    const top = items[0]!;
    const last = items.pop()!;
    if (items.length) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < items.length && items[l]!.f < items[m]!.f) m = l;
        if (r < items.length && items[r]!.f < items[m]!.f) m = r;
        if (m === i) break;
        [items[m], items[i]] = [items[i]!, items[m]!];
        i = m;
      }
    }
    return top.value;
  }
}

/**
 * Orthogonal A* on the 20 px grid. It avoids component bodies, foreign terminals, junctions,
 * wire vertices and overlapping wire edges, crosses wires only straight, and prefers leaving
 * a terminal outward with few bends. Returns null when no clean route exists nearby.
 */
export function routeAvoiding(from: Point, exit: Point | null, to: Point, obstacles: Obstacles): Point[] | null {
  if (!onGrid(from) || !onGrid(to)) return null;
  if (samePoint(from, to)) return [from, to];
  const goal = pointKey(to);
  for (const margin of [6, 24]) {
    const minX = Math.min(from.x, to.x) - margin * GRID, maxX = Math.max(from.x, to.x) + margin * GRID;
    const minY = Math.min(from.y, to.y) - margin * GRID, maxY = Math.max(from.y, to.y) + margin * GRID;
    const heap = new MinHeap<{ p: Point; dir: number; g: number; key: string }>();
    const best = new Map<string, number>();
    const parent = new Map<string, string | null>();
    const points = new Map<string, Point>();
    const h = (p: Point) => (Math.abs(p.x - to.x) + Math.abs(p.y - to.y)) / GRID;
    const startKey = `${pointKey(from)}#-1`;
    best.set(startKey, 0);
    parent.set(startKey, null);
    points.set(startKey, from);
    heap.push(h(from), { p: from, dir: -1, g: 0, key: startKey });
    let expansions = 0;
    while (heap.size && expansions++ < 40000) {
      const node = heap.pop();
      if (node.g > (best.get(node.key) ?? Infinity)) continue;
      if (pointKey(node.p) === goal) {
        const path: Point[] = [];
        for (let k: string | null = node.key; k; k = parent.get(k) ?? null) path.push(points.get(k)!);
        return simplifyRoute(path.reverse());
      }
      const here = pointKey(node.p);
      const onLine = node.dir >= 0 && obstacles.lines.has(here);
      for (let dir = 0; dir < 4; dir++) {
        if (node.dir >= 0 && (dir + 2) % 4 === node.dir) continue;
        if (onLine && dir !== node.dir) continue;
        const d = DIRECTIONS[dir]!;
        const next = { x: node.p.x + d.x * GRID, y: node.p.y + d.y * GRID };
        if (next.x < minX || next.x > maxX || next.y < minY || next.y > maxY) continue;
        const nextKey = pointKey(next);
        const isGoal = nextKey === goal;
        if (!isGoal && obstacles.blocked.has(nextKey)) continue;
        if (obstacles.edges.has(edgeKey(node.p, next))) continue;
        let cost = 1;
        if (node.dir >= 0 && dir !== node.dir) cost += 4;
        if (node.dir < 0 && exit && (d.x !== exit.x || d.y !== exit.y)) cost += 8;
        if (!isGoal && obstacles.lines.has(nextKey)) cost += 6;
        const g = node.g + cost;
        const key = `${nextKey}#${dir}`;
        if (g >= (best.get(key) ?? Infinity)) continue;
        best.set(key, g);
        parent.set(key, node.key);
        points.set(key, next);
        heap.push(g + h(next), { p: next, dir, g, key });
      }
    }
  }
  return null;
}

/**
 * After components moved or rotated (`before` → `after`), re-route every wire tail attached to a
 * moved terminal. Electrical intent is carried by bindings; the router only avoids accidental
 * contacts and wires over symbols. On false, discard the scratch diagram without committing it.
 * Callers must still check `unchangedConnectivity`.
 */
export function rerouteTransformedTerminals(before: CircuitDiagram, after: CircuitDiagram): boolean {
  const oldTerminals = new Map(before.components.flatMap(getWorldTerminals).map((t) => [terminalKey(t), t]));
  const moved = new Map<string, { old: WorldTerminal; next: WorldTerminal }>();
  for (const next of after.components.flatMap(getWorldTerminals)) {
    const old = oldTerminals.get(terminalKey(next));
    if (old && !samePoint(old, next)) moved.set(terminalKey(next), { old, next });
  }
  if (!moved.size) return true;
  const budget = { remaining: MAX_ROUTING_GRID_VISITS };
  const centers = new Map(after.components.map((c) => [c.id, c]));
  const outward = (t: WorldTerminal): Point => {
    const c = centers.get(t.componentId)!;
    return { x: Math.sign(t.x - c.x), y: Math.sign(t.y - c.y) };
  };
  const originals = new Map(before.wires.map((w) => [w.id, w]));
  const endOf = (wire: CircuitWire, end: 0 | 1) => (end ? wire.points.at(-1)! : wire.points[0]!);
  const bindingOf = (wire: CircuitWire, end: 0 | 1) => (end ? wire.toTerminal : wire.fromTerminal);
  const setBinding = (wire: CircuitWire, end: 0 | 1, ref?: { componentId: string; terminalId: string }) => {
    if (end) { if (ref) wire.toTerminal = ref; else delete wire.toTerminal; }
    else if (ref) wire.fromTerminal = ref; else delete wire.fromTerminal;
  };
  /** An end that still has to follow terminal `key`: bound to it, or loosely touching its old point. */
  const attached = (wire: CircuitWire, end: 0 | 1, key: string) => {
    const original = originals.get(wire.id);
    const info = moved.get(key)!;
    if (!original || samePoint(endOf(wire, end), info.next)) return false;
    const ref = bindingOf(original, end);
    return ref ? terminalKey(ref) === key : samePoint(endOf(original, end), info.old);
  };
  const route = (from: WorldTerminal, to: Point, skipWireId?: string, kept: Point[] = []) => {
    const obstacles = buildObstacles(after, budget, skipWireId);
    if (!obstacles || (kept.length > 1 && !addPolyline(obstacles, kept, budget))) return null;
    return routeAvoiding(from, outward(from), to, obstacles) ?? orthogonal(from, to);
  };

  // 1. A terminal leaving a shared point (contact, junction, several wires) keeps that node and
  //    reaches it through one new wire, so no wire is duplicated.
  const shared = new Set<string>();
  for (const [key, { old, next }] of moved) {
    const contacts = before.components.flatMap(getWorldTerminals).filter((t) =>
      terminalKey(t) !== key && samePoint(t, old) &&
      !samePoint(moved.get(terminalKey(t))?.next ?? t, next));
    const ends = after.wires.flatMap((wire) => ([0, 1] as const)
      .filter((end) => samePoint(endOf(originals.get(wire.id) ?? wire, end), old) && !samePoint(endOf(wire, end), next))
      .map((end) => ({ wire, end })));
    // Only a junction that stays at the old point anchors it; one carried by a group moved away.
    const stayed = new Set(before.junctions.filter((j) => samePoint(j, old)).map((j) => j.id));
    const junction = after.junctions.some((j) => stayed.has(j.id) && samePoint(j, old));
    if (!contacts.length && !junction && ends.length < 2) continue;
    shared.add(key);
    const passesThrough = after.wires.some((wire) => !samePoint(wire.points[0]!, old) && !samePoint(wire.points.at(-1)!, old) &&
      wire.points.slice(1).some((p, i) => pointOnSegment(old.x, old.y, wire.points[i]!, p)));
    if (!junction && contacts.length + ends.length >= 2 && !passesThrough) after.junctions.push(createJunction(old.x, old.y));
    for (const { wire, end } of ends) {
      const ref = bindingOf(wire, end);
      if (ref && terminalKey(ref) === key) setBinding(wire, end, undefined);
    }
    const path = route(next, old);
    if (!path) return false;
    after.wires.push(createWire(path, { componentId: next.componentId, terminalId: next.terminalId }));
  }

  // 2. Re-route each remaining tail from the new terminal to the first fixed point of its wire.
  for (const wire of after.wires) {
    if (!originals.has(wire.id)) continue;
    const owners = ([0, 1] as const).map((end) =>
      [...moved.keys()].find((key) => !shared.has(key) && attached(wire, end, key)));
    if (!owners[0] && !owners[1]) continue;
    if (owners[0] && owners[1]) {
      const a = moved.get(owners[0])!, b = moved.get(owners[1])!;
      const dx = a.next.x - a.old.x, dy = a.next.y - a.old.y;
      const rigid = dx === b.next.x - b.old.x && dy === b.next.y - b.old.y &&
        samePoint(wire.points[0]!, a.old) && samePoint(wire.points.at(-1)!, b.old) &&
        !after.junctions.some((j) => wire.points.slice(1).some((p, i) => pointOnSegment(j.x, j.y, wire.points[i]!, p)));
      const path = rigid ? wire.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) : route(a.next, b.next, wire.id);
      if (!path) return false;
      wire.points = path;
      setBinding(wire, 0, { componentId: a.next.componentId, terminalId: a.next.terminalId });
      setBinding(wire, 1, { componentId: b.next.componentId, terminalId: b.next.terminalId });
      continue;
    }
    const end: 0 | 1 = owners[0] ? 0 : 1;
    const terminal = moved.get((owners[0] ?? owners[1])!)!.next;
    const points = end ? [...wire.points].reverse() : wire.points;
    let kept = [points.at(-1)!];
    search: for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]!, b = points[i + 1]!;
      let nearest: Point | null = null;
      for (const j of after.junctions) {
        if (samePoint(j, points[0]!) || !pointOnSegment(j.x, j.y, a, b)) continue;
        if (!nearest || Math.abs(j.x - a.x) + Math.abs(j.y - a.y) < Math.abs(nearest.x - a.x) + Math.abs(nearest.y - a.y)) nearest = j;
      }
      if (nearest) {
        kept = samePoint(nearest, b) ? points.slice(i + 1) : [{ x: nearest.x, y: nearest.y }, ...points.slice(i + 1)];
        break search;
      }
    }
    const tail = route(terminal, kept[0]!, wire.id, kept);
    if (!tail) return false;
    const path = simplifyRoute([...tail, ...kept.slice(1)]);
    wire.points = end ? path.reverse() : path;
    setBinding(wire, end, { componentId: terminal.componentId, terminalId: terminal.terminalId });
  }

  // 3. Each route above only saw the wires placed before it, and a group carries its inner wires
  //    rigidly. A changed wire that still takes part in a drawing defect is traced again between its
  //    own ends against the final layout. The caller's guard has the last word.
  const terminalsNow = new Map(after.components.flatMap(getWorldTerminals).map((t) => [terminalKey(t), t]));
  const exitOf = (ref?: { componentId: string; terminalId: string }) => {
    const t = ref && terminalsNow.get(terminalKey(ref));
    return t ? outward(t) : null;
  };
  for (let pass = 0; pass < 3; pass++) {
    const wiresById = new Map(after.wires.map((w) => [w.id, w]));
    const changed = new Set([...after.wires].filter((w) => {
      const o = originals.get(w.id);
      return !o || JSON.stringify(o.points) !== JSON.stringify(w.points);
    }).map((w) => w.id));
    const culprits = new Set(newVisualConflicts(before, after)
      .flatMap((c) => c.split(/[:|>@]/)).filter((id) => changed.has(id)));
    let repaired = false;
    for (const id of culprits) {
      const wire = wiresById.get(id)!;
      const first = wire.points[0]!, last = wire.points.at(-1)!;
      // A junction on the wire's interior is a connection the new path would have to keep.
      if (after.junctions.some((j) => !samePoint(j, first) && !samePoint(j, last) &&
        wire.points.slice(1).some((p, i) => pointOnSegment(j.x, j.y, wire.points[i]!, p)))) continue;
      const obstacles = buildObstacles(after, budget, wire.id);
      if (!obstacles) return false;
      const path = routeAvoiding(first, exitOf(wire.fromTerminal), last, obstacles);
      if (path && JSON.stringify(path) !== JSON.stringify(wire.points)) { wire.points = path; repaired = true; }
    }
    if (!repaired) break;
  }
  return true;
}

/** Rotates points 90° around `pivot`, clockwise on screen when `direction` is 1. */
export function rotatePointAround(point: Point, pivot: Point, direction: 1 | -1): Point {
  const dx = point.x - pivot.x, dy = point.y - pivot.y;
  return direction > 0 ? { x: pivot.x - dy, y: pivot.y + dx } : { x: pivot.x + dy, y: pivot.y - dx };
}

export interface RotationPlan {
  diagram: CircuitDiagram;
  /** Grid displacement applied to avoid landing on another node, or null. */
  shifted: Point | null;
  /** True when a symmetric part took the visually identical orientation to keep its connections. */
  equivalent: boolean;
}

/**
 * Rotates the selected components 90° (a group turns around its grid-snapped centre) and returns
 * the first layout that keeps connectivity without misleading contacts. When the turn in place
 * would put a terminal on another node, a symmetric part may use its identical-looking
 * orientation, and then the selection is shifted by the smallest grid offset that works.
 */
export function planRotation(diagram: CircuitDiagram, selectedIds: ReadonlySet<string>, direction: 1 | -1): RotationPlan | null {
  const selected = diagram.components.filter((c) => selectedIds.has(c.id));
  if (!selected.length) return null;
  const pivot = {
    x: Math.round(selected.reduce((s, c) => s + c.x, 0) / selected.length / GRID) * GRID,
    y: Math.round(selected.reduce((s, c) => s + c.y, 0) / selected.length / GRID) * GRID,
  };
  const ids = new Set(selected.map((c) => c.id));
  const oldTerminals = selected.flatMap(getWorldTerminals);
  // A group carries the wiring between its parts: the largest set of wires whose ends all reach
  // the selection or a carried junction, and of junctions whose wires are all carried.
  const onWire = (j: Point, wire: CircuitWire) => wire.points.slice(1).some((p, i) => pointOnSegment(j.x, j.y, wire.points[i]!, p));
  const internal = new Set(selected.length > 1 ? diagram.wires.map((w) => w.id) : []);
  const innerJunctions = new Set(selected.length > 1
    ? diagram.junctions.filter((j) => diagram.wires.some((w) => onWire(j, w))).map((j) => j.id) : []);
  for (let changed = true; changed;) {
    changed = false;
    for (const wire of diagram.wires) {
      if (!internal.has(wire.id)) continue;
      const reaches = ([0, 1] as const).every((end) => {
        const ref = end ? wire.toTerminal : wire.fromTerminal;
        const p = end ? wire.points.at(-1)! : wire.points[0]!;
        return ref ? ids.has(ref.componentId) : oldTerminals.some((t) => samePoint(t, p)) ||
          diagram.junctions.some((j) => innerJunctions.has(j.id) && samePoint(j, p));
      });
      if (!reaches) { internal.delete(wire.id); changed = true; }
    }
    for (const j of diagram.junctions) {
      if (innerJunctions.has(j.id) && diagram.wires.some((w) => !internal.has(w.id) && onWire(j, w))) {
        innerJunctions.delete(j.id);
        changed = true;
      }
    }
  }
  const symmetric = selected.length === 1 && (selected[0]!.type === 'resistor' || selected[0]!.type === 'switch');
  const turns: Array<1 | -1> = symmetric ? [direction, direction === 1 ? -1 : 1] : [direction];
  const offsets: Point[] = [{ x: 0, y: 0 }];
  for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) if (dx || dy) offsets.push({ x: dx * GRID, y: dy * GRID });
  offsets.sort((a, b) => Math.abs(a.x) + Math.abs(a.y) - Math.abs(b.x) - Math.abs(b.y));

  // Cheap rejection before cloning and routing: the selection lands on another symbol, or one of its
  // terminals lands inside a wire that no reroute will move. No routing can repair either.
  const others = diagram.components.filter((c) => !ids.has(c.id)).map(coreBox);
  const junctionPoints = new Set(diagram.junctions.map(pointKey));
  const fixedWires = diagram.wires.filter((w) => !internal.has(w.id) && ![w.fromTerminal, w.toTerminal].some((r) => r && ids.has(r.componentId)) &&
    !oldTerminals.some((t) => samePoint(t, w.points[0]!) || samePoint(t, w.points.at(-1)!)));
  const hopeless = (parts: CircuitComponent[]) => parts.some((c) => {
    const b = coreBox(c);
    if (others.some((o) => crowded(b, o)) && !diagram.components.some((d) => d.id === c.id && others.some((o) => crowded(coreBox(d), o)))) return true;
    return getWorldTerminals(c).some((t) => !junctionPoints.has(pointKey(t)) && fixedWires.some((w) =>
      !samePoint(t, w.points[0]!) && !samePoint(t, w.points.at(-1)!) &&
      w.points.slice(1).some((p, i) => pointOnSegment(t.x, t.y, w.points[i]!, p))));
  });

  for (const offset of offsets) {
    for (const turn of turns) {
      const move = (p: Point): Point => {
        const r = selected.length > 1 ? rotatePointAround(p, pivot, turn) : { x: p.x, y: p.y };
        return { x: r.x + offset.x, y: r.y + offset.y };
      };
      const turned = (c: CircuitComponent): CircuitComponent =>
        ({ ...c, ...move(c), rotation: ((c.rotation + (turn === 1 ? 90 : 270)) % 360) as CircuitComponent['rotation'] });
      if (hopeless(selected.map(turned))) continue;
      const candidate = structuredClone(diagram);
      for (const c of candidate.components) {
        if (!ids.has(c.id)) continue;
        Object.assign(c, move(c));
        c.rotation = ((c.rotation + (turn === 1 ? 90 : 270)) % 360) as typeof c.rotation;
      }
      for (const wire of candidate.wires) {
        if (internal.has(wire.id)) wire.points = wire.points.map((p) => selected.length > 1 ? move(p) : p);
      }
      for (const j of candidate.junctions) if (innerJunctions.has(j.id)) Object.assign(j, move(j));
      if (!rerouteTransformedTerminals(diagram, candidate)) return null;
      if (transformIsSafe(diagram, candidate)) {
        return { diagram: candidate, shifted: offset.x || offset.y ? offset : null, equivalent: turn !== direction };
      }
    }
  }
  return null;
}

type Box = { x1: number; y1: number; x2: number; y2: number };
const CORE: Record<string, [number, number]> = {
  // Half-length along the axis and half-width across it of the drawn symbol, leads excluded.
  resistor: [24, 10], switch: [16, 14], voltage_source: [16, 16], current_source: [16, 16],
  ammeter: [16, 16], voltmeter: [16, 16],
  capacitor: [7, 12], inductor: [24, 10], ac_voltage_source: [16, 16], ac_current_source: [16, 16],
};

/** Box of the drawn symbol body, so two parts drawn on top of each other can be detected. */
function coreBox(c: CircuitComponent): Box {
  let corners: Point[];
  if (c.type === 'ground') corners = [{ x: -14, y: -4 }, { x: 14, y: 12 }];
  else {
    const [along, across] = CORE[c.type] ?? [16, 16];
    corners = [{ x: -along, y: -across }, { x: along, y: across }];
  }
  const r = corners.map((p) => rotateOffset(p.x, p.y, c.rotation));
  return {
    x1: c.x + Math.min(r[0]!.x, r[1]!.x), x2: c.x + Math.max(r[0]!.x, r[1]!.x),
    y1: c.y + Math.min(r[0]!.y, r[1]!.y), y2: c.y + Math.max(r[0]!.y, r[1]!.y),
  };
}

// Symbols closer than this read as one drawing (two resistors stacked 20 px apart).
const CLEARANCE = 6;
/** True when two symbol boxes overlap or come closer than the clearance. */
const crowded = (a: Box, b: Box) => a.x1 - CLEARANCE < b.x2 && b.x1 - CLEARANCE < a.x2 && a.y1 - CLEARANCE < b.y2 && b.y1 - CLEARANCE < a.y2;
/** True when an axis-aligned segment runs through the interior of a symbol box. */
const crossesBox = (a: Point, b: Point, box: Box) => (a.y === b.y
  ? box.y1 < a.y && a.y < box.y2 && Math.min(a.x, b.x) < box.x2 && box.x1 < Math.max(a.x, b.x)
  : a.x === b.x && box.x1 < a.x && a.x < box.x2 && Math.min(a.y, b.y) < box.y2 && box.y1 < Math.max(a.y, b.y));

const lineOf = (a: Point, b: Point) => (a.y === b.y ? `h${a.y}` : a.x === b.x ? `v${a.x}` : null);
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Drawing defects that make the schematic disagree with the circuit, keyed by the ids involved so a
 * defect already present before an edit is not blamed on it:
 * - `overlap`: two wires sharing a stretch of the same line;
 * - `tee`: a wire end or corner on the interior of another wire without a junction (looks joined);
 * - `term`: a terminal on the interior of a wire without a junction;
 * - `body`: a wire running over a symbol or along its leads;
 * - `parts`: two symbols drawn on top of each other or closer than the clearance.
 * With `focus`, only pairs involving those wire or component ids are examined.
 */
export function visualConflicts(diagram: CircuitDiagram, focus?: ReadonlySet<string>): Set<string> {
  const conflicts = new Set<string>();
  const junctions = new Set(diagram.junctions.map(pointKey));
  const focusWires = diagram.wires.filter((w) => !focus || focus.has(w.id));
  // Line indexes (h<y>, v<x>): segments, wire vertices and terminals, so each check only looks at
  // what lies on the same line as the element being examined.
  type Seg = { a: Point; b: Point; wire: CircuitWire };
  const push = <T>(map: Map<string, T[]>, key: string, value: T) => { const l = map.get(key); if (l) l.push(value); else map.set(key, [value]); };
  const segments = new Map<string, Seg[]>();
  const vertices = new Map<string, Array<{ p: Point; wire: CircuitWire }>>();
  for (const wire of diagram.wires) {
    for (const p of wire.points) { push(vertices, `h${p.y}`, { p, wire }); push(vertices, `v${p.x}`, { p, wire }); }
    for (let i = 0; i < wire.points.length - 1; i++) {
      const a = wire.points[i]!, b = wire.points[i + 1]!;
      const line = lineOf(a, b);
      if (line && !samePoint(a, b)) push(segments, line, { a, b, wire });
    }
  }
  const segsOf = (wire: CircuitWire) => wire.points.slice(1).map((b, i) => ({ a: wire.points[i]!, b, wire }))
    .filter((s) => lineOf(s.a, s.b) && !samePoint(s.a, s.b));
  const span = (s: Seg): [number, number] => (s.a.y === s.b.y ? [Math.min(s.a.x, s.b.x), Math.max(s.a.x, s.b.x)] : [Math.min(s.a.y, s.b.y), Math.max(s.a.y, s.b.y)]);
  const isEnd = (p: Point, wire: CircuitWire) => samePoint(p, wire.points[0]!) || samePoint(p, wire.points.at(-1)!);
  /** Segments of other wires passing through `p`, excluding their own ends. */
  const interiorAt = (p: Point) => [...(segments.get(`h${p.y}`) ?? []), ...(segments.get(`v${p.x}`) ?? [])]
    .filter((s) => pointOnSegment(p.x, p.y, s.a, s.b) && !isEnd(p, s.wire));

  for (const wire of focusWires) {
    for (const s of segsOf(wire)) {
      const line = lineOf(s.a, s.b)!;
      const [a1, a2] = span(s);
      for (const t of segments.get(line) ?? []) {
        if (t.wire === wire) continue;
        const [b1, b2] = span(t);
        if (Math.min(a2, b2) > Math.max(a1, b1)) conflicts.add(`overlap:${pairKey(wire.id, t.wire.id)}`);
      }
      // Ends and corners of other wires lying on this wire.
      for (const v of vertices.get(line) ?? []) {
        if (v.wire !== wire && !junctions.has(pointKey(v.p)) && !isEnd(v.p, wire) && pointOnSegment(v.p.x, v.p.y, s.a, s.b)) {
          conflicts.add(`tee:${v.wire.id}>${wire.id}`);
        }
      }
    }
    // This wire's ends and corners lying on other wires.
    for (const p of wire.points) {
      if (junctions.has(pointKey(p))) continue;
      for (const s of interiorAt(p)) if (s.wire !== wire) conflicts.add(`tee:${wire.id}>${s.wire.id}`);
    }
  }

  const focusWireIds = new Set(focusWires.map((w) => w.id));
  const allSegments = [...segments.values()].flat();
  const focusSegments = allSegments.filter((seg) => focusWireIds.has(seg.wire.id));
  const boxes = diagram.components.map((c) => ({ c, box: coreBox(c) }));
  for (const { c, box } of boxes) {
    const examine = !focus || focus.has(c.id);
    const terminals = getWorldTerminals(c);
    // Pairs with a focused part, or a focused wire against any part.
    const wireMatters = (wire: CircuitWire) => examine || focusWireIds.has(wire.id);
    for (const t of terminals) {
      if (junctions.has(pointKey(t))) continue;
      for (const s of interiorAt(t)) if (wireMatters(s.wire)) conflicts.add(`term:${terminalKey(t)}@${s.wire.id}`);
    }
    if (terminals.length === 2) {
      // Canonical two-terminal symbols span four grid steps.
      walkSegment(terminals[0]!, terminals[1]!, { remaining: 5 }, (p) => {
        if (samePoint(p, terminals[0]!) || samePoint(p, terminals[1]!)) return;
        for (const s of [...(segments.get(`h${p.y}`) ?? []), ...(segments.get(`v${p.x}`) ?? [])]) {
          if (wireMatters(s.wire) && pointOnSegment(p.x, p.y, s.a, s.b)) conflicts.add(`body:${c.id}@${s.wire.id}`);
        }
      });
    }
    for (const seg of examine ? allSegments : focusSegments) {
      if (crossesBox(seg.a, seg.b, box)) conflicts.add(`body:${c.id}@${seg.wire.id}`);
    }
    if (!examine) continue;
    for (const { c: d, box: o } of boxes) {
      if (d !== c && crowded(box, o)) conflicts.add(`parts:${pairKey(c.id, d.id)}`);
    }
  }
  return conflicts;
}

/** Ids of wires and components whose geometry differs between two layouts. */
function changedIds(before: CircuitDiagram, after: CircuitDiagram): Set<string> {
  const ids = new Set<string>();
  const oldWires = new Map(before.wires.map((w) => [w.id, JSON.stringify(w.points)]));
  for (const w of after.wires) if (oldWires.get(w.id) !== JSON.stringify(w.points)) ids.add(w.id);
  const oldParts = new Map(before.components.map((c) => [c.id, `${c.x},${c.y},${c.rotation},${c.polarityFlipped}`]));
  for (const c of after.components) if (oldParts.get(c.id) !== `${c.x},${c.y},${c.rotation},${c.polarityFlipped}`) ids.add(c.id);
  // A junction that appears or disappears changes how every wire through its point reads.
  const was = new Set(before.junctions.map(pointKey)), now = new Set(after.junctions.map(pointKey));
  for (const p of [...before.junctions, ...after.junctions]) {
    if (was.has(pointKey(p)) === now.has(pointKey(p))) continue;
    for (const w of after.wires) if (w.points.slice(1).some((q, i) => pointOnSegment(p.x, p.y, w.points[i]!, q))) ids.add(w.id);
  }
  return ids;
}

/** Drawing defects introduced by an edit (present after, absent before). */
export function newVisualConflicts(before: CircuitDiagram, after: CircuitDiagram): string[] {
  const focus = changedIds(before, after);
  if (!focus.size) return [];
  const previous = visualConflicts(before, focus);
  return [...visualConflicts(after, focus)].filter((c) => !previous.has(c));
}

/** True when `after` keeps every electrical connection and its drawing adds no misleading geometry. */
export function transformIsSafe(before: CircuitDiagram, after: CircuitDiagram): boolean {
  return newVisualConflicts(before, after).length === 0 && unchangedConnectivity(before, after);
}

// The original layout is compared with many candidates while planning a rotation.
const netlistCache = new WeakMap<CircuitDiagram, Map<string, number>>();
function terminalNodes(diagram: CircuitDiagram): Map<string, number> {
  let nodes = netlistCache.get(diagram);
  if (!nodes) { nodes = buildNetlist(diagram, { crossings: false }).terminalToNode; netlistCache.set(diagram, nodes); }
  return nodes;
}

export function unchangedConnectivity(before: CircuitDiagram, after: CircuitDiagram): boolean {
  const oldNet = terminalNodes(before);
  const newNet = buildNetlist(after, { crossings: false }).terminalToNode;
  if (oldNet.size !== newNet.size) return false;
  const forward = new Map<number, number>();
  const reverse = new Map<number, number>();
  const explicitGround = before.components.some((component) => component.type === 'ground');
  for (const [terminal, oldId] of oldNet) {
    const id = newNet.get(terminal);
    if (id === undefined || (oldId === 0 && id !== 0 && explicitGround)) return false;
    if ((forward.has(oldId) && forward.get(oldId) !== id) || (reverse.has(id) && reverse.get(id) !== oldId)) return false;
    forward.set(oldId, id);
    reverse.set(id, oldId);
  }
  return true;
}
