import type { ElectricalNetlist } from '../model/types.ts';
import { formatLatexText } from '../units.ts';
import { formatDidacticLatexQuantity } from '../presentation.ts';
import type { MnaSolution } from './mna.ts';

export interface ReductionEdge {
  id: string;
  label: string;
  nodeA: number;
  nodeB: number;
  resistance: number;
  isEquivalent: boolean;
  children?: string[];
}

export interface ReductionStep {
  kind: 'parallel' | 'series';
  resultLabel: string;
  resultResistance: number;
  operandLabels: string[];
  operandIds: string[];
  resultId: string;
  beforeSnapshotEdges: ReductionEdge[];
  sharedNode?: number;
  operandResistances: number[];
  formulaLatex: string;
  substitutionLatex: string;
  snapshotEdges: ReductionEdge[];
  snapshotSourceNodes: [number, number];
  /** Computed voltage across this equivalent edge after backward pass */
  voltage?: number;
  /** Computed current through this equivalent edge after backward pass */
  current?: number;
}

export interface SeriesParallelTrace {
  applicable: boolean;
  reason: string;
  sourceLabel?: string;
  sourceType?: 'voltage_source' | 'current_source';
  sourceValue?: number;
  totalResistance?: number;
  totalCurrent?: number;
  steps: ReductionStep[];
  dividerFormulasLatex: string[];
}

class UfMerge {
  parent = new Map<number, number>();
  find(x: number): number {
    if (!this.parent.has(x)) this.parent.set(x, x);
    let p = this.parent.get(x)!;
    if (p !== x) {
      p = this.find(p);
      this.parent.set(x, p);
    }
    return p;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(rb, ra);
  }
}

/**
 * Attempts an exact topological series/parallel reduction of passive resistive networks
 * driven by a single active independent source (voltage or current).
 * Never pretends a Wheatstone bridge or multi-source mesh is reducible by series-parallel.
 */
export function analyzeSeriesParallel(
  netlist: ElectricalNetlist,
  mna: MnaSolution,
): SeriesParallelTrace {
  if (!mna.ok) {
    return {
      applicable: false,
      reason: 'El circuito no tiene una solución válida única.',
      steps: [],
      dividerFormulasLatex: [],
    };
  }

  const activeSources = netlist.branches.filter(
    (b) =>
      (b.component.type === 'voltage_source' || b.component.type === 'current_source') &&
      Math.abs(b.component.value) > 0,
  );

  if (activeSources.length !== 1) {
    return {
      applicable: false,
      reason:
        activeSources.length === 0
          ? 'No hay una única fuente activa para definir la resistencia equivalente vista.'
          : `El circuito tiene ${activeSources.length} fuentes activas; la reducción serie-paralelo directa aplica a redes con una única fuente equivalente (usa Nodos, Mallas o Superposición).`,
      steps: [],
      dividerFormulasLatex: [],
    };
  }

  const mainSource = activeSources[0]!;

  // Contract 0-ohm closed switches, ammeters, and 0V sources
  const uf = new UfMerge();
  for (const n of netlist.nodes) uf.find(n.id);
  for (const br of netlist.branches) {
    const t = br.component.type;
    if ((t === 'switch' && br.component.closed !== false) || t === 'ammeter') {
      uf.union(br.nodeA, br.nodeB);
    } else if (t === 'voltage_source' && br.component.value === 0) {
      uf.union(br.nodeA, br.nodeB);
    }
  }

  const srcA = uf.find(mainSource.nodeA);
  const srcB = uf.find(mainSource.nodeB);
  if (srcA === srcB) {
    return {
      applicable: false,
      reason: 'La fuente está en cortocircuito.',
      steps: [],
      dividerFormulasLatex: [],
    };
  }

  // Collect resistor edges on contracted nodes
  let edges: ReductionEdge[] = [];
  const designatorCounts = new Map<string, number>();
  for (const {component} of netlist.branches) {
    if (component.type !== 'resistor') continue;
    const key = component.designator.toUpperCase();
    designatorCounts.set(key, 1 + (designatorCounts.get(key) ?? 0));
  }
  const occurrences = new Map<string, number>();
  for (const br of netlist.branches) {
    if (br.component.type !== 'resistor') continue;
    const na = uf.find(br.nodeA);
    const nb = uf.find(br.nodeB);
    if (na === nb) continue; // Shorted resistor carries 0V
    const designator = br.component.designator;
    const key = designator.toUpperCase();
    const ordinal = 1 + (occurrences.get(key) ?? 0);
    occurrences.set(key, ordinal);
    const label = (designatorCounts.get(key) ?? 0) > 1 ? designator + ' [' + ordinal + ']'
      : key === 'RT' ? designator + ' (componente)' : designator;
    edges.push({
      id: br.component.id,
      label,
      nodeA: na,
      nodeB: nb,
      resistance: br.component.value,
      isEquivalent: false,
    });
  }

  if (edges.length === 0) {
    return {
      applicable: false,
      reason: 'No hay resistencias conectadas a la fuente.',
      steps: [],
      dividerFormulasLatex: [],
    };
  }

  // Remove dangling degree-1 passive nodes (open branches) that don't affect source
  let pruned = true;
  while (pruned) {
    pruned = false;
    const deg = new Map<number, number>();
    for (const e of edges) {
      deg.set(e.nodeA, (deg.get(e.nodeA) ?? 0) + 1);
      deg.set(e.nodeB, (deg.get(e.nodeB) ?? 0) + 1);
    }
    const deadNodes = new Set<number>();
    for (const [node, d] of deg.entries()) {
      if (d === 1 && node !== srcA && node !== srcB) {
        deadNodes.add(node);
      }
    }
    if (deadNodes.size > 0) {
      edges = edges.filter((e) => !deadNodes.has(e.nodeA) && !deadNodes.has(e.nodeB));
      pruned = true;
    }
  }

  const steps: ReductionStep[] = [];
  const initialEdges = edges;
  const changes: Array<{ removed: string[]; added: ReductionEdge }> = [];
  const ids = new Set(edges.map((edge) => edge.id));
  let eqCounter = 1;
  let edgeCounter = 1;
  const newEdgeId = () => {
    let candidate = `eq_${edgeCounter++}`;
    while (ids.has(candidate)) candidate = `eq_${edgeCounter++}`;
    ids.add(candidate);
    return candidate;
  };
  const makeSnapshot = (removed: string[], added: ReductionEdge) => {
    const through = changes.push({ removed, added });
    return (before = false) => {
      const current = new Map(initialEdges.map((edge) => [edge.id, edge]));
      for (let i = 0; i < through - (before ? 1 : 0); i++) {
        const change = changes[i]!;
        for (const id of change.removed) current.delete(id);
        current.set(change.added.id, change.added);
      }
      return Array.from(current.values());
    };
  };

  // Helper to build neat subscript name like R23 for R2 and R3, or Req1 if many
  const classroomSize = netlist.branches.length <= 30;
  const resistorNames = new Map(classroomSize ? initialEdges.map(edge => [edge.id, [edge.label]]) : []);
  const usedLabels = new Set(classroomSize ? initialEdges.map(edge => edge.label.replace(/[^a-z0-9]/gi, '').toLowerCase()) : []);
  const makeEqLabel = (group: ReductionEdge[]): string => {
    if (!classroomSize) {
      const nums = group.map(e => e.label.replace(/[{}]/g, '').replace(/^R/i, ''));
      return group.length <= 3 && nums.every(n => /^\d+$/.test(n)) ? 'R_{' + nums.join('') + '}' : 'R_{eq' + eqCounter++ + '}';
    }
    const parts = group.flatMap(edge => resistorNames.get(edge.id) ?? [edge.label]);
    const nums = parts.map(l => l.replace(/^R/i, ''));
    if (parts.length <= 4 && nums.every(n => /^\d$/.test(n))) {
      const digits = [...nums].sort().join('');
      if (!usedLabels.has('r' + digits)) {
        usedLabels.add('r' + digits);
        return 'R_{' + digits + '}';
      }
    }
    let next: string;
    do { next = 'eq' + eqCounter++; } while (usedLabels.has('r' + next));
    usedLabels.add('r' + next);
    return 'R_{' + next + '}';
  };
  const rememberOperands = (edge: ReductionEdge) => {
    if (classroomSize) resistorNames.set(edge.id, (edge.children ?? []).flatMap(id => resistorNames.get(id) ?? []));
  };

  // For large networks keep graph indices across reductions. Rebuilding the
  // adjacency/pair maps and filtering every edge at each ladder step made
  // report generation quadratic in allocations. Small classroom traces retain
  // the original deterministic traversal exactly.
  const fast = !classroomSize;
  const live = new Map(edges.map(edge => [edge.id, edge]));
  const indexedPairs = new Map<string, Set<ReductionEdge>>();
  const indexedNodes = new Map<number, Set<ReductionEdge>>();
  const pairKey = (edge: ReductionEdge) => Math.min(edge.nodeA, edge.nodeB) + '-' + Math.max(edge.nodeA, edge.nodeB);
  const addIndex = <K>(map: Map<K, Set<ReductionEdge>>, key: K, edge: ReductionEdge) => {
    let list = map.get(key);
    if (!list) map.set(key, list = new Set());
    list.add(edge);
  };
  const removeIndex = <K>(map: Map<K, Set<ReductionEdge>>, key: K, edge: ReductionEdge) => {
    const list = map.get(key);
    list?.delete(edge);
    if (list?.size === 0) map.delete(key);
  };
  const indexEdge = (e: ReductionEdge) => {
    addIndex(indexedPairs, pairKey(e), e);
    addIndex(indexedNodes, e.nodeA, e);
    addIndex(indexedNodes, e.nodeB, e);
  };
  if (fast) edges.forEach(indexEdge);
  const edgeCount = () => fast ? live.size : edges.length;
  const replaceEdges = (removed: ReductionEdge[], added: ReductionEdge) => {
    if (!fast) {
      const removedIds = new Set(removed.map(edge => edge.id));
      edges = [...edges.filter(edge => !removedIds.has(edge.id)), added];
      return;
    }
    for (const e of removed) {
      live.delete(e.id);
      removeIndex(indexedPairs, pairKey(e), e);
      removeIndex(indexedNodes, e.nodeA, e);
      removeIndex(indexedNodes, e.nodeB, e);
    }
    live.set(added.id, added);
    indexEdge(added);
  };
  let progress = true;
  while (edgeCount() > 1 && progress) {
    progress = false;

    // 1. Detect parallel edges (same unordered node pair)
    const pairMap = new Map<string, ReductionEdge[]>();
    for (const e of fast ? [] : edges) {
      const a = Math.min(e.nodeA, e.nodeB);
      const b = Math.max(e.nodeA, e.nodeB);
      const k = `${a}-${b}`;
      const list = pairMap.get(k) ?? [];
      list.push(e);
      pairMap.set(k, list);
    }

    for (const indexedGroup of fast ? indexedPairs.values() : pairMap.values()) {
      if ((Array.isArray(indexedGroup) ? indexedGroup.length : indexedGroup.size) >= 2) {
        const group = Array.isArray(indexedGroup) ? indexedGroup : Array.from(indexedGroup);
        const invSum = group.reduce((acc, g) => acc + 1 / g.resistance, 0);
        const rEq = 1 / invSum;
        const label = makeEqLabel(group);
        const cleanLabel = label.replace(/[{}]/g, '');

        const symTerms = group.map((g) => `\\frac{1}{${formatLatexText(g.label)}}`).join(' + ');
        const numTerms = group
          .map((g) => `\\frac{1}{${formatDidacticLatexQuantity(g.resistance, 'resistance')}}`)
          .join(' + ');

        const newEdge: ReductionEdge = {
          id: newEdgeId(),
          label: cleanLabel,
          nodeA: group[0]!.nodeA,
          nodeB: group[0]!.nodeB,
          resistance: rEq,
          isEquivalent: true,
          children: group.map((g) => g.id),
        };

        rememberOperands(newEdge);
        const groupIds = new Set(group.map((g) => g.id));
        replaceEdges(group, newEdge);

        const snapshot = makeSnapshot([...groupIds], newEdge);
        steps.push({
          kind: 'parallel',
          resultLabel: cleanLabel,
          resultResistance: rEq,
          operandLabels: group.map((g) => g.label),
          operandIds: [...groupIds],
          resultId: newEdge.id,
          get beforeSnapshotEdges() { return snapshot(true); },
          operandResistances: group.map((g) => g.resistance),
          formulaLatex: `\\frac{1}{${label}} = ${symTerms}`,
          substitutionLatex: `\\frac{1}{${label}} \\approx ${numTerms}`,
          get snapshotEdges() { return snapshot(); },
          snapshotSourceNodes: [srcA, srcB],
        });

        progress = true;
        break;
      }
    }
    if (progress) continue;

    // 2. Detect series nodes (internal node !== srcA && !== srcB with degree === 2)
    const adj = new Map<number, ReductionEdge[]>();
    for (const e of fast ? [] : edges) {
      // Appending in place preserves edge order without copying the whole
      // adjacency list for every shunt connected to a high-degree node.
      let a = adj.get(e.nodeA);
      if (!a) adj.set(e.nodeA, a = []);
      a.push(e);
      let b = adj.get(e.nodeB);
      if (!b) adj.set(e.nodeB, b = []);
      b.push(e);
    }

    for (const [node, indexedInc] of fast ? indexedNodes.entries() : adj.entries()) {
      if (node === srcA || node === srcB || (Array.isArray(indexedInc) ? indexedInc.length : indexedInc.size) !== 2) continue;
      const inc = Array.isArray(indexedInc) ? indexedInc : Array.from(indexedInc);
      const e1 = inc[0]!;
      const e2 = inc[1]!;
      if (e1.id === e2.id) continue;

      const other1 = e1.nodeA === node ? e1.nodeB : e1.nodeA;
      const other2 = e2.nodeA === node ? e2.nodeB : e2.nodeA;
      const rEq = e1.resistance + e2.resistance;

      const remainingCount = edgeCount() - 2;
      const cleanLabel =
        remainingCount === 0
          ? 'Rt'
          : makeEqLabel([e1, e2]).replace(/[{}]/g, '');
      const texLabel = cleanLabel === 'Rt' ? 'R_t' : formatLatexText(cleanLabel);

      const newEdge: ReductionEdge = {
        id: newEdgeId(),
        label: cleanLabel,
        nodeA: other1,
        nodeB: other2,
        resistance: rEq,
        isEquivalent: true,
        children: [e1.id, e2.id],
      };

      rememberOperands(newEdge);
      replaceEdges([e1, e2], newEdge);

      const snapshot = makeSnapshot([e1.id, e2.id], newEdge);
      steps.push({
        kind: 'series',
        resultLabel: cleanLabel,
        resultResistance: rEq,
        operandLabels: [e1.label, e2.label],
        operandIds: [e1.id, e2.id],
        resultId: newEdge.id,
        sharedNode: node,
        get beforeSnapshotEdges() { return snapshot(true); },
        operandResistances: [e1.resistance, e2.resistance],
        formulaLatex: `${texLabel} = ${formatLatexText(e1.label)} + ${formatLatexText(e2.label)}`,
        substitutionLatex: `${texLabel} \\approx ${formatDidacticLatexQuantity(e1.resistance, 'resistance')} + ${formatDidacticLatexQuantity(e2.resistance, 'resistance')}`,
        get snapshotEdges() { return snapshot(); },
        snapshotSourceNodes: [srcA, srcB],
      });

      progress = true;
      break;
    }
  }

  // Check if reduced down to a single resistor between srcA and srcB
  if (fast) edges = Array.from(live.values());
  if (edges.length !== 1) {
    return {
      applicable: false,
      reason:
        'La red contiene una topología puente o malla acoplada (por ejemplo tipo Wheatstone) que no es reducible mediante asociaciones simples serie-paralelo.',
      steps: [],
      dividerFormulasLatex: [],
    };
  }

  const finalEdge = edges[0]!;
  const connectsSource =
    (finalEdge.nodeA === srcA && finalEdge.nodeB === srcB) ||
    (finalEdge.nodeA === srcB && finalEdge.nodeB === srcA);

  if (!connectsSource) {
    return {
      applicable: false,
      reason: 'La resistencia equivalente final no quedó conectada directamente a los terminales de la fuente.',
      steps: [],
      dividerFormulasLatex: [],
    };
  }

  // Rename final equivalent to Rt if multiple steps occurred
  if (steps.length > 0 && finalEdge.label !== 'Rt') {
    const last = steps[steps.length - 1]!;
    last.resultLabel = 'Rt';
    if (last.kind === 'parallel') {
      last.formulaLatex += ' = \\frac{1}{R_t}';
      last.substitutionLatex += ' \\approx \\frac{1}{R_t}';
    }
    finalEdge.label = 'Rt';
  }

  const totalResistance = finalEdge.resistance;
  const totalCurrent =
    mainSource.component.type === 'voltage_source'
      ? Math.abs(mainSource.component.value) / totalResistance
      : Math.abs(mainSource.component.value);

  // Build divider formulas observed in reduction steps
  const dividerFormulasLatex: string[] = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const st = steps[i]!;
    if (st.kind === 'series' && st.operandLabels.length === 2) {
      dividerFormulasLatex.push(
        `V_{${formatLatexText(st.operandLabels[0]!)}} = V_{${formatLatexText(st.resultLabel)}} \\cdot \\frac{${formatLatexText(st.operandLabels[0]!)}}{${formatLatexText(st.operandLabels[0]!)} + ${formatLatexText(st.operandLabels[1]!)}}`,
      );
    } else if (st.kind === 'parallel' && st.operandLabels.length === 2) {
      dividerFormulasLatex.push(
        `I_{${formatLatexText(st.operandLabels[0]!)}} = I_{${formatLatexText(st.resultLabel)}} \\cdot \\frac{${formatLatexText(st.resultLabel)}}{${st.operandLabels[0]}}`,
      );
    }
  }

  return {
    applicable: true,
    reason: 'Red de una sola fuente completamente reducible mediante asociaciones serie y paralelo.',
    sourceLabel: mainSource.component.designator,
    sourceType: mainSource.component.type as 'voltage_source' | 'current_source',
    sourceValue: mainSource.component.value,
    totalResistance,
    totalCurrent,
    steps,
    dividerFormulasLatex,
  };
}
