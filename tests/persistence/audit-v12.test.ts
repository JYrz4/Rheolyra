import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createEmptyDiagram } from '../../src/core/model/factory.ts';
import { openOhmniaDatabase, transactionDone } from '../../src/persistence/db.ts';
import { DB_NAME, STORE_META, STORE_PROJECTS, STORE_SNAPSHOTS, STORE_TRASH } from '../../src/persistence/migrations.ts';
import { sha256HexSync } from '../../src/persistence/sha256.ts';
import { OhmniaRepository, RevisionConflictError } from '../../src/persistence/repository.ts';

async function withRepositories(run: (a: OhmniaRepository, b: OhmniaRepository, factory: IDBFactory) => Promise<void>) {
  const factory = new IDBFactory();
  const a = new OhmniaRepository({ factory, tabId: 'a' }), b = new OhmniaRepository({ factory, tabId: 'b' });
  try { await run(a, b, factory); } finally { a.close(); b.close(); }
}

describe('Regresiones independientes de conservación', () => {
  it('compara generaciones dentro de la transacción de conflicto', () => withRepositories(async (a, b) => {
    const first = await a.saveProject(createEmptyDiagram('Base'));
    await b.saveProject({ ...first.diagram, name: 'Remoto' }, { expectedRevisionId: first.revisionId });
    const latest = await a.saveDraft({ ...first.diagram, name: 'Generación 2' }, 1, 2, 'edit', first.revisionId);
    await expect(a.saveProject({ ...first.diagram, name: 'Generación 1' }, {
      expectedRevision: 1, expectedRevisionId: first.revisionId, committedGeneration: 1,
    })).rejects.toBeInstanceOf(RevisionConflictError);
    expect(await a.getDraft(first.id)).toEqual(latest);
    await a.saveDraft({ ...first.diagram, name: 'Otra versión de generación 2' }, 1, 2, 'edit', first.revisionId);
    expect((await a.listDrafts(first.id)).map((d) => d.diagram.name)).toEqual(expect.arrayContaining([
      'Generación 2', 'Otra versión de generación 2',
    ]));
  }));

  it('sólo consume la versión adoptada que sigue siendo idéntica', () => withRepositories(async (a, b) => {
    const d = createEmptyDiagram('Adoptada por B');
    const old = await a.saveDraft(d, 0, 1);
    const latest = await a.saveDraft({ ...d, name: 'Nueva de A' }, 0, 2);
    await b.saveProject(old.diagram, { adoptedDraft: old });
    expect(await a.getDraft(d.id)).toEqual(latest);
    await a.discardDraft(old);
    expect(await a.getDraft(d.id)).toEqual(latest);
    const saved = (await b.getProject(d.id))!;
    await b.saveProject({ ...saved.diagram, name: 'Otro contenido' }, {
      expectedRevisionId: saved.revisionId, adoptedDraft: latest,
    });
    expect(await a.getDraft(d.id)).toEqual(latest);
  }));

  it('conserva ambos y rechaza colisiones auxiliares de forma atómica', () => withRepositories(async (a, b, factory) => {
    const d = createEmptyDiagram('Borrador antiguo');
    await a.saveDraft(d, 0, 1);
    const base = await a.saveProject(createEmptyDiagram('En papelera'), { createSnapshotLabel: 'Antes' });
    await a.moveToTrash(base.id, base);
    const db = await openOhmniaDatabase({ factory });
    let tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key: 'library:etiqueta', value: 'Antigua' });
    await transactionDone(tx);
    const copy = JSON.stringify(await a.exportBackup());
    await a.saveDraft({ ...d, name: 'Borrador reciente' }, 0, 5);
    const t = (await a.listTrash())[0]!;
    const s = (await a.listSnapshots())[0]!;
    tx = db.transaction([STORE_TRASH, STORE_SNAPSHOTS, STORE_META], 'readwrite');
    const localTrash = { ...t.project.diagram, name: 'Local' };
    tx.objectStore(STORE_TRASH).put({ ...t, project: { ...t.project, name: localTrash.name, diagram: localTrash, checksum: sha256HexSync(JSON.stringify(localTrash)) } });
    tx.objectStore(STORE_SNAPSHOTS).put({ ...s, label: 'Local' });
    tx.objectStore(STORE_META).put({ key: 'library:etiqueta', value: 'Reciente' });
    await transactionDone(tx);
    db.close();
    await expect(b.restoreBackup(copy, { collisionStrategy: 'reject' })).rejects.toThrow('Colisión');
    expect((await a.listDrafts(d.id)).map((d) => d.generation)).toEqual([5]);
    const result = await b.restoreBackup(copy, { collisionStrategy: 'keep_both' });
    expect(result.restoredDrafts).toBe(1);
    expect(result.restoredSnapshots).toBe(1);
    expect(result.restoredTrash).toBe(1);
    expect((await a.listTrash()).map(({ project }) => project.name)).toEqual(expect.arrayContaining(['Local', 'En papelera']));
    expect(result.restoredMetadata).toBe(1);
    const imported = (await a.listTrash()).find(({ project }) => project.name === 'En papelera')!;
    expect((await a.listSnapshots()).some((snapshot) => snapshot.label === 'Antes' && snapshot.projectId === imported.id)).toBe(true);
    expect((await a.listDrafts(d.id)).map((draft) => draft.generation).sort()).toEqual([1, 5]);
  }));

  it('separa un proyecto importado de su homónimo en papelera', () => withRepositories(async (a, b) => {
    const active = await a.saveProject(createEmptyDiagram('Activo'));
    const copy = JSON.stringify(await a.exportBackup());
    await a.moveToTrash(active.id, active);
    await expect(b.restoreBackup(copy, { collisionStrategy: 'reject' })).rejects.toThrow('Colisión');
    expect(await b.getProject(active.id)).toBeUndefined();
    expect((await b.restoreBackup(copy, { collisionStrategy: 'keep_both' })).renamedCollisions).toBe(1);
    expect(await b.getProject(active.id)).toBeUndefined();
    expect((await b.listTrash())[0]?.id).toBe(active.id);
  }));

  it('bloquea ABA aunque el contenido reemplazado repita revisión y fecha', () => withRepositories(async (a, b) => {
    const initial = await a.saveProject(createEmptyDiagram('Anterior'));
    await b.restoreBackup(JSON.stringify({ format: 'ohmnia-backup', encrypted: false,
      projects: [{ diagram: { ...initial.diagram, name: 'Restaurado' } }], trash: [], snapshots: [] }),
    { mode: 'replace', confirmDestructive: true });
    const stored = (await b.getProject(initial.id))!;
    expect(stored.revision).toBe(initial.revision);
    expect(stored.revisionId).not.toBe(initial.revisionId);
    await expect(a.saveProject({ ...initial.diagram, name: 'Obsoleto' }, {
      expectedRevision: initial.revision, expectedRevisionId: initial.revisionId,
    })).rejects.toBeInstanceOf(RevisionConflictError);
    expect((await b.getProject(initial.id))!.name).toBe('Restaurado');
    expect((await a.getDraft(initial.id))!.diagram.name).toBe('Obsoleto');
  }));

  it('recupera bibliotecas por encima del antiguo límite de registros', () => withRepositories(async (a, b) => {
    const first = createEmptyDiagram('ñ'.repeat(202));
    for (let i = 0; i < 501; i++) await a.saveProject({ ...first, id: `audit-${i}` });
    const parts = await a.exportBackupParts();
    expect(parts).toHaveLength(1);
    expect((await b.restoreBackup(JSON.stringify(parts[0]), { mode: 'replace', confirmDestructive: true })).restoredProjects).toBe(501);
    expect((await a.restoreBackup(JSON.stringify(first))).restoredProjects).toBe(1);
  }));

  it('valida partes grandes, su orden y los metadatos restituidos', () => withRepositories(async (a, _b, factory) => {
    const db = await openOhmniaDatabase({ factory });
    const tx = db.transaction(STORE_META, 'readwrite');
    for (let i = 0; i < 3; i++) tx.objectStore(STORE_META).add({ key: 'library:prueba-' + i, value: 'ñ'.repeat(2_900_000) });
    await transactionDone(tx);
    db.close();
    await expect(a.exportBackup()).rejects.toThrow('límite máximo');
    const parts = await a.exportBackupParts();
    expect(parts).toHaveLength(2);
    // A separate library makes the recovery deterministic even when identities collide.
    const empty = new OhmniaRepository({ factory, dbName: 'recovery-target', tabId: 'target' });
    try {
      await expect(empty.restoreBackup(JSON.stringify(parts[1]))).rejects.toThrow('orden');
      expect((await empty.restoreBackup(JSON.stringify(parts[0]))).restoredMetadata).toBe(2);
      expect((await empty.restoreBackup(JSON.stringify(parts[1]))).restoredMetadata).toBe(1);
      expect((await empty.exportBackupParts())).toHaveLength(2);
    } finally { empty.close(); }
  }));

  it('R05: una entrada antigua corrupta no impide abrir los ejercicios válidos', async () => {
    const factory = new IDBFactory();
    const old = await openOhmniaDatabase({ factory, version: 3 });
    const tx = old.transaction(STORE_PROJECTS, 'readwrite');
    const good = createEmptyDiagram('Válido');
    tx.objectStore(STORE_PROJECTS).add({ id: good.id, diagram: good });
    tx.objectStore(STORE_PROJECTS).add({ id: 'historico-corrupto', diagram: {} });
    await transactionDone(tx);
    old.close();
    const repo = new OhmniaRepository({ factory });
    try {
      expect((await repo.listProjects()).map((p) => p.name)).toEqual(['Válido']);
      expect(await repo.listQuarantine()).toEqual([expect.objectContaining({ key: 'historico-corrupto' })]);
    } finally { repo.close(); }
  });

  it('reabre la conexión que otra pestaña obligó a cerrar', async () => {
    const factory = new IDBFactory();
    const repo = new OhmniaRepository({ factory, tabId: 'a' });
    try {
      await repo.saveProject(createEmptyDiagram('Anterior'));
      await new Promise<void>((resolve, reject) => {
        const request = factory.deleteDatabase(DB_NAME); // Fires versionchange, which closes the connection.
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
      const saved = await repo.saveProject(createEmptyDiagram('Posterior'));
      expect((await repo.listProjects()).map(p => p.id)).toEqual([saved.id]);
    } finally { repo.close(); }
  });
});
