import { createAcExample } from '../../src/core/model/ac.ts';
import { analyzeAcCircuit } from '../../src/core/math/acCircuit.ts';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createComponent, createEmptyDiagram, createJunction, createWire } from '../../src/core/model/factory.ts';
import { openOhmniaDatabase, transactionDone } from '../../src/persistence/db.ts';
import { STORE_PROJECTS } from '../../src/persistence/migrations.ts';
import { OhmniaRepository, RevisionConflictError } from '../../src/persistence/repository.ts';

function makeSampleDiagram(name = 'Circuito Persistencia') {
  const d = createEmptyDiagram(name);
  const v = createComponent('voltage_source', 100, 180, [], { designator: 'V1', value: 12, displayUnit: 'V', rotation: 90 });
  const r = createComponent('resistor', 240, 180, [v], { designator: 'R1', value: 4700, displayUnit: 'kΩ', rotation: 90 });
  const g = createComponent('ground', 100, 240, [v, r]);
  d.components = [v, r, g];
  d.wires = [
    createWire([{ x: 100, y: 140 }, { x: 240, y: 140 }], { componentId: v.id, terminalId: 'a' }, { componentId: r.id, terminalId: 'a' }),
    createWire([{ x: 100, y: 220 }, { x: 240, y: 220 }], { componentId: v.id, terminalId: 'b' }, { componentId: r.id, terminalId: 'b' }),
  ];
  d.junctions = [createJunction(100, 220)];
  return d;
}

describe('Persistence, Cross-Tab Integrity, Crypto & Migrations', () => {
  it('persists and reopens projects preserving topology, coordinates, values, and units', async () => {
    const idb = new IDBFactory();
    const dbName = 'ohmnia_test_reopen';

    const repo1 = new OhmniaRepository({ factory: idb, dbName, tabId: 'tab-1' });
    await repo1.init();
    const orig = makeSampleDiagram('Ensayo Reapertura');
    const saved = await repo1.saveProject(orig);
    expect(saved.revision).toBe(1);
    repo1.close();

    const repo2 = new OhmniaRepository({ factory: idb, dbName, tabId: 'tab-2' });
    await repo2.init();
    const loaded = await repo2.getProject(orig.id);
    expect(loaded).toBeDefined();
    expect(loaded!.name).toBe('Ensayo Reapertura');
    expect(loaded!.diagram.components).toHaveLength(3);
    expect(loaded!.diagram.components[1]!.value).toBe(4700);
    expect(loaded!.diagram.components[1]!.displayUnit).toBe('kΩ');
    expect(loaded!.diagram.wires).toHaveLength(2);
    expect(loaded!.diagram.junctions).toHaveLength(1);
    repo2.close();
  });

  it('round-trips an AC project, its snapshot and a draft through a library backup', async () => {
    const source = new OhmniaRepository({ factory: new IDBFactory(), dbName: 'ac-source' });
    const target = new OhmniaRepository({ factory: new IDBFactory(), dbName: 'ac-target' });
    try {
      await source.init();
      await target.init();
      const original = createAcExample(3);
      original.acFrequencyHz = 123;
      original.components[0]!.phaseDeg = -35;
      await source.saveProject(original, { createSnapshotLabel: 'Referencia AC' });
      const draft = structuredClone(original);
      draft.acFrequencyHz = 987;
      await source.saveDraft(draft, 1);
      const backup = await source.exportBackup({ includeDrafts: true });
      await target.restoreBackup(JSON.stringify(backup), { mode: 'merge' });
      const reopened = (await target.getProject(original.id))!.diagram;
      expect(reopened.acFrequencyHz).toBe(123);
      expect(reopened.components[0]).toMatchObject({ type: 'ac_voltage_source', phaseDeg: -35 });
      expect(reopened.wires).toEqual(original.wires);
      expect(reopened.junctions).toEqual(original.junctions);
      expect(analyzeAcCircuit(reopened).kind).toBe('ready');
      expect((await target.listSnapshots())[0]!.diagram.acFrequencyHz).toBe(123);
      expect((await target.listDrafts())[0]!.diagram.acFrequencyHz).toBe(987);
    } finally {
      source.close();
      target.close();
    }
  });

  it('recovers drafts after abrupt close before saving and clears draft upon commit', async () => {
    const idb = new IDBFactory();
    const dbName = 'ohmnia_test_draft';

    const repo1 = new OhmniaRepository({ factory: idb, dbName, tabId: 'tab-A' });
    await repo1.init();
    const d = makeSampleDiagram('Borrador');
    await repo1.saveDraft(d, 0);
    repo1.close(); // Simulate crash / abrupt close

    const repo2 = new OhmniaRepository({ factory: idb, dbName, tabId: 'tab-B' });
    await repo2.init();
    const drafts = await repo2.listDrafts();
    expect(drafts).toHaveLength(1);
    expect(drafts[0]!.diagram.name).toBe('Borrador');

    // Commit recovered draft passing its adopted draftKey -> orphaned draft should be cleared atomically
    await repo2.saveProject(drafts[0]!.diagram, { adoptedDraft: drafts[0]! });
    const remainingDrafts = await repo2.listDrafts();
    expect(remainingDrafts).toHaveLength(0);
    repo2.close();
  });

  it('prevents silent overwrites between two simultaneous tabs via optimistic revision checks', async () => {
    const idb = new IDBFactory();
    const dbName = 'ohmnia_test_conflict';

    const tab1 = new OhmniaRepository({ factory: idb, dbName, tabId: 'tab-1' });
    const tab2 = new OhmniaRepository({ factory: idb, dbName, tabId: 'tab-2' });
    await tab1.init();
    await tab2.init();

    const base = makeSampleDiagram('Compartido');
    const rev1 = await tab1.saveProject(base);
    expect(rev1.revision).toBe(1);

    // Tab 1 edits and saves rev 2
    const d1 = structuredClone(rev1.diagram);
    d1.components[1]!.value = 1000;
    const rev2 = await tab1.saveProject(d1, { expectedRevision: 1, expectedRevisionId: rev1.revisionId });
    expect(rev2.revision).toBe(2);

    // Tab 2 still holds rev 1 and tries to save -> MUST throw RevisionConflictError instead of silently overwriting!
    const d2 = structuredClone(rev1.diagram);
    d2.components[1]!.value = 9999;
    await expect(tab2.saveProject(d2, { expectedRevision: 1, expectedRevisionId: rev1.revisionId })).rejects.toBeInstanceOf(RevisionConflictError);

    // Verify Tab 1's value (1000) is intact
    const current = await tab1.getProject(base.id);
    expect(current!.diagram.components[1]!.value).toBe(1000);

    // Explicit forceOverwrite succeeds when user confirms
    const rev3 = await tab2.saveProject(d2, { expectedRevision: rev2.revision, expectedRevisionId: rev2.revisionId });
    expect(rev3.revision).toBe(3);
    expect(rev3.diagram.components[1]!.value).toBe(9999);

    tab1.close();
    tab2.close();
  });

  it('handles rapid sequential edits, trash restore, plain & encrypted backups, and rejects corrupt files atomically', async () => {
    const idb = new IDBFactory();
    const dbName = 'ohmnia_test_backup';
    const repo = new OhmniaRepository({ factory: idb, dbName });
    await repo.init();

    const d = makeSampleDiagram('Proyecto Valioso');
    let revision = await repo.saveProject(d);
    for (let i = 1; i <= 15; i++) {
      d.components[1]!.value = 100 * i;
      revision = await repo.saveProject(d, { expectedRevision: revision.revision, expectedRevisionId: revision.revisionId });
    }
    expect(revision.revision).toBe(16);

    // Export plain & encrypted backups
    const plainJson = JSON.stringify(await repo.exportBackup());
    const encJson = JSON.stringify(await repo.exportBackup({ passphrase: 'clave-segura-ohmnia' }));

    // Wrong password must fail
    await expect(repo.restoreBackup(encJson, { passphrase: 'clave-incorrecta', mode: 'replace' })).rejects.toThrow();

    // Corrupt / partially invalid backup must fail BEFORE touching existing DB
    const corrupt = JSON.parse(plainJson);
    corrupt.projects[0].diagram.components[0].value = 'NOT_A_NUMBER';
    await expect(repo.restoreBackup(JSON.stringify(corrupt), { mode: 'replace' })).rejects.toThrow();
    const stillIntact = await repo.getProject(d.id);
    expect(stillIntact?.diagram.components[1]!.value).toBe(1500);

    // Soft delete -> trash -> restore
    await repo.moveToTrash(d.id, (await repo.getProject(d.id))!);
    expect(await repo.getProject(d.id)).toBeUndefined();
    expect(await repo.listTrash()).toHaveLength(1);
    await repo.restoreFromTrash(d.id);
    expect(await repo.getProject(d.id)).toBeDefined();

    // Replace from valid encrypted backup
    await repo.moveToTrash(d.id, (await repo.getProject(d.id))!);
    await repo.deleteFromTrashPermanently(d.id);
    expect(await repo.listProjects()).toHaveLength(0);

    const restored = await repo.restoreBackup(encJson, {
      passphrase: 'clave-segura-ohmnia',
      mode: 'replace',
      confirmDestructive: true,
    });
    expect(restored.restoredProjects).toBe(1);
    expect((await repo.getProject(d.id))?.diagram.components[1]!.value).toBe(1500);

    repo.close();
  });

  it('preserves existing v1 projects across IndexedDB v1 -> v2 schema upgrade migration', async () => {
    const idb = new IDBFactory();
    const dbName = 'ohmnia_test_migration';

    // Open at v1 and insert a v1-shaped project
    const dbV1 = await openOhmniaDatabase({ factory: idb, dbName, version: 1 });
    const dV1 = makeSampleDiagram('Proyecto V1');
    dV1.schemaVersion = 1;
    const tx = dbV1.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).put({
      id: dV1.id,
      schemaVersion: 1,
      name: dV1.name,
      diagram: dV1,
      revision: 1,
      checksum: '',
      updatedAt: dV1.updatedAt,
      createdAt: dV1.createdAt,
    });
    await transactionDone(tx);
    dbV1.close();

    // Reopen with v2 repository
    const repoV2 = new OhmniaRepository({ factory: idb, dbName });
    await repoV2.init();
    const migrated = await repoV2.getProject(dV1.id);
    expect(migrated).toBeDefined();
    expect(migrated!.schemaVersion).toBe(3);
    expect(migrated!.diagram.schemaVersion).toBe(3);
    expect(migrated!.diagram.components).toHaveLength(3);
    repoV2.close();
  });
});
