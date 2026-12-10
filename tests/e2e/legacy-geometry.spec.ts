import { expect, test } from '@playwright/test';
import { createEmptyDiagram } from '../../src/core/model/factory.ts';
import { DB_NAME, STORE_PROJECTS } from '../../src/persistence/migrations.ts';
import { validateAndNormalizeProjectRecordSync } from '../../src/persistence/validator.ts';
import { crossingGrid, disjointElbows, resistorMesh } from '../fixtures/geometry.ts';

test('keeps an oversized legacy drawing recoverable without opening it', async ({ page }) => {
  const legacy = createEmptyDiagram('Geometría antigua');
  for (let i = 0; i < 200; i++) {
    legacy.wires.push(
      { id: 'horizontal-' + i, points: [{ x: 0, y: 20 + i * 4 }, { x: 1000, y: 20 + i * 4 }] },
      { id: 'vertical-' + i, points: [{ x: 20 + i * 4, y: 0 }, { x: 20 + i * 4, y: 1000 }] },
    );
  }
  const ordinary = createEmptyDiagram('Circuito normal');
  const records = [legacy, ordinary].map(validateAndNormalizeProjectRecordSync);

  await page.goto('/');
  await expect(page.locator('.circuit-svg')).toBeVisible();
  await page.evaluate(({ dbName, storeName, projects }) => new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open(dbName);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const tx = db.transaction(storeName, 'readwrite');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
      for (const project of projects) tx.objectStore(storeName).put(project);
    };
  }), { dbName: DB_NAME, storeName: STORE_PROJECTS, projects: records });

  await page.reload();
  await page.locator('[data-mode="library"]').click();
  await page.locator('[data-open-proj="' + legacy.id + '"]').click();
  await expect(page.locator('#alert-banner-host')).toContainText('límite de representación de cruces');
  await expect(page.locator('[data-open-proj="' + legacy.id + '"]')).toBeVisible();
  await page.locator('[data-open-proj="' + ordinary.id + '"]').click();
  await expect(page.locator('.circuit-svg')).toBeVisible();
});

test('restores a mixed backup and edits, saves and reopens the two valid audit drawings', async ({ page }) => {
  const elbows = disjointElbows();
  const mesh = resistorMesh();
  const dense = crossingGrid(200, 200);
  const projects = [elbows, mesh, dense].map(validateAndNormalizeProjectRecordSync);
  const backup = { format: 'ohmnia-backup', encrypted: false, projects };
  const entry = (id: string) => page.locator('[data-open-proj="' + id + '"]');

  await page.goto('/');
  await page.locator('#btn-backup').click();
  await page.locator('#bk-import-file').setInputFiles({
    name: 'biblioteca-sintetica.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
  });
  await page.locator('#bk-import-btn').click();
  await expect(page.locator('#bk-msg')).toContainText('Restauración completada: 3 proyecto(s)');
  await page.locator('.modal-backdrop [data-close-modal]').click();
  await page.locator('[data-mode="library"]').click();
  await entry(dense.id).click();
  await expect(page.locator('#alert-banner-host')).toContainText('límite de representación de cruces');
  await expect(entry(dense.id)).toBeVisible();

  for (const diagram of [elbows, mesh]) {
    await entry(diagram.id).click();
    await expect(page.locator('.wire-stroke')).toHaveCount(diagram.wires.length);
    await page.locator('#project-name-in').fill(diagram.name + ' revisado');
    await page.locator('#btn-save').click();
    await expect(page.locator('#save-status-pill')).toContainText('Guardado confirmado');
    await page.reload();
    await page.locator('[data-mode="library"]').click();
    await entry(diagram.id).click();
    await expect(page.locator('#project-name-in')).toHaveValue(diagram.name + ' revisado');
    await expect(page.locator('.wire-stroke')).toHaveCount(diagram.wires.length);
    await page.locator('[data-mode="library"]').click();
  }
});
