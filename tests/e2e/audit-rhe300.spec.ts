import { expect, test, type Page } from '@playwright/test';

async function trashOne(page: Page, name: string) {
  await page.click('[data-tool="place_resistor"]');
  const box = (await page.locator('.circuit-svg').boundingBox())!;
  await page.mouse.click(box.x + 240, box.y + 200);
  await page.locator('#project-name-in').fill(name);
  await page.click('#btn-save');
  await expect(page.locator('#save-status-pill')).toContainText('Guardado');
  await page.click('[data-mode="library"]');
  await page.locator('.card').filter({ hasText: name }).locator('[data-trash-proj]').click();
  await page.click('[data-lib-tab="trash"]');
}

test.describe('RHE-300', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/');
  });

  test('permanent deletion needs a second press', async ({ page }) => {
    await trashOne(page, 'Conservar');
    const remove = page.locator('[data-perm-delete]');
    await remove.click();
    await expect(remove).toContainText('no se puede deshacer');
    await remove.blur();
    await expect(remove).toHaveText('Eliminar definitivamente');
    await remove.click();
    await expect(page.locator('[data-lib-tab="trash"]')).toContainText('(1)');
    await remove.click();
    await expect(page.locator('[data-lib-tab="trash"]')).toContainText('(0)');
  });

  test('Spanish resistance and canvas controls have unambiguous keyboard semantics', async ({ page }) => {
    await page.click('[data-tool="place_resistor"]');
    const box = (await page.locator('.circuit-svg').boundingBox())!;
    await page.mouse.click(box.x + 240, box.y + 200);
    const part = page.locator('.comp-group').first();
    await part.focus();
    await page.keyboard.press('Enter');
    await expect(part).toHaveAttribute('aria-pressed', 'true');
    const value = page.locator('#insp-val');
    await value.fill('1.200 Ω'); await value.press('Tab');
    await expect(value).toHaveValue(/1,2 kΩ|1200 Ω/);
    expect(await page.locator('.circuit-svg [role="button"] [role="button"]').count()).toBe(0);
    await page.locator('.circuit-svg').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    expect(await page.evaluate(() => (document.activeElement as SVGElement).dataset.terminalId)).toBeTruthy();
    await page.keyboard.press('Enter');
    await expect(page.locator('.canvas-notice')).toContainText('Terminal de origen seleccionado');
    await page.keyboard.press('Escape');
    const tab = page.locator('[data-rtab="table"]');
    await tab.click();
    await expect(tab).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-rtab="steps"]')).toHaveAttribute('aria-pressed', 'false');
    await page.locator('#right-subpanel').focus();
    await expect(page.locator('#right-subpanel')).toBeFocused();
  });

  test('the pane separator works with keyboard and pointer', async ({ page }) => {
    const resizer = page.getByRole('separator', { name: 'Ancho del panel de resultados' });
    const width = () => page.locator('#right-pane').evaluate(el => el.getBoundingClientRect().width);
    const start = await width();
    await resizer.focus();
    await page.keyboard.press('ArrowLeft');
    expect(await width()).toBe(start + 24);
    await expect(resizer).toHaveAttribute('aria-valuenow', String(start + 24));
    const box = (await resizer.boundingBox())!;
    await page.mouse.move(box.x + 2, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x - 60, box.y + 200, { steps: 4 });
    await page.mouse.up();
    const dragged = await width();
    expect(dragged).toBeGreaterThan(start + 60);
    await page.mouse.move(box.x - 200, box.y + 200);
    expect(await width()).toBe(dragged);
  });
});
