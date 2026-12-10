import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { inspectEditorGeometry } from '../../src/core/model/geometryBudget.ts';
import { OhmniaRepository } from '../../src/persistence/repository.ts';
import { validateBackupBundle, validateAndNormalizeProjectRecordSync } from '../../src/persistence/validator.ts';
import { crossingGrid, disjointElbows, resistorMesh } from '../fixtures/geometry.ts';

it.each(['merge', 'replace'] as const)('restores a mixed library intact in %s mode', async (mode) => {
  const source = new OhmniaRepository({ factory: new IDBFactory(), tabId: 'source' });
  const target = new OhmniaRepository({ factory: new IDBFactory(), tabId: 'target' });
  try {
    const elbows = disjointElbows();
    const base = await source.saveProject(elbows, { createSnapshotLabel: 'Malla anterior' });
    const trashed = await source.saveProject(resistorMesh());
    await source.moveToTrash(trashed.id, trashed);
    const original = await validateBackupBundle(await source.exportBackup());
    const dense = crossingGrid(200, 200);
    const heavy = disjointElbows(1001);
    expect(inspectEditorGeometry(dense).kind).toBe('bridges');
    expect(inspectEditorGeometry(heavy).kind).toBe('work');
    await expect(source.saveProject(dense)).rejects.toThrow(/representación de cruces/);
    await expect(source.saveProject(heavy)).rejects.toThrow(/presupuesto de geometría/);

    const draft = await source.saveDraft({ ...dense, id: base.id }, base.revision, 1, 'edit', base.revisionId);
    const record = original.trash[0]!;
    const deleted = validateAndNormalizeProjectRecordSync({ ...heavy, id: record.id });
    const snapshot = original.snapshots[0]!;
    const payload = {
      ...original, checksum: '',
      projects: [...original.projects, validateAndNormalizeProjectRecordSync(heavy)],
      trash: [{ ...record, project: deleted }],
      snapshots: [{ ...snapshot, checksum: '', diagram: { ...dense, id: snapshot.projectId } }],
      drafts: [draft],
    };
    expect(await target.restoreBackup(JSON.stringify(payload), { mode, confirmDestructive: true })).toMatchObject({
      restoredProjects: 2, restoredTrash: 1, restoredSnapshots: 1, restoredDrafts: 1,
    });
    const restored = await validateBackupBundle(await target.exportBackup());
    const active = restored.projects.find((p) => p.id === base.id)!;
    expect(active.diagram.wires).toEqual(elbows.wires);
    expect(restored.projects.find((p) => p.id === heavy.id)!.diagram.wires).toEqual(heavy.wires);
    expect(restored.trash[0]!.project.diagram.wires).toEqual(heavy.wires);
    expect(restored.snapshots[0]!.projectId).toBe(active.id);
    expect(restored.snapshots[0]!.diagram.wires).toEqual(dense.wires);
    expect(restored.drafts?.[0]?.baseRevisionId).toBe(active.revisionId);
    expect(restored.drafts?.[0]?.diagram.wires).toEqual(dense.wires);
    expect((await target.restoreFromTrash(record.id))?.diagram.wires).toEqual(heavy.wires);
  } finally {
    source.close();
    target.close();
  }
});
