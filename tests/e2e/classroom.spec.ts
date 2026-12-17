import { expect, test } from '@playwright/test';

test('shows before/after reductions and reopens the original branches before conservation checks', async ({page}, testInfo) => {
  await page.setViewportSize({width: 1440, height: 900});
  await page.goto('/');
  await page.click('[data-mode="library"]');
  await page.click('[data-lib-tab="examples"]');
  await page.click('[data-load-ex="curated-ex-12v-mixed"]');
  const step = page.locator('[data-step-num="7"]');
  await expect(step).toContainText('Reducir y volver al circuito original');
  const first = step.locator('.mini-eq-wrap').first();
  await first.getByText('Ver circuito antes de reducir').click();
  await expect(first.locator('.mini-eq-before [data-branch="R2"]')).toBeVisible();
  await expect(first.locator('.mini-eq-svg [data-branch="R2"]')).toHaveCount(0);
  const tee = step.locator('annotation[encoding="application/x-tex"]');
  await expect(tee.filter({hasText: /I_\{2\} =/})).not.toHaveCount(0);
  const conservation = page.locator('[data-step-num="10"]');
  await expect(conservation.locator('annotation[encoding="application/x-tex"]').filter({hasText: /camino original/})).toHaveCount(2);
  await first.scrollIntoViewIfNeeded();
  await page.screenshot({path:testInfo.outputPath('rheolyra-metodo-aula.png')});
  await page.click('#btn-export-report');
  const report = page.locator('.academic-report');
  await expect(report.locator('annotation[encoding="application/x-tex"]').filter({hasText: /camino original/})).toHaveCount(2);
});
