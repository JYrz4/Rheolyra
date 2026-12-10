import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  acquireStartupLock,
  checkDependencies,
  checkNodeVersion,
  isBuildStale,
  normalizePort,
  writeBuildMetadata,
} from '../../scripts/launcher-helper.mjs';

describe('Launcher Helper — Source Locks & Build Checks', () => {
  it('validates the effective Node.js ranges of the lockfile', () => {
    expect(checkNodeVersion('24.16.0').ok).toBe(true);
    expect(checkNodeVersion('20.0.0').ok).toBe(false);
    expect(checkNodeVersion('22.22.1').ok).toBe(false);
    expect(checkNodeVersion('22.22.2').ok).toBe(true);
    expect(normalizePort('65536')).toBeNull();
    expect(normalizePort(' 49189 ')).toBe(49189);
    expect(checkNodeVersion('18.19.0').ok).toBe(false);
  });

  it('excludes concurrent owners and releases the OS lock without relying on age', async () => {
    const owner = await acquireStartupLock(0);
    expect(owner).not.toBeNull();
    expect(await acquireStartupLock(owner!.port)).toBeNull();
    await owner!.release();
    const next = await acquireStartupLock(owner!.port);
    expect(next).not.toBeNull();
    await next!.release();
  });

  it('detects missing dependencies and stale builds accurately', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ohmnia-build-'));
    expect(checkDependencies(tmpRoot).ok).toBe(false);
    expect(isBuildStale(tmpRoot).stale).toBe(true);

    for (const dir of ['src', 'public', 'dist', 'scripts', 'licenses', 'node_modules/katex', 'node_modules/vite']) {
      fs.mkdirSync(path.join(tmpRoot, dir), { recursive: true });
    }
    for (const file of ['package-lock.json', 'index.html', 'vite.config.ts', 'tsconfig.json', '.node-version', 'LICENSE', 'scripts/launcher-helper.mjs', 'scripts/static-server.mjs',
      'node_modules/katex/LICENSE', 'node_modules/vite/LICENSE.md', 'THIRD-PARTY-NOTICES.md',
      'licenses/KaTeX-Fonts-MIT.txt', 'licenses/KaTeX-Fonts-OFL-1.1.txt', 'src/a.ts', 'dist/index.html', 'dist/main.js']) {
      fs.writeFileSync(path.join(tmpRoot, file), file.endsWith('OFL-1.1.txt') ? 'SIL OPEN FONT LICENSE Version 1.1' : 'test');
    }
    fs.writeFileSync(path.join(tmpRoot, 'package.json'), JSON.stringify({ version: '1.2.0' }));
    writeBuildMetadata(tmpRoot);
    expect(fs.readFileSync(path.join(tmpRoot, 'dist/LICENSE-KATEX-FONTS.txt'), 'utf8')).toContain('SIL OPEN FONT LICENSE Version 1.1');
    expect(isBuildStale(tmpRoot).stale).toBe(false);
    fs.writeFileSync(path.join(tmpRoot, 'dist/main.js'), 'different');
    expect(isBuildStale(tmpRoot).stale).toBe(true);
    writeBuildMetadata(tmpRoot);
    fs.writeFileSync(path.join(tmpRoot, 'src/a.ts'), 'different source');
    expect(isBuildStale(tmpRoot).stale).toBe(true);

    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });
});
