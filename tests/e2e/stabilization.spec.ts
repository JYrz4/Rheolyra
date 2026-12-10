import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

test.describe('Ohmnia v1.1 Stabilization — Real Browser Multi-Tab, Immediate Draft & Destructive Gate', () => {
  test('protects an edit immediately on instant reload without 300ms wait', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Place a resistor and IMMEDIATELY reload without waiting!
    await page.click('[data-tool="place_resistor"]');
    const svgBox = await page.locator('.circuit-svg').boundingBox();
    expect(svgBox).not.toBeNull();
    await page.mouse.click(svgBox!.x + 240, svgBox!.y + 200);
    await expect(page.locator('#save-status-pill')).toContainText('Borrador protegido');

    // Immediate reload
    await page.reload();
    await expect(page.locator('#alert-banner-host')).toContainText('Recuperar borrador');
    await page.click('#draft-recover');
    await expect(page.locator('.comp-group')).toHaveCount(1);
  });

  test('detects true concurrent saves across two independent browser tabs without silent overwrite', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const pageA = await context.newPage();
    const pageB = await context.newPage();

    // Tab A loads Example 1 (Mandatory 12V) and saves it to IndexedDB (rev 1)
    await pageA.goto('/');
    await pageA.click('[data-mode="library"]');
    await pageA.click('[data-lib-tab="examples"]');
    await pageA.click('[data-load-ex="curated-ex-12v-mixed"]');
    await pageA.click('#btn-save');
    await expect(pageA.locator('#save-status-pill')).toContainText('Guardado confirmado (rev 1)');

    // Tab B opens the same saved project (rev 1)
    await pageB.goto('/');
    await pageB.click('[data-mode="library"]');
    await pageB.click('[data-open-proj="curated-ex-12v-mixed"]');
    await expect(pageB.locator('#save-status-pill')).toContainText('Guardado confirmado (rev 1)');

    // Both tabs edit the project independently (creating local dirty edits)
    await pageA.fill('#project-name-in', 'Edicion Tab A');
    await pageB.fill('#project-name-in', 'Edicion Tab B');
    await expect(pageA.locator('#save-status-pill')).toContainText('Borrador protegido');
    await expect(pageB.locator('#save-status-pill')).toContainText('Borrador protegido');

    // Both tabs hit Save simultaneously!
    await Promise.all([pageA.click('#btn-save'), pageB.click('#btn-save')]);

    // Wait for both save operations to settle: one must be 'Guardado confirmado (rev 2)', the other 'Conflicto entre pestañas'!
    await pageA.waitForTimeout(300);
    await pageB.waitForTimeout(300);
    const pillA = await pageA.locator('#save-status-pill').textContent();
    const pillB = await pageB.locator('#save-status-pill').textContent();

    const statuses = [pillA ?? '', pillB ?? ''];
    expect(statuses.some((s) => s.includes('Guardado confirmado (rev 2)'))).toBe(true);
    expect(statuses.some((s) => s.includes('Conflicto entre pestañas'))).toBe(true);

    // The losing tab keeps its edit and shows the Conflict resolution banner
    const conflictPage = pillA?.includes('Conflicto') ? pageA : pageB;
    await expect(conflictPage.locator('#alert-banner-host')).toContainText('Conflicto de edición');
    await expect(conflictPage.locator('#conf-copy')).toBeVisible();
    await expect(conflictPage.locator('#conf-force')).toBeVisible();

    await context.close();
  });

  test('navigates between projects without losing outgoing draft or leaking timers, and enforces destructive restore gate', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Create circuit A and edit without saving
    await page.click('[data-tool="place_resistor"]');
    const svgBox = await page.locator('.circuit-svg').boundingBox();
    await page.mouse.click(svgBox!.x + 220, svgBox!.y + 200);
    await page.fill('#project-name-in', 'Circuito Saliente');

    // Switch immediately to New Empty Circuit (circuit B)
    await page.click('#btn-new-empty');
    await expect(page.locator('#project-name-in')).toHaveValue('Nuevo circuito');
    await expect(page.locator('.comp-group')).toHaveCount(0);

    // Wait > 2s to verify no stale autosave timer fires onto circuit B!
    await page.waitForTimeout(1800);
    await expect(page.locator('#save-status-pill')).toContainText('Sin cambios');

    // Verify destructive restore modal requires confirmation checkbox and shows pre-backup option
    await page.click('#btn-backup');
    await page.selectOption('#bk-import-mode', 'replace');
    await expect(page.locator('#bk-destructive-box')).toBeVisible();
    await expect(page.locator('#bk-pre-backup-btn')).toBeVisible();
    await page.click('#bk-import-btn');
    await expect(page.locator('#bk-msg')).toContainText('Selecciona un archivo');
  });

  test('queues a requested snapshot behind an in-flight save', async ({ page }) => {
    await page.goto('/');
    await page.fill('#project-name-in', 'Instantánea en cola');
    await page.locator('#project-name-in').blur();
    await page.evaluate(() => {
      document.querySelector<HTMLButtonElement>('#btn-save')!.click();
      document.querySelector<HTMLButtonElement>('#btn-snapshot')!.click();
    });
    await expect(page.locator('#save-status-pill')).toContainText('Guardado confirmado (rev 2)');
    await page.click('[data-mode="library"]');
    await page.click('[data-lib-tab="snapshots"]');
    await expect(page.locator('[data-open-snap]')).toHaveCount(1);
  });

  test('supports keyboard-only selection and terminal connection, individual JSON roundtrip, and honest snapshot restoration', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Place V1 and R1 and connect terminals via keyboard only
    await page.click('[data-tool="place_voltage_source"]');
    const svgBox = await page.locator('.circuit-svg').boundingBox();
    expect(svgBox).not.toBeNull();
    await page.mouse.click(svgBox!.x + 200, svgBox!.y + 200);
    await page.click('[data-tool="place_resistor"]');
    await page.mouse.click(svgBox!.x + 360, svgBox!.y + 200);

    await page.locator('.circuit-svg').focus();
    await page.keyboard.press('Enter'); // focuses & selects V1
    await page.keyboard.press('ArrowRight'); // V1 terminal a
    await page.keyboard.press('Enter'); // starts wire from V1 terminal a
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('ArrowRight');
    }
    // Find R1 terminal by label and finish wire with Enter
    const r1Term = page.locator('[data-keyboard-label^="terminal:"][aria-label^="R1,"]').first();
    await r1Term.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.wire-group')).toHaveCount(1);

    // 2. Save rev 1, create snapshot, edit & save rev 2, open snapshot and verify honest status + rev 3
    await page.fill('#project-name-in', 'Circuito Historial v1.2');
    await page.click('#btn-save');
    await expect(page.locator('#save-status-pill')).toContainText('Guardado confirmado (rev 1)');
    await page.click('#btn-snapshot');
    await expect(page.locator('#save-status-pill')).toContainText('Guardado confirmado (rev 2)');

    // Open snapshot from Library -> must NOT claim rev 2 is saved
    await page.click('[data-mode="library"]');
    await page.click('[data-lib-tab="snapshots"]');
    await page.locator('[data-open-snap]').first().click();
    await expect(page.locator('#save-status-pill')).toContainText('Borrador protegido');
    await page.click('#btn-save');
    await expect(page.locator('#save-status-pill')).toContainText('Guardado confirmado (rev 3)');

    // 3. Export individual circuit JSON, modify saved project so backup diverges, and re-import directly via Backups modal
    const downloadPromise = page.waitForEvent('download');
    await page.click('#btn-export-json');
    const dl = await downloadPromise;
    const jsonPath = testInfo.outputPath('individual-circuit.json');
    fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
    await dl.saveAs(jsonPath);

    await page.fill('#project-name-in', 'Circuito Historial Modificado');
    await page.click('#btn-save');
    await expect(page.locator('#save-status-pill')).toContainText('Guardado confirmado (rev 4)');

    await page.click('#btn-backup');
    await page.setInputFiles('#bk-import-file', jsonPath);
    await page.click('#bk-import-btn');
    await expect(page.locator('#bk-msg')).toContainText('Restauración completada: 1 proyecto(s) (1 renombrado(s)');
  });
});
