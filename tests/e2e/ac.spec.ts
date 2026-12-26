import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createComponent, createEmptyDiagram, createJunction, createWire } from '../../src/core/model/factory.ts';

test('builds and reconnects an AC circuit in the editor, then saves and exports it', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.selectOption('#analysis-domain', 'ac');
  await expect(page.locator('[data-mode="exam"]')).toBeDisabled();
  const canvas = page.locator('.circuit-svg');
  const box = (await canvas.boundingBox())!;
  const place = async (type: string, y: number) => {
    await page.click('[data-tool="place_' + type + '"]');
    await page.mouse.click(box.x + 240, box.y + y);
  };
  await place('ac_voltage_source', 150);
  await page.locator('#insp-phase').fill('30');
  await page.locator('#insp-phase').press('Tab');
  await place('capacitor', 310);
  await page.locator('#insp-val').fill('10 µF');
  await page.locator('#insp-val').press('Tab');
  await expect(page.locator('.comp-capacitor')).toContainText('µF');
  await page.locator('#ac-frequency').fill('100');
  await page.locator('#ac-frequency').press('Tab');

  await page.click('[data-tool="wire"]');
  // The terminal buttons are siblings of component buttons, not nested.
  // Wire the actual component IDs rather than relying on inaccessible markup.
  const sourceId = await page.locator('.comp-ac_voltage_source').getAttribute('data-component-id');
  const capacitorId = await page.locator('.comp-capacitor').getAttribute('data-component-id');
  expect(sourceId).toBeTruthy(); expect(capacitorId).toBeTruthy();
  for (const terminal of ['a', 'b']) {
    await page.locator('[data-component-parent="' + sourceId + '"][data-terminal-id="' + terminal + '"]').click();
    await page.locator('[data-component-parent="' + capacitorId + '"][data-terminal-id="' + terminal + '"]').click();
  }
  await expect(page.locator('[data-wire-id]')).toHaveCount(2);
  await page.click('[data-rtab="table"]');
  const panel = page.locator('#right-subpanel');
  await expect(panel).toContainText('Ramas e instrumentos');
  const row = panel.getByRole('row').filter({ hasText: '0.0753982 ∠ 120' });
  await expect(row).toContainText('C1');
  await page.screenshot({ path: testInfo.outputPath('ac-editor.png') });

  await page.click('#btn-save');
  await expect(page.locator('#save-status-pill')).toContainText('Guardado');
  const csvDownload = page.waitForEvent('download');
  await page.click('#btn-export-csv');
  expect(await readFile(await (await csvDownload).path(), 'utf8')).toContain('0.0753982 ∠ 120');

  const jsonDownload = page.waitForEvent('download');
  await page.click('#btn-export-json');
  const jsonPath = await (await jsonDownload).path();
  const exported = JSON.parse(await readFile(jsonPath, 'utf8'));
  expect(exported.acFrequencyHz).toBe(100);
  expect(exported.components[0].phaseDeg).toBe(30);
  expect(exported.components[1].value).toBe(1e-5);

  await page.reload();
  await page.click('[data-mode="library"]');
  await page.click('[data-open-proj]');
  await expect(page.locator('#ac-frequency')).toHaveValue('100');
  await page.click('[data-rtab="table"]');
  await expect(panel).toContainText('0.0753982 ∠ 120');

  await page.setInputFiles('#project-json-file', { name: 'circuito.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported)) });
  await expect(page.locator('#ac-frequency')).toHaveValue('100');
  await page.click('[data-rtab="table"]');
  await expect(panel).toContainText('0.0753982 ∠ 120');
  await page.click('#btn-new-empty');
  await expect(page.locator('#analysis-domain')).toHaveValue('dc');
  await expect(panel).not.toContainText('0.0753982');
});

test('withholds the previous results after adding a floating branch', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.selectOption('#analysis-domain', 'ac');
  await page.selectOption('#ac-example', '2');
  await page.click('#ac-load-example');
  await page.click('[data-rtab="table"]');
  const panel = page.locator('#right-subpanel');
  await expect(panel).toContainText('Ramas e instrumentos');
  await page.click('[data-tool="place_ac_voltage_source"]');
  const box = (await page.locator('.circuit-svg').boundingBox())!;
  await page.mouse.click(box.x + 75, box.y + 75);
  await expect(page.locator('.comp-ac_voltage_source')).toHaveCount(2);
  await expect(panel).not.toContainText('Ramas e instrumentos');
  await expect(panel.getByRole('status')).toBeVisible();
  await page.click('#btn-export-csv');
  await expect(page.locator('#export-status')).not.toBeEmpty();
  await page.click('#btn-export-report');
  await expect(page.getByRole('dialog')).not.toContainText('Ramas e instrumentos');
});

test('suppresses H3 numbers in the table, instruments, CSV and report', async ({ page }) => {
  const d = createEmptyDiagram('Tanque LC de referencia');
  d.acFrequencyHz = 1 / (2 * Math.PI);
  const defs = [
    ['ac_current_source', 1e-26], ['resistor', 1e16], ['inductor', 1],
    ['capacitor', 1], ['voltmeter', 0], ['ac_voltage_source', 1],
  ] as const;
  d.components = defs.map(([type, value], i) => createComponent(type, 100 + 120 * i, 200, [], {
    rotation: 90, value, designator: 'X' + (i + 1),
  }));
  const ref = (id: string, terminalId: string) => ({ componentId: id, terminalId });
  const ground = createComponent('ground', 100, 360);
  const refGround = createComponent('ground', 700, 360, [ground]);
  d.components.push(ground, refGround);
  d.wires = [
    createWire([{x:100,y:120},{x:580,y:120}]),
    createWire([{x:580,y:300},{x:100,y:300},{x:100,y:340}], undefined, ref(ground.id,'gnd')),
    createWire([{x:700,y:240},{x:700,y:340}], ref(d.components[5]!.id,'b'), ref(refGround.id,'gnd')),
  ];
  for (let i = 0; i < 5; i++) {
    const { id, x } = d.components[i]!;
    d.wires.push(
      createWire([{x,y:160},{x,y:120}], ref(id,'a')),
      createWire([{x,y:240},{x,y:300}], ref(id,'b')),
    );
    d.junctions.push(createJunction(x, 120), createJunction(x, 300));
  }
  await page.goto('/');
  await page.setInputFiles('#project-json-file', {
    name: 'tanque.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(d)),
  });
  await expect(page.locator('#project-name-in')).toHaveValue(d.name);
  await page.click('[data-rtab="table"]');
  await expect(page.locator('#right-subpanel')).toContainText('Sensibilidad numérica alta');
  await expect(page.locator('#right-subpanel table')).toHaveCount(0);
  await expect(page.locator('.comp-voltmeter .sym-value')).toHaveCount(0);
  await page.click('#btn-export-csv');
  await expect(page.locator('#export-status')).toContainText('Sensibilidad numérica alta');
  await page.click('#btn-export-report');
  await expect(page.getByRole('dialog')).toContainText('Sensibilidad numérica alta');
  await expect(page.getByRole('dialog').locator('table')).toHaveCount(0);
  await page.click('[data-close-modal]');
  await page.click('[data-rtab="frequency"]');
  await expect(page.locator('#ac-phasors')).toContainText('Sensibilidad numérica alta');
  await expect(page.locator('#ac-phasors circle[r="3"]')).toHaveCount(0);
  await page.selectOption('#ac-out-plus', '1');
  await page.selectOption('#ac-scale', 'linear');
  const f = d.acFrequencyHz;
  await page.locator('#ac-start').fill(String(f / 2));
  await page.locator('#ac-end').fill(String(f * 1.5));
  await page.locator('#ac-count').fill('3');
  await page.click('#ac-run-sweep');
  await expect(page.locator('#ac-sweep-output')).toContainText('2 puntos finitos');
  await expect(page.locator('#ac-sweep-output')).toContainText('1 no disponibles');
  const path = await page.getByRole('img', { name: 'Bode · ganancia (dB)' }).locator('path[stroke-width="1.5"]').getAttribute('d');
  expect(path?.match(/M/g)).toHaveLength(2);
});
