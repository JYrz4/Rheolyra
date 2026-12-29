import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { loadVerifiedApp, startStaticServer } from '../../scripts/static-server.mjs';

const stableRevision = '831173e559b5b91df912195651514e50a2eeb1b8';
const devRevision = '35ef81927aeaa787017a16801b7c6666a5490bad';
const rc2Revision = '34f471f9a2e01e8920aedfeaf91cfd6eaa18aa5b';

function buildHistorical(root: string, label: string, sha: string) {
  const dir = mkdtempSync(join(root, label + '-'));
  const archive = join(dir, 'source.tar');
  execFileSync('git', ['archive', '--output', archive, sha]);
  execFileSync('tar', ['-xf', archive, '-C', dir]);
  symlinkSync(resolve('node_modules'), join(dir, 'node_modules'), 'junction');
  execFileSync(process.execPath, [resolve('node_modules/vite/bin/vite.js'), 'build'], { cwd: dir });
  return loadVerifiedApp(join(dir, 'dist'));
}

async function downloadBackup(page: Page) {
  await page.click('#btn-backup');
  const pending = page.waitForEvent('download');
  await page.click('#bk-export-btn');
  const buffer = await readFile(await (await pending).path());
  await page.click('[data-close-modal]');
  return { buffer, payload: JSON.parse(buffer.toString('utf8')) };
}

async function importBackup(page: Page, buffer: Buffer, expected: RegExp) {
  await page.click('#btn-backup');
  await page.setInputFiles('#bk-import-file', { name:'biblioteca.json', mimeType:'application/json', buffer });
  await page.click('#bk-import-btn');
  await expect(page.locator('#bk-msg')).toHaveText(expected);
  await page.click('[data-close-modal]');
}

async function placeResistor(page: Page) {
  await page.click('[data-tool="place_resistor"]');
  const box = (await page.locator('.circuit-svg').boundingBox())!;
  await page.mouse.click(box.x + 240, box.y + 160);
}

test('updates and rolls back real builds on one origin, and sweeps with production CSP offline', async ({ browser }) => {
  test.skip(process.env.RHY_VERIFY_STABLE_COMPAT !== '1', 'Needs the pinned historical trees and tar.');
  test.setTimeout(90_000);
  const root = mkdtempSync(resolve('.rhy-browser-versions-'));
  const context = await browser.newContext({ viewport: {width: 1440, height: 900} });
  const clean = await browser.newContext();
  let server: Awaited<ReturnType<typeof startStaticServer>> | undefined;
  try {
    const stable = buildHistorical(root, 'stable', stableRevision);
    const development = buildHistorical(root, 'development', devRevision);
    const rc2 = buildHistorical(root, 'rc2', rc2Revision);
    const release = loadVerifiedApp(resolve('dist'));
    expect(release.identity.version).toBe('1.4.2');
    const app = { ...stable };
    server = await startStaticServer(app, 0);
    const bind = server.server.address();
    if (!bind || typeof bind === 'string') throw new Error('Production server did not bind TCP.');
    const origin = 'http://127.0.0.1:' + bind.port;
    const external: string[] = [];
    context.on('request', request => {
      if (!request.url().startsWith(origin + '/')) external.push(request.url());
    });
    await context.route('**/*', route =>
      route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());

    let page = await context.newPage();
    await page.goto(origin);
    await placeResistor(page);
    await page.locator('#project-name-in').fill('Proyecto DC original');
    await page.click('#btn-snapshot');
    await expect(page.locator('#save-status-pill')).toContainText('Guardado');
    await page.click('#btn-new-empty');
    await expect(page.locator('.comp-group')).toHaveCount(0);
    await placeResistor(page);
    await page.locator('#project-name-in').fill('Proyecto a papelera');
    await page.click('#btn-save');
    await expect(page.locator('#save-status-pill')).toContainText('Guardado');
    await page.click('[data-mode="library"]');
    await page.locator('.card').filter({ hasText: 'Proyecto a papelera' }).locator('[data-trash-proj]').click();
    await expect(page.locator('[data-lib-tab="trash"]')).toContainText('(1)');
    await page.click('[data-mode="lab"]');
    await page.click('#btn-new-empty');
    await expect(page.locator('.comp-group')).toHaveCount(0);
    await placeResistor(page);
    await page.locator('#project-name-in').fill('Borrador antes de 1.4');
    await page.locator('#project-name-in').press('Tab');
    await expect(page.locator('#save-status-pill')).toContainText('Borrador protegido');

    const before = await downloadBackup(page);
    expect(before.payload.appVersion).toBe('1.3.1');
    expect(before.payload.projects).toHaveLength(1);
    expect(before.payload.snapshots).toHaveLength(1);
    expect(before.payload.trash).toHaveLength(1);
    expect(before.payload.drafts).toHaveLength(1);

    await page.close();
    Object.assign(app, development);
    page = await context.newPage();
    await page.goto(origin);
    await expect(page.locator('.dev-version')).toHaveText('1.4.0-dev.1');
    await page.click('[data-mode="library"]');
    await expect(page.locator('[data-lib-tab="saved"]')).toContainText('(0)');
    await importBackup(page, before.buffer, /Restauración completada: 1 proyecto/);
    await page.click('[data-mode="lab"]');
    await page.selectOption('#analysis-domain', 'ac');
    await page.selectOption('#ac-example', '4');
    await page.click('#ac-load-example');
    await expect(page.locator('#project-name-in')).toHaveValue('RC · filtro paso bajo');
    await page.locator('#project-name-in').fill('Filtro guardado en desarrollo');
    await page.click('#btn-save');
    await expect(page.locator('#save-status-pill')).toContainText('Guardado');
    const dev = await downloadBackup(page);
    expect(dev.payload.appVersion).toBe('1.4.0-dev.1');

    await page.close();
    Object.assign(app, rc2);
    page = await context.newPage();
    await page.goto(origin);
    await expect(page.locator('.dev-version')).toHaveText('1.4.0-rc.2');
    const rcBeforeSave = await downloadBackup(page);
    expect(rcBeforeSave.payload.appVersion).toBe('1.4.0-rc.2');
    expect(rcBeforeSave.payload.checksum).toBe(dev.payload.checksum);
    await page.click('#btn-new-empty');
    await placeResistor(page);
    await page.locator('#project-name-in').fill('Proyecto guardado en RC2');
    await page.click('#btn-save');
    await expect(page.locator('#save-status-pill')).toContainText('Guardado');
    const rc = await downloadBackup(page);
    expect(rc.payload.projects).toHaveLength(3);

    await page.close();
    Object.assign(app, release);
    page = await context.newPage();
    const response = await page.goto(origin);
    expect(response?.headers()['content-security-policy']).toContain("connect-src 'none'");
    expect(response?.headers()['content-security-policy']).toContain("worker-src 'self'");
    await expect(page.locator('.dev-version')).toHaveText('1.4.2');
    await page.click('[data-mode="library"]');
    await expect(page.locator('[data-lib-tab="saved"]')).toContainText('(3)');
    await expect(page.locator('#library-host')).toContainText('Proyecto guardado en RC2');
    await expect(page.locator('[data-lib-tab="drafts"]')).toContainText('(' + dev.payload.drafts.length + ')');
    await page.click('[data-lib-tab="drafts"]');
    await expect(page.locator('#library-host')).toContainText('Borrador antes de 1.4');
    await page.click('[data-lib-tab="saved"]');
    await expect(page.locator('[data-lib-tab="snapshots"]')).toContainText('(1)');
    await expect(page.locator('[data-lib-tab="trash"]')).toContainText('(1)');
    await page.locator('.card').filter({ hasText: 'Filtro guardado en desarrollo' }).locator('[data-open-proj]').click();
    await page.click('[data-rtab="frequency"]');
    const worker = page.waitForEvent('worker');
    await page.click('#ac-run-sweep');
    expect((await worker).url()).toMatch(/\/assets\/.*\.js$/);
    await expect(page.locator('#ac-sweep-output')).toContainText('101 puntos finitos');
    const released = await downloadBackup(page);
    expect(released.payload.appVersion).toBe('1.4.2');
    expect(released.payload.checksum).toBe(rc.payload.checksum);

    await page.close();
    Object.assign(app, stable);
    page = await context.newPage();
    await page.goto(origin);
    await page.click('[data-mode="library"]');
    await expect(page.locator('[data-lib-tab="saved"]')).toContainText('(1)');
    await expect(page.locator('#library-host')).not.toContainText('Filtro guardado en desarrollo');
    await importBackup(page, released.buffer, /Error de validación: Versión del esquema/);
    const returned = await downloadBackup(page);
    expect(returned.payload.checksum).toBe(before.payload.checksum);
    expect(external).toEqual([]);

    const recovered = await clean.newPage();
    await recovered.goto(origin);
    await importBackup(recovered, before.buffer, /Restauración completada: 1 proyecto/);
    await recovered.click('[data-mode="library"]');
    for (const tab of ['saved', 'drafts', 'snapshots', 'trash']) {
      await expect(recovered.locator('[data-lib-tab="' + tab + '"]')).toContainText('(1)');
    }
  } finally {
    await Promise.all([context.close(), clean.close()]);
    server?.stop();
    await server?.ended;
    rmSync(root, { recursive: true, force: true });
  }
});

for (const [oldVersion, oldSha] of [['1.4.0', 'e95854dc61e361bba14f2f40ed19aaf5546e910a'], ['1.4.1', '333ed5571569408a3bcb4ff621a7fd9bc0cb4ad1']] as const) {
  test(`${oldVersion} to 1.4.2 keeps a real library and rollback on the same origin`, async ({ browser }) => {
  test.setTimeout(90_000);
  const root = mkdtempSync(resolve('.rhy-browser-versions-'));
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const clean = await browser.newContext();
  let server: Awaited<ReturnType<typeof startStaticServer>> | undefined;
  try {
    const old = buildHistorical(root, 'previous-release', oldSha);
    const corrected = loadVerifiedApp(resolve('dist'));
    expect(old.identity.version).toBe(oldVersion);
    expect(corrected.identity.version).toBe('1.4.2');
    const app = { ...old };
    server = await startStaticServer(app, 0);
    const bind = server.server.address();
    if (!bind || typeof bind === 'string') throw new Error('Production server did not bind TCP.');
    const origin = 'http://127.0.0.1:' + bind.port;
    const external: string[] = [];
    context.on('request', request => { if (!request.url().startsWith(origin + '/')) external.push(request.url()); });
    await context.route('**/*', route =>
      route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    let page = await context.newPage();
    await page.goto(origin);
    await placeResistor(page);
    await page.locator('#project-name-in').fill('Proyecto DC en 1.4.0');
    await page.click('#btn-snapshot');
    await expect(page.locator('#save-status-pill')).toContainText('Guardado');
    await page.click('#btn-new-empty');
    await placeResistor(page);
    await page.locator('#project-name-in').fill('Papelera de 1.4.0');
    await page.click('#btn-save');
    await expect(page.locator('#save-status-pill')).toContainText('Guardado');
    await page.click('[data-mode="library"]');
    await page.locator('.card').filter({ hasText: 'Papelera de 1.4.0' }).locator('[data-trash-proj]').click();
    await expect(page.locator('[data-lib-tab="trash"]')).toContainText('(1)');
    await page.click('[data-mode="lab"]');
    await page.click('#btn-new-empty');
    await page.selectOption('#analysis-domain', 'ac');
    await page.selectOption('#ac-example', '4');
    await page.click('#ac-load-example');
    await page.locator('#project-name-in').fill('Filtro AC en 1.4.0');
    await page.click('#btn-save');
    await expect(page.locator('#save-status-pill')).toContainText('Guardado');
    await page.click('#btn-new-empty');
    await placeResistor(page);
    await page.locator('#project-name-in').fill('Borrador en 1.4.0');
    await page.locator('#project-name-in').press('Tab');
    await expect(page.locator('#save-status-pill')).toContainText('Borrador protegido');
    const before = await downloadBackup(page);
    expect(before.payload.appVersion).toBe(oldVersion);
    expect(before.payload.projects).toHaveLength(2);
    expect(before.payload.snapshots).toHaveLength(1);
    expect(before.payload.trash).toHaveLength(1);
    expect(before.payload.drafts.some((draft: { diagram: { name: string } }) => draft.diagram.name === 'Borrador en 1.4.0')).toBe(true);
    await page.close();

    Object.assign(app, corrected);
    page = await context.newPage();
    await page.goto(origin);
    await expect(page.locator('.dev-version')).toHaveText('1.4.2');
    const upgraded = await downloadBackup(page);
    expect(upgraded.payload.appVersion).toBe('1.4.2');
    expect(upgraded.payload.checksum).toBe(before.payload.checksum);
    await page.click('[data-mode="library"]');
    await page.locator('.card').filter({ hasText: 'Filtro AC en 1.4.0' }).locator('[data-open-proj]').click();
    await page.click('[data-rtab="frequency"]');
    const worker = page.waitForEvent('worker');
    await page.click('#ac-run-sweep');
    expect((await worker).url()).toMatch(/\/assets\/.*\.js$/);
    await expect(page.locator('#ac-sweep-output')).toContainText('101 puntos finitos');
    await page.close();

    Object.assign(app, old);
    page = await context.newPage();
    await page.goto(origin);
    const returned = await downloadBackup(page);
    expect(returned.payload.appVersion).toBe(oldVersion);
    expect(returned.payload.checksum).toBe(before.payload.checksum);

    Object.assign(app, corrected);
    const recovered = await clean.newPage();
    await recovered.goto(origin);
    await importBackup(recovered, before.buffer, /Restauración completada: 2 proyectos?/);
    await recovered.click('[data-mode="library"]');
    await expect(recovered.locator('[data-lib-tab="saved"]')).toContainText('(2)');
    await expect(recovered.locator('[data-lib-tab="drafts"]')).toContainText('(' + before.payload.drafts.length + ')');
    for (const tab of ['snapshots','trash']) await expect(recovered.locator('[data-lib-tab="' + tab + '"]')).toContainText('(1)');
    expect(external).toEqual([]);
  } finally {
    await Promise.all([context.close(), clean.close()]);
    server?.stop();
    await server?.ended;
    rmSync(root, { recursive: true, force: true });
  }
});
}
