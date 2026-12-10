import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { CircuitDiagram } from '../../src/core/model/types.ts';
import { newIssues } from '../audit/oracle.ts';

// Check exported JSON with the independent geometry oracle.
const hud = (page: Page, label: string) => page.locator('#hud-strip .hud-metric').filter({ has: page.getByText(label, { exact: true }) }).locator('.hud-val');
const component = (page: Page, name: string) => page.locator('.comp-group').filter({ has: page.locator(`xpath=self::*[@aria-label="${name}"]`) });
const notice = (page: Page) => page.locator('.canvas-notice');

async function openExample(page: Page, id: string) {
  await page.click('[data-mode="library"]');
  await page.click('[data-lib-tab="examples"]');
  await page.click(`[data-load-ex="${id}"]`);
  await expect(hud(page, 'KCL/KVL/P')).toHaveText('OK');
}
async function exported(page: Page): Promise<CircuitDiagram> {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export-json')]);
  return JSON.parse(fs.readFileSync((await download.path())!, 'utf8')) as CircuitDiagram;
}

const errors: string[] = [];
test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
});

test.describe('Browser editor audit', () => {
  test('H1: Example 3, V1 + R2 + GND1, Shift+R gives a faithful drawing or a clean refusal', async ({ page }) => {
    await openExample(page, 'curated-ex-multisource');
    const rt = await hud(page, 'Rt').textContent();
    const before = await exported(page);
    await component(page, 'V1').click();
    await component(page, 'R2').click({ modifiers: ['Shift'] });
    await component(page, 'GND1').click({ modifiers: ['Shift'] });
    await page.keyboard.press('Shift+R');
    const message = await notice(page).textContent();
    const after = await exported(page);
    if (/rotado/.test(message ?? '')) {
      expect(newIssues(before, after)).toEqual([]);
    } else {
      expect(message).toContain('No se puede rotar');
      expect(after.components.map((c) => [c.x, c.y, c.rotation])).toEqual(before.components.map((c) => [c.x, c.y, c.rotation]));
    }
    await expect(hud(page, 'Rt')).toHaveText(rt!);
    await expect(hud(page, 'KCL/KVL/P')).toHaveText('OK');
  });

  test('H2: dragging and nudging parts never leaves duplicated or misleading wiring', async ({ page }) => {
    await openExample(page, 'curated-ex-wheatstone');
    const rt = await hud(page, 'Rt').textContent();
    let before = await exported(page);
    for (const [name, keys] of [['R5', ['Shift+ArrowUp', 'Shift+ArrowUp']], ['R4', ['Shift+ArrowRight', 'Shift+ArrowRight', 'Shift+ArrowDown']]] as const) {
      await component(page, name).click();
      for (const key of keys) await page.keyboard.press(key);
      const after = await exported(page);
      expect(newIssues(before, after), name).toEqual([]);
      before = after;
    }
    const gnd = (await component(page, 'GND1').boundingBox())!;
    await page.mouse.move(gnd.x + gnd.width / 2, gnd.y + gnd.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(gnd.x + gnd.width / 2 + i * 12, gnd.y + gnd.height / 2 + i * 4);
    await page.mouse.up();
    expect(newIssues(before, await exported(page))).toEqual([]);
    await expect(hud(page, 'Rt')).toHaveText(rt!);
    await expect(hud(page, 'KCL/KVL/P')).toHaveText('OK');
  });

  test('cancelling a pointer drag restores the original geometry and leaves the editor responsive', async ({ page }) => {
    await openExample(page, 'curated-ex-wheatstone');
    const before = await exported(page);
    const part = component(page, 'GND1');
    const initialTransform = await part.getAttribute('transform');
    const box = (await part.boundingBox())!;
    await page.evaluate(() => {
      window.addEventListener('pointerdown', event => {
        document.querySelector('#svg-canvas-host svg')!.setAttribute('data-test-pointer', String(event.pointerId));
      }, { once: true });
    });
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 75, y + 32, { steps: 4 });
    await expect(part).not.toHaveAttribute('transform', initialTransform!);
    await page.evaluate(() => {
      const canvas = document.querySelector('svg[data-test-pointer]')!;
      canvas.dispatchEvent(new PointerEvent('pointercancel', {
        bubbles: true, pointerId: Number(canvas.getAttribute('data-test-pointer')),
      }));
    });
    await page.mouse.up();
    await expect(part).toHaveAttribute('transform', initialTransform!);
    expect(await exported(page)).toEqual(before);
    await component(page, 'R5').click();
    await expect(page.getByLabel('Identificador')).toHaveValue('R5');
  });

  test('a hostile designator is rendered inert across views', async ({ page }) => {
    await openExample(page, 'curated-ex-12v-mixed');
    await component(page, 'R2').click();
    const des = page.locator('#insp-desig');
    await des.fill('"><svg onload=window.__xss=2><img src=x onerror=window.__xss=1>');
    await des.press('Enter');
    for (const sel of ['[data-mode="exercise"]', '[data-mode="guided"]', '[data-mode="exam"]', '[data-mode="lab"]']) {
      await page.locator(sel).click();
      await page.waitForTimeout(300);
    }
    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
    expect(await page.locator('img[src="x"], svg[onload]').count()).toBe(0);
  });

  test('H8: inspector fields have accessible names', async ({ page }) => {
    await openExample(page, 'curated-ex-12v-mixed');
    await component(page, 'R2').click();
    await expect(page.getByLabel('Identificador')).toHaveValue('R2');
    await expect(page.getByLabel('Valor y unidad (ej. 1,5 kΩ)')).toHaveValue('200 Ω');
    await page.getByLabel('Valor y unidad (ej. 1,5 kΩ)').fill('-5 Ω');
    await page.getByLabel('Valor y unidad (ej. 1,5 kΩ)').press('Enter');
    await expect(page.getByRole('alert')).toContainText('mayor que 0');
  });

  test.afterAll(() => expect(errors).toEqual([]));
});
