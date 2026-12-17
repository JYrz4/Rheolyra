import { expect, test } from '@playwright/test';

test('preserves the project name through a component edit, save and library search', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');
  await page.click('[data-mode="library"]');
  await page.click('[data-lib-tab="examples"]');
  await page.click('[data-load-ex="curated-ex-12v-mixed"]');
  const title = page.locator('#project-name-in');
  await title.fill('Ensayo Zulu');
  await page.click('#btn-save');
  await expect(page.locator('#save-status-pill')).toContainText('Guardado');
  await page.locator('.comp-resistor .comp-hitbox').first().click();
  await page.locator('#insp-val').fill('1,2 kΩ');
  await page.locator('#insp-val').press('Tab');
  await page.click('#btn-save');
  await expect(title).toHaveValue('Ensayo Zulu');
  await page.click('[data-mode="library"]');
  await page.click('[data-lib-tab="saved"]');
  const input = page.locator('[data-action="lib-search"]');
  await input.pressSequentially('Zulu');
  await expect(input).toHaveValue('Zulu');
  await expect(input).toBeFocused();
  await page.getByRole('button',{name:'Abrir en laboratorio'}).click();
  await expect(title).toHaveValue('Ensayo Zulu');
  const method = page.locator('#lesson-method');
  await method.focus();
  await method.press('ArrowDown');
  await expect(method).toBeFocused();
});

test('retains the AC sweep setup through edits and uses existing samples for another filter estimate', async ({page}) => {
  await page.setViewportSize({width:1440,height:1000});
  await page.goto('/');
  await page.selectOption('#analysis-domain','ac');
  await page.selectOption('#ac-example','4');
  await page.click('#ac-load-example');
  await page.click('[data-rtab="frequency"]');
  await page.locator('#ac-start').fill('20');
  await page.locator('#ac-end').fill('2000');
  await page.locator('#ac-count').fill('31');
  await page.selectOption('#ac-scale','linear');
  await page.selectOption('#ac-current-2','1');
  await page.selectOption('#ac-filter','low');
  await page.click('#ac-run-sweep');
  await expect(page.locator('#ac-sweep-output')).toContainText('31 puntos finitos');
  await page.selectOption('#ac-filter','high');
  await expect(page.locator('#ac-sweep-output')).toContainText('31 puntos finitos');
  await expect(page.locator('#ac-sweep-output')).toContainText('tipo elegido');
  await page.locator('.comp-resistor .comp-hitbox').first().click();
  await page.locator('#insp-val').fill('2 kΩ');
  await page.locator('#insp-val').press('Tab');
  await expect(page.locator('#ac-sweep-output')).toBeEmpty();
  for (const [id,value] of [['ac-start','20'],['ac-end','2000'],['ac-count','31'],['ac-scale','linear'],['ac-filter','high'],['ac-current-2','1']]) {
    await expect(page.locator('#'+id)).toHaveValue(value!);
  }
  await page.click('[data-rtab="table"]');
  await page.click('[data-rtab="frequency"]');
  await expect(page.locator('#ac-count')).toHaveValue('31');
  await page.click('#ac-run-sweep');
  await expect(page.locator('#ac-sweep-output')).toContainText('31 puntos finitos');
});

test('leaves DC-only modes disabled while an AC project is open', async ({page}) => {
  await page.goto('/');
  await page.click('[data-mode="exam"]');
  await page.selectOption('#analysis-domain','ac');
  await expect(page.locator('[data-mode="lab"]')).toHaveClass(/is-active/);
  await expect(page.locator('[data-mode="exam"]')).toBeDisabled();
  await page.click('[data-mode="library"]');
  await expect(page.locator('[data-mode="exam"]')).toBeDisabled();
  await expect(page.locator('[data-mode="exercise"]')).toBeDisabled();
});
