// Independent geometric oracle (including overlapping
// parts). Shared by the Vitest fuzzing and the Playwright walk-through; it does not use the
// product's conflict detector.
import { getWorldTerminals } from '../../src/core/model/terminals.ts';
import { pointOnSegment } from '../../src/core/model/netlist.ts';
import type { CircuitDiagram, Point } from '../../src/core/model/types.ts';

// ---------- extended geometric oracle ----------
const key = (p: Point) => `${p.x},${p.y}`;
export function issues(d: CircuitDiagram): Set<string> {
  const out = new Set<string>();
  const junctions = new Set(d.junctions.map(key));
  const terminals = new Set(d.components.flatMap(getWorldTerminals).map(key));
  const body = new Map<string, string>();
  for (const c of d.components) {
    const t = getWorldTerminals(c);
    if (t.length !== 2) continue;
    const [a, b] = t as unknown as [Point, Point];
    const sx = Math.sign(b.x - a.x) * 20, sy = Math.sign(b.y - a.y) * 20;
    for (let x = a.x + sx, y = a.y + sy; x !== b.x || y !== b.y; x += sx, y += sy) body.set(`${x},${y}`, c.designator);
  }
  const edgeOwner = new Map<string, string>();
  for (const w of d.wires) {
    for (let i = 0; i < w.points.length - 1; i++) {
      const a = w.points[i]!, b = w.points[i + 1]!;
      if (a.x !== b.x && a.y !== b.y) { out.add(`diagonal@${w.id}`); continue; }
      const sx = Math.sign(b.x - a.x) * 20, sy = Math.sign(b.y - a.y) * 20;
      for (let x = a.x, y = a.y; x !== b.x || y !== b.y; x += sx, y += sy) {
        const e = [`${x},${y}`, `${x + sx},${y + sy}`].sort().join('|');
        if (edgeOwner.has(e)) out.add(`overlap ${e}`);
        edgeOwner.set(e, w.id);
        const nk = `${x + sx},${y + sy}`;
        if (body.has(nk) && !terminals.has(nk)) out.add(`body ${body.get(nk)} by wire`);
      }
    }
  }
  // Points that look like a connection but are not one: wire end, wire corner or terminal on the interior of another wire.
  for (const w of d.wires) {
    const probes: Array<[Point, string]> = [
      [w.points[0]!, 'end'], [w.points.at(-1)!, 'end'],
      ...w.points.slice(1, -1).map((p) => [p, 'corner'] as [Point, string]),
    ];
    for (const other of d.wires) {
      if (other === w) continue;
      const oEnds = new Set([key(other.points[0]!), key(other.points.at(-1)!)]);
      for (const [p, kind] of probes) {
        if (junctions.has(key(p)) || oEnds.has(key(p))) continue;
        if (other.points.slice(1).some((q, i) => pointOnSegment(p.x, p.y, other.points[i]!, q))) {
          // A corner on another wire's straight run reads as a T; a wire end on it reads as a T.
          out.add(`${kind}-on-wire ${key(p)}`);
        }
      }
    }
  }
  // Two symbols drawn on top of each other: they share a point strictly inside their bodies.
  const inside = new Map<string, string[]>();
  for (const c of d.components) {
    const t = getWorldTerminals(c);
    const pts = t.length === 2 ? (() => {
      const [a, b] = t as unknown as [Point, Point];
      const sx = Math.sign(b.x - a.x) * 20, sy = Math.sign(b.y - a.y) * 20;
      const list: string[] = [];
      for (let x = a.x + sx, y = a.y + sy; x !== b.x || y !== b.y; x += sx, y += sy) list.push(`${x},${y}`);
      return list;
    })() : [`${c.x},${c.y}`];
    for (const k of pts) { const l = inside.get(k); if (l) l.push(c.designator); else inside.set(k, [c.designator]); }
  }
  for (const [k, names] of inside) if (names.length > 1) out.add(`parts ${names.sort().join('/')} at ${k}`);
  // Crowding and wires through a symbol's centre, judged from component centres only.
  for (const [i, c] of d.components.entries()) {
    for (const e of d.components.slice(i + 1)) {
      if (Math.max(Math.abs(c.x - e.x), Math.abs(c.y - e.y)) < 40) out.add(`crowded ${[c.designator, e.designator].sort().join('/')}`);
    }
    for (const w of d.wires) {
      if (w.points.slice(1).some((q, j) => pointOnSegment(c.x, c.y, w.points[j]!, q))) out.add(`centre ${c.designator} crossed`);
    }
  }
  return out;
}
export const newIssues = (before: CircuitDiagram, after: CircuitDiagram) => {
  const b = issues(before);
  return [...issues(after)].filter((i) => !b.has(i));
};
