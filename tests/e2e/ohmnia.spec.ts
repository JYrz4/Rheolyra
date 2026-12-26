import { chromium, expect, test } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function buildSyntheticBackupJson(counts: number[]): string {
  const now = new Date().toISOString();
  const projects = counts.map((totalComponents) => {
    const id = `bench-${totalComponents}`;
    const components: any[] = [
      { id: `${id}-v1`, designator: 'V1', type: 'voltage_source', x: 100, y: 200, rotation: 90, polarityFlipped: false, value: 24, displayUnit: 'V' },
      { id: `${id}-g1`, designator: 'GND1', type: 'ground', x: 100, y: 260, rotation: 0, polarityFlipped: false, value: 0, displayUnit: '' },
    ];
    const wires: any[] = [];
    const junctions: any[] = [];
    const resistorCount = Math.max(2, totalComponents - 2);
    let prevTopX = 100;
    const prevTopY = 160;
    const botY = 240;
    let x = 200;
    for (let i = 0; i < resistorCount; i++) {
      const isShunt = i % 2 === 1 || i === resistorCount - 1;
      if (!isShunt) {
        components.push({
          id: `${id}-r${i + 1}`,
          designator: `R${i + 1}`,
          type: 'resistor',
          x,
          y: prevTopY,
          rotation: 0,
          polarityFlipped: false,
          value: 100 + (i % 7) * 50,
          displayUnit: 'Ω',
        });
        wires.push({ id: `${id}-ws${i}`, points: [{ x: prevTopX, y: prevTopY }, { x: x - 40, y: prevTopY }] });
        prevTopX = x + 40;
        x += 120;
      } else {
        const rx = prevTopX;
        components.push({
          id: `${id}-r${i + 1}`,
          designator: `R${i + 1}`,
          type: 'resistor',
          x: rx,
          y: 200,
          rotation: 90,
          polarityFlipped: false,
          value: 200 + (i % 5) * 100,
          displayUnit: 'Ω',
        });
        wires.push({ id: `${id}-wb${i}`, points: [{ x: 100, y: botY }, { x: rx, y: botY }] });
        junctions.push({ id: `${id}-jt${i}`, x: rx, y: prevTopY }, { id: `${id}-jb${i}`, x: rx, y: botY });
        x += 40;
      }
    }

    const diagram = {
      id,
      schemaVersion: 2,
      name: `Bench-${totalComponents}`,
      standard: 'IEC',
      components,
      wires,
      junctions,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    };
    const checksum = crypto.createHash('sha256').update(JSON.stringify(diagram)).digest('hex');
    return {
      id,
      schemaVersion: 2,
      name: diagram.name,
      diagram,
      revision: 1,
      checksum,
      updatedAt: now,
      createdAt: now,
    };
  });

  const body = { projects, trash: [], snapshots: [] };
  const globalChecksum = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
  return JSON.stringify({
    format: 'ohmnia-backup',
    bundleVersion: 1,
    exportedAt: now,
    appVersion: '1.0.0',
    encrypted: false,
    checksum: globalChecksum,
    ...body,
  });
}

test.describe('Rheolyra E2E, Visual Verification & GPU-disabled Benchmark', () => {
  test('verifies empty startup, interactive editing, all modes, persistence reload, and captures 10 real screenshots', async ({
    page,
  }, testInfo) => {
    const shot = (name: string) => page.screenshot({ path: testInfo.outputPath('documentation', name) });
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    // Pin presentation for this visual/functional reference test, including its reload.
    // Preference persistence itself is exercised without seeding in presentation.spec.ts.
    await page.addInitScript(() => {
      localStorage.setItem('ohmnia_magnitude_presentation_v1', JSON.stringify({
        units: { resistance: 'auto', voltage: 'auto', current: 'auto', power: 'auto' },
        precisionMode: 'significant', precision: 4, notation: 'decimal', exportMode: 'display',
      }));
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    await expect(page).toHaveTitle(/^Rheolyra/);
    await expect(page.locator('.brand-badge')).toHaveText('RHEOLYRA');

    // 1. Empty workspace on initial load
    await expect(page.locator('#hud-strip')).toContainText('Lienzo vacío');
    await expect(page.locator('.comp-group')).toHaveCount(0);
    await shot('01-empty-workspace-dark.png');

    // Place a resistor interactively on the canvas and save to IndexedDB
    await page.click('[data-tool="place_resistor"]');
    const svgBox = await page.locator('.circuit-svg').boundingBox();
    expect(svgBox).not.toBeNull();
    await page.mouse.click(svgBox!.x + 240, svgBox!.y + 200);
    await expect(page.locator('.comp-group')).toHaveCount(1);
    await page.click('#btn-save');
    await expect(page.locator('#save-status-pill')).toContainText('Guardado');

    // Verify persistence across page reload
    await page.reload();
    await page.click('[data-mode="library"]');
    await expect(page.locator('#library-host')).toContainText('Nuevo circuito');

    // 2. Open Biblioteca -> Ejemplos opcionales and load Mandatory 12V Mixed Circuit
    await page.click('[data-lib-tab="examples"]');
    await shot('07-library-empty-and-examples.png');

    await page.click('[data-load-ex="curated-ex-12v-mixed"]');
    const hudValue = (label: string) => page.locator('#hud-strip .hud-metric')
      .filter({ has: page.getByText(label, { exact: true }) }).locator('.hud-val');
    await expect(hudValue('Rt')).toHaveText('220,0 Ω');
    await expect(hudValue('It')).toHaveText('54,55 mA');
    await expect(page.locator('#hud-strip')).toContainText('OK');
    await expect(page.locator('.step-card')).toHaveCount(10);
    await expect(page.locator('.mini-eq-svg')).toHaveCount(2);
    await shot('02-mandatory-12v-step-by-step.png');

    // 3. Magnitudes Table + Row Highlight
    await page.click('[data-rtab="table"]');
    await expect(page.locator('.mag-table')).toContainText('R1');
    const total = page.locator('.mag-table tbody tr').filter({ has: page.getByText('TOTAL', { exact: true }) });
    await expect(total).toHaveCount(1);
    await expect(total.locator('td').nth(2)).toHaveText('220,0 ΩCalculado');
    await expect(total.locator('td').nth(4)).toHaveText('54,55 mACalculado');
    await page.locator('tr[data-row-comp]').first().click();
    await shot('03-magnitudes-table.png');

    // 4. Printable Academic Report Modal
    await page.click('#btn-export-report');
    await expect(page.locator('.academic-report')).toContainText('8. Comprobaciones de conservación');
    await expect(page.locator('.report-kicker')).toContainText('RHEOLYRA');
    await shot('09-academic-report-preview.png');
    await page.click('[data-close-modal]');

    // 5. Load Wheatstone Bridge + switch to Nodal + switch to ANSI standard
    await page.click('[data-mode="library"]');
    await page.click('[data-lib-tab="examples"]');
    await page.click('[data-load-ex="curated-ex-wheatstone"]');
    await page.selectOption('[data-action="method-select"]', 'nodal');
    await page.click('#btn-std'); // Toggle IEC -> ANSI
    await expect(page.locator('#btn-std')).toContainText('ANSI');
    await shot('04-wheatstone-nodal-ansi.png');

    // 6. Light theme + Guided learning mode
    await page.click('#btn-theme');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.click('[data-mode="guided"]');
    await expect(page.locator('.step-card')).toHaveCount(1);
    await page.click('[data-action="guided-next"]');
    await page.click('[data-action="guided-next"]');
    await expect(page.locator('.step-card')).toHaveCount(3);
    await shot('05-light-theme-guided.png');

    // 7. Exam mode with mandatory 12V circuit
    await page.click('#btn-theme'); // back to dark
    await page.click('[data-mode="library"]');
    await page.click('[data-lib-tab="examples"]');
    await page.click('[data-load-ex-exam="curated-ex-12v-mixed"]');
    await page.fill('[data-exam-val="Rt"]', '220');
    await page.fill('[data-exam-val="It"]', '54,55');
    await page.click('[data-action="check-exam"]');
    await expect(page.locator('#right-subpanel')).toContainText('Correcto');
    await shot('06-exam-mode-feedback.png');

    // 8. Complementary Tools Panel
    await page.click('[data-mode="tools"]');
    await expect(page.locator('.resistor-color-svg')).toBeVisible();
    await shot('08-tools-color-code.png');

    // 9. Mobile Responsive View (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click('[data-mode="lab"]');
    await expect(page.locator('.circuit-svg')).toBeVisible();
    const pill = await page.locator('#save-status-pill').boundingBox();
    expect(pill).not.toBeNull();
    expect(pill!.x + pill!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await shot('10-mobile-responsive.png');

    expect(errors).toEqual([]);
  });

  test('measures browser SVG render, edit latency, and memory with --disable-gpu on Chrome for 10, 50, 100, 300 components', async ({
    baseURL,
  }, testInfo) => {
    const counts = [10, 50, 100, 300];
    const backupJson = buildSyntheticBackupJson(counts);
    const tmpBackupPath = testInfo.outputPath('bench-backup.json');
    fs.mkdirSync(path.dirname(tmpBackupPath), { recursive: true });
    fs.writeFileSync(tmpBackupPath, backupJson, 'utf8');

    const browser = await chromium.launch({
      ...(process.env.RHEOLYRA_CHROMIUM
        ? { executablePath: process.env.RHEOLYRA_CHROMIUM, chromiumSandbox: true }
        : { channel: 'chromium' }),
      headless: true,
      args: ['--disable-gpu', '--disable-software-rasterizer', '--enable-precise-memory-info'],
    });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    // OHMNIA_CPU_THROTTLE=4 approximates a slower classroom CPU (an emulation, not a measurement on that PC).
    const throttle = Number(process.env.OHMNIA_CPU_THROTTLE || 1);
    if (throttle > 1) await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: throttle });
    // Offline guarantee: any request leaving the local origin fails the run.
    const external: string[] = [];
    const origin = new URL(baseURL!).origin;
    await context.route(url => url.origin !== origin, route => {
      external.push(route.request().url());
      return route.abort();
    });

    await page.goto(baseURL!);

    // Import synthetic benchmark projects via real Backup Restore UI
    await page.click('#btn-backup');
    await page.setInputFiles('#bk-import-file', tmpBackupPath);
    await page.click('#bk-import-btn');
    await expect(page.locator('#bk-msg')).toContainText('Restauración completada: 4 proyecto(s)');
    await page.click('[data-close-modal]');

    const results: Array<{ components: number; openAndRenderMs: number; editLatencyMs: number; svgNodes: number; heapMb: number | null }> = [];

    for (const c of counts) {
      await page.click('[data-mode="library"]');
      const tOpen0 = Date.now();
      await page.click(`[data-open-proj="bench-${c}"]`);
      await expect(page.locator('.comp-group')).toHaveCount(c);
      const openAndRenderMs = Date.now() - tOpen0;

      // Measure edit latency: select R1 via table row click (works at any zoom/circuit size) and change value
      await page.click('[data-rtab="table"]');
      await page.locator('tr[data-row-comp]').nth(1).click();
      const valInput = page.locator('#insp-val');
      await expect(valInput).toBeVisible();
      const tEdit0 = Date.now();
      await valInput.fill('330 Ω');
      await valInput.dispatchEvent('change');
      await expect(page.locator('#hud-strip')).toContainText('OK');
      const editLatencyMs = Date.now() - tEdit0;

      const stats = await page.evaluate(() => {
        const svg = document.querySelector('.circuit-svg');
        const svgNodes = svg ? svg.querySelectorAll('*').length : 0;
        const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
        return {
          svgNodes,
          heapMb: mem ? +(mem.usedJSHeapSize / (1024 * 1024)).toFixed(2) : null,
        };
      });

      results.push({ components: c, openAndRenderMs, editLatencyMs, ...stats });
    }

    console.info(`[GPU-DISABLED CHROME BENCHMARKS cpu×${throttle}]`, JSON.stringify(results));
    expect(external).toEqual([]);
    for (const r of results) {
      expect(r.openAndRenderMs).toBeLessThan(3000);
      expect(r.editLatencyMs).toBeLessThan(1500);
    }

    await browser.close();
  });
});
