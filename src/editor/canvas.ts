import { PRODUCT_NAME } from '../branding.ts';
import {
  cloneDiagram,
  createComponent,
  createJunction,
  createWire,
  generateUuid,
  nextDesignator,
} from '../core/model/factory.ts';
import { editorGeometryError, inspectEditorGeometry, type EditorGeometry } from '../core/model/geometryBudget.ts';
import { getLogicalPolarityOrder, getWorldTerminals, hasPolarity } from '../core/model/terminals.ts';
import type {
  CircuitComponent,
  CircuitDiagram,
  ComponentType,
  Point,
  RotationDeg,
} from '../core/model/types.ts';
import type { MnaSolution } from '../core/math/mna.ts';
import { formatQuantity } from '../core/units.ts';
import { DiagramHistory } from './history.ts';
import {
  buildWireSvgPath,
  findNearestTerminal,
  findWireAtPoint,
  GRID_SIZE,
  routeOrthogonal,
  simplifyOrthogonalPoints,
  snapPoint,
} from './routing.ts';
import { newVisualConflicts, planRotation, rerouteTransformedTerminals, transformIsSafe } from './transforms.ts';
import { renderComponentSymbolSvg } from './symbols.ts';

export type EditorTool =
  | 'select'
  | 'wire'
  | 'junction'
  | 'pan'
  | `place_${ComponentType}`;

export interface ViewportState {
  x: number;
  y: number;
  width: number;
  height: number;
  zoom: number;
}

export interface EditorCallbacks {
  onDiagramChange: (diagram: CircuitDiagram, commitToHistory?: boolean) => void;
  onSelectionChange: (selectedIds: string[]) => void;
  onToolChange: (tool: EditorTool) => void;
  onZoomChange: (zoomPercent: number) => void;
}

export class CircuitCanvasController {
  private readonly container: HTMLElement;
  private svgEl!: SVGSVGElement;
  private gridRect!: SVGRectElement;
  private wiresLayer!: SVGGElement;
  private junctionsLayer!: SVGGElement;
  private componentsLayer!: SVGGElement;
  private overlayLayer!: SVGGElement;

  private diagram: CircuitDiagram;
  private solution: MnaSolution | null = null;
  private acTerminalNodes: ReadonlyMap<string, number> | undefined;
  private acMeters = new Map<string, { voltage?: number; current?: number }>();
  private readonly history = new DiagramHistory(100);
  private readonly callbacks: EditorCallbacks;

  private tool: EditorTool = 'select';
  private selectedIds = new Set<string>();
  private highlightedComponentId: string | null = null;
  private showGrid = true;
  private showLiveOverlay = true;
  private horizontalFirst = true;
  private placementRotation: RotationDeg = 0;
  private placementHover: Point | null = null;

  private viewport: ViewportState = { x: -40, y: -40, width: 960, height: 600, zoom: 1 };

  // Interaction state
  private dragMode: 'none' | 'move' | 'pan' | 'marquee' = 'none';
  private dragStartWorld: Point = { x: 0, y: 0 };
  private dragStartClient: Point = { x: 0, y: 0 };
  private dragPointerId: number | null = null;
  private wireAppearanceKey = '';
  private bridgeGeometry?: EditorGeometry;
  private bridgeDiagram?: CircuitDiagram;
  private wirePaths = new Map<string, string>();
  private notice!: HTMLDivElement;
  private hint!: HTMLDivElement;
  private marqueeBox: { x1: number; y1: number; x2: number; y2: number } | null = null;
  private moveSnapshotBefore: CircuitDiagram | null = null;
  private movingIds = new Set<string>();
  private lastMoveDelta: Point = { x: 0, y: 0 };

  // Wire drawing state
  private wireDraftPoints: Point[] = [];
  private wireStartTerminal: { componentId: string; terminalId: string } | undefined;
  private wireHoverWorld: Point | null = null;

  private resizeObserver: ResizeObserver | null = null;

  constructor(container: HTMLElement, initialDiagram: CircuitDiagram, callbacks: EditorCallbacks) {
    this.container = container;
    this.diagram = cloneDiagram(initialDiagram);
    this.callbacks = callbacks;
    this.mountSvg();
    this.bindEvents();
    this.notice = document.createElement('div');
    this.notice.setAttribute('role', 'status');
    this.notice.className = 'canvas-notice';
    this.container.append(this.notice);
    this.hint = document.createElement('div');
    this.hint.className = 'canvas-hint';
    this.hint.id = 'canvas-hint';
    this.container.append(this.hint);
    this.svgEl.setAttribute('aria-describedby', 'canvas-hint');
    this.render();
  }

  private mountSvg(): void {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'circuit-svg');
    svg.setAttribute('tabindex', '0');
    svg.setAttribute('role', 'group');
    svg.setAttribute('aria-label', `Lienzo interactivo de circuitos ${PRODUCT_NAME}`);

    svg.innerHTML = `
      <defs>
        <pattern id="ohmnia-grid-minor" width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M 20 0 L 0 0 0 20" fill="none" class="grid-minor-line" stroke-width="0.6"/>
        </pattern>
        <pattern id="ohmnia-grid-major" width="100" height="100" patternUnits="userSpaceOnUse">
          <rect width="100" height="100" fill="url(#ohmnia-grid-minor)"/>
          <path d="M 100 0 L 0 0 0 100" fill="none" class="grid-major-line" stroke-width="1"/>
        </pattern>
      </defs>
      <rect x="-5000" y="-5000" width="10000" height="10000" fill="url(#ohmnia-grid-major)" class="grid-bg"/>
      <g class="layer-wires"></g>
      <g class="layer-components"></g>
      <g class="layer-junctions"></g>
      <g class="layer-overlay"></g>
    `;

    this.container.innerHTML = '';
    this.container.appendChild(svg);

    this.svgEl = svg;
    svg.setAttribute('aria-description', 'Flechas para recorrer elementos, Intro para seleccionar o conectar terminales, Mayús e Intro para selección múltiple.');
    this.gridRect = svg.querySelector('.grid-bg')!;
    this.wiresLayer = svg.querySelector('.layer-wires')!;
    this.componentsLayer = svg.querySelector('.layer-components')!;
    this.junctionsLayer = svg.querySelector('.layer-junctions')!;
    this.overlayLayer = svg.querySelector('.layer-overlay')!;

    this.updateViewBox();
  }

  private updateViewBox(): void {
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(320, rect.width || 960);
    const h = Math.max(240, rect.height || 580);
    this.viewport.width = w / this.viewport.zoom;
    this.viewport.height = h / this.viewport.zoom;
    this.svgEl.setAttribute(
      'viewBox',
      `${this.viewport.x} ${this.viewport.y} ${this.viewport.width} ${this.viewport.height}`,
    );
  }

  private clientToWorld(clientX: number, clientY: number): Point {
    const rect = this.svgEl.getBoundingClientRect();
    const nx = (clientX - rect.left) / Math.max(1, rect.width);
    const ny = (clientY - rect.top) / Math.max(1, rect.height);
    return {
      x: this.viewport.x + nx * this.viewport.width,
      y: this.viewport.y + ny * this.viewport.height,
    };
  }

  private bindEvents(): void {
    this.resizeObserver = new ResizeObserver(() => this.updateViewBox());
    this.resizeObserver.observe(this.container);

    this.svgEl.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerCancel);
    this.svgEl.addEventListener('dblclick', this.handleDoubleClick);
    this.svgEl.addEventListener('wheel', this.handleWheel, { passive: false });
    this.svgEl.addEventListener('keydown', this.handleKeyDown);
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
    this.svgEl.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerCancel);
    this.svgEl.removeEventListener('dblclick', this.handleDoubleClick);
    this.svgEl.removeEventListener('wheel', this.handleWheel);
    this.svgEl.removeEventListener('keydown', this.handleKeyDown);
  }

  setDiagram(diagram: CircuitDiagram, resetHistory = false): void {
    this.diagram = cloneDiagram(diagram);
    if (resetHistory) {
      this.history.reset();
      this.selectedIds.clear();
    }
    this.wireDraftPoints = [];
    this.wireStartTerminal = undefined;
    this.render();
  }

  getDiagram(): CircuitDiagram {
    return this.diagram;
  }

  setSolution(solution: MnaSolution | null): void {
    this.solution = solution;
    this.acMeters.clear();
    this.acTerminalNodes = undefined;
    this.render();
  }

  setAcMeters(meters: ReadonlyMap<string, { voltage?: number; current?: number }>, terminalNodes?: ReadonlyMap<string, number>): void {
    this.solution = null;
    this.acMeters = new Map(meters);
    this.acTerminalNodes = terminalNodes;
    this.render();
  }

  setTool(tool: EditorTool): void {
    if (tool !== this.tool && tool.startsWith('place_')) this.placementRotation = 0;
    if (!tool.startsWith('place_')) this.placementHover = null;
    this.tool = tool;
    if (tool !== 'wire') {
      this.wireDraftPoints = [];
      this.wireStartTerminal = undefined;
      this.wireHoverWorld = null;
    }
    this.svgEl.dataset.tool = tool;
    this.callbacks.onToolChange(tool);
    this.renderOverlay();
  }

  /** Moves keyboard focus to the drawing so editor shortcuts apply right away. */
  focus(): void {
    this.svgEl.focus({ preventScroll: true });
  }

  getTool(): EditorTool {
    return this.tool;
  }

  setSelectedIds(ids: string[]): void {
    this.selectedIds = new Set(ids);
    this.callbacks.onSelectionChange(Array.from(this.selectedIds));
    this.render();
  }

  setHighlightedComponent(componentId: string | null): void {
    this.highlightedComponentId = componentId;
    if (componentId) {
      this.selectedIds = new Set([componentId]);
      const comp = this.diagram.components.find((c) => c.id === componentId);
      if (comp) {
        this.centerOnPoint({ x: comp.x, y: comp.y });
      }
      this.callbacks.onSelectionChange([componentId]);
    }
    this.render();
  }

  toggleGrid(): boolean {
    this.showGrid = !this.showGrid;
    this.gridRect.style.display = this.showGrid ? 'block' : 'none';
    return this.showGrid;
  }

  toggleLiveOverlay(): boolean {
    this.showLiveOverlay = !this.showLiveOverlay;
    this.render();
    return this.showLiveOverlay;
  }

  zoomBy(factor: number): void {
    const newZoom = Math.min(3.0, Math.max(0.25, this.viewport.zoom * factor));
    const cx = this.viewport.x + this.viewport.width / 2;
    const cy = this.viewport.y + this.viewport.height / 2;
    this.viewport.zoom = newZoom;
    this.updateViewBox();
    this.viewport.x = cx - this.viewport.width / 2;
    this.viewport.y = cy - this.viewport.height / 2;
    this.updateViewBox();
    this.callbacks.onZoomChange(Math.round(newZoom * 100));
  }

  fitToView(): void {
    if (this.diagram.components.length === 0 && this.diagram.wires.length === 0) {
      this.viewport.zoom = 1;
      this.viewport.x = -40;
      this.viewport.y = -40;
      this.updateViewBox();
      this.callbacks.onZoomChange(100);
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const c of this.diagram.components) {
      minX = Math.min(minX, c.x - 60);
      maxX = Math.max(maxX, c.x + 60);
      minY = Math.min(minY, c.y - 50);
      maxY = Math.max(maxY, c.y + 50);
    }
    for (const w of this.diagram.wires) {
      for (const p of w.points) {
        minX = Math.min(minX, p.x - 20);
        maxX = Math.max(maxX, p.x + 20);
        minY = Math.min(minY, p.y - 20);
        maxY = Math.max(maxY, p.y + 20);
      }
    }
    const rect = this.container.getBoundingClientRect();
    const cw = Math.max(320, rect.width || 960);
    const ch = Math.max(240, rect.height || 580);
    const spanW = Math.max(120, maxX - minX);
    const spanH = Math.max(120, maxY - minY);
    const zoom = Math.min(1.6, Math.max(0.3, Math.min(cw / spanW, ch / spanH) * 0.85));
    this.viewport.zoom = zoom;
    this.updateViewBox();
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    this.viewport.x = cx - this.viewport.width / 2;
    this.viewport.y = cy - this.viewport.height / 2;
    this.updateViewBox();
    this.callbacks.onZoomChange(Math.round(zoom * 100));
  }

  centerOnPoint(p: Point): void {
    this.viewport.x = p.x - this.viewport.width / 2;
    this.viewport.y = p.y - this.viewport.height / 2;
    this.updateViewBox();
  }

  commitMutation(mutator: (draft: CircuitDiagram) => void): boolean {
    const next = cloneDiagram(this.diagram);
    mutator(next);
    return this.commitDiagram(next);
  }

  private commitDiagram(next: CircuitDiagram, previous = this.diagram): boolean {
    if (!this.canRenderDiagram(next)) return false;
    this.history.push(previous);
    this.diagram = next;
    this.callbacks.onDiagramChange(this.diagram, true);
    this.render();
    return true;
  }

  undo(): boolean {
    const prev = this.history.undo(this.diagram);
    if (!prev) return false;
    this.diagram = prev;
    this.selectedIds.clear();
    this.callbacks.onSelectionChange([]);
    this.callbacks.onDiagramChange(this.diagram, false);
    this.render();
    return true;
  }

  redo(): boolean {
    const next = this.history.redo(this.diagram);
    if (!next) return false;
    this.diagram = next;
    this.selectedIds.clear();
    this.callbacks.onSelectionChange([]);
    this.callbacks.onDiagramChange(this.diagram, false);
    this.render();
    return true;
  }

  canUndo(): boolean {
    return this.history.canUndo();
  }

  canRedo(): boolean {
    return this.history.canRedo();
  }

  /** Rotates the selection 90° clockwise (1) or counter-clockwise (-1) keeping every connection. */
  rotateSelected(direction: 1 | -1 = 1): void {
    if (this.tool.startsWith('place_')) {
      this.placementRotation = ((this.placementRotation + (direction === 1 ? 90 : 270)) % 360) as RotationDeg;
      this.notice.textContent = `Orientación de colocación: ${this.placementRotation}°.`;
      this.renderOverlay();
      return;
    }
    const components = this.diagram.components.filter((c) => this.selectedIds.has(c.id));
    if (!components.length) {
      this.notice.textContent = 'Selecciona uno o varios componentes para rotarlos.';
      return;
    }
    const plan = planRotation(this.diagram, this.selectedIds, direction);
    if (!plan) {
      this.notice.textContent = 'No se puede rotar aquí: no hay cerca una posición que conserve las conexiones con un esquema claro (sin piezas ni cables superpuestos). Deja más espacio alrededor o rota otro grupo.';
      return;
    }
    const name = components.length === 1 ? components[0]!.designator : `${components.length} componentes`;
    const parts = [`${name} rotado ${direction === 1 ? 'en sentido horario' : 'en sentido antihorario'}.`];
    if (plan.equivalent) parts.push('Se usó la orientación equivalente para conservar sus conexiones.');
    if (plan.shifted) parts.push(`Se desplazó ${Math.max(Math.abs(plan.shifted.x), Math.abs(plan.shifted.y)) / GRID_SIZE} cuadro(s) para no tocar otro nodo.`);
    this.notice.textContent = parts.join(' ');
    this.commitDiagram(plan.diagram);
  }

  /** Moves the selected components by whole grid steps, rerouting their wires. */
  moveSelectedBy(dx: number, dy: number): void {
    if (!this.diagram.components.some((c) => this.selectedIds.has(c.id))) return;
    const candidate = this.buildMoveCandidate(this.diagram, dx, dy);
    if (!candidate) {
      this.notice.textContent = 'Desplazamiento cancelado: se excede el presupuesto de trazado automático.';
      return;
    }
    if (!transformIsSafe(this.diagram, candidate)) {
      this.notice.textContent = 'Desplazamiento cancelado: el componente tocaría otro nodo, un cable u otra pieza.';
      return;
    }
    this.notice.textContent = '';
    this.commitDiagram(candidate);
  }

  selectAll(): void {
    this.setSelectedIds([...this.diagram.components, ...this.diagram.wires, ...this.diagram.junctions].map((e) => e.id));
  }

  flipPolaritySelected(): void {
    if (!this.diagram.components.some(c => this.selectedIds.has(c.id) && hasPolarity(c.type))) return;
    this.commitMutation((d) => {
      for (const c of d.components) {
        if (this.selectedIds.has(c.id) && hasPolarity(c.type)) {
          c.polarityFlipped = !c.polarityFlipped;
        }
      }
    });
  }

  toggleSwitchSelected(): void {
    if (this.selectedIds.size === 0) return;
    this.commitMutation((d) => {
      for (const c of d.components) {
        if (this.selectedIds.has(c.id) && c.type === 'switch') {
          c.closed = c.closed === false;
        }
      }
    });
  }

  duplicateSelected(): void {
    if (this.selectedIds.size === 0) return;
    const newIds: string[] = [];
    const committed = this.commitMutation((d) => {
      const occupied = new Set([
        ...d.components.flatMap(getWorldTerminals), ...d.junctions,
        ...d.wires.flatMap((wire) => [wire.points[0]!, wire.points.at(-1)!]),
      ].map(({ x, y }) => `${x},${y}`));
      const copies: CircuitComponent[] = [];
      for (const c of d.components) {
        if (!this.selectedIds.has(c.id)) continue;
        const copy: CircuitComponent = {
          ...structuredClone(c),
          id: generateUuid(),
          designator: nextDesignator(c.type, [...d.components, ...copies]),
          x: c.x + 40,
          y: c.y + 40,
        };
        const clear = () => {
          const base = { ...d, components: [...d.components, ...copies] };
          return !newVisualConflicts(base, { ...base, components: [...base.components, copy] }).length;
        };
        // Step diagonally until the copy touches no terminal, wire or other symbol.
        for (let step = 0; step < 40 && (getWorldTerminals(copy).some(({ x, y }) => occupied.has(`${x},${y}`)) || !clear()); step++) {
          copy.x += GRID_SIZE;
          copy.y += GRID_SIZE;
        }
        for (const { x, y } of getWorldTerminals(copy)) occupied.add(`${x},${y}`);
        copies.push(copy);
        newIds.push(copy.id);
      }
      d.components.push(...copies);
    });
    if (committed && newIds.length > 0) {
      this.setSelectedIds(newIds);
    }
  }

  deleteSelected(): void {
    if (this.selectedIds.size === 0) return;
    this.commitMutation((d) => {
      d.components = d.components.filter((c) => !this.selectedIds.has(c.id));
      d.wires = d.wires.filter((w) => !this.selectedIds.has(w.id));
      for (const wire of d.wires) {
        if (wire.fromTerminal && this.selectedIds.has(wire.fromTerminal.componentId)) delete wire.fromTerminal;
        if (wire.toTerminal && this.selectedIds.has(wire.toTerminal.componentId)) delete wire.toTerminal;
      }
      d.junctions = d.junctions.filter((j) => !this.selectedIds.has(j.id));
    });
    this.setSelectedIds([]);
  }

  private handlePointerDown = (ev: PointerEvent): void => {
    if (this.dragPointerId !== null) return;
    this.svgEl.focus();
    const world = this.clientToWorld(ev.clientX, ev.clientY);
    const snapped = snapPoint(world);

    // Middle mouse or Pan tool -> pan
    if (ev.button === 1 || this.tool === 'pan') {
      this.dragMode = 'pan';
      this.dragPointerId = ev.pointerId;
      this.dragStartClient = { x: ev.clientX, y: ev.clientY };
      this.dragStartWorld = { x: this.viewport.x, y: this.viewport.y };
      return;
    }

    if (ev.button !== 0) return;

    // Place component tools
    if (this.tool.startsWith('place_')) {
      const compType = this.tool.slice(6) as ComponentType;
      const comp = createComponent(compType, snapped.x, snapped.y, this.diagram.components, { rotation: this.placementRotation });
      const candidate = cloneDiagram(this.diagram);
      candidate.components.push(comp);
      if (newVisualConflicts(this.diagram, candidate).length) {
        this.notice.textContent = 'No se puede colocar aquí: quedaría sobre otra pieza o sobre un cable sin conectarse a él. Elige un hueco libre.';
        return;
      }
      this.notice.textContent = '';
      const createdId = comp.id;
      this.commitMutation((d) => { d.components.push(comp); });
      this.setSelectedIds([createdId]);
      // Keep placing or revert? Keep tool active if Shift held, else return to select for smooth ergonomics
      if (!ev.shiftKey) {
        this.setTool('select');
      }
      return;
    }

    // Junction tool: place or toggle explicit junction at point
    if (this.tool === 'junction') {
      const existingIdx = this.diagram.junctions.findIndex(
        (j) => Math.hypot(j.x - snapped.x, j.y - snapped.y) <= 12,
      );
      if (existingIdx >= 0) {
        this.commitMutation((d) => {
          d.junctions.splice(existingIdx, 1);
        });
      } else {
        const hitWire = findWireAtPoint(this.diagram, world, 12);
        const pt = hitWire ? hitWire.projected : snapped;
        this.commitMutation((d) => {
          d.junctions.push(createJunction(pt.x, pt.y));
        });
      }
      return;
    }

    // Wire tool: draw orthogonal wires
    if (this.tool === 'wire') {
      const nearTerm = findNearestTerminal(this.diagram, world, 16);
      const hitWire = nearTerm ? null : findWireAtPoint(this.diagram, world, 10);
      const pt = nearTerm ? { x: nearTerm.x, y: nearTerm.y } : hitWire ? hitWire.projected : snapped;

      if (this.wireDraftPoints.length === 0) {
        this.wireDraftPoints = [pt];
        this.wireStartTerminal = nearTerm
          ? { componentId: nearTerm.componentId, terminalId: nearTerm.terminalId }
          : undefined;
        // If starting directly on mid-wire, automatically ensure a junction exists there
        if (hitWire) {
          this.ensureJunctionAt(pt);
        }
        this.wireHoverWorld = pt;
        this.renderOverlay();
      } else {
        const lastPt = this.wireDraftPoints[this.wireDraftPoints.length - 1]!;
        const seg = routeOrthogonal(lastPt, pt, this.horizontalFirst);
        const combined = simplifyOrthogonalPoints([...this.wireDraftPoints, ...seg.slice(1)]);

        // Finish wire if clicked a terminal, clicked an existing wire, or same point
        if (nearTerm || hitWire || (pt.x === lastPt.x && pt.y === lastPt.y)) {
          if (combined.length >= 2 && (combined[0]!.x !== combined[combined.length - 1]!.x || combined[0]!.y !== combined[combined.length - 1]!.y)) {
            const toTerm = nearTerm
              ? { componentId: nearTerm.componentId, terminalId: nearTerm.terminalId }
              : undefined;
            this.commitMutation((d) => {
              d.wires.push(createWire(combined, this.wireStartTerminal, toTerm));
              if (hitWire && !d.junctions.some((j) => j.x === pt.x && j.y === pt.y)) {
                d.junctions.push(createJunction(pt.x, pt.y));
              }
            });
          }
          this.wireDraftPoints = [];
          this.wireStartTerminal = undefined;
          this.wireHoverWorld = null;
          this.renderOverlay();
        } else {
          // Add intermediate corner and continue wiring
          this.wireDraftPoints = combined;
          this.renderOverlay();
        }
      }
      return;
    }

    // Select tool
    const target = ev.target as Element | null;
    const compEl = target?.closest('[data-component-id]') as Element | null;
    const wireEl = target?.closest('[data-wire-id]') as Element | null;
    const juncEl = target?.closest('[data-junction-id]') as Element | null;

    // Quick-wire if clicking directly on a component terminal handle in select mode with Alt
    const termEl = target?.closest('[data-terminal-id]') as Element | null;
    if (termEl && ev.altKey) {
      const cid = termEl.getAttribute('data-component-parent')!;
      const tid = termEl.getAttribute('data-terminal-id')!;
      const comp = this.diagram.components.find((c) => c.id === cid);
      const t = comp ? getWorldTerminals(comp).find((wt) => wt.terminalId === tid) : undefined;
      if (t) {
        this.setTool('wire');
        this.wireDraftPoints = [{ x: t.x, y: t.y }];
        this.wireStartTerminal = { componentId: cid, terminalId: tid };
        this.wireHoverWorld = { x: t.x, y: t.y };
        this.renderOverlay();
        return;
      }
    }

    const clickedComponentId = compEl?.getAttribute('data-component-id') ?? termEl?.getAttribute('data-component-parent');
    if (clickedComponentId) {
      const cid = clickedComponentId;
      if (ev.shiftKey) {
        if (this.selectedIds.has(cid)) this.selectedIds.delete(cid);
        else this.selectedIds.add(cid);
      } else if (!this.selectedIds.has(cid)) {
        this.selectedIds = new Set([cid]);
      }
      this.callbacks.onSelectionChange(Array.from(this.selectedIds));
      this.startMovingSelection(world, ev.pointerId);
      this.render();
      return;
    }

    if (wireEl) {
      const wid = wireEl.getAttribute('data-wire-id')!;
      if (ev.shiftKey) {
        if (this.selectedIds.has(wid)) this.selectedIds.delete(wid);
        else this.selectedIds.add(wid);
      } else {
        this.selectedIds = new Set([wid]);
      }
      this.callbacks.onSelectionChange(Array.from(this.selectedIds));
      this.render();
      return;
    }

    if (juncEl) {
      const jid = juncEl.getAttribute('data-junction-id')!;
      this.selectedIds = new Set([jid]);
      this.callbacks.onSelectionChange([jid]);
      this.render();
      return;
    }

    // Clicked empty canvas -> start marquee selection
    if (!ev.shiftKey) {
      this.selectedIds.clear();
      this.callbacks.onSelectionChange([]);
    }
    this.dragMode = 'marquee';
    this.dragPointerId = ev.pointerId;
    this.dragStartWorld = world;
    this.marqueeBox = { x1: world.x, y1: world.y, x2: world.x, y2: world.y };
    this.render();
  };

  private ensureJunctionAt(p: Point): void {
    const exists = this.diagram.junctions.some((j) => j.x === p.x && j.y === p.y);
    if (!exists) {
      this.commitMutation((d) => {
        d.junctions.push(createJunction(p.x, p.y));
      });
    }
  }

  private buildMoveCandidate(before: CircuitDiagram, dx: number, dy: number, ids = this.selectedIds): CircuitDiagram | null {
    const candidate = cloneDiagram(before);
    for (const component of candidate.components) {
      if (ids.has(component.id)) {
        component.x += dx;
        component.y += dy;
      }
    }
    if ((dx || dy) && !rerouteTransformedTerminals(before, candidate)) return null;
    return candidate;
  }

  private startMovingSelection(worldStart: Point, pointerId: number): void {
    if (!this.selectedIds.size) return;
    this.dragMode = 'move';
    this.dragPointerId = pointerId;
    this.dragStartWorld = snapPoint(worldStart);
    this.moveSnapshotBefore = this.diagram;
    this.movingIds = new Set(this.selectedIds);
    this.lastMoveDelta = { x: 0, y: 0 };
  }

  private handlePointerMove = (ev: PointerEvent): void => {
    if (this.dragPointerId !== null && this.dragPointerId !== ev.pointerId) return;
    const world = this.clientToWorld(ev.clientX, ev.clientY);

    if (this.tool.startsWith('place_') && ev.target instanceof Node && this.svgEl.contains(ev.target)) {
      this.placementHover = snapPoint(world);
      this.renderOverlay();
      return;
    }

    if (this.tool === 'wire' && this.wireDraftPoints.length > 0) {
      const near = findNearestTerminal(this.diagram, world, 16);
      this.wireHoverWorld = near ? { x: near.x, y: near.y } : snapPoint(world);
      this.renderOverlay();
      return;
    }

    if (this.dragMode === 'pan') {
      const rect = this.svgEl.getBoundingClientRect();
      const dxWorld = ((ev.clientX - this.dragStartClient.x) / Math.max(1, rect.width)) * this.viewport.width;
      const dyWorld = ((ev.clientY - this.dragStartClient.y) / Math.max(1, rect.height)) * this.viewport.height;
      this.viewport.x = this.dragStartWorld.x - dxWorld;
      this.viewport.y = this.dragStartWorld.y - dyWorld;
      this.updateViewBox();
      return;
    }

    if (this.dragMode === 'marquee') {
      this.marqueeBox = {
        x1: this.dragStartWorld.x,
        y1: this.dragStartWorld.y,
        x2: world.x,
        y2: world.y,
      };
      this.renderOverlay();
      return;
    }

    if (this.dragMode === 'move') {
      const cur = snapPoint(world);
      const dx = cur.x - this.dragStartWorld.x;
      const dy = cur.y - this.dragStartWorld.y;

      const before = this.moveSnapshotBefore;
      // Pointer events arrive far more often than the snapped position changes.
      if (!before || (dx === this.lastMoveDelta.x && dy === this.lastMoveDelta.y)) return;
      this.lastMoveDelta = { x: dx, y: dy };
      const candidate = this.buildMoveCandidate(before, dx, dy, this.movingIds);
      if (!candidate) {
        this.cancelDrag();
        this.notice.textContent = 'Desplazamiento cancelado: se excede el presupuesto de trazado automático.';
        return;
      }
      if (!this.canRenderDiagram(candidate)) {
        this.cancelDrag();
        return;
      }
      this.diagram = candidate;
      this.render();
    }
  };

  private handlePointerCancel = (ev: PointerEvent): void => {
    if (ev.pointerId === this.dragPointerId) this.cancelDrag();
  };

  private cancelDrag(): void {
    if (this.moveSnapshotBefore) this.diagram = this.moveSnapshotBefore;
    this.moveSnapshotBefore = null;
    this.movingIds.clear();
    this.marqueeBox = null;
    this.dragPointerId = null;
    this.dragMode = 'none';
    this.render();
  }

  private handlePointerUp = (ev: PointerEvent): void => {
    if (ev.pointerId !== this.dragPointerId) return;
    this.dragPointerId = null;
    if (this.dragMode === 'move') {
      const before = this.moveSnapshotBefore;
      const moved = this.lastMoveDelta.x || this.lastMoveDelta.y;
      this.moveSnapshotBefore = null;
      this.movingIds.clear();
      this.dragMode = 'none';
      if (before && moved) {
        if (transformIsSafe(before, this.diagram)) {
          this.notice.textContent = '';
          this.commitDiagram(this.diagram, before);
        } else {
          this.diagram = before;
          this.notice.textContent = 'Desplazamiento cancelado: el componente tocaría otro nodo, un cable u otra pieza. Prueba otra posición.';
          this.render();
        }
      }
      return;
    }

    if (this.dragMode === 'marquee' && this.marqueeBox) {
      const minX = Math.min(this.marqueeBox.x1, this.marqueeBox.x2);
      const maxX = Math.max(this.marqueeBox.x1, this.marqueeBox.x2);
      const minY = Math.min(this.marqueeBox.y1, this.marqueeBox.y2);
      const maxY = Math.max(this.marqueeBox.y1, this.marqueeBox.y2);

      if (maxX - minX > 6 || maxY - minY > 6) {
        for (const c of this.diagram.components) {
          if (c.x >= minX && c.x <= maxX && c.y >= minY && c.y <= maxY) {
            this.selectedIds.add(c.id);
          }
        }
        for (const w of this.diagram.wires) {
          if (w.points.some((p) => p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY)) {
            this.selectedIds.add(w.id);
          }
        }
        this.callbacks.onSelectionChange(Array.from(this.selectedIds));
      }
      this.marqueeBox = null;
      this.dragMode = 'none';
      this.render();
      return;
    }

    this.dragMode = 'none';
  };

  private handleDoubleClick = (ev: MouseEvent): void => {
    // Finish wire draft on double-click
    if (this.tool === 'wire' && this.wireDraftPoints.length >= 2) {
      const pts = simplifyOrthogonalPoints(this.wireDraftPoints);
      this.commitMutation((d) => {
        d.wires.push(createWire(pts, this.wireStartTerminal, undefined));
      });
      this.wireDraftPoints = [];
      this.wireStartTerminal = undefined;
      this.wireHoverWorld = null;
      this.renderOverlay();
      return;
    }

    // Double-click switch toggles open/closed
    const target = ev.target as Element | null;
    const cid = target?.closest('[data-component-id]')?.getAttribute('data-component-id') ??
      target?.closest('[data-terminal-id]')?.getAttribute('data-component-parent');
    if (cid) {
      const comp = this.diagram.components.find((c) => c.id === cid);
      if (comp?.type === 'switch') {
        this.commitMutation((d) => {
          const target = d.components.find((c) => c.id === cid);
          if (target) target.closed = target.closed === false;
        });
      }
    }
  };

  private handleWheel = (ev: WheelEvent): void => {
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.12 : 0.89;
    const before = this.clientToWorld(ev.clientX, ev.clientY);
    const newZoom = Math.min(3.0, Math.max(0.25, this.viewport.zoom * factor));
    this.viewport.zoom = newZoom;
    this.updateViewBox();
    const after = this.clientToWorld(ev.clientX, ev.clientY);
    this.viewport.x += before.x - after.x;
    this.viewport.y += before.y - after.y;
    this.updateViewBox();
    this.callbacks.onZoomChange(Math.round(newZoom * 100));
  };

  private keyboardTargets(): SVGElement[] {
    return Array.from(this.svgEl.querySelectorAll<SVGElement>('[data-keyboard-label]'));
  }

  private connectKeyboardTerminal(componentId: string, terminalId: string): void {
    const component = this.diagram.components.find((c) => c.id === componentId);
    const terminal = component && getWorldTerminals(component).find((t) => t.terminalId === terminalId);
    if (!terminal) return;
    const binding = { componentId, terminalId };
    if (!this.wireStartTerminal) {
      this.setTool('wire');
      this.wireStartTerminal = binding;
      this.wireDraftPoints = [terminal];
      this.wireHoverWorld = terminal;
      this.notice.textContent = 'Terminal de origen seleccionado. Usa las flechas e Intro para elegir el destino.';
    } else {
      const start = this.wireStartTerminal;
      const origin = this.wireDraftPoints[0]!;
      if (start.componentId === componentId && start.terminalId === terminalId) return;
      const committed = this.commitMutation((draft) => {
        draft.wires.push(createWire(routeOrthogonal(origin, terminal, this.horizontalFirst), start, binding));
      });
      if (committed) {
        this.setTool('select');
        this.notice.textContent = 'Terminales conectados.';
      }
    }
    this.renderOverlay();
  }

  private handleKeyDown = (ev: KeyboardEvent): void => {
    const key = ev.key.toLowerCase();
    if (this.dragPointerId !== null) {
      if (key === 'escape') {
        ev.preventDefault();
        this.cancelDrag();
      }
      return;
    }
    const ctrl = ev.ctrlKey || ev.metaKey;
    if (!ctrl && ev.shiftKey && ['arrowright', 'arrowdown', 'arrowleft', 'arrowup'].includes(key)) {
      ev.preventDefault();
      const step = { arrowright: [1, 0], arrowleft: [-1, 0], arrowdown: [0, 1], arrowup: [0, -1] }[key]!;
      this.moveSelectedBy(step[0]! * GRID_SIZE, step[1]! * GRID_SIZE);
      return;
    }
    if (!ctrl && ['arrowright', 'arrowdown', 'arrowleft', 'arrowup', 'home', 'end'].includes(key)) {
      const targets = this.keyboardTargets();
      if (!targets.length) return;
      ev.preventDefault();
      const direction = key === 'arrowright' || key === 'arrowdown' ? 1 : -1;
      const current = targets.indexOf(document.activeElement as SVGElement);
      const next = key === 'home' ? 0 : key === 'end' ? targets.length - 1
        : current < 0 ? (direction > 0 ? 0 : targets.length - 1)
        : (current + direction + targets.length) % targets.length;
      const element = targets[next]!;
      const componentId = element.dataset.componentId ?? element.dataset.componentParent;
      const component = this.diagram.components.find((c) => c.id === componentId);
      if (component) this.centerOnPoint(component);
      element.focus();
      return;
    }
    const focusTarget = ev.target as SVGElement;
    const focusedSwitch = this.diagram.components.some(c => c.id === focusTarget.dataset.componentId && c.type === 'switch');
    // Enter selects, and Space activates controls. Preserve the existing
    // Space shortcut (toggle the selected switch) when the switch is focused.
    if (!ctrl && (key === 'enter' || (key === ' ' && focusTarget !== this.svgEl && !focusedSwitch))) {
      const element = focusTarget;
      if (element === this.svgEl) {
        ev.preventDefault();
        const first = this.svgEl.querySelector<SVGElement>('[data-component-id][data-keyboard-label]') ?? this.keyboardTargets()[0];
        first?.focus();
        const firstId = first?.dataset.componentId ?? first?.dataset.wireId ?? first?.dataset.junctionId;
        if (firstId) this.setSelectedIds([firstId]);
        return;
      }
      const { componentId, componentParent, terminalId, wireId, junctionId } = element.dataset;
      if (componentParent && terminalId) {
        ev.preventDefault();
        this.connectKeyboardTerminal(componentParent, terminalId);
        return;
      }
      const id = componentId ?? wireId ?? junctionId;
      if (id) {
        ev.preventDefault();
        const selection = ev.shiftKey ? new Set(this.selectedIds) : new Set<string>();
        if (selection.has(id)) selection.delete(id); else selection.add(id);
        this.setSelectedIds([...selection]);
        return;
      }
    }

    if (ctrl && key === 'z') {
      ev.preventDefault();
      if (ev.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (ctrl && key === 'y') {
      ev.preventDefault();
      this.redo();
      return;
    }
    if (ctrl && key === 'a') {
      ev.preventDefault();
      this.selectAll();
      return;
    }
    if (ctrl && key === 'd') {
      ev.preventDefault();
      this.duplicateSelected();
      return;
    }

    if (key === 'delete' || key === 'backspace') {
      ev.preventDefault();
      this.deleteSelected();
      return;
    }
    if (key === 'r' && !ctrl && !ev.altKey) {
      ev.preventDefault();
      this.rotateSelected(ev.shiftKey ? -1 : 1);
      return;
    }
    if (key === 'p' && !ctrl) {
      ev.preventDefault();
      this.flipPolaritySelected();
      return;
    }
    if (key === ' ') {
      ev.preventDefault();
      if (focusedSwitch && focusTarget.dataset.componentId) this.setSelectedIds([focusTarget.dataset.componentId]);
      this.toggleSwitchSelected();
      return;
    }
    if (key === 'w' && !ctrl) {
      ev.preventDefault();
      this.setTool('wire');
      return;
    }
    if (key === 'j' && !ctrl) {
      ev.preventDefault();
      this.setTool('junction');
      return;
    }
    if (key === 'v' && !ctrl) {
      ev.preventDefault();
      this.setTool('select');
      return;
    }
    if (key === 'h' && this.tool === 'wire') {
      ev.preventDefault();
      this.horizontalFirst = !this.horizontalFirst;
      this.renderOverlay();
      return;
    }
    if (key === 'escape') {
      if (this.tool === 'select' && !this.wireDraftPoints.length && this.selectedIds.size) {
        this.setSelectedIds([]);
        return;
      }
      this.wireDraftPoints = [];
      this.wireStartTerminal = undefined;
      this.wireHoverWorld = null;
      this.setTool('select');
    }
  };

  private geometryFor(diagram: CircuitDiagram): EditorGeometry {
    // All geometry edits work on a fresh diagram. Keep the last inspection for commit and render.
    if (!this.bridgeGeometry || this.bridgeDiagram !== diagram) {
      this.bridgeDiagram = diagram;
      this.bridgeGeometry = inspectEditorGeometry(diagram);
    }
    return this.bridgeGeometry;
  }

  private canRenderDiagram(diagram: CircuitDiagram): boolean {
    const error = editorGeometryError(this.geometryFor(diagram));
    if (error) this.notice.textContent = error;
    return !error;
  }

  private getWirePaths(): Map<string, string> {
    const signature = JSON.stringify([this.diagram.wires, this.diagram.junctions]);
    if (signature !== this.wireAppearanceKey) {
      const geometry = this.geometryFor(this.diagram);
      if (geometry.kind !== 'ready') throw new Error('El editor recibió un circuito fuera de su presupuesto.');
      this.wireAppearanceKey = signature;
      this.wirePaths = new Map(this.diagram.wires.map((wire, index) =>
        [wire.id, buildWireSvgPath(wire, geometry.bridges.get(index))]));
    }
    return this.wirePaths;
  }

  render(): void {
    const active = document.activeElement as SVGElement | null;
    const focused = active && this.svgEl.contains(active) ? active.dataset?.keyboardLabel : undefined;
    const paths = this.getWirePaths();

    // 1. Render wires (with bridge hops on unconnected crossings)
    const wiresHtml: string[] = [];
    for (const wire of this.diagram.wires) {
      const pathD = paths.get(wire.id) ?? '';
      const isSelected = this.selectedIds.has(wire.id);
      wiresHtml.push(`
        <g data-wire-id="${wire.id}" tabindex="-1" role="button" aria-label="Cable" aria-pressed="${isSelected}" data-keyboard-label="wire:${wire.id}" class="wire-group ${isSelected ? 'is-selected' : ''}">
          <path d="${pathD}" class="wire-hit"/>
          <path d="${pathD}" class="wire-stroke"/>
        </g>
      `);
    }
    this.wiresLayer.innerHTML = wiresHtml.join('');

    // 2. Render components
    const branchMap = new Map(this.solution?.branchResults.map((b) => [b.componentId, b]) ?? []);
    const compsHtml: string[] = [];

    for (const comp of this.diagram.components) {
      const isSelected = this.selectedIds.has(comp.id);
      const isHighlight = this.highlightedComponentId === comp.id;
      const br = branchMap.get(comp.id);

      const inner = renderComponentSymbolSvg(comp, this.diagram.standard, {
        liveVoltage: this.acMeters.get(comp.id)?.voltage ?? br?.voltage,
        liveCurrent: this.acMeters.get(comp.id)?.current ?? br?.current,
        rms: this.acMeters.has(comp.id),
        livePower: br?.power,
      });

      const terminals = getWorldTerminals(comp);
      const order = getLogicalPolarityOrder(comp);
      const termDots = terminals
        .map((t) => {
          // Local offset relative to component center
          const lx = t.x - comp.x;
          const ly = t.y - comp.y;
          const terminalKey = `${comp.id}:${t.terminalId}`;
          const nodeId = this.solution?.netlist.terminalToNode.get(terminalKey);
          const acNode = this.acTerminalNodes?.get(terminalKey);
          const acLabel = acNode === undefined ? '' : (comp.type === 'ground' ? 'N0' :
            (t.terminalId === order.posTerminalId ? 'A' : 'B') + ' · N' + acNode);
          const marker = isSelected && acLabel ? '<text class="ac-terminal-label" x="' + lx + '" y="' + (ly + 15) + '">' + acLabel + '</text>' : '';
          const nodeV = nodeId !== undefined ? this.solution?.nodeVoltages.get(nodeId) : undefined;
          const vBadge =
            this.showLiveOverlay && nodeV !== undefined && comp.type !== 'ground' && nodeId !== 0
              ? `<title>Nodo N${nodeId}: ${formatQuantity(nodeV, 'voltage').full}</title>`
              : '';
          return `<circle cx="${lx}" cy="${ly}" r="4.2" class="terminal-pin" tabindex="-1" role="button" aria-label="${escapeAttribute(comp.designator + ', terminal ' + t.label + (acLabel ? ', ' + acLabel : ''))}" data-keyboard-label="terminal:${comp.id}:${t.terminalId}" data-terminal-id="${t.terminalId}" data-component-parent="${comp.id}">${vBadge}</circle>${marker}`;
        })
        .join('');

      let liveBadge = '';
      if (this.showLiveOverlay && br && comp.type === 'resistor') {
        const vTxt = formatQuantity(br.voltage, 'voltage', { precision: 3 }).full;
        const iTxt = formatQuantity(br.current, 'current', { precision: 3 }).full;
        // Two short lines stay within the symbol's own span instead of covering neighbours.
        const vertical = comp.rotation === 90 || comp.rotation === 270;
        const x = vertical ? 16 : 0;
        const y = vertical ? 8 : 36;
        const anchor = vertical ? ' style="text-anchor:start"' : '';
        liveBadge = `<text x="${x}" y="${y}" class="live-badge"${anchor}><tspan x="${x}">${vTxt}</tspan><tspan x="${x}" dy="11">${iTxt}</tspan></text>`;
      }

      compsHtml.push(`
        <g transform="translate(${comp.x},${comp.y})" data-component-id="${comp.id}" tabindex="-1" role="button" aria-label="${escapeAttribute(comp.designator)}" aria-pressed="${isSelected}" data-keyboard-label="component:${comp.id}" class="comp-group comp-${comp.type} ${isSelected ? 'is-selected' : ''} ${isHighlight ? 'is-highlighted' : ''}">
          <rect x="-42" y="-26" width="84" height="52" rx="6" class="comp-hitbox" transform="rotate(${comp.rotation})"/>
          <g transform="rotate(${comp.rotation})">
            ${inner}
          </g>
          ${liveBadge}
        </g>
        <g transform="translate(${comp.x},${comp.y})" class="terminal-layer">
          ${termDots}
        </g>
      `);
    }
    this.componentsLayer.innerHTML = compsHtml.join('');

    // 3. Render explicit junctions
    const juncHtml: string[] = [];
    for (const j of this.diagram.junctions) {
      const isSel = this.selectedIds.has(j.id);
      juncHtml.push(
        `<circle cx="${j.x}" cy="${j.y}" r="5" data-junction-id="${j.id}" tabindex="-1" role="button" aria-label="Unión" aria-pressed="${isSel}" data-keyboard-label="junction:${j.id}" class="junction-dot ${isSel ? 'is-selected' : ''}"/>`,
      );
    }
    this.junctionsLayer.innerHTML = juncHtml.join('');
    if (focused) (this.keyboardTargets().find((element) => element.dataset.keyboardLabel === focused) ?? this.svgEl).focus();
    this.renderOverlay();
  }

  private renderOverlay(): void {
    const parts: string[] = [];
    this.updateHint();

    if (this.tool.startsWith('place_') && this.placementHover) {
      const ghost = createComponent(this.tool.slice(6) as ComponentType, this.placementHover.x, this.placementHover.y,
        this.diagram.components, { rotation: this.placementRotation });
      parts.push(`<g class="placement-ghost" transform="translate(${ghost.x},${ghost.y}) rotate(${ghost.rotation})">${renderComponentSymbolSvg(ghost, this.diagram.standard)}</g>`);
    }

    if (this.tool === 'wire' && this.wireDraftPoints.length > 0 && this.wireHoverWorld) {
      const last = this.wireDraftPoints[this.wireDraftPoints.length - 1]!;
      const previewSeg = routeOrthogonal(last, this.wireHoverWorld, this.horizontalFirst);
      const pts = [...this.wireDraftPoints, ...previewSeg.slice(1)];
      const d = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
      parts.push(`<path d="${d}" class="wire-preview"/>`);
      parts.push(`<circle cx="${this.wireHoverWorld.x}" cy="${this.wireHoverWorld.y}" r="5" class="snap-indicator"/>`);
    }

    if (this.marqueeBox) {
      const x = Math.min(this.marqueeBox.x1, this.marqueeBox.x2);
      const y = Math.min(this.marqueeBox.y1, this.marqueeBox.y2);
      const w = Math.abs(this.marqueeBox.x2 - this.marqueeBox.x1);
      const h = Math.abs(this.marqueeBox.y2 - this.marqueeBox.y1);
      parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" class="marquee-box"/>`);
    }

    this.overlayLayer.innerHTML = parts.join('');
  }

  /** One-line contextual instructions for the current tool and state. */
  private updateHint(): void {
    let text: string;
    if (this.tool === 'wire') {
      text = this.wireDraftPoints.length
        ? 'Clic en otro terminal o cable para terminar · clic en vacío añade una esquina · H cambia el codo · doble clic deja el cable libre · Esc cancela'
        : 'Clic en un terminal (círculo) o sobre un cable para empezar · con teclado: flechas e Intro sobre los terminales';
    } else if (this.tool === 'junction') {
      text = 'Clic sobre un cable para unirlo con los que se cruzan allí · clic en una unión existente la quita';
    } else if (this.tool === 'pan') {
      text = 'Arrastra para desplazar el lienzo · rueda para zoom · V vuelve a Seleccionar';
    } else if (this.tool.startsWith('place_')) {
      text = `Clic en la cuadrícula para colocar (${this.placementRotation}°) · R / Mayús+R giran antes de colocar · Mayús+clic coloca varios · Esc termina`;
    } else if (this.selectedIds.size) {
      text = 'Arrastra o Mayús+flechas para mover · R / Mayús+R rota · P polaridad · Ctrl+D duplica · Supr elimina · Esc deselecciona';
    } else if (!this.diagram.components.length) {
      text = 'Elige un componente en la paleta y haz clic en la cuadrícula. Después une sus terminales con Cable (W).';
    } else {
      text = 'Clic para seleccionar · arrastra en vacío para seleccionar un área · Alt+clic en un terminal inicia un cable · rueda para zoom';
    }
    if (this.hint.textContent !== text) this.hint.textContent = text;
  }

  /**
   * Produces a clean standalone SVG string for export (no hitboxes, light academic background).
   */
  exportStandaloneSvg(theme: 'light' | 'dark' = 'light'): string {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const c of this.diagram.components) {
      minX = Math.min(minX, c.x - 65);
      maxX = Math.max(maxX, c.x + 65);
      minY = Math.min(minY, c.y - 55);
      maxY = Math.max(maxY, c.y + 55);
    }
    for (const w of this.diagram.wires) {
      for (const p of w.points) {
        minX = Math.min(minX, p.x - 25);
        maxX = Math.max(maxX, p.x + 25);
        minY = Math.min(minY, p.y - 25);
        maxY = Math.max(maxY, p.y + 25);
      }
    }
    if (!Number.isFinite(minX)) {
      minX = 0;
      minY = 0;
      maxX = 400;
      maxY = 240;
    }
    const width = Math.max(240, maxX - minX);
    const height = Math.max(160, maxY - minY);
    const bg = theme === 'light' ? '#ffffff' : '#111820';
    const fg = theme === 'light' ? '#0f172a' : '#e2e8f0';
    const accent = theme === 'light' ? '#0f766e' : '#34d399';
    const cyan = theme === 'light' ? '#0369a1' : '#38bdf8';

    const paths = this.getWirePaths();
    const wires = this.diagram.wires
      .map((w) => `<path d="${paths.get(w.id) ?? ''}" fill="none" stroke="${fg}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`)
      .join('\n');

    const comps = this.diagram.components
      .map(
        (c) =>
          `<g transform="translate(${c.x},${c.y}) rotate(${c.rotation})">${renderComponentSymbolSvg(c, this.diagram.standard)}</g>`,
      )
      .join('\n');

    const juncs = this.diagram.junctions
      .map((j) => `<circle cx="${j.x}" cy="${j.y}" r="4.5" fill="${accent}"/>`)
      .join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${width} ${height}" width="${width}" height="${height}">
  <style>
    text { font-family: 'Segoe UI', system-ui, sans-serif; }
    .sym-lead { stroke: ${fg}; stroke-width: 2; stroke-linecap: round; }
    .sym-body, .sym-source-circle, .sym-meter-circle { fill: ${bg}; stroke: ${fg}; stroke-width: 2; }
    .sym-zigzag { fill: none; stroke: ${fg}; stroke-width: 2; stroke-linejoin: round; }
    .sym-plate { stroke: ${fg}; stroke-width: 2.2; }
    .sym-plate-long { stroke: ${cyan}; stroke-width: 2.6; }
    .sym-polarity { font-size: 11px; font-weight: 700; fill: ${cyan}; text-anchor: middle; }
    .sym-arrow { stroke: ${cyan}; stroke-width: 2; }
    .sym-arrow-head { fill: ${cyan}; }
    .sym-pivot { fill: ${bg}; stroke: ${fg}; stroke-width: 1.8; }
    .sym-switch-blade { stroke: ${accent}; stroke-width: 2.4; stroke-linecap: round; }
    .sym-gnd-bar { stroke: ${fg}; stroke-width: 2.2; stroke-linecap: round; }
    .sym-meter-letter { font-size: 13px; font-weight: 700; fill: ${cyan}; text-anchor: middle; }
    .sym-designator { font-size: 12px; font-weight: 700; fill: ${fg}; text-anchor: middle; }
    .sym-value { font-size: 11px; font-family: 'Consolas', monospace; fill: ${accent}; text-anchor: middle; }
  </style>
  <rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="${bg}"/>
  ${wires}
  ${comps}
  ${juncs}
</svg>`;
  }
}

function escapeAttribute(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!);
}

export { GRID_SIZE };
