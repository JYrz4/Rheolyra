import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { createAcExample } from '../../src/core/model/ac.ts';
import { OhmniaRepository } from '../../src/persistence/repository.ts';

const checksum = (backup: Awaited<ReturnType<OhmniaRepository['exportBackup']>>) => {
  if (backup.encrypted) throw new Error('Expected unencrypted synthetic checkpoint');
  return backup.checksum;
};

it.runIf(process.env.RHY_VERIFY_STABLE_COMPAT === '1')('keeps the real stable library intact through upgrade and rollback on one origin', async () => {
  const extracted = mkdtempSync(join(process.cwd(), '.rhy-compat-'));
  const archive = join(extracted, 'stable.tar');
  try {
    execFileSync('git', ['archive', '--output', archive, '831173e559b5b91df912195651514e50a2eeb1b8', 'src', 'package.json']);
    execFileSync('tar', ['-xf', archive, '-C', extracted]);
    const old = await import(/* @vite-ignore */ join(extracted, 'src/persistence/repository.ts')) as typeof import('../../src/persistence/repository.ts');
    const oldModel = await import(/* @vite-ignore */ join(extracted, 'src/core/model/factory.ts')) as typeof import('../../src/core/model/factory.ts');
    const factory = new IDBFactory();
    const stable = new old.OhmniaRepository({ factory, tabId: 'stable' });
    const dev = new OhmniaRepository({ factory, tabId: 'development' });
    const clean = new old.OhmniaRepository({ factory: new IDBFactory(), tabId: 'clean' });
    try {
      const dc = oldModel.createEmptyDiagram('Referencia estable');
      dc.components = [oldModel.createComponent('resistor', 200, 200)];
      const saved = await stable.saveProject(dc, { createSnapshotLabel: 'Antes' });
      const draft = structuredClone(dc);
      draft.components[0]!.value = 220;
      await stable.saveDraft(draft, saved.revision);
      const deleted = await stable.saveProject(oldModel.createEmptyDiagram('Papelera de referencia'));
      await stable.moveToTrash(deleted.id, deleted);
      const before = await stable.exportBackup();
      const checkpoint = JSON.stringify(before);
      expect(before.appVersion).toBe('1.3.1');
      expect(await dev.listProjects()).toEqual([]);
      await dev.restoreBackup(checkpoint, {mode: 'merge'});
      expect((await dev.getProject(dc.id))!.diagram.schemaVersion).toBe(3);
      expect((await dev.listDrafts())[0]!.diagram.components[0]!.value).toBe(220);
      expect((await dev.listSnapshots())[0]!.label).toBe('Antes');
      expect(await dev.listTrash()).toHaveLength(1);
      const ac = createAcExample(4);
      await dev.saveProject(ac);
      const future = await dev.exportBackup();
      expect(future.appVersion).toBe('1.4.0-dev.1');

      stable.close();
      const returned = new old.OhmniaRepository({ factory, tabId: 'returned' });
      try {
        expect(await returned.getProject(ac.id)).toBeUndefined();
        expect((await returned.getProject(dc.id))!.checksum).toBe(saved.checksum);
        expect((await returned.getProject(dc.id))!.diagram.schemaVersion).toBe(2);
        expect(checksum(await returned.exportBackup())).toBe(checksum(before));
        await expect(returned.restoreBackup(JSON.stringify(future), { mode: 'merge' })).rejects.toThrow(/Versión del esquema/);
        expect(checksum(await returned.exportBackup())).toBe(checksum(before));
      } finally {
        returned.close();
      }
      await clean.restoreBackup(checkpoint, {mode: 'merge'});
      expect((await clean.getProject(dc.id))!.diagram.schemaVersion).toBe(2);
      expect(await clean.listSnapshots()).toHaveLength(1);
      expect(await clean.listDrafts()).toHaveLength(1);
      expect(await clean.listTrash()).toHaveLength(1);
    } finally {
      stable.close();
      dev.close();
      clean.close();
    }
  } finally {
    rmSync(extracted, { recursive: true, force: true });
  }
}, 30_000);
