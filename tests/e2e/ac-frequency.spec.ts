import { expect, test } from '@playwright/test';
import { createComponent, createEmptyDiagram, createJunction, createWire } from '../../src/core/model/factory.ts';

test('plots a real filter, handles null references and cancels an obsolete worker', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await page.selectOption('#analysis-domain', 'ac');
  await page.selectOption('#ac-example', '4');
  await page.click('#ac-load-example');
  await expect(page.locator('#project-name-in')).toHaveValue('RC · filtro paso bajo');
  await page.locator('.comp-capacitor .comp-hitbox').click();
  await expect(page.locator('#insp-pol')).toBeDisabled();
  await page.locator('#insp-val').fill('-10 µF');
  await page.locator('#insp-val').press('Tab');
  await expect(page.locator('#insp-val')).toHaveValue('10 µF');
  await expect(page.locator('#insp-err')).toContainText('mayor');
  await page.click('[data-rtab="frequency"]');
  await expect(page.locator('#ac-phasors')).toContainText('A RMS');
  await expect(page.locator('#ac-phasors')).toContainText('V RMS');
  await page.selectOption('#ac-filter', 'low');
  await page.click('#ac-run-sweep');
  await expect(page.locator('#ac-sweep-status')).toContainText('ms hasta presentar');
  await expect(page.locator('#ac-sweep-output')).toContainText('101 puntos finitos');
  await expect(page.locator('#ac-sweep-output')).toContainText(/Cortes estimados: 15[89]/);
  console.info('AC benchmark RC/101:', await page.locator('#ac-sweep-status').textContent());
  await page.locator('#ac-sweep-output').getByRole('img', {name:'Bode · ganancia (dB)'}).scrollIntoViewIfNeeded();
  await page.screenshot({path:testInfo.outputPath('ac-bode.png')});

  const node = await page.locator('#ac-in-minus').inputValue();
  await page.selectOption('#ac-in-plus', node);
  await page.click('#ac-run-sweep');
  await expect(page.locator('#ac-sweep-output')).toContainText('101 con entrada nula');

  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('#ac-run-sweep')!.click();
    document.querySelector<HTMLButtonElement>('#ac-cancel-sweep')!.click();
  });
  await expect(page.locator('#ac-sweep-status')).toHaveText('Barrido cancelado.');
  await expect(page.locator('#ac-sweep-output')).toBeEmpty();

  await page.click('#ac-run-sweep');
  await page.locator('#ac-frequency').fill('60');
  await page.locator('#ac-frequency').press('Tab');
  await expect(page.locator('#ac-phasors')).toContainText('60 Hz');
  await expect(page.locator('#ac-sweep-output')).toBeEmpty();
});

test('measures a populated 64-unknown circuit from worker start through presentation', async ({ page }) => {
  const d = createEmptyDiagram('Escalera RC · 64 incógnitas');
  d.acFrequencyHz = 50;
  const source = createComponent('ac_voltage_source', 80, 160, [], {rotation:90});
  const ground = createComponent('ground', 80, 280);
  const ref = (id: string, terminalId: string) => ({componentId:id, terminalId});
  d.components = [source, ground];
  d.wires = [
    createWire([{x:80,y:200},{x:80,y:260}], ref(source.id,'b'), ref(ground.id,'gnd')),
    createWire([{x:80,y:120},{x:80,y:80},{x:160,y:80}], ref(source.id,'a')),
  ];
  for (let i = 0; i < 63; i++) {
    const x = 160 + i * 160;
    const c = createComponent('capacitor', x, 160, d.components, {rotation:90, value:1e-8});
    const g = createComponent('ground', x, 280, d.components);
    d.components.push(c, g);
    d.wires.push(
      createWire([{x,y:120},{x,y:80}], ref(c.id,'a')),
      createWire([{x,y:200},{x,y:260}], ref(c.id,'b'), ref(g.id,'gnd')),
    );
    if (i < 62) {
      const r = createComponent('resistor', x+80, 80, d.components);
      d.components.push(r);
      d.wires.push(
        createWire([{x,y:80},{x:x+40,y:80}], undefined, ref(r.id,'a')),
        createWire([{x:x+120,y:80},{x:x+160,y:80}], ref(r.id,'b')),
      );
    }
    d.junctions.push(createJunction(x,80));
  }
  await page.goto('/');
  await page.setInputFiles('#project-json-file', {
    name: 'escalera.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(d)),
  });
  await expect(page.locator('#project-name-in')).toHaveValue(d.name);
  await page.click('[data-rtab="frequency"]');
  await page.locator('#ac-count').fill('129');
  await page.click('#ac-run-sweep');
  await expect(page.locator('#ac-sweep-status')).toContainText('ms hasta presentar', {timeout: 20000});
  await expect(page.locator('#ac-sweep-output')).toContainText('129 puntos finitos');
  console.info('AC benchmark 64/129:', await page.locator('#ac-sweep-status').textContent());
});
