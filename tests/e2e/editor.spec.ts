import { expect, test, type Page } from '@playwright/test';

// Ohmnia 1.3 editor, guidance and procedure digits, exercised through the real UI only.
const hud = (page: Page, label: string) => page.locator('#hud-strip .hud-metric').filter({ has: page.getByText(label, { exact: true }) }).locator('.hud-val');
const component = (page: Page, name: string) => page.locator('.comp-group').filter({ has: page.locator(`xpath=self::*[@aria-label="${name}"]`) });
const notice = (page: Page) => page.locator('.canvas-notice');

async function openExample(page: Page, id = 'curated-ex-12v-mixed') {
  await page.click('[data-mode="library"]');
  await page.click('[data-lib-tab="examples"]');
  await page.click(`[data-load-ex="${id}"]`);
  await expect(hud(page, 'KCL/KVL/P')).toHaveText('OK');
}

async function expectMixedSolution(page: Page) {
  await expect(hud(page, 'Rt')).toHaveText('220,0 Ω');
  await expect(hud(page, 'It')).toHaveText('54,55 mA');
  await expect(hud(page, 'KCL/KVL/P')).toHaveText('OK');
}

test.describe('Ohmnia 1.3 — editor, guidance and procedure digits', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/');
  });

  test('rotates a wired resistor four times in both directions without changing the circuit', async ({ page }) => {
    await openExample(page);
    await component(page, 'R2').click();
    for (const key of ['r', 'r', 'r', 'r', 'Shift+R', 'Shift+R']) {
      await page.keyboard.press(key);
      await expect(notice(page)).toContainText('R2 rotado');
      await expectMixedSolution(page);
    }
    // No wire runs over a symbol and no wire is left with a diagonal segment.
    const diagonal = await page.locator('.wire-stroke').evaluateAll((paths) => paths.some((p) =>
      /M\s*([-\d.]+)\s+([-\d.]+)\s*L\s*([-\d.]+)\s+([-\d.]+)/.test(p.getAttribute('d') ?? '') &&
      (p.getAttribute('d') ?? '').split(/[ML]/).filter(Boolean).map((s) => s.trim().split(/\s+/).map(Number))
        .some((pt, i, all) => i > 0 && pt[0] !== all[i - 1]![0] && pt[1] !== all[i - 1]![1])));
    expect(diagonal).toBe(false);
    await page.keyboard.press('Control+z');
    await expectMixedSolution(page);
  });

  test('rotates the whole circuit as a group and nudges a selection with Shift+arrows', async ({ page }) => {
    await openExample(page);
    await page.locator('.circuit-svg').focus();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('r');
    await expect(notice(page)).toContainText('componentes rotado');
    await expectMixedSolution(page);
    await page.keyboard.press('Escape');
    await component(page, 'R3').click();
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await expectMixedSolution(page);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await expectMixedSolution(page);
  });

  test('orients a part before placing it and shows contextual hints', async ({ page }) => {
    const hint = page.locator('#canvas-hint');
    await expect(hint).toContainText('Elige un componente');
    await page.click('[data-tool="place_resistor"]');
    await expect(hint).toContainText('R / Mayús+R');
    const svg = page.locator('.circuit-svg');
    const box = (await svg.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.press('r');
    await expect(page.locator('.placement-ghost')).toHaveAttribute('transform', /rotate\(90\)/);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator('.comp-group')).toHaveCount(1);
    await expect(page.locator('.comp-group > g').first()).toHaveAttribute('transform', 'rotate(90)');
    await page.click('[data-tool="wire"]');
    await expect(hint).toContainText('Clic en un terminal');
  });

  test('opens an accessible guide with ?, switches sections and closes with Escape', async ({ page }) => {
    await expect(page.locator('[data-empty-guide]')).toBeVisible();
    await page.locator('body').press('?');
    const dialog = page.getByRole('dialog', { name: 'Guía de Rheolyra' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('tab', { name: 'Primeros pasos' })).toHaveAttribute('aria-selected', 'true');
    await dialog.getByRole('tab', { name: 'Primeros pasos' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(dialog.getByRole('tab', { name: 'Editor y atajos' })).toHaveAttribute('aria-selected', 'true');
    await expect(dialog.getByRole('tabpanel')).toContainText('Mayús');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.click('[data-action="open-examples"]');
    await expect(page.locator('[data-load-ex="curated-ex-12v-mixed"]')).toBeVisible();
  });

  test('abbreviates long computed values in procedures and keeps every digit on request', async ({ page }) => {
    await openExample(page);
    await page.locator('[data-action="method-select"]').selectOption('series_parallel');
    await expect(page.locator('[data-method-help]')).toContainText('serie y en paralelo');
    const step7 = page.locator('.step-card[data-step-num="7"] annotation[encoding="application/x-tex"]');
    await expect(step7.filter({ hasText: /^I_t = / })).toContainText('0{,}0545455');
    await expect(step7.filter({ hasText: /^I_t = / })).not.toContainText('0{,}054545454');
    await page.locator('[data-action="step-digits"]').selectOption('full');
    await expect(step7.filter({ hasText: /^I_t = / })).toContainText(String(12 / 220).replace('.', '{,}'));
    await page.reload();
    await openExample(page);
    await expect(page.locator('[data-action="step-digits"]')).toHaveValue('full');
  });

  test('explains how to fix a diagnostic', async ({ page }) => {
    await page.click('[data-tool="place_resistor"]');
    const box = (await page.locator('.circuit-svg').boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.click('[data-rtab="diagnostics"]');
    await expect(page.locator('.diag-remedy').first()).toContainText('Cómo resolverlo');
  });
});
