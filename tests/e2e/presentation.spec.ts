import { expect, test, type Locator, type Page } from '@playwright/test';

// Real-browser presentation regression coverage. No seeding, direct storage
// writes, application imports or use of the app formatter as a test oracle.
const kinds = ['resistance', 'voltage', 'current', 'power'] as const;
type Kind = typeof kinds[number];
const units = (page: Page, kind: Kind) => page.locator(`[data-action="table-unit-kind"][data-kind="${kind}"]`);
const action = (page: Page, name: string) => page.locator(`[data-action="${name}"]`);
const row = (page: Page, id: string) => page.locator('.mag-table tbody tr').filter({ has: page.getByText(id, { exact: true }) });
const hud = (page: Page, label: string) => page.locator('#hud-strip .hud-metric').filter({ has: page.getByText(label, { exact: true }) }).locator('.hud-val');
const step = (page: Page, n: number) => page.locator(`.step-card[data-step-num="${n}"]`);
const tex = (host: Locator) => host.locator('annotation[encoding="application/x-tex"]');

async function openExample(page: Page) {
  await page.click('[data-mode="library"]');
  await page.click('[data-lib-tab="examples"]');
  await page.click('[data-load-ex="curated-ex-12v-mixed"]');
  await expect(hud(page, 'KCL/KVL/P')).toHaveText('OK');
  await page.click('[data-rtab="table"]');
  await expect(row(page, 'TOTAL')).toHaveCount(1);
}
async function expectUnits(page: Page, expected: readonly string[]) {
  for (const [i, kind] of kinds.entries()) await expect(units(page, kind)).toHaveValue(expected[i]!);
}
async function advanced(page: Page) {
  const details = page.locator('[data-magnitude-details]');
  if (!(await details.evaluate(el => (el as HTMLDetailsElement).open))) await details.locator('summary').click();
  await expect(details).toHaveAttribute('open', '');
}
async function setPrecision(page: Page, mode: string, count: string, notation: string) {
  await advanced(page);
  await action(page, 'table-precision-mode').selectOption(mode);
  await action(page, 'table-precision').selectOption(count);
  await action(page, 'table-notation').selectOption(notation);
}
async function expectCell(r: Locator, column: number, value: string) {
  const cell = r.locator('td').nth(column);
  // First text node is the magnitude; origin is a distinct <small> element.
  await expect.poll(() => cell.evaluate(el => el.firstChild?.textContent?.trim())).toBe(value);
}
async function expectOhmSubstitution(host: Locator, voltage: number, resistance: number) {
  const formula = tex(host).filter({ hasText: /^I_t = / });
  await expect(formula).toHaveCount(1);
  const latex = await formula.textContent();
  const match = latex?.match(/\\frac\{(\d+)\\,\\mathrm\{V\}\}\{(\d+)\\,\\mathrm\{\\Omega\s*\}\}\s*\\approx\s*(\d+\{,\}\d+)\\,\\mathrm\{A\}$/);
  expect(match).toBeTruthy();
  expect(Number(match![1])).toBe(voltage);
  expect(Number(match![2])).toBe(resistance);
  expect(Number(match![3]!.replace('{,}', '.'))).toBeCloseTo(voltage / resistance, 15);
  // Guard against accidental roundoff even if a rounded value is numerically close.
  expect(Number(match![3]!.replace('{,}', '.'))).toBe(voltage / resistance);
  expect(latex).toContain('\\approx');
}

test.describe('Browser presentation regressions', () => {
  test('changes all four independent units, preserves focus and persists preferences across reload', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await openExample(page);
    await action(page, 'table-unit-preset').selectOption('auto');
    await expectUnits(page, ['auto', 'auto', 'auto', 'auto']);
    await action(page, 'table-unit-preset').selectOption('si');
    await expectUnits(page, ['Ω', 'V', 'A', 'W']);
    await action(page, 'table-unit-preset').selectOption('class');
    await expectUnits(page, ['Ω', 'V', 'mA', 'mW']);
    await setPrecision(page, 'decimals', '2', 'decimal');

    const expected = ['Ω', 'V', 'mA', 'mW'];
    const custom = ['kΩ', 'mV', 'µA', 'µW'];
    for (const [i, kind] of kinds.entries()) {
      const selector = units(page, kind);
      await selector.focus();
      await selector.selectOption(custom[i]!);
      expected[i] = custom[i]!;
      await expectUnits(page, expected); // untouched magnitudes must retain their units
      await expect(selector).toBeFocused();
    }
    await expect(action(page, 'table-unit-preset')).toHaveValue('custom');
    const r1 = row(page, 'R1');
    // Independent analytical reference: I=12/220, V_R1=100*I, P_R1=100*I².
    await expectCell(r1, 2, '0,10 kΩ');
    await expectCell(r1, 3, '5454,55 mV');
    await expectCell(r1, 4, '54545,45 µA');
    await expectCell(r1, 5, '297520,66 µW');
    await expect(hud(page, 'Rt')).toHaveText('0,22 kΩ');
    await expect(hud(page, 'It')).toHaveText('54545,45 µA');
    await expect(hud(page, 'KCL/KVL/P')).toHaveText('OK');

    await advanced(page);
    await action(page, 'table-notation').selectOption('engineering');
    await action(page, 'table-export-mode').selectOption('si');
    await expect(page.locator('[data-magnitude-details]')).toHaveAttribute('open', '');
    await expect(hud(page, 'It')).toHaveText('54,55e+3 µA');
    await expect(page.locator('#btn-export-csv')).toHaveText('CSV (SI)');

    // No addInitScript or localStorage mutation: reload must restore user choices.
    await page.reload();
    await openExample(page);
    await expectUnits(page, custom);
    await expect(action(page, 'table-unit-preset')).toHaveValue('custom');
    await advanced(page);
    await expect(action(page, 'table-precision-mode')).toHaveValue('decimals');
    await expect(action(page, 'table-precision')).toHaveValue('2');
    await expect(action(page, 'table-notation')).toHaveValue('engineering');
    await expect(action(page, 'table-export-mode')).toHaveValue('si');
    await expect(hud(page, 'Rt')).toHaveText('220,00e-3 kΩ');
    await expect(hud(page, 'It')).toHaveText('54,55e+3 µA');
    await expectCell(row(page, 'R1'), 5, '297,52e+3 µW');
    await expect(page.locator('#btn-export-report')).toHaveText('Informe / PDF (SI)');
  });

  test('keeps 15 V / 220 Ω didactic SI substitutions unchanged under aggressive display rounding and in the report', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await openExample(page);
    await row(page, 'V1').click();
    const input = page.locator('#insp-val');
    await expect(input).toBeVisible();
    await input.fill('15 V');
    await input.press('Enter'); // real commit; a synthetic change leaves the edit pending until blur
    await action(page, 'table-unit-preset').selectOption('class');
    await setPrecision(page, 'significant', '4', 'decimal');
    await action(page, 'table-export-mode').selectOption('display');
    await expect(hud(page, 'Rt')).toHaveText('220,0 Ω');
    await expect(hud(page, 'It')).toHaveText('68,18 mA');
    await page.click('[data-rtab="steps"]');
    await action(page, 'method-select').selectOption('series_parallel');
    // 1.3 abbreviates long computed values by default; this test pins the full float64 view.
    await action(page, 'step-digits').selectOption('full');
    await expectOhmSubstitution(step(page, 7), 15, 220);
    const baseline6 = await tex(step(page, 6)).allTextContents();
    const baseline7 = await tex(step(page, 7)).allTextContents();
    expect(baseline6.length).toBeGreaterThan(0);
    expect(baseline7.length).toBeGreaterThan(0);

    await page.click('[data-rtab="table"]');
    await setPrecision(page, 'significant', '1', 'decimal');
    await expectCell(row(page, 'V1'), 3, '20 V');
    await expectCell(row(page, 'TOTAL'), 2, '200 Ω');
    await expectCell(row(page, 'TOTAL'), 4, '70 mA');
    await expect(hud(page, 'KCL/KVL/P')).toHaveText('OK');
    await page.click('[data-rtab="steps"]');
    await expect(step(page, 1)).toContainText('V1 = 15 V');
    await expectOhmSubstitution(step(page, 7), 15, 220);
    expect(await tex(step(page, 6)).allTextContents()).toEqual(baseline6);
    expect(await tex(step(page, 7)).allTextContents()).toEqual(baseline7);
    await expect(step(page, 8)).toContainText('It ≈ 70 mA');
    await expect(step(page, 8)).toContainText('1 mA = 0,001 A');

    await page.click('#btn-export-report');
    const report = page.locator('.academic-report');
    await expect(report).toBeVisible();
    const operations = report.locator('.report-sec').filter({ has: page.getByRole('heading', { name: '5. Sustitución y operaciones', exact: true }) });
    await expectOhmSubstitution(operations, 15, 220);
    expect(await tex(operations).allTextContents()).toEqual([...baseline6, ...baseline7]);
    const reportTotal = report.locator('.report-table tbody tr').filter({ has: page.getByText('TOTAL', { exact: true }) });
    await expectCell(reportTotal, 4, '70 mA');
    await page.click('[data-close-modal]');
    expect(errors).toEqual([]);
  });

  test('an inspector edit committed on blur does not swallow the first click on the table controls', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await openExample(page);
    await row(page, 'V1').click();
    await page.locator('#insp-val').fill('15 V');
    // No Enter: mousedown on the summary blurs the input, which commits the value and refreshes the table.
    await page.locator('[data-magnitude-details] summary').click();
    await expect(page.locator('[data-magnitude-details]')).toHaveAttribute('open', '');
    await expect(hud(page, 'It')).toHaveText(/68[,.]18/);
    await expectCell(row(page, 'V1'), 3, '15,00 V');
    await action(page, 'table-precision-mode').selectOption('decimals');
    await expect(page.locator('[data-magnitude-details]')).toHaveAttribute('open', '');
  });
});
