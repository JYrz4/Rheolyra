import { editorGeometryError, inspectEditorGeometry } from '../core/model/geometryBudget.ts';
import { abs } from '../core/math/acLinear.ts';
import { analyzeAcCircuit, type AcCircuitReport } from '../core/math/acCircuit.ts';
import { AC_EXAMPLES, createAcExample, isAc, isAcOnly, isSinusoidalSource } from '../core/model/ac.ts';
import { mountAcFrequencyPanel, type AcFrequencyState } from './panels/AcFrequencyPanel.ts';
import { getComponentTerminalSpecs, getLogicalPolarityOrder, hasPolarity } from '../core/model/terminals.ts';
import { acCsv, acPanelHtml } from './panels/AcPanel.ts';
import { version as appVersion } from '../../package.json';
import { PRODUCT_NAME } from '../branding.ts';
import { generateResolution, type ResolutionMethodId, type ResolutionReport } from '../core/math/stepGenerator.ts';
import { cloneDiagram, createEmptyDiagram, generateUuid } from '../core/model/factory.ts';
import type { CircuitComponent, CircuitDiagram } from '../core/model/types.ts';
import { formatQuantity, parseNumericToken, parseValueWithUnit } from '../core/units.ts';
import { exportPresentation, formatPresentedQuantity, loadPresentation, savePresentation } from '../core/presentation.ts';
import { CircuitCanvasController, type EditorTool } from '../editor/canvas.ts';
import { buildAcademicReportHtml, buildResultsCsv, downloadPngFromSvg, downloadSvgString, triggerDownload } from '../export/index.ts';
import { assertBackupJsonDepth, MAX_BACKUP_JSON_BYTES, MAX_NAME_LEN, migrateDiagramPayload, validateDraftRecordSync } from '../persistence/validator.ts';
import { OhmniaRepository, RevisionConflictError } from '../persistence/repository.ts';
import type {
  ConflictInfo,
  DraftRecord,
  RestoreCollisionStrategy,
  RestoreSummary,
  SaveStatus,
  SnapshotRecord,
  StoredProjectRecord,
  TrashRecord,
} from '../persistence/types.ts';
import { renderExerciseExamPanel } from './panels/ExerciseExamPanel.ts';
import { renderLibraryPanel, type LibraryState } from './panels/LibraryPanel.ts';
import { openBackupModal, openReportModal } from './panels/Modals.ts';
import { DIAGNOSTIC_REMEDIES, openHelpGuide } from './panels/HelpGuide.ts';
import { renderStepsPanel } from './panels/StepsPanel.ts';
import { renderTablePanel } from './panels/TablePanel.ts';
import { renderToolsPanel } from './panels/ToolsPanel.ts';

export type WorkMode = 'lab' | 'exercise' | 'guided' | 'exam' | 'library' | 'tools';
export type RightTab = 'steps' | 'table' | 'mode_panel' | 'diagnostics' | 'frequency';

type SaveOptions = { forceOverwrite?: boolean; snapshotLabel?: string };

const EMERGENCY_SESSION_KEY = 'rheolyra_1_4_development_emergency';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class OhmniaLabApp {
  private readonly root: HTMLElement;
  private readonly repo: OhmniaRepository;
  private canvas: CircuitCanvasController | null = null;

  private diagram: CircuitDiagram;
  private report!: ResolutionReport;
  private acReport: AcCircuitReport | null = null;
  private analysisFrame: number | null = null;
  private stopFrequencyPanel: (() => void) | null = null;
  private readonly frequencyStates = new Map<string, AcFrequencyState>();
  private mode: WorkMode = 'lab';
  private rightTab: RightTab = 'steps';
  private theme: 'dark' | 'light' = 'dark';

  private method: ResolutionMethodId = 'auto';
  private guidedVisibleSteps = 1;
  private theveninNodes: [number, number] = [1, 0];
  private presentation = loadPresentation();
  private examRevealSolution = false;
  private examInputs: Record<string, { value: string; unit: string }> = {};

  private selectedIds: string[] = [];
  private activeTool: EditorTool = 'select';
  private zoomPercent = 100;

  private saveStatus: SaveStatus = 'clean';
  private loadedRevision = 0;
  private loadedRevisionId: string | undefined;
  private editorSession = Symbol();
  private generationCounter = 0;
  private protectedGeneration = 0;
  private pendingSave: Promise<void> | null = null;
  private emergencyDraft: DraftRecord | undefined;
  private editGeneration = 0;
  private confirmedGeneration = 0;
  private storageError: string | null = null;
  private conflictInfo: ConflictInfo | null = null;
  private pendingDraft: DraftRecord | null = null;
  private adoptedDraft: DraftRecord | undefined;
  private autosaveTimer: number | null = null;
  private pendingDraftFlush: Promise<void> = Promise.resolve();

  private projects: StoredProjectRecord[] = [];
  private trash: TrashRecord[] = [];
  private snapshots: SnapshotRecord[] = [];
  private drafts: DraftRecord[] = [];
  private libState: LibraryState = { tab: 'saved', searchQuery: '', difficultyFilter: 'all' };

  constructor(root: HTMLElement, repo = new OhmniaRepository()) {
    this.root = root;
    this.repo = repo;
    this.diagram = createEmptyDiagram('Nuevo circuito');
  }

  async start(): Promise<void> {
    try {
      await this.repo.init();
      await this.restoreEmergencySessionDraftIfNewer();
      await this.refreshLibraryData();

      const drafts = await this.repo.listDrafts();
      if (drafts.length > 0) {
        this.pendingDraft = drafts[0]!;
      }
    } catch (err) {
      this.saveStatus = 'error';
      this.storageError = (err as Error).message || 'No se pudo inicializar el almacenamiento local.';
    }

    this.repo.onSyncEvent(async (msg) => {
      try {
        if (msg.type === 'BACKUP_IMPORTED' || ('projectId' in msg && msg.projectId === this.diagram.id)) {
          await this.checkRemoteFreshness();
        }
        await this.refreshLibraryData();
        if (this.mode === 'library') this.renderMainArea();
      } catch {
        // A notification is advisory; the next read or write checks IndexedDB again.
      }
    });

    this.recompute();
    this.renderShell();
    this.bindGlobalShortcuts();
    this.bindLifecycleListeners();
  }

  private async restoreEmergencySessionDraftIfNewer(): Promise<void> {
    for (const key of Object.keys(sessionStorage).filter((key) => key.startsWith(EMERGENCY_SESSION_KEY))) {
      try {
        const raw = sessionStorage.getItem(key);
        if (!raw) continue;
        const draft = validateDraftRecordSync(JSON.parse(raw), 0);
        await this.repo.persistDraft(draft);
        sessionStorage.removeItem(key);
      } catch {
        // Keep the original value if IndexedDB or validation failed.
      }
    }
  }

  private writeEmergencySessionDraft(draft = this.emergencyDraft): void {
    if (!draft) return;
    try {
      sessionStorage.setItem(`${EMERGENCY_SESSION_KEY}:${draft.projectId}`, JSON.stringify(draft));
    } catch {
      // The write in IndexedDB remains the primary protection.
    }
  }

  private clearEmergencySessionDraft(draft: DraftRecord): void {
    try {
      const key = `${EMERGENCY_SESSION_KEY}:${draft.projectId}`;
      const raw = sessionStorage.getItem(key);
      if (raw && JSON.parse(raw).versionId === draft.versionId) sessionStorage.removeItem(key);
    } catch {
      // A damaged recovery entry is left untouched for diagnosis.
    }
    if (this.emergencyDraft?.versionId === draft.versionId) this.emergencyDraft = undefined;
  }

  private async checkRemoteFreshness(): Promise<void> {
    if (!this.loadedRevision && !this.loadedRevisionId) return;
    const session = this.editorSession;
    const revisionId = this.loadedRevisionId;
    try {
      const remote = await this.repo.getProject(this.diagram.id);
      if (session !== this.editorSession || revisionId !== this.loadedRevisionId || this.pendingSave !== null) return;
      if (remote?.revisionId === revisionId && remote) return;
      if (remote && !this.hasUncommittedEdits()) {
        if (this.loadDiagramIntoEditor(remote.diagram, remote.revision, 'saved', remote.revisionId)) return;
      }
      this.saveStatus = 'conflict';
      this.conflictInfo = {
        projectId: this.diagram.id, localRevision: this.loadedRevision,
        remoteRevision: remote?.revision ?? 0, remoteRecord: remote ?? null,
        message: remote ? `Cambió la revisión base de «${remote.name}».` : 'El proyecto ya no está en la biblioteca activa.',
      };
      this.renderBanner();
      this.updateSavePill();
    } catch {
      // The transaction checks the original base even if this read fails.
    }
  }

  private hasUncommittedEdits(): boolean {
    return this.editGeneration > this.confirmedGeneration;
  }

  private async refreshLibraryData(): Promise<void> {
    this.projects = await this.repo.listProjects();
    this.trash = await this.repo.listTrash();
    this.snapshots = await this.repo.listSnapshots();
    this.drafts = await this.repo.listDrafts();
  }

  private recompute(reuseSolution = false): void {
    const exportStatus = this.root.querySelector('#export-status');
    if (exportStatus) exportStatus.textContent = '';
    if (this.analysisFrame !== null) {
      window.cancelAnimationFrame(this.analysisFrame);
      this.analysisFrame = null;
      reuseSolution = false;
    }
    if (isAc(this.diagram)) {
      this.acReport = analyzeAcCircuit(this.diagram);
      this.updateCanvasSolution();
      return;
    }
    const previousWasAc = this.acReport !== null;
    this.acReport = null;
    this.report = generateResolution(this.diagram, {
      solution: reuseSolution && !previousWasAc ? this.report.mna : undefined,
      method: this.method,
      theveninNodes: this.theveninNodes,
      presentation: this.presentation,
    });
    const nodes = this.report.mna.netlist.nodes;
    if (nodes.length >= 2 && (!nodes.some((n) => n.id === this.theveninNodes[0]) || !nodes.some((n) => n.id === this.theveninNodes[1]))) {
      const nonZero = nodes.filter((n) => n.id !== 0);
      this.theveninNodes = [nonZero[nonZero.length - 1]?.id ?? nodes[0]!.id, 0];
    }
    this.updateCanvasSolution();
  }

  private updateCanvasSolution(): void {
    if (!this.acReport) {
      this.canvas?.setSolution(this.report.mna);
      return;
    }
    const analysis = this.acReport;
    const readings = analysis.kind === 'ready' ? analysis.result.branches.map(row => [row.id, {
      voltage: analysis.result.diagnostics.unresolvedBranchVoltages.has(row.id) ? undefined : abs(row.voltage),
      current: analysis.result.diagnostics.unresolvedBranchCurrents.has(row.id) ? undefined : abs(row.current),
    }] as const) : [];
    this.canvas?.setAcMeters(new Map(readings), analysis.netlist.terminalToNode);
  }

  private unmountFrequencyPanel(): void {
    this.stopFrequencyPanel?.();
    this.stopFrequencyPanel = null;
  }

  private updateDomainControls(): void {
    const ac = isAc(this.diagram);
    const domain = this.root.querySelector<HTMLSelectElement>('#analysis-domain');
    if (domain) domain.value = ac ? 'ac' : 'dc';
    const analysis = this.root.querySelector<HTMLButtonElement>('[data-rtab="frequency"]');
    if (analysis) analysis.hidden = !ac;
    if (!ac && this.rightTab === 'frequency') {
      this.rightTab = 'steps';
      this.root.querySelector('[data-rtab="steps"]')?.classList.add('is-active');
      analysis?.classList.remove('is-active');
    }
    this.root.querySelectorAll<HTMLButtonElement>('[data-rtab]').forEach(button => {
      const active = button.dataset.rtab === this.rightTab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    const frequency = this.root.querySelector<HTMLInputElement>('#ac-frequency');
    if (frequency) frequency.value = String(this.diagram.acFrequencyHz ?? 50).replace('.', ',');
    const scope = this.root.querySelector<HTMLElement>('#ac-settings');
    if (scope) scope.hidden = !ac;
    this.root.querySelectorAll<HTMLButtonElement>('[data-analysis]').forEach(button => {
      button.hidden = button.dataset.analysis !== (ac ? 'ac' : 'dc');
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-mode="exam"],[data-mode="exercise"]').forEach(button => {
      button.disabled = ac;
      button.title = ac ? 'Disponible para circuitos DC' : '';
    });
    const diagnostic = this.root.querySelector('[data-rtab="diagnostics"]');
    const count = this.acReport ? this.acReport.netlist.diagnostics.length + Number(this.acReport.kind === 'unavailable') : this.report.mna.diagnostics.length;
    if (diagnostic) diagnostic.textContent = 'Diagnósticos (' + count + ')';
  }

  private bindGlobalShortcuts(): void {
    window.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        void this.saveNow();
        return;
      }
      const target = ev.target as HTMLElement | null;
      const typing = target?.closest('input, textarea, select, [contenteditable="true"]');
      if (ev.key === '?' && !typing && !document.querySelector('.modal-backdrop')) {
        ev.preventDefault();
        openHelpGuide(this.root);
      }
    });
  }

  private bindLifecycleListeners(): void {
    window.addEventListener('focus', () => {
      void this.checkRemoteFreshness();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void this.checkRemoteFreshness();
      } else if (this.hasUncommittedEdits()) {
        // Flush emergency draft synchronously if tab goes hidden
        this.writeEmergencySessionDraft();
      }
    });
    window.addEventListener('beforeunload', (ev) => {
      if (this.hasUncommittedEdits() || this.saveStatus === 'saving' || this.saveStatus === 'conflict') {
        this.writeEmergencySessionDraft();
        ev.preventDefault();
        ev.returnValue = '';
      }
    });
  }

  private cancelAutosaveTimer(): void {
    if (this.autosaveTimer !== null) {
      window.clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
  }

  /**
   * Immediately protects every edit as a generation-tagged draft in IndexedDB (no 300ms delay)
   * and writes a synchronous emergency fallback to sessionStorage.
   */
  private schedulePersistence(): void {
    const session = this.editorSession;
    const generation = ++this.generationCounter;
    this.editGeneration = generation;
    this.storageError = null;
    if (this.saveStatus !== 'conflict' && this.pendingSave === null) this.saveStatus = 'draft_pending';
    this.updateSavePill();
    this.cancelAutosaveTimer();

    const persist = async () => {
      try {
        const draft = this.repo.prepareDraft(this.diagram, this.loadedRevision, generation, 'edit', this.loadedRevisionId);
        this.emergencyDraft = draft;
        this.writeEmergencySessionDraft(draft);
        const stored = await this.repo.persistDraft(draft);
        if (stored.contentChecksum !== draft.contentChecksum) return;
        this.clearEmergencySessionDraft(draft);
        if (session !== this.editorSession || generation !== this.editGeneration) return;
        this.protectedGeneration = generation;
        if (this.saveStatus !== 'conflict' && this.pendingSave === null && this.hasUncommittedEdits()) {
          this.saveStatus = 'draft_protected';
          this.updateSavePill();
        }
      } catch (err) {
        if (session !== this.editorSession || generation !== this.editGeneration) return;
        this.saveStatus = 'error';
        this.storageError = (err as Error).message;
        this.renderBanner();
        this.updateSavePill();
      }
    };
    this.pendingDraftFlush = persist();
    if (this.loadedRevision > 0) this.scheduleAutosave(session, generation);
  }

  private scheduleAutosave(session: symbol, generation: number): void {
    this.cancelAutosaveTimer();
    this.autosaveTimer = window.setTimeout(() => {
      if (this.editorSession === session && this.editGeneration === generation && this.saveStatus !== 'conflict') {
        void this.saveNow();
      }
    }, 1500);
  }

  saveNow(options: SaveOptions = {}): Promise<void> {
    const session = this.editorSession;
    const pending = this.pendingSave;
    const conflict = this.conflictInfo;
    const run = async () => {
      if (this.editorSession !== session) return;
      if (options.forceOverwrite && (!conflict || this.conflictInfo !== conflict)) return;
      if (pending && !options.snapshotLabel && !options.forceOverwrite &&
          (this.conflictInfo || !this.hasUncommittedEdits())) return;
      await this.commitSave(options);
    };

    // Calculate the revision precondition at execution time, after earlier saves finish.
    const queued = (pending ?? Promise.resolve()).then(run).finally(() => {
      if (this.pendingSave !== queued) return;
      this.pendingSave = null;
      if (this.saveStatus === 'draft_pending' && this.protectedGeneration === this.editGeneration) {
        this.saveStatus = 'draft_protected';
        this.updateSavePill();
      }
    });
    this.pendingSave = queued;
    return queued;
  }

  private async commitSave(options: SaveOptions): Promise<void> {
    const session = this.editorSession;
    const generation = this.editGeneration;
    const snapshot = cloneDiagram(this.diagram);
    const adoptedDraft = this.adoptedDraft;
    const base = options.forceOverwrite ? this.conflictInfo?.remoteRecord : undefined;
    const expectedRevision = options.forceOverwrite ? base?.revision : this.loadedRevision || undefined;
    const expectedRevisionId = options.forceOverwrite ? base?.revisionId : this.loadedRevisionId;
    if (!snapshot.components.length && !this.loadedRevision && !options.snapshotLabel && !generation) return;

    this.cancelAutosaveTimer();
    this.storageError = null;
    this.saveStatus = 'saving';
    this.updateSavePill();

    try {
      const record = await this.repo.saveProject(snapshot, {
        expectedRevision, expectedRevisionId, createSnapshotLabel: options.snapshotLabel,
        committedGeneration: generation, adoptedDraft,
      });
      if (session === this.editorSession) {
        this.loadedRevision = record.revision;
        this.loadedRevisionId = record.revisionId;
        this.diagram.revision = record.revision;
        this.diagram.updatedAt = record.updatedAt;
        this.diagram.createdAt = record.createdAt;
        this.conflictInfo = null;
        this.adoptedDraft = undefined;
        this.confirmedGeneration = generation;
        if (this.editGeneration === generation) {
          this.diagram.name = record.name;
          const input = this.root.querySelector<HTMLInputElement>('#project-name-in');
          if (input) input.value = record.name;
          this.saveStatus = 'saved';
          if (this.emergencyDraft?.generation === generation) this.clearEmergencySessionDraft(this.emergencyDraft);
        } else {
          this.saveStatus = this.protectedGeneration === this.editGeneration ? 'draft_protected' : 'draft_pending';
          this.scheduleAutosave(session, this.editGeneration);
        }
      }
      await this.refreshLibraryData().catch(() => undefined);
      if (session === this.editorSession && adoptedDraft) {
        this.pendingDraft = (await this.repo.listDrafts().catch(() => []))[0] ?? null;
      }
    } catch (err) {
      if (session !== this.editorSession) return;
      if (err instanceof RevisionConflictError) {
        this.saveStatus = 'conflict';
        this.conflictInfo = err.conflict;
      } else {
        this.saveStatus = 'error';
        this.storageError = (err as Error).message;
      }
    } finally {
      if (session === this.editorSession) {
        if (this.saveStatus === 'draft_pending' && this.protectedGeneration === this.editGeneration) this.saveStatus = 'draft_protected';
        this.renderBanner();
        this.updateSavePill();
      }
    }
  }

  private async switchDiagramSafely(
    diagram: CircuitDiagram, revision: number, status: SaveStatus,
    revisionId?: string, adoptedDraft?: DraftRecord, mode = this.mode,
  ): Promise<boolean> {
    const session = this.editorSession;
    while (session === this.editorSession) {
      const draft = this.pendingDraftFlush;
      const save = this.pendingSave;
      await Promise.all([draft, save]);
      if (draft === this.pendingDraftFlush && this.pendingSave === null) break;
    }
    if (session !== this.editorSession) return false;
    if (this.hasUncommittedEdits() && this.protectedGeneration !== this.editGeneration) {
      this.storageError = 'El borrador pendiente no se ha guardado. Guarda o exporta el circuito antes de cambiar.';
      this.renderBanner();
      return false;
    }
    return this.loadDiagramIntoEditor(diagram, revision, status, revisionId, adoptedDraft, mode);
  }

  private loadDiagramIntoEditor(
    diagram: CircuitDiagram, revision: number, status: SaveStatus,
    revisionId?: string, adoptedDraft?: DraftRecord, mode?: WorkMode,
  ): boolean {
    const geometryError = editorGeometryError(inspectEditorGeometry(diagram));
    if (geometryError) {
      this.storageError = geometryError + ' Puedes conservarlo y exportarlo desde Copias.';
      this.renderBanner();
      return false;
    }
    if (mode !== undefined) {
      this.mode = isAc(diagram) && (mode === 'exam' || mode === 'exercise') ? 'lab' : mode;
      this.rightTab = this.mode === 'exam' ? 'mode_panel' : 'steps';
    }
    this.cancelAutosaveTimer();
    this.editorSession = Symbol();
    this.emergencyDraft = undefined;
    this.pendingDraftFlush = Promise.resolve();
    this.pendingSave = null;
    this.diagram = cloneDiagram(diagram);
    this.loadedRevision = revision;
    this.loadedRevisionId = revisionId;
    this.adoptedDraft = adoptedDraft;
    this.editGeneration = adoptedDraft ? ++this.generationCounter : 0;
    this.protectedGeneration = this.editGeneration;
    this.confirmedGeneration = 0;
    this.saveStatus = status;
    this.storageError = null;
    this.conflictInfo = null;
    this.selectedIds = [];
    this.activeTool = 'select';
    this.examInputs = {};
    this.examRevealSolution = false;
    this.guidedVisibleSteps = 1;
    this.recompute();
    this.renderShell();
    return true;
  }

  private updateSavePill(): void {
    const pill = this.root.querySelector('#save-status-pill');
    if (!pill) return;
    const labels: Record<SaveStatus, string> = {
      clean: 'Sin cambios',
      draft_pending: 'Protegiendo borrador…',
      draft_protected: 'Borrador protegido',
      saving: 'Guardando...',
      saved: `Guardado confirmado (rev ${this.loadedRevision})`,
      conflict: 'Conflicto entre pestañas',
      error: 'Error de almacenamiento',
    };
    pill.className = `save-pill status-${this.saveStatus}`;
    pill.textContent = labels[this.saveStatus];
  }

  private renderBanner(): void {
    const host = this.root.querySelector('#alert-banner-host');
    if (!host) return;

    if (this.storageError) {
      host.innerHTML = `
        <div class="alert-banner is-conflict">
          <span><strong>Error de almacenamiento:</strong> ${esc(this.storageError)}</span>
          <button class="btn" id="err-dismiss">Ocultar</button>
        </div>
      `;
      host.querySelector('#err-dismiss')?.addEventListener('click', () => {
        this.storageError = null;
        this.renderBanner();
      });
      return;
    }

    if (this.conflictInfo) {
      const rem = this.conflictInfo.remoteRecord;
      host.innerHTML = `
        <div class="alert-banner is-conflict">
          <span><strong>Conflicto de edición:</strong> ${esc(this.conflictInfo.message)}</span>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${rem ? `<button class="btn" id="conf-reload">Cargar versión reciente (rev ${this.conflictInfo.remoteRevision})</button>` : ''}
            <button class="btn" id="conf-copy">Guardar como copia nueva</button>
            <button class="btn btn-danger" id="conf-force">Sobrescribir con mi versión</button>
          </div>
        </div>
      `;
      host.querySelector('#conf-reload')?.addEventListener('click', () => {
        if (rem) {
          void this.switchDiagramSafely(rem.diagram, rem.revision, 'saved', rem.revisionId);
        }
      });
      host.querySelector('#conf-copy')?.addEventListener('click', async () => {
        const copy = { ...cloneDiagram(this.diagram), id: generateUuid(), name: `${this.diagram.name} (Copia)` };
        if (await this.switchDiagramSafely(copy, 0, 'clean')) {
          this.schedulePersistence();
          await this.saveNow();
        }
      });
      host.querySelector('#conf-force')?.addEventListener('click', () => {
        void this.saveNow({ forceOverwrite: true });
      });
      return;
    }

    if (this.pendingDraft) {
      const d = this.pendingDraft;
      host.innerHTML = `
        <div class="alert-banner">
          <span>Se encontró un borrador protegido de <strong>"${esc(d.diagram.name)}"</strong> (${new Date(d.updatedAt).toLocaleString('es-ES')}, gen ${d.generation}).</span>
          <div style="display:flex;gap:6px">
            <button class="btn btn-primary" id="draft-recover">Recuperar borrador</button>
            <button class="btn" id="draft-discard">Descartar</button>
          </div>
        </div>
      `;
      host.querySelector('#draft-recover')?.addEventListener('click', async () => {
        if (await this.switchDiagramSafely(d.diagram, d.baseRevision, 'draft_protected', d.baseRevisionId, d, 'lab')) {
          this.pendingDraft = null;
          this.renderBanner();
        }
      });
      host.querySelector('#draft-discard')?.addEventListener('click', async () => {
        try {
          await this.repo.discardDraft(d);
          this.pendingDraft = (await this.repo.listDrafts())[0] ?? null;
        } catch (err) {
          this.storageError = (err as Error).message;
        }
        this.renderBanner();
      });
      return;
    }

    host.innerHTML = '';
  }

  private renderShell(): void {
    document.documentElement.setAttribute('data-theme', this.theme);

    const modes: Array<{ id: WorkMode; label: string }> = [
      { id: 'lab', label: 'Laboratorio libre' },
      { id: 'exercise', label: 'Resolver ejercicio' },
      { id: 'guided', label: 'Aprendizaje guiado' },
      { id: 'exam', label: 'Modo examen' },
      { id: 'library', label: 'Biblioteca' },
      { id: 'tools', label: 'Herramientas' },
    ];

    this.root.innerHTML = `
      <div class="app-shell">
        <header class="topbar">
          <div class="brand-group">
            <div class="brand-badge" title="Versión ${appVersion} · biblioteca de la familia 1.4"><span class="brand-dot"></span> ${PRODUCT_NAME.toUpperCase()}</div>
            <small class="dev-version">${appVersion}</small>
            <input class="project-name-input" id="project-name-in" value="${esc(this.diagram.name)}" aria-label="Nombre del circuito"/>
            <span class="save-pill" id="save-status-pill"></span>
          </div>

          <nav class="mode-tabs" aria-label="Modos de trabajo">
            ${modes.map((m) => `<button class="mode-btn ${this.mode === m.id ? 'is-active' : ''}" data-mode="${m.id}" aria-pressed="${this.mode === m.id}" ${isAc(this.diagram) && (m.id === 'exam' || m.id === 'exercise') ? 'disabled title="Disponible para circuitos DC"' : ''}>${esc(m.label)}</button>`).join('')}
          </nav>

          <div class="topbar-actions">
            <button class="btn btn-primary" id="btn-save" title="Ctrl+S">Guardar</button>
            <button class="btn" id="btn-std" title="Alternar norma IEC / ANSI">Norma: ${this.diagram.standard}</button>
            <button class="btn" id="btn-theme">${this.theme === 'dark' ? 'Tema claro' : 'Tema oscuro'}</button>
            <button class="btn" id="btn-export-report" title="Exportar informe con la presentación elegida">Informe / PDF${this.presentation.exportMode === 'si' ? ' (SI)' : ''}</button>
            <button class="btn" id="btn-export-csv" title="Exportar tabla con la presentación elegida">CSV${this.presentation.exportMode === 'si' ? ' (SI)' : ''}</button>
            <button class="btn" id="btn-export-svg">SVG</button>
            <button class="btn" id="btn-export-png">PNG</button>
            <select class="input-ctrl png-scale" id="png-scale" aria-label="Escala de exportación PNG">
              <option value="2">2×</option><option value="1">1×</option><option value="0.5">0,5×</option>
            </select>
            <span id="export-status" role="status" class="export-status"></span>
            <button class="btn" id="btn-backup">Copias</button>
            <button class="btn" id="btn-help" title="Guía, atajos y solución de problemas (?)">Ayuda</button>
          </div>
        </header>

        <div id="alert-banner-host"></div>
        <main class="workbench" id="main-workbench"></main>
      </div>
    `;

    this.updateSavePill();
    this.renderBanner();

    this.root.querySelector('#project-name-in')?.addEventListener('input', (ev) => {
      const input = ev.target as HTMLInputElement;
      if (input.value.length > MAX_NAME_LEN && input.value.length > this.diagram.name.length) {
        input.value = this.diagram.name;
        return;
      }
      this.diagram.name = input.value;
      this.schedulePersistence();
    });

    this.root.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.getAttribute('data-mode') as WorkMode;
        if (isAc(this.diagram) && (nextMode === 'exam' || nextMode === 'exercise')) return;
        this.mode = nextMode;
        if (nextMode === 'library') {
          void this.repo.listDrafts().then((drafts) => {
            this.drafts = drafts;
            if (this.mode === 'library') this.renderMainArea();
          }).catch(() => undefined);
        }
        if (nextMode === 'exercise' || nextMode === 'exam') {
          this.rightTab = 'mode_panel';
        } else if (nextMode === 'guided' || nextMode === 'lab') {
          this.rightTab = 'steps';
        }
        this.renderShell();
      });
    });

    this.root.querySelector('#btn-save')?.addEventListener('click', () => void this.saveNow());
    this.root.querySelector('#btn-std')?.addEventListener('click', () => {
      this.diagram.standard = this.diagram.standard === 'IEC' ? 'ANSI' : 'IEC';
      this.canvas?.setDiagram(this.diagram, false);
      this.schedulePersistence();
      this.renderShell();
    });
    this.root.querySelector('#btn-theme')?.addEventListener('click', () => {
      this.theme = this.theme === 'dark' ? 'light' : 'dark';
      this.renderShell();
    });
    this.root.querySelector('#btn-help')?.addEventListener('click', () => openHelpGuide(this.root));
    this.root.querySelector('#btn-backup')?.addEventListener('click', () => {
      openBackupModal(this.root, {
        onExportParts: (pass) => this.repo.exportBackupParts(pass),
        onReadQuarantine: () => this.repo.listQuarantine(),
        onExportBackup: async (pass) => {
          const payload = await this.repo.exportBackup({ passphrase: pass });
          const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
          triggerDownload(blob, `rheolyra-backup-${new Date().toISOString().slice(0, 10)}.json`);
        },
        onImportBackup: async (
          jsonText: string,
          pass: string,
          mode: 'merge' | 'replace',
          collisionStrategy: RestoreCollisionStrategy,
          confirmDestructive: boolean,
        ): Promise<RestoreSummary> => {
          await this.pendingDraftFlush;
          const res = await this.repo.restoreBackup(jsonText, {
            passphrase: pass,
            mode,
            collisionStrategy,
            confirmDestructive,
          });
          await this.checkRemoteFreshness();
          await this.refreshLibraryData();
          if (this.mode === 'library') this.renderMainArea();
          return res;
        },
      });
    });

    this.root.querySelector('#btn-export-svg')?.addEventListener('click', () => {
      const svg = this.canvas?.exportStandaloneSvg('light');
      if (svg) downloadSvgString(svg, `${this.diagram.name || 'circuito'}.svg`);
    });
    this.root.querySelector('#btn-export-png')?.addEventListener('click', async () => {
      const svg = this.canvas?.exportStandaloneSvg('light');
      if (!svg) return;
      const status = this.root.querySelector('#export-status');
      const scale = Number(this.root.querySelector<HTMLSelectElement>('#png-scale')?.value ?? 2);
      try {
        const used = await downloadPngFromSvg(svg, `${this.diagram.name || 'circuito'}.png`, scale);
        if (status) status.textContent = used < scale ? 'PNG reducido al límite de píxeles. SVG conserva la escala original.' : 'PNG descargado.';
      } catch (err) {
        if (status) status.textContent = (err as Error).message;
      }
    });
    this.root.querySelector('#btn-export-csv')?.addEventListener('click', () => {
      if (this.analysisFrame !== null) { this.recompute(); this.renderHud(); this.renderRightSubpanel(); }
      if (this.acReport?.kind === 'unavailable') {
        const status = this.root.querySelector('#export-status');
        if (status) status.textContent = this.acReport.message;
        return;
      }
      const csv = this.acReport ? acCsv(this.acReport) : buildResultsCsv(this.report.mna, exportPresentation(this.presentation));
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      triggerDownload(blob, `${this.diagram.name || 'resultados'}.csv`);
    });
    this.root.querySelector('#btn-export-report')?.addEventListener('click', () => {
      if (this.analysisFrame !== null) { this.recompute(); this.renderHud(); this.renderRightSubpanel(); }
      const svg = this.canvas?.exportStandaloneSvg('light') ?? '';
      if (this.acReport) {
        openReportModal(this.root, '<h2>' + esc(this.diagram.name) + '</h2>' + svg +
          acPanelHtml(this.acReport, 'steps') + (this.acReport.kind === 'ready' ? acPanelHtml(this.acReport, 'table') : ''));
        return;
      }
      const format = exportPresentation(this.presentation);
      const report = format === 'si-exact' ? generateResolution(this.diagram, { solution: this.report.mna, method: this.method, theveninNodes: this.theveninNodes, presentation: format }) : this.report;
      const html = buildAcademicReportHtml(this.diagram, report, svg, format);
      openReportModal(this.root, html);
    });

    this.renderMainArea();
  }

  private renderMainArea(): void {
    this.unmountFrequencyPanel();
    const main = this.root.querySelector('#main-workbench') as HTMLElement;
    if (!main) return;

    if (this.mode === 'library') {
      const currentFocus = document.activeElement;
      const searchSelection = currentFocus instanceof HTMLInputElement
        && currentFocus.matches('[data-action="lib-search"]') && main.contains(currentFocus)
        ? [currentFocus.selectionStart, currentFocus.selectionEnd] as const : null;
      this.canvas?.destroy();
      this.canvas = null;
      main.innerHTML = `<div class="fullpage-pane" id="library-host" role="region" tabindex="0" aria-label="Biblioteca de circuitos"></div>`;
      const host = main.querySelector('#library-host') as HTMLElement;
      renderLibraryPanel(host, this.projects, this.trash, this.snapshots, this.drafts, this.libState, {
        onStateChange: (next) => {
          this.libState = next;
          this.renderMainArea();
        },
        onOpenDiagram: (diag, asMode) => {
          const existing = this.projects.find((p) => p.diagram === diag);
          void this.switchDiagramSafely(
            diag, existing?.revision ?? 0, existing ? 'saved' : 'clean', existing?.revisionId,
            undefined, asMode === 'exam' ? 'exam' : 'lab',
          );
        },
        onOpenDraft: (draft) => {
          void this.switchDiagramSafely(draft.diagram, draft.baseRevision, 'draft_protected', draft.baseRevisionId, draft, 'lab');
        },
        onOpenSnapshot: async (snapshot) => {
          try {
            const current = await this.repo.getProject(snapshot.projectId);
            if (await this.switchDiagramSafely(snapshot.diagram, current?.revision ?? 0, 'clean', current?.revisionId, undefined, 'lab')) {
              this.schedulePersistence();
              this.cancelAutosaveTimer(); // A preview of history only becomes a revision on explicit Save.
            }
          } catch (err) {
            this.storageError = (err as Error).message;
            this.renderBanner();
          }
        },
        onTrashProject: async (id) => {
          try {
            const proj = this.projects.find((p) => p.id === id);
            if (proj) await this.repo.moveToTrash(id, proj);
            await this.refreshLibraryData();
            this.renderMainArea();
          } catch (err) {
            this.storageError = (err as Error).message;
            this.renderBanner();
          }
        },
        onRestoreTrash: async (id) => {
          try {
            await this.repo.restoreFromTrash(id);
            await this.refreshLibraryData();
            this.renderMainArea();
          } catch (err) {
            this.storageError = (err as Error).message;
            this.renderBanner();
          }
        },
        onDeleteTrashPermanent: async (id) => {
          try {
            await this.repo.deleteFromTrashPermanently(id);
            await this.refreshLibraryData();
            this.renderMainArea();
          } catch (err) {
            this.storageError = (err as Error).message;
            this.renderBanner();
          }
        },
        onOpenBackupModal: () => {
          (this.root.querySelector('#btn-backup') as HTMLButtonElement | null)?.click();
        },
      });
      if (searchSelection) {
        const input = host.querySelector<HTMLInputElement>('[data-action="lib-search"]');
        input?.focus({preventScroll:true});
        input?.setSelectionRange(...searchSelection);
      }
      return;
    }

    if (this.mode === 'tools') {
      this.canvas?.destroy();
      this.canvas = null;
      main.innerHTML = `<div class="fullpage-pane" id="tools-host" role="region" tabindex="0" aria-label="Herramientas de electrónica"></div>`;
      renderToolsPanel(main.querySelector('#tools-host') as HTMLElement);
      return;
    }

    const toolsList: Array<{ id: EditorTool; label: string; wide?: boolean; domain?: 'ac' | 'dc' }> = [
      { id: 'select', label: 'Seleccionar (V)', wide: true },
      { id: 'wire', label: 'Cable ortogonal (W)', wide: true },
      { id: 'junction', label: 'Unión explícita (J)', wide: true },
      { id: 'pan', label: 'Mover lienzo', wide: true },
      { id: 'place_resistor', label: 'Resistencia' },
      { id: 'place_voltage_source', label: 'Fuente V', domain: 'dc' },
      { id: 'place_current_source', label: 'Fuente I', domain: 'dc' },
      { id: 'place_ac_voltage_source', label: 'Fuente V ∿', domain: 'ac' },
      { id: 'place_ac_current_source', label: 'Fuente I ∿', domain: 'ac' },
      { id: 'place_capacitor', label: 'Condensador', domain: 'ac' },
      { id: 'place_inductor', label: 'Inductor', domain: 'ac' },
      { id: 'place_switch', label: 'Interruptor' },
      { id: 'place_ground', label: 'Tierra' },
      { id: 'place_ammeter', label: 'Amperímetro' },
      { id: 'place_voltmeter', label: 'Voltímetro' },
    ];

    main.innerHTML = `
      <aside class="left-palette" tabindex="0" aria-label="Paleta de componentes">
        <div class="palette-title">Herramientas y Componentes</div>
        <label for="analysis-domain">Dominio del circuito</label>
        <select class="input-ctrl" id="analysis-domain">
          <option value="dc">DC · Continua</option>
          <option value="ac">AC · Alterna</option>
        </select>
        <div id="ac-settings" hidden>
          <label for="ac-frequency">Frecuencia común (Hz)</label>
          <input class="input-ctrl" id="ac-frequency" inputmode="decimal" aria-describedby="ac-settings-error">
          <label for="ac-example">Ejemplos AC</label>
          <select class="input-ctrl" id="ac-example">
            <option value="">Elegir circuito</option>
            ${AC_EXAMPLES.map((example, i) => '<option value="' + i + '">' + esc(example) + '</option>').join('')}
          </select>
          <button class="btn" id="ac-load-example">Abrir ejemplo</button>
        </div>
        <div id="ac-settings-error" role="status"></div>
        <div class="tool-grid" id="tool-palette">
          ${toolsList
            .map(
              (t) =>
                `<button class="tool-btn ${t.wide ? 'tool-btn-wide' : ''} ${this.activeTool === t.id ? 'is-active' : ''}" data-tool="${t.id}" ${t.domain ? 'data-analysis="' + t.domain + '" hidden' : ''}>${esc(t.label)}</button>`,
            )
            .join('')}
        </div>

        <div class="palette-title">Proyecto</div>
        <button class="btn" id="btn-new-empty">Nuevo circuito vacío</button>
        <button class="btn" id="btn-snapshot">Crear instantánea</button>
        <button class="btn" id="btn-export-json">Exportar JSON</button>
        <button class="btn" id="btn-import-json">Importar JSON</button>
        <input type="file" id="project-json-file" accept=".json,application/json" hidden aria-label="Archivo de proyecto JSON">
        <div id="project-json-status" role="status"></div>
      </aside>

      <section class="center-pane">
        <div class="canvas-toolbar">
          <div class="toolbar-group">
            <button class="btn" id="act-undo" title="Ctrl+Z">Deshacer</button>
            <button class="btn" id="act-redo" title="Ctrl+Y">Rehacer</button>
            <button class="btn" id="act-rotate" title="Rotar 90° en sentido horario (R)" aria-label="Rotar 90° en sentido horario">Rotar ⟳</button>
            <button class="btn" id="act-rotate-ccw" title="Rotar 90° en sentido antihorario (Mayús+R)" aria-label="Rotar 90° en sentido antihorario">⟲</button>
            <button class="btn" id="act-flip" title="P">Polaridad</button>
            <button class="btn" id="act-dup" title="Ctrl+D">Duplicar</button>
            <button class="btn btn-danger" id="act-del" title="Supr">Eliminar</button>
          </div>
          <div class="toolbar-group">
            <button class="btn" id="act-zoom-in">Zoom +</button>
            <span style="font-family:var(--font-mono);font-size:11.5px;min-width:42px;text-align:center" id="zoom-readout">${this.zoomPercent}%</span>
            <button class="btn" id="act-zoom-out">Zoom −</button>
            <button class="btn" id="act-fit">Encuadrar</button>
            <button class="btn" id="act-grid">Cuadrícula</button>
            <button class="btn" id="act-live">Valores</button>
          </div>
        </div>

        <div class="svg-host" id="svg-canvas-host"></div>
        <div class="hud-strip" id="hud-strip"></div>
      </section>

      <div class="resizer-v" id="pane-resizer" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Ancho del panel de resultados" aria-controls="right-pane"></div>

      <section class="right-pane" id="right-pane">
        <div class="inspector-bar" id="inspector-bar"></div>
        <div class="subtabs-bar" role="group" aria-label="Vistas de resultados">
          <button class="mode-btn ${this.rightTab === 'steps' ? 'is-active' : ''}" data-rtab="steps" aria-pressed="${this.rightTab === 'steps'}">Paso a paso</button>
          <button class="mode-btn ${this.rightTab === 'table' ? 'is-active' : ''}" data-rtab="table" aria-pressed="${this.rightTab === 'table'}">Tabla de magnitudes</button>
          ${
            this.mode === 'exercise' || this.mode === 'exam'
              ? `<button class="mode-btn ${this.rightTab === 'mode_panel' ? 'is-active' : ''}" data-rtab="mode_panel" aria-pressed="${this.rightTab === 'mode_panel'}">${this.mode === 'exam' ? 'Modo Examen' : 'Inverso / Ejercicio'}</button>`
              : ''
          }
          <button class="mode-btn ${this.rightTab === 'diagnostics' ? 'is-active' : ''}" data-rtab="diagnostics" aria-pressed="${this.rightTab === 'diagnostics'}">Diagnósticos</button>
          <button class="mode-btn ${this.rightTab === 'frequency' ? 'is-active' : ''}" data-rtab="frequency" aria-pressed="${this.rightTab === 'frequency'}" hidden>Fasores y Bode</button>
        </div>
        <div class="subpanel-body" id="right-subpanel" role="region" tabindex="0" aria-label="Resultados del circuito"></div>
      </section>
    `;

    const svgHost = main.querySelector('#svg-canvas-host') as HTMLElement;
    this.canvas?.destroy();
    this.canvas = new CircuitCanvasController(svgHost, this.diagram, {
      onDiagramChange: (nextDiag) => {
        if (nextDiag.id !== this.diagram.id) return;
        // Canvas history owns geometry; names and persisted revision metadata are
        // edited outside it and must not be rolled back by an inspector edit/undo.
        const {name, revision, createdAt, updatedAt} = this.diagram;
        this.diagram = Object.assign(cloneDiagram(nextDiag), {name, revision, createdAt, updatedAt});
        this.schedulePersistence();
        if (isAc(this.diagram) && (this.mode === 'exam' || this.mode === 'exercise')) {
          this.mode = 'lab';
          this.rightTab = 'steps';
          this.recompute();
          this.renderShell();
          return;
        }
        this.updateAnalysisAfterEdit();
        if (this.activeTool.startsWith('place_')) {
          const tool = main.querySelector<HTMLButtonElement>('[data-tool="' + this.activeTool + '"]');
          if (tool?.hidden) this.canvas?.setTool('select');
        }
        this.renderInspector();
      },
      onSelectionChange: (ids) => {
        this.selectedIds = ids;
        this.renderInspector();
        if (this.rightTab === 'table') this.renderRightSubpanel();
      },
      onToolChange: (tool) => {
        this.activeTool = tool;
        main.querySelectorAll('[data-tool]').forEach((b) => {
          b.classList.toggle('is-active', b.getAttribute('data-tool') === tool);
        });
      },
      onZoomChange: (pct) => {
        this.zoomPercent = pct;
        const zr = main.querySelector('#zoom-readout');
        if (zr) zr.textContent = `${pct}%`;
      },
    });
    this.updateCanvasSolution();
    this.updateDomainControls();
    main.querySelector('#analysis-domain')?.addEventListener('change', (event) => {
      const field = event.target as HTMLSelectElement;
      const toAc = field.value === 'ac';
      const error = main.querySelector('#ac-settings-error')!;
      if (!toAc && this.diagram.components.some(component => isAcOnly(component.type))) {
        field.value = 'ac';
        error.textContent = 'Retira los componentes exclusivos de AC antes de volver a DC.';
        return;
      }
      error.textContent = '';
      this.canvas?.commitMutation(diagram => {
        if (toAc) diagram.acFrequencyHz = 50;
        else delete diagram.acFrequencyHz;
      });
    });
    main.querySelector('#ac-frequency')?.addEventListener('change', (event) => {
      const field = event.target as HTMLInputElement;
      const value = parseNumericToken(field.value);
      const error = main.querySelector('#ac-settings-error')!;
      if (value === null || value <= 0 || !Number.isFinite(2 * Math.PI * value)) {
        field.value = String(this.diagram.acFrequencyHz ?? 50).replace('.', ',');
        error.textContent = 'Introduce una frecuencia positiva en Hz.';
        return;
      }
      error.textContent = '';
      this.canvas?.commitMutation(diagram => { diagram.acFrequencyHz = value; });
    });
    main.querySelector('#ac-load-example')?.addEventListener('click', () => {
      const field = main.querySelector<HTMLSelectElement>('#ac-example');
      if (field?.value) void this.switchDiagramSafely(createAcExample(Number(field.value)), 0, 'clean', undefined, undefined, 'lab');
    });
    if (this.diagram.components.length > 0) {
      this.canvas.fitToView();
    }

    main.querySelectorAll('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.canvas?.setTool(btn.getAttribute('data-tool') as EditorTool);
        this.canvas?.focus();
      });
    });

    main.querySelector('#btn-new-empty')?.addEventListener('click', () => {
      void this.switchDiagramSafely(createEmptyDiagram('Nuevo circuito'), 0, 'clean');
    });
    main.querySelector('#btn-snapshot')?.addEventListener('click', async () => {
      await this.saveNow({ snapshotLabel: `Instantánea ${new Date().toLocaleTimeString('es-ES')}` });
    });
    const projectFile = main.querySelector<HTMLInputElement>('#project-json-file')!;
    main.querySelector('#btn-import-json')?.addEventListener('click', () => projectFile.click());
    projectFile.addEventListener('change', async () => {
      const file = projectFile.files?.[0];
      projectFile.value = '';
      if (!file) return;
      const session = this.editorSession;
      const status = main.querySelector('#project-json-status')!;
      try {
        if (file.size > MAX_BACKUP_JSON_BYTES) throw new Error('El proyecto supera el tamaño permitido.');
        const text = await file.text();
        assertBackupJsonDepth(text);
        const diagram = migrateDiagramPayload(JSON.parse(text));
        if (session !== this.editorSession || !status.isConnected) return;
        // An imported standalone project is a copy, never an update to an existing record.
        diagram.id = generateUuid();
        diagram.revision = 0;
        await this.switchDiagramSafely(diagram, 0, 'clean', undefined, undefined, 'lab');
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'Proyecto JSON inválido.';
      }
    });
    main.querySelector('#btn-export-json')?.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(this.diagram, null, 2)], { type: 'application/json' });
      triggerDownload(blob, `${this.diagram.name || 'circuito'}.json`);
    });

    main.querySelector('#act-undo')?.addEventListener('click', () => this.canvas?.undo());
    main.querySelector('#act-redo')?.addEventListener('click', () => this.canvas?.redo());
    main.querySelector('#act-rotate')?.addEventListener('click', () => { this.canvas?.rotateSelected(1); this.canvas?.focus(); });
    main.querySelector('#act-rotate-ccw')?.addEventListener('click', () => { this.canvas?.rotateSelected(-1); this.canvas?.focus(); });
    main.querySelector('#act-flip')?.addEventListener('click', () => this.canvas?.flipPolaritySelected());
    main.querySelector('#act-dup')?.addEventListener('click', () => this.canvas?.duplicateSelected());
    main.querySelector('#act-del')?.addEventListener('click', () => this.canvas?.deleteSelected());
    main.querySelector('#act-zoom-in')?.addEventListener('click', () => this.canvas?.zoomBy(1.18));
    main.querySelector('#act-zoom-out')?.addEventListener('click', () => this.canvas?.zoomBy(0.85));
    main.querySelector('#act-fit')?.addEventListener('click', () => this.canvas?.fitToView());
    main.querySelector('#act-grid')?.addEventListener('click', () => this.canvas?.toggleGrid());
    main.querySelector('#act-live')?.addEventListener('click', () => this.canvas?.toggleLiveOverlay());

    main.querySelectorAll('[data-rtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.rightTab = btn.getAttribute('data-rtab') as RightTab;
        main.querySelectorAll('[data-rtab]').forEach((b) => {
          b.classList.toggle('is-active', b === btn);
          b.setAttribute('aria-pressed', String(b === btn));
        });
        this.renderRightSubpanel();
      });
    });

    const resizer = main.querySelector('#pane-resizer') as HTMLElement;
    const rightPane = main.querySelector('#right-pane') as HTMLElement;
    const resizeTo = (width: number) => {
      const maximum = window.innerWidth * 0.65;
      const next = Math.round(Math.max(300, Math.min(maximum, width)));
      rightPane.style.width = `${next}px`;
      resizer.setAttribute('aria-valuemin', '300');
      resizer.setAttribute('aria-valuemax', String(Math.round(maximum)));
      resizer.setAttribute('aria-valuenow', String(next));
    };
    resizer.setAttribute('aria-valuenow', String(Math.round(rightPane.getBoundingClientRect().width)));
    // Capture keeps the drag on the separator itself, so nothing outlives this render.
    resizer.addEventListener('pointerdown', (ev) => {
      resizer.setPointerCapture(ev.pointerId);
      resizer.classList.add('is-dragging');
    });
    resizer.addEventListener('pointermove', (ev) => {
      if (resizer.hasPointerCapture(ev.pointerId)) resizeTo(window.innerWidth - ev.clientX);
    });
    resizer.addEventListener('lostpointercapture', () => resizer.classList.remove('is-dragging'));
    resizer.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault();
      resizeTo(rightPane.getBoundingClientRect().width + (ev.key === 'ArrowLeft' ? 24 : -24));
    });

    this.renderHud();
    this.renderInspector();
    this.renderRightSubpanel();
  }

  private renderHud(): void {
    if (this.analysisFrame !== null) {
      const domain = this.root.querySelector<HTMLSelectElement>('#analysis-domain');
      if (domain) domain.value = isAc(this.diagram) ? 'ac' : 'dc';
      const hud = this.root.querySelector('#hud-strip');
      if (hud) hud.textContent = 'Calculando circuito…';
      return;
    }
    const hud = this.root.querySelector('#hud-strip');
    if (!hud) return;
    this.updateDomainControls();
    if (this.acReport) {
      hud.textContent = 'AC · ' + this.acReport.frequency.toPrecision(6) + ' Hz · ' +
        (this.acReport.kind === 'ready' ? 'Régimen permanente · cierre eléctrico OK' : this.acReport.message);
      return;
    }
    const mna = this.report.mna;

    if (!mna.ok) {
      const msg = mna.netlist.nodes.length === 0 ? 'Lienzo vacío' : (mna.errorSummary ?? 'Sin solución única');
      hud.innerHTML = `
        <div class="hud-metric"><span class="hud-label">ESTADO</span><span class="hud-val is-warn">${esc(msg)}</span></div>
        <div class="hud-metric"><span class="hud-label">NODOS</span><span class="hud-val">${mna.netlist.nodes.length}</span></div>
        <div class="hud-metric"><span class="hud-label">RAMAS</span><span class="hud-val">${mna.netlist.branches.length}</span></div>
      `;
      return;
    }

    const rtStr =
      mna.totalResistance !== null && Number.isFinite(mna.totalResistance)
        ? formatPresentedQuantity(mna.totalResistance, 'resistance', this.presentation).full
        : mna.totalResistance === Infinity ? '∞ (abierto)' : '—';
    const itStr =
      mna.totalCurrent !== null
        ? formatPresentedQuantity(mna.totalCurrent, 'current', this.presentation).full
        : '—';
    const pStr = formatPresentedQuantity(mna.totalPowerAbsorbed, 'power', this.presentation).full;
    const consOk = Boolean(mna.conservation?.kclPassed && mna.conservation?.kvlPassed && mna.conservation?.powerPassed);

    hud.innerHTML = `
      <div class="hud-metric"><span class="hud-label">Rt</span><span class="hud-val">${esc(rtStr)}</span></div>
      <div class="hud-metric"><span class="hud-label">It</span><span class="hud-val">${esc(itStr)}</span></div>
      <div class="hud-metric"><span class="hud-label">P_abs</span><span class="hud-val">${esc(pStr)}</span></div>
      <div class="hud-metric"><span class="hud-label">KCL/KVL/P</span><span class="hud-val ${consOk ? '' : 'is-err'}">${consOk ? 'OK' : 'DESAJUSTE'}</span></div>
      <div class="hud-metric"><span class="hud-label">NODOS</span><span class="hud-val">${mna.netlist.nodes.length}</span></div>
    `;
  }

  private renderInspector(): void {
    const bar = this.root.querySelector('#inspector-bar');
    if (!bar) return;

    if (this.selectedIds.length === 0) {
      bar.innerHTML = `<span style="font-size:12px;color:var(--text-muted)">Selecciona un componente en el lienzo para editar su identificador, valor y unidades.</span>`;
      return;
    }

    if (this.selectedIds.length > 1) {
      bar.innerHTML = `<span style="font-size:12px;color:var(--text-primary)"><strong>${this.selectedIds.length} elementos seleccionados.</strong> Usa Rotar, Duplicar o Eliminar.</span>`;
      return;
    }

    const comp = this.diagram.components.find((c) => c.id === this.selectedIds[0]);
    if (!comp) {
      bar.innerHTML = `<span style="font-size:12px;color:var(--text-secondary)">Cable o unión seleccionada (Supr para eliminar).</span>`;
      return;
    }

    const sinusoidal = isSinusoidalSource(comp.type);
    const passive = comp.type === 'resistor' || comp.type === 'capacitor' || comp.type === 'inductor';
    const hasNumericVal = passive || sinusoidal || comp.type === 'voltage_source' || comp.type === 'current_source';
    const kind = comp.type === 'resistor' ? 'resistance' : comp.type === 'capacitor' ? 'capacitance' :
      comp.type === 'inductor' ? 'inductance' :
      comp.type === 'voltage_source' || comp.type === 'ac_voltage_source' ? 'voltage' : 'current';
    const displayVal = hasNumericVal ? formatQuantity(comp.value, kind).full : '';
    const reference = this.acReport?.netlist.branches.find(branch => branch.component.id === comp.id);
    const order = getLogicalPolarityOrder(comp);
    const terminals = getComponentTerminalSpecs(comp.type, comp.polarityFlipped);
    const terminalName = (id: string) => terminals.find(terminal => terminal.id === id)?.label ?? id;
    const edit = (change: (component: CircuitComponent) => void) => this.canvas?.commitMutation(diagram => {
      const component = diagram.components.find(item => item.id === comp.id);
      if (component) change(component);
    });

    bar.innerHTML = `
      <div class="inspector-grid">
        <div class="field-group">
          <label for="insp-desig">Identificador</label>
          <input class="input-ctrl" id="insp-desig" value="${esc(comp.designator)}"/>
        </div>
        ${
          hasNumericVal
            ? `
          <div class="field-group">
            <label for="insp-val">${sinusoidal ? 'Magnitud RMS y unidad' : kind === 'capacitance' ? 'Capacidad y unidad (ej. 10 µF)' : kind === 'inductance' ? 'Inductancia y unidad (ej. 100 mH)' : kind === 'voltage' ? 'Tensión y unidad (ej. 12 V)' : kind === 'current' ? 'Intensidad y unidad (ej. 10 mA)' : 'Valor y unidad (ej. 1,5 kΩ)'}</label>
            <input class="input-ctrl" id="insp-val" value="${esc(displayVal)}" aria-describedby="insp-err"/>
          </div>`
            : comp.type === 'switch'
              ? `
          <div class="field-group">
            <label for="insp-switch">Estado del interruptor</label>
            <select class="input-ctrl" id="insp-switch">
              <option value="closed" ${comp.closed !== false ? 'selected' : ''}>Cerrado (0 Ω)</option>
              <option value="open" ${comp.closed === false ? 'selected' : ''}>Abierto (∞ Ω)</option>
            </select>
          </div>`
              : `<div class="field-group"><label>Tipo</label><div style="font-size:12px;padding:4px 0">${esc(comp.type)}</div></div>`
        }
        <div class="field-group">
          ${sinusoidal ? '<label for="insp-phase">Fase (°)</label><input class="input-ctrl" id="insp-phase" inputmode="decimal" value="' + String(comp.phaseDeg ?? 0).replace('.', ',') + '">' : ''}
          <label>Acciones</label>
          <div style="display:flex;gap:4px">
            <button class="btn" id="insp-rot">Rotar</button>
            <button class="btn" id="insp-pol" ${hasPolarity(comp.type) ? '' : 'disabled'}>Pol.</button>
          </div>
        </div>
      </div>
      ${reference ? '<p class="ac-reference">A (borne ' + esc(terminalName(order.posTerminalId)) + ') = N' +
        reference.nodeA + ' · B (borne ' + esc(terminalName(order.negTerminalId)) + ') = N' + reference.nodeB +
        ' · V = Vₐ − Vᵦ · I de A a B</p>' : ''}
      <div id="insp-err" role="alert" style="font-size:11.5px;color:var(--accent-red);margin-top:4px"></div>
    `;

    bar.querySelector<HTMLInputElement>('#insp-desig')?.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Tab' || ev.shiftKey) return;
      const name = (ev.currentTarget as HTMLInputElement).value.trim();
      if (!name || name === comp.designator) return;
      ev.preventDefault();
      edit(component => { component.designator = name; });
      bar.querySelector<HTMLElement>('#insp-val, #insp-switch, #insp-rot')?.focus({preventScroll:true});
    });
    bar.querySelector('#insp-desig')?.addEventListener('change', (ev) => {
      const nextName = (ev.target as HTMLInputElement).value.trim();
      if (!nextName) return;
      edit(component => { component.designator = nextName; });
    });

    bar.querySelector('#insp-val')?.addEventListener('change', (ev) => {
      const raw = (ev.target as HTMLInputElement).value;
      const parsed = parseValueWithUnit(raw, kind);
      const errEl = bar.querySelector('#insp-err')!;
      if (!parsed.ok) {
        (ev.target as HTMLInputElement).value = displayVal;
        errEl.textContent = parsed.error;
        return;
      }
      if ((passive && parsed.value <= 0) || (sinusoidal && parsed.value < 0)) {
        (ev.target as HTMLInputElement).value = displayVal;
        errEl.textContent = comp.type === 'resistor' ? 'La resistencia debe ser mayor que 0 Ω.' :
          passive ? 'El valor debe ser mayor que cero.' : 'La magnitud RMS no puede ser negativa.';
        return;
      }
      errEl.textContent = '';
      edit(component => {
        component.value = parsed.value;
        component.displayUnit = parsed.unitSymbol;
      });
    });

    bar.querySelector('#insp-phase')?.addEventListener('change', (ev) => {
      const value = parseNumericToken((ev.target as HTMLInputElement).value);
      if (value === null) {
        (ev.target as HTMLInputElement).value = String(comp.phaseDeg ?? 0).replace('.', ',');
        bar.querySelector('#insp-err')!.textContent = 'Introduce una fase finita en grados.';
        return;
      }
      edit(component => { component.phaseDeg = value % 360; });
    });

    bar.querySelector('#insp-switch')?.addEventListener('change', (ev) => {
      edit(component => { component.closed = (ev.target as HTMLSelectElement).value === 'closed'; });
    });

    bar.querySelector('#insp-rot')?.addEventListener('click', () => this.canvas?.rotateSelected());
    bar.querySelector('#insp-pol')?.addEventListener('click', () => this.canvas?.flipPolaritySelected());
  }

  private syncEditAndRecompute(): void {
    this.schedulePersistence();
    this.canvas?.setDiagram(this.diagram, false);
    this.updateAnalysisAfterEdit();
  }

  private updateAnalysisAfterEdit(): void {
    if (this.diagram.components.length <= 300) {
      this.recompute();
      this.renderHud();
      this.renderRightSubpanel();
      return;
    }
    if (this.analysisFrame !== null) window.cancelAnimationFrame(this.analysisFrame);
    if (isAc(this.diagram)) this.canvas?.setAcMeters(new Map());
    const session = this.editorSession;
    this.analysisFrame = window.requestAnimationFrame(() => {
      this.analysisFrame = null;
      if (session !== this.editorSession) return;
      this.recompute();
      this.renderHud();
      this.renderRightSubpanel();
    });
    this.renderHud();
    this.renderRightSubpanel();
  }

  private renderRightSubpanel(): void {
    this.unmountFrequencyPanel();
    if (this.analysisFrame !== null) {
      const host = this.root.querySelector('#right-subpanel');
      if (host) host.innerHTML = '<p role="status">Actualizando resultados…</p>';
      return;
    }
    const body = this.root.querySelector('#right-subpanel') as HTMLElement | null;
    if (!body) return;

    if (this.acReport) {
      if (this.rightTab === 'frequency') {
        const id = this.diagram.id;
        const state = this.frequencyStates.get(id) ?? {};
        this.frequencyStates.delete(id);
        this.frequencyStates.set(id, state);
        if (this.frequencyStates.size > 24) this.frequencyStates.delete(this.frequencyStates.keys().next().value!);
        this.stopFrequencyPanel = mountAcFrequencyPanel(body, this.diagram, this.acReport, state);
      }
      else body.innerHTML = acPanelHtml(this.acReport, this.rightTab);
      return;
    }

    if (this.rightTab === 'steps') {
      renderStepsPanel(
        body,
        this.report,
        {
          method: this.method,
          guidedMode: this.mode === 'guided',
          guidedVisibleSteps: this.guidedVisibleSteps,
          theveninNodes: this.theveninNodes,
          unitPref: 'auto',
          presentation: this.presentation,
          examRevealSolution: this.examRevealSolution,
          isExamMode: this.mode === 'exam',
        },
        {
          onMethodChange: (m) => {
            const restoreFocus = document.activeElement === body.querySelector('#lesson-method');
            this.method = m;
            this.recompute(true);
            this.renderRightSubpanel();
            if (restoreFocus) body.querySelector<HTMLSelectElement>('#lesson-method')?.focus({preventScroll:true});
          },
          onGuidedStepChange: (count) => {
            const active = body.contains(document.activeElement) ? document.activeElement?.getAttribute('data-action') : null;
            this.guidedVisibleSteps = count;
            this.renderRightSubpanel();
            if (active && ['guided-next', 'guided-prev', 'guided-all'].includes(active)) {
              const next = body.querySelector<HTMLButtonElement>('[data-action="' + active + '"]');
              (next?.disabled ? body.querySelector<HTMLButtonElement>('[data-action="guided-all"]') : next)?.focus({preventScroll:true});
            }
          },
          onTheveninNodesChange: (a, b) => {
            this.theveninNodes = [a, b];
            this.recompute(true);
            this.renderRightSubpanel();
          },
          onRevealExamSolution: () => {
            this.examRevealSolution = true;
            this.renderRightSubpanel();
          },
          onOpenHelp: () => openHelpGuide(this.root),
          onOpenExamples: () => {
            this.mode = 'library';
            this.libState = { ...this.libState, tab: 'examples' };
            this.renderShell();
          },
          onStepDigitsChange: (digits) => {
            this.presentation = { ...this.presentation, stepDigits: digits };
            savePresentation(this.presentation);
            this.renderRightSubpanel();
          },
        },
      );
      return;
    }

    if (this.rightTab === 'table') {
      renderTablePanel(body, this.report.mna, {
        selectedComponentId: this.selectedIds[0] ?? null,
        presentation: this.presentation,
        onSelectComponent: (cid) => {
          this.canvas?.setHighlightedComponent(cid);
          this.selectedIds = [cid];
          this.renderInspector();
          this.renderRightSubpanel();
        },
        onPresentationChange: (prefs) => {
          this.presentation = prefs;
          const saved = savePresentation(prefs);
          const csvButton = this.root.querySelector('#btn-export-csv');
          const reportButton = this.root.querySelector('#btn-export-report');
          const suffix = prefs.exportMode === 'si' ? ' (SI)' : '';
          if (csvButton) csvButton.textContent = 'CSV' + suffix;
          if (reportButton) reportButton.textContent = 'Informe / PDF' + suffix;
          this.recompute(true);
          this.renderHud();
          this.renderRightSubpanel();
          if (!saved) { const status = this.root.querySelector('#export-status'); if (status) status.textContent = 'Preferencias activas, pero no se pudieron guardar localmente.'; }
        },
        onCopyTable: () => {
          if (this.analysisFrame !== null) { this.recompute(); this.renderHud(); this.renderRightSubpanel(); }
          const csv = buildResultsCsv(this.report.mna, exportPresentation(this.presentation));
          const status = this.root.querySelector('#export-status');
          if (!navigator.clipboard) { if (status) status.textContent = 'Portapapeles no disponible; utiliza CSV.'; return; }
          void navigator.clipboard.writeText(csv).then(() => { if (status) status.textContent = 'Tabla copiada.'; }, () => { if (status) status.textContent = 'No se pudo copiar; utiliza CSV.'; });
        },
      });
      return;
    }

    if (this.rightTab === 'mode_panel' && (this.mode === 'exercise' || this.mode === 'exam')) {
      renderExerciseExamPanel(body, this.diagram, this.report.mna, this.mode, this.examInputs, {
        onApplyInverseSolution: (cid, val) => {
          const comp = this.diagram.components.find((c) => c.id === cid);
          if (comp) {
            comp.value = val;
            comp.unknownTarget = undefined;
            this.syncEditAndRecompute();
          }
        },
        onUpdateComponentKnown: (cid, knownV, knownI, unknownTarget) => {
          const comp = this.diagram.components.find((c) => c.id === cid);
          if (comp) {
            comp.known = {
              voltage: knownV,
              current: knownI,
            };
            comp.unknownTarget = unknownTarget;
            this.syncEditAndRecompute();
          }
        },
        onExamInputsChange: (next) => {
          this.examInputs = next;
          this.renderRightSubpanel();
        },
      });
      return;
    }

    const diags = this.report.mna.diagnostics;
    body.innerHTML =
      diags.length === 0
        ? `<div class="card"><p style="color:var(--accent-mint)">Sin advertencias ni errores topológicos.</p></div>`
        : diags
            .map(
              (d) => `
            <div class="card" style="margin-bottom:8px;border-left:3px solid ${
              d.severity === 'error'
                ? 'var(--accent-red)'
                : d.severity === 'warning'
                  ? 'var(--accent-amber)'
                  : 'var(--accent-cyan)'
            }">
              <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-muted)">${esc(d.code)} · ${esc(d.severity)}</div>
              <div>${esc(d.message)}</div>
              ${DIAGNOSTIC_REMEDIES[d.code] ? `<div class="diag-remedy"><strong>Cómo resolverlo:</strong> ${esc(DIAGNOSTIC_REMEDIES[d.code]!)}</div>` : ''}
            </div>
          `,
            )
            .join('');
  }
}
