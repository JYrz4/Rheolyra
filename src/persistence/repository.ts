import { cloneDiagram, CURRENT_SCHEMA_VERSION, generateUuid } from '../core/model/factory.ts';
import { editorGeometryError, inspectEditorGeometry } from '../core/model/geometryBudget.ts';
import type { CircuitDiagram } from '../core/model/types.ts';
import { decryptBackupEnvelope, encryptBackupBundle } from './crypto.ts';
import { classifyStorageError, openOhmniaDatabase, requestToPromise, transactionDone, type DbOpenOptions } from './db.ts';
import {
  STORE_DRAFTS,
  STORE_META,
  STORE_PROJECTS,
  STORE_QUARANTINE,
  STORE_SNAPSHOTS,
  STORE_TRASH,
} from './migrations.ts';
import { sha256HexSync } from './sha256.ts';
import { TabSyncBus, type SyncEventMessage } from './sync.ts';
import type {
  BackupBundle,
  ConflictInfo,
  DraftIdentity,
  DraftRecord,
  LibraryMetadata,
  QuarantinedRecord,
  PortableBackupPayload,
  RestoreCollisionStrategy,
  RestoreSummary,
  SnapshotRecord,
  StoredProjectRecord,
  TrashRecord,
} from './types.ts';
import { assertBackupJsonDepth, assertBackupSize, MAX_BACKUP_JSON_BYTES, MAX_ENCRYPTED_FILE_BYTES, migrateDiagramPayload, validateBackupBundle } from './validator.ts';
import { version as APP_VERSION } from '../../package.json';

export class RevisionConflictError extends Error {
  readonly conflict: ConflictInfo;
  constructor(conflict: ConflictInfo) {
    super(conflict.message);
    this.name = 'RevisionConflictError';
    this.conflict = conflict;
  }
}

export class OhmniaRepository {
  private db: IDBDatabase | null = null;
  readonly sync: TabSyncBus;
  private readonly writerId = generateUuid();
  private readonly dbOptions: DbOpenOptions;
  /** Per-project client write serialization queue to prevent out-of-order commits */
  private readonly projectQueues = new Map<string, Promise<unknown>>();

  constructor(options: DbOpenOptions & { tabId?: string } = {}) {
    this.dbOptions = options;
    this.sync = new TabSyncBus(options.tabId);
  }

  async init(): Promise<void> {
    if (!this.db) {
      const db = await openOhmniaDatabase(this.dbOptions);
      // A connection closed by the browser or by an upgrade in another tab must be reopened, not reused.
      const forget = () => { if (this.db === db) this.db = null; };
      db.addEventListener('close', forget);
      db.addEventListener('versionchange', forget);
      this.db = db;
    }
  }

  close(): void {
    this.sync.close();
    this.db?.close();
    this.db = null;
  }

  private async ensureDb(): Promise<IDBDatabase> {
    if (!this.db) await this.init();
    return this.db!;
  }

  private enqueueForProject<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.projectQueues.get(projectId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const tail = next.catch(() => undefined);
    this.projectQueues.set(projectId, tail);
    tail.finally(() => {
      if (this.projectQueues.get(projectId) === tail) {
        this.projectQueues.delete(projectId);
      }
    });
    return next;
  }

  makeDraftKey(projectId: string, tabId = this.sync.tabId): string {
    return `${projectId}::${tabId}`;
  }

  async listProjects(): Promise<StoredProjectRecord[]> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const all = await requestToPromise<StoredProjectRecord[]>(tx.objectStore(STORE_PROJECTS).getAll());
    await transactionDone(tx);
    return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getProject(id: string): Promise<StoredProjectRecord | undefined> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const rec = await requestToPromise<StoredProjectRecord | undefined>(tx.objectStore(STORE_PROJECTS).get(id));
    await transactionDone(tx);
    return rec;
  }

  /**
   * The opaque base is compared in the same transaction that writes the project
   * and conditionally consumes drafts. Numbers are only used in diagnostics.
   */
  saveProject(
    diagramInput: CircuitDiagram,
    options: {
      expectedRevision?: number;
      expectedRevisionId?: string;
      createSnapshotLabel?: string;
      committedGeneration?: number;
      adoptedDraft?: DraftIdentity;
    } = {},
  ): Promise<StoredProjectRecord> {
    const diagram = migrateDiagramPayload(diagramInput, { legacyName: true });
    const geometryError = editorGeometryError(inspectEditorGeometry(diagram));
    if (geometryError) return Promise.reject(new Error(geometryError));
    const candidate = this.prepareDraft(
      diagram, options.expectedRevision ?? 0, options.committedGeneration ?? 1,
      'conflict_preserved', options.expectedRevisionId,
    );
    return this.enqueueForProject(diagram.id, async () => {
      const db = await this.ensureDb();
      const now = new Date().toISOString();
      const stores = [STORE_PROJECTS, STORE_TRASH, STORE_DRAFTS, ...(options.createSnapshotLabel ? [STORE_SNAPSHOTS] : [])];
      const tx = db.transaction(stores, 'readwrite');
      const done = transactionDone(tx);
      const projects = tx.objectStore(STORE_PROJECTS);
      const drafts = tx.objectStore(STORE_DRAFTS);
      const [existing, trashed, ownDraft, adopted] = await Promise.all([
        requestToPromise<StoredProjectRecord | undefined>(projects.get(diagram.id)),
        requestToPromise<TrashRecord | undefined>(tx.objectStore(STORE_TRASH).get(diagram.id)),
        requestToPromise<DraftRecord | undefined>(drafts.get(candidate.draftKey)),
        options.adoptedDraft?.projectId === diagram.id
          ? requestToPromise<DraftRecord | undefined>(drafts.get(options.adoptedDraft.draftKey))
          : undefined,
      ]).catch(async (err) => { await done.catch(() => undefined); throw err; });

      const expected = options.expectedRevisionId;
      const mismatched = existing ? !expected || existing.revisionId !== expected : Boolean(trashed || expected || options.expectedRevision);
      if (mismatched) {
        const preserved = this.writeDraftVersion(drafts, candidate, ownDraft);
        await done;
        throw new RevisionConflictError({
          projectId: diagram.id,
          localRevision: options.expectedRevision ?? 0,
          remoteRevision: existing?.revision ?? 0,
          remoteRecord: existing ?? null,
          preservedDraftKey: preserved.draftKey,
          message: existing
            ? `Cambió la revisión base de «${diagram.name}» (revisión actual ${existing.revision}). Tu edición está en borradores.`
            : `El proyecto «${diagram.name}» ya no está en la biblioteca activa. Tu edición está en borradores.`,
        });
      }

      const revision = (existing?.revision ?? 0) + 1;
      const committed = { ...diagram, revision, updatedAt: now };
      const record: StoredProjectRecord = {
        id: diagram.id, schemaVersion: CURRENT_SCHEMA_VERSION, name: diagram.name,
        diagram: committed, revision, revisionId: generateUuid(),
        checksum: sha256HexSync(JSON.stringify(committed)), updatedAt: now,
        createdAt: committed.createdAt, lastSavedByTabId: this.sync.tabId,
      };
      projects.put(record);

      if (ownDraft && ownDraft.writerId === candidate.writerId &&
          ownDraft.generation <= candidate.generation &&
          ownDraft.contentChecksum === candidate.contentChecksum) {
        drafts.delete(ownDraft.draftKey);
      }
      if (adopted && options.adoptedDraft && candidate.contentChecksum === adopted.contentChecksum &&
          this.matchesDraft(adopted, options.adoptedDraft)) {
        drafts.delete(adopted.draftKey);
      }
      if (options.createSnapshotLabel) {
        const snapshot: SnapshotRecord = {
          snapshotId: generateUuid(), projectId: diagram.id, label: options.createSnapshotLabel,
          diagram: committed, revision, checksum: record.checksum, createdAt: now,
        };
        tx.objectStore(STORE_SNAPSHOTS).add(snapshot);
      }
      await done;
      this.sync.publish({ type: 'PROJECT_SAVED', projectId: diagram.id, revision, tabId: this.sync.tabId, timestamp: now });
      return record;
    });
  }

  private matchesDraft(stored: DraftRecord, identity: DraftIdentity): boolean {
    return stored.draftKey === identity.draftKey && stored.projectId === identity.projectId &&
      stored.tabId === identity.tabId && stored.writerId === identity.writerId &&
      stored.generation === identity.generation && stored.versionId === identity.versionId &&
      stored.contentChecksum === identity.contentChecksum;
  }

  private writeDraftVersion(store: IDBObjectStore, candidate: DraftRecord, existing?: DraftRecord): DraftRecord {
    if (!existing) {
      store.add(candidate);
      return candidate;
    }
    const sameLineage = existing.writerId === candidate.writerId && existing.tabId === candidate.tabId &&
      existing.projectId === candidate.projectId && existing.baseRevisionId === candidate.baseRevisionId &&
      existing.baseRevision === candidate.baseRevision;
    if (this.matchesDraft(existing, candidate) || (sameLineage &&
        (existing.generation > candidate.generation ||
         (existing.generation === candidate.generation && existing.contentChecksum === candidate.contentChecksum)))) {
      return existing;
    }
    if (sameLineage && existing.generation < candidate.generation) {
      store.put(candidate);
      return candidate;
    }
    // Equal generations with different data, or unrelated writers/bases, cannot be ordered safely.
    const fork = { ...candidate, draftKey: `${candidate.projectId}::${generateUuid()}` };
    store.add(fork);
    return fork;
  }

  prepareDraft(
    diagramInput: CircuitDiagram, baseRevision: number, generation: number,
    reason: DraftRecord['reason'] = 'edit', baseRevisionId?: string,
  ): DraftRecord {
    const diagram = migrateDiagramPayload(diagramInput, { legacyName: true });
    return {
      draftKey: this.makeDraftKey(diagram.id), projectId: diagram.id, tabId: this.sync.tabId,
      writerId: this.writerId, generation: Math.max(1, generation), versionId: generateUuid(),
      contentChecksum: sha256HexSync(JSON.stringify(diagram)),
      diagram, baseRevision, baseRevisionId, updatedAt: new Date().toISOString(), reason,
    };
  }

  saveDraft(
    diagram: CircuitDiagram, baseRevision: number, generation = 1,
    reason: DraftRecord['reason'] = 'edit', baseRevisionId?: string,
  ): Promise<DraftRecord> {
    return this.persistDraft(this.prepareDraft(diagram, baseRevision, generation, reason, baseRevisionId));
  }

  persistDraft(candidate: DraftRecord): Promise<DraftRecord> {
    return this.enqueueForProject(candidate.projectId, async () => {
      const db = await this.ensureDb();
      const tx = db.transaction(STORE_DRAFTS, 'readwrite');
      const done = transactionDone(tx);
      const store = tx.objectStore(STORE_DRAFTS);
      const existing = await requestToPromise<DraftRecord | undefined>(store.get(candidate.draftKey))
        .catch(async (err) => { await done.catch(() => undefined); throw err; });
      const stored = this.writeDraftVersion(store, candidate, existing);
      await done;
      return stored;
    });
  }

  async getDraft(projectId: string, tabId = this.sync.tabId): Promise<DraftRecord | undefined> {
    const db = await this.ensureDb();
    const key = this.makeDraftKey(projectId, tabId);
    const tx = db.transaction(STORE_DRAFTS, 'readonly');
    const draft = await requestToPromise<DraftRecord | undefined>(tx.objectStore(STORE_DRAFTS).get(key));
    await transactionDone(tx);
    return draft;
  }

  async listDrafts(projectId?: string): Promise<DraftRecord[]> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_DRAFTS, 'readonly');
    const all = await requestToPromise<DraftRecord[]>(tx.objectStore(STORE_DRAFTS).getAll());
    await transactionDone(tx);
    const filtered = projectId ? all.filter((d) => d.projectId === projectId) : all;
    return filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async discardDraft(identity: DraftIdentity): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_DRAFTS, 'readwrite');
    const done = transactionDone(tx);
    const store = tx.objectStore(STORE_DRAFTS);
    const current = await requestToPromise<DraftRecord | undefined>(store.get(identity.draftKey))
      .catch(async (err) => { await done.catch(() => undefined); throw err; });
    if (current && this.matchesDraft(current, identity)) store.delete(identity.draftKey);
    await done;
  }

  moveToTrash(projectId: string, expected: Pick<StoredProjectRecord, 'revision' | 'revisionId'>): Promise<boolean> {
    return this.enqueueForProject(projectId, async () => {
      const db = await this.ensureDb();
      const tx = db.transaction([STORE_PROJECTS, STORE_TRASH], 'readwrite');
      const done = transactionDone(tx);
      const projects = tx.objectStore(STORE_PROJECTS);
      const trash = tx.objectStore(STORE_TRASH);
      const [existing, prior] = await Promise.all([
        requestToPromise<StoredProjectRecord | undefined>(projects.get(projectId)),
        requestToPromise<TrashRecord | undefined>(trash.get(projectId)),
      ]).catch(async (err) => { await done.catch(() => undefined); throw err; });
      if (!existing) {
        await done;
        return false;
      }
      if (existing.revisionId !== expected.revisionId) {
        await done;
        throw new RevisionConflictError({
          projectId, localRevision: expected.revision, remoteRevision: existing.revision, remoteRecord: existing,
          message: `No se pudo enviar a papelera: cambió la revisión de «${existing.name}».`,
        });
      }
      const project = prior ? this.reidentifyProject(existing, generateUuid()) : existing;
      trash.add({ id: project.id, project, deletedAt: new Date().toISOString() } satisfies TrashRecord);
      projects.delete(projectId);
      await done;
      this.sync.publish({ type: 'PROJECT_TRASHED', projectId, tabId: this.sync.tabId });
      return true;
    });
  }

  private reidentifyProject(project: StoredProjectRecord, id: string): StoredProjectRecord {
    const diagram = { ...project.diagram, id };
    return { ...project, id, diagram, revisionId: generateUuid(), checksum: sha256HexSync(JSON.stringify(diagram)) };
  }

  async listTrash(): Promise<TrashRecord[]> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_TRASH, 'readonly');
    const all = await requestToPromise<TrashRecord[]>(tx.objectStore(STORE_TRASH).getAll());
    await transactionDone(tx);
    return all.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }

  /**
   * Atomically restores a project from Trash. If an active project with the same ID
   * already exists, allocates a fresh UUID so the active project is never silently overwritten.
   */
  restoreFromTrash(projectId: string): Promise<StoredProjectRecord | null> {
    return this.enqueueForProject(projectId, async () => {
      const db = await this.ensureDb();
      let restoredRecord: StoredProjectRecord | null = null;
      const now = new Date().toISOString();

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([STORE_PROJECTS, STORE_TRASH], 'readwrite');
        const projStore = tx.objectStore(STORE_PROJECTS);
        const trashStore = tx.objectStore(STORE_TRASH);

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(classifyStorageError(tx.error, 'Error al restaurar desde papelera.'));
        tx.onabort = () => reject(classifyStorageError(tx.error, 'Restauración desde papelera abortada.'));

        const trashReq = trashStore.get(projectId);
        trashReq.onsuccess = () => {
          const item = trashReq.result as TrashRecord | undefined;
          if (!item) return;

          const activeReq = projStore.get(projectId);
          activeReq.onsuccess = () => {
            const collision = activeReq.result as StoredProjectRecord | undefined;
            const targetId = collision ? generateUuid() : item.project.id;
            const targetName = collision ? `${item.project.name} (Restaurado)` : item.project.name;
            const nextRev = collision ? 1 : item.project.revision + 1;
            const diagram: CircuitDiagram = {
              ...cloneDiagram(item.project.diagram),
              id: targetId,
              name: targetName,
              revision: nextRev,
              updatedAt: now,
            };
            const checksum = sha256HexSync(JSON.stringify(diagram));
            const restored: StoredProjectRecord = {
              id: targetId,
              schemaVersion: diagram.schemaVersion,
              name: targetName,
              diagram,
              revision: nextRev,
              revisionId: generateUuid(),
              checksum,
              updatedAt: now,
              createdAt: item.project.createdAt,
              lastSavedByTabId: this.sync.tabId,
            };
            projStore.add(restored);
            trashStore.delete(projectId);
            restoredRecord = restored;
          };
        };
      });

      if (restoredRecord) {
        this.sync.publish({
          type: 'PROJECT_RESTORED',
          projectId: (restoredRecord as StoredProjectRecord).id,
          tabId: this.sync.tabId,
        });
      }
      return restoredRecord;
    });
  }

  async deleteFromTrashPermanently(projectId: string): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_TRASH, 'readwrite');
    tx.objectStore(STORE_TRASH).delete(projectId);
    await transactionDone(tx);
  }

  async listSnapshots(projectId?: string): Promise<SnapshotRecord[]> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
    const all = await requestToPromise<SnapshotRecord[]>(tx.objectStore(STORE_SNAPSHOTS).getAll());
    await transactionDone(tx);
    return (projectId ? all.filter((s) => s.projectId === projectId) : all).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
  }

  /**
   * Exports a point-in-time consistent portable backup bundle using a SINGLE `readonly`
   * transaction across projects, trash, snapshots, and drafts.
   */
  async listQuarantine(): Promise<QuarantinedRecord[]> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_QUARANTINE, 'readonly');
    const done = transactionDone(tx);
    const records = await requestToPromise<QuarantinedRecord[]>(tx.objectStore(STORE_QUARANTINE).getAll())
      .catch(async (err) => { await done.catch(() => undefined); throw err; });
    await done;
    return records;
  }

  private async readBackup(includeDrafts: boolean): Promise<BackupBundle> {
    const db = await this.ensureDb();
    const stores = [STORE_PROJECTS, STORE_TRASH, STORE_SNAPSHOTS, STORE_META, ...(includeDrafts ? [STORE_DRAFTS] : [])];
    const tx = db.transaction(stores, 'readonly');
    const done = transactionDone(tx);
    const read = <T>(store: string) => requestToPromise<T[]>(tx.objectStore(store).getAll());
    const [projects, trash, snapshots, metadata, drafts] = await Promise.all([
      read<StoredProjectRecord>(STORE_PROJECTS), read<TrashRecord>(STORE_TRASH),
      read<SnapshotRecord>(STORE_SNAPSHOTS), read<LibraryMetadata>(STORE_META),
      includeDrafts ? read<DraftRecord>(STORE_DRAFTS) : undefined,
    ]).catch(async (err) => { await done.catch(() => undefined); throw err; });
    await done;
    const body = { projects, trash, snapshots, ...(drafts ? { drafts } : {}),
      metadata: metadata.filter(({ key }) => key.startsWith('library:')) };
    return {
      format: 'ohmnia-backup', bundleVersion: 3, exportedAt: new Date().toISOString(),
      appVersion: APP_VERSION, encrypted: false, checksum: sha256HexSync(JSON.stringify(body)), ...body,
    };
  }

  private async prepareBackup(bundle: BackupBundle, passphrase?: string): Promise<PortableBackupPayload> {
    assertBackupSize(JSON.stringify(bundle), MAX_BACKUP_JSON_BYTES);
    await validateBackupBundle(bundle);
    const output = passphrase ? await encryptBackupBundle(bundle, passphrase) : bundle;
    assertBackupSize(JSON.stringify(output), output.encrypted ? MAX_ENCRYPTED_FILE_BYTES : MAX_BACKUP_JSON_BYTES);
    return output;
  }

  async exportBackup(options: { passphrase?: string; includeDrafts?: boolean } = {}): Promise<PortableBackupPayload> {
    return this.prepareBackup(await this.readBackup(options.includeDrafts !== false), options.passphrase);
  }

  /** Oversized libraries can be recovered as independently restorable parts. */
  async exportBackupParts(passphrase?: string): Promise<PortableBackupPayload[]> {
    const backup = await this.readBackup(true);
    const parts: BackupBundle[] = [];
    let part = this.emptyPart(backup);
    // Reserve room for the format header and separators; each file is validated again before download.
    let bytes = 4096;
    const encode = new TextEncoder();
    const append = <K extends 'projects' | 'trash' | 'snapshots' | 'drafts' | 'metadata'>(key: K, items: NonNullable<BackupBundle[K]>) => {
      for (const item of items) {
        const size = encode.encode(JSON.stringify(item)).byteLength + 1;
        if (bytes + size > MAX_BACKUP_JSON_BYTES && bytes > 4096) {
          parts.push(part);
          part = this.emptyPart(backup);
          bytes = 4096;
        }
        (part[key]! as typeof item[]).push(item);
        bytes += size;
      }
    };
    append('projects', backup.projects);
    append('trash', backup.trash);
    append('snapshots', backup.snapshots);
    append('drafts', backup.drafts ?? []);
    append('metadata', backup.metadata ?? []);
    parts.push(part);
    const output: PortableBackupPayload[] = [];
    const setId = generateUuid();
    for (const [index, fragment] of parts.entries()) {
      if (parts.length > 1) fragment.part = { setId, index: index + 1, count: parts.length };
      const { projects, trash, snapshots, drafts, metadata, part } = fragment;
      fragment.checksum = sha256HexSync(JSON.stringify({ projects, trash, snapshots, drafts, metadata, part }));
      output.push(await this.prepareBackup(fragment, passphrase));
    }
    return output;
  }

  private emptyPart(backup: BackupBundle): BackupBundle {
    return { ...backup, projects: [], trash: [], snapshots: [], drafts: [], metadata: [] };
  }

  async restoreBackup(
    rawJsonText: string,
    options: {
      passphrase?: string;
      mode?: 'merge' | 'replace';
      collisionStrategy?: RestoreCollisionStrategy;
      confirmDestructive?: boolean;
    } = {},
  ): Promise<RestoreSummary> {
    const size = assertBackupSize(rawJsonText, MAX_ENCRYPTED_FILE_BYTES);
    const mode = options.mode ?? 'merge';
    if (mode === 'replace' && options.confirmDestructive !== true) {
      throw new Error('La restauración destructiva (reemplazar biblioteca completa) requiere confirmación explícita del usuario.');
    }

    assertBackupJsonDepth(rawJsonText);
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJsonText);
    } catch {
      if (size > MAX_BACKUP_JSON_BYTES) assertBackupSize(rawJsonText, MAX_BACKUP_JSON_BYTES);
      throw new Error('El archivo no contiene JSON válido.');
    }
    if (!parsed || typeof parsed !== 'object') throw new Error('Contenido de copia de seguridad inválido.');

    const header = parsed as Record<string, unknown>;
    let bundle: unknown = parsed;
    if (header.encrypted === true) {
      bundle = await decryptBackupEnvelope(parsed, options.passphrase ?? '');
    } else {
      if (size > MAX_BACKUP_JSON_BYTES) assertBackupSize(rawJsonText, MAX_BACKUP_JSON_BYTES);
      if (header.format === undefined && Array.isArray(header.components) && Array.isArray(header.wires)) {
        if (mode === 'replace') throw new Error('Un circuito individual se importa sin reemplazar la biblioteca.');
        bundle = { format: 'ohmnia-backup', encrypted: false, projects: [header] };
      }
    }
    const incoming = await validateBackupBundle(bundle);
    if (incoming.part && mode !== 'merge') throw new Error('Importa cada parte en orden con la opción Combinar.');
    const strategy = incoming.part ? 'reject' : options.collisionStrategy ?? 'keep_both';
    const summary = await this.restoreRecords(incoming, mode, strategy);
    this.sync.publish({ type: 'BACKUP_IMPORTED', tabId: this.sync.tabId });
    return summary;
  }

  private async restoreRecords(incoming: BackupBundle, mode: 'merge' | 'replace', strategy: RestoreCollisionStrategy): Promise<RestoreSummary> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_PROJECTS, STORE_TRASH, STORE_SNAPSHOTS, STORE_DRAFTS, STORE_META], 'readwrite');
    const done = transactionDone(tx);
    const projects = tx.objectStore(STORE_PROJECTS);
    const trash = tx.objectStore(STORE_TRASH);
    const snapshots = tx.objectStore(STORE_SNAPSHOTS);
    const drafts = tx.objectStore(STORE_DRAFTS);
    const metadata = tx.objectStore(STORE_META);

    const read = async <T>(store: IDBObjectStore, keys: Iterable<string>) => {
      const entries = new Map<string, T>();
      const unique = [...new Set(keys)];
      for (let offset = 0; offset < unique.length; offset += 64) {
        await Promise.all(unique.slice(offset, offset + 64).map(async key => {
          const record = await requestToPromise<T | undefined>(store.get(key));
          if (record !== undefined) entries.set(key, record);
        }));
      }
      return entries;
    };
    const merging = mode === 'merge';
    const projectIds = merging ? [...incoming.projects.map(p => p.id), ...incoming.trash.map(p => p.id)] : [];
    const snapshotIds = merging ? incoming.snapshots.map(s => s.snapshotId) : [];
    const metadataKeys = merging ? (incoming.metadata ?? []).map(m => m.key) : [];
    const part = incoming.part;
    if (part) metadataKeys.push('recovery:' + part.setId);
    const [saved, deleted, histories, settings, oldMetadataKeys] = await Promise.all([
      read<StoredProjectRecord>(projects, projectIds), read<TrashRecord>(trash, projectIds),
      read<SnapshotRecord>(snapshots, snapshotIds), read<LibraryMetadata>(metadata, metadataKeys),
      merging ? Promise.resolve([]) : requestToPromise<IDBValidKey[]>(metadata.getAllKeys()),
    ]).catch(async (err) => { await done.catch(() => undefined); throw err; });
    const summary: RestoreSummary = {
      restoredProjects: 0, renamedCollisions: 0, skippedCollisions: 0, restoredTrash: 0,
      restoredSnapshots: 0, restoredDrafts: 0, restoredMetadata: 0,
    };
    const mapped = new Map<string, StoredProjectRecord>();
    const skipped = new Set<string>();

    function decide(identical: boolean, key: string, policy = strategy): boolean {
      if (!identical && policy === 'reject') throw new Error(`Colisión de identificador en ${key}. Restauración cancelada.`);
      if (identical || policy === 'skip') {
        summary.skippedCollisions++;
        return false;
      }
      summary.renamedCollisions++;
      return true;
    }

    try {
      if (part) {
        const key = `recovery:${part.setId}`;
        const previous = settings.get(key)?.value as { count: number; index: number } | undefined;
        if (part.index !== (previous?.index ?? 0) + 1 || (previous && previous.count !== part.count)) {
          throw new Error('La parte no sigue el orden de restauración de este conjunto.');
        }
        metadata.put({ key, value: { count: part.count, index: part.index } });
      }
      if (mode === 'replace') {
        projects.clear();
        trash.clear();
        snapshots.clear();
        for (const key of oldMetadataKeys) {
          if (typeof key === 'string' && (key.startsWith('library:') || key.startsWith('recovery:'))) metadata.delete(key);
        }
        saved.clear();
        deleted.clear();
        histories.clear();
        settings.clear();
        // Keep local drafts, including edits from sessions still open on the old library.
        strategy = 'keep_both';
      }

      for (const source of incoming.projects) {
        const existing = saved.get(source.id);
        const collision = existing ?? deleted.get(source.id)?.project;
        if (collision && !decide(existing?.checksum === source.checksum, source.id)) {
          if (existing?.checksum === source.checksum) mapped.set(source.id, existing);
          else skipped.add(source.id);
          continue;
        }
        const renamed = collision ? { ...source, name: `${source.name} (Importado)`,
          diagram: { ...source.diagram, name: `${source.name} (Importado)` } } : source;
        const target = this.reidentifyProject(renamed, collision ? generateUuid() : source.id);
        projects.add(target);
        saved.set(target.id, target);
        mapped.set(source.id, target);
        summary.restoredProjects++;
      }

      for (const record of incoming.trash) {
        const existing = deleted.get(record.id);
        const collision = existing?.project ?? saved.get(record.id);
        if (collision && !decide(existing?.project.checksum === record.project.checksum, record.id)) {
          if (!mapped.has(record.id) && existing?.project.checksum !== record.project.checksum) skipped.add(record.id);
          continue;
        }
        const project = this.reidentifyProject(record.project, collision ? generateUuid() : record.id);
        if (!mapped.has(record.id) && !skipped.has(record.id)) mapped.set(record.id, project);
        trash.add({ ...record, id: project.id, project });
        deleted.set(project.id, { ...record, id: project.id, project });
        summary.restoredTrash++;
      }

      for (const record of incoming.snapshots) {
        if (skipped.has(record.projectId)) continue;
        const projectId = mapped.get(record.projectId)?.id ?? record.projectId;
        const diagram = { ...record.diagram, id: projectId };
        const checksum = sha256HexSync(JSON.stringify(diagram));
        const existing = histories.get(record.snapshotId);
        if (existing && !decide(existing.checksum === checksum && existing.label === record.label, record.snapshotId)) continue;
        const target = { ...record, snapshotId: existing ? generateUuid() : record.snapshotId, projectId, diagram, checksum };
        snapshots.add(target);
        histories.set(target.snapshotId, target);
        summary.restoredSnapshots++;
      }

      const incomingProjects = new Map(incoming.projects.map((p) => [p.id, p]));
      for (const record of incoming.drafts ?? []) {
        if (skipped.has(record.projectId)) continue;
        const targetProject = mapped.get(record.projectId);
        const projectId = targetProject?.id ?? record.projectId;
        const diagram = { ...record.diagram, id: projectId };
        const contentChecksum = sha256HexSync(JSON.stringify(diagram));
        const draftKey = projectId === record.projectId ? record.draftKey : this.makeDraftKey(projectId, record.tabId);
        const existing = await requestToPromise<DraftRecord | undefined>(drafts.get(draftKey));
        if (existing && !decide(this.matchesDraft(existing, { ...record, draftKey, projectId, contentChecksum }), draftKey)) continue;
        // Transported drafts can target a local revision only if the matching base was imported with them.
        const source = incomingProjects.get(record.projectId);
        const baseRevisionId = targetProject && source && record.baseRevisionId === source.revisionId
          ? targetProject.revisionId : undefined;
        const result = {
          ...record, draftKey: existing ? this.makeDraftKey(projectId, generateUuid()) : draftKey,
          projectId, versionId: generateUuid(), diagram, contentChecksum, baseRevisionId,
        };
        drafts.add(result);
        summary.restoredDrafts++;
      }

      for (const record of incoming.metadata ?? []) {
        const existing = settings.get(record.key);
        if (existing && !decide(JSON.stringify(existing.value) === JSON.stringify(record.value), record.key)) continue;
        const result = existing ? { ...record, key: `library:${generateUuid()}` } : record;
        metadata.add(result);
        settings.set(result.key, result);
        summary.restoredMetadata++;
      }
    } catch (err) {
      try { tx.abort(); } catch { /* IndexedDB may already have aborted. */ }
      await done.catch(() => undefined);
      throw err;
    }
    await done;
    return summary;
  }

  onSyncEvent(cb: (msg: SyncEventMessage) => void): () => void {
    return this.sync.subscribe(cb);
  }
}
