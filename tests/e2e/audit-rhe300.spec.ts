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
