import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { loadVerifiedApp, OHMNIA_SERVICE_ID, startStaticServer } from './static-server.mjs';
export { OHMNIA_SERVICE_ID };
export const DEFAULT_PORT = 4178;
export const NODE_REQUIREMENT = '^22.22.2 || ^24.15.0 || >=26.0.0';

export function checkNodeVersion(version = process.versions.node) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  const [major, minor, patch] = match ? match.slice(1).map(Number) : [0, 0, 0];
  const ok = major >= 26 || (major === 24 && minor >= 15) ||
    (major === 22 && (minor > 22 || (minor === 22 && patch >= 2)));
  return { ok, major, message: ok ? `Node.js ${version} compatible.` : `Node.js ${version}: se requiere ${NODE_REQUIREMENT}.` };
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function checkDependencies(root) {
  const required = ['vite/bin/vite.js', 'vite/dist/node/index.js', 'katex/dist/katex.mjs',
    'katex/LICENSE', 'vite/LICENSE.md', 'typescript/package.json', 'rolldown/package.json', 'commander/package.json'];
  const missing = required.filter((file) => !fs.existsSync(path.join(root, 'node_modules', file)));
  try {
    const locked = readJson(path.join(root, 'package-lock.json')).packages;
    for (const name of ['vite', 'katex', 'typescript', 'rolldown', 'commander']) {
      const file = path.join(root, 'node_modules', name, 'package.json');
      if (!fs.existsSync(file) || readJson(file).version !== locked['node_modules/' + name]?.version) {
        missing.push(name + ' (versión del lockfile)');
      }
    }
  } catch {
    missing.push('package-lock.json');
  }
  return { ok: !missing.length, missing };
}

function contentFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name < b.name ? -1 : a.name === b.name ? 0 : 1)
    .flatMap((entry) => {
      const file = path.join(directory, entry.name);
      return entry.isDirectory() ? contentFiles(file) : entry.isFile() ? [file] : [];
    });
}

function digest(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** Line endings do not change a source: a CRLF checkout and an LF one have the same identity. */
function sourceDigest(file) {
  const bytes = fs.readFileSync(file);
  const text = bytes.includes(0) ? bytes : Buffer.from(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
  return createHash('sha256').update(text).digest('hex');
}

export function buildIdentity(root) {
  const version = readJson(path.join(root, 'package.json')).version;
  const inputs = [
    ...['src', 'public'].flatMap((name) => contentFiles(path.join(root, name))),
    ...['package.json', 'package-lock.json', 'index.html', 'vite.config.ts', 'tsconfig.json', '.node-version', 'LICENSE',
      'THIRD-PARTY-NOTICES.md', 'licenses/KaTeX-Fonts-OFL-1.1.txt', 'licenses/KaTeX-Fonts-MIT.txt',
      'scripts/launcher-helper.mjs', 'scripts/static-server.mjs']
      .map((name) => path.join(root, name)),
  ];
  const hash = createHash('sha256');
  for (const file of inputs) {
    hash.update(path.relative(root, file).split(path.sep).join('/')).update('\0').update(sourceDigest(file));
  }
  return { service: OHMNIA_SERVICE_ID, version, buildId: hash.digest('hex') };
}

export function writeBuildMetadata(root) {
  const dist = path.join(root, 'dist');
  fs.copyFileSync(path.join(root, 'LICENSE'), path.join(dist, 'LICENSE-OHMNIA.txt'));
  const katexLicense = path.join(root, 'node_modules', 'katex', 'LICENSE');
  fs.copyFileSync(katexLicense, path.join(dist, 'LICENSE-KATEX.txt'));
  fs.copyFileSync(path.join(root, 'licenses', 'KaTeX-Fonts-OFL-1.1.txt'), path.join(dist, 'LICENSE-KATEX-FONTS.txt'));
  fs.copyFileSync(path.join(root, 'licenses', 'KaTeX-Fonts-MIT.txt'), path.join(dist, 'LICENSE-KATEX-FONTS-MIT.txt'));
  fs.copyFileSync(path.join(root, 'node_modules', 'vite', 'LICENSE.md'), path.join(dist, 'LICENSE-VITE.txt'));
  fs.copyFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), path.join(dist, 'THIRD-PARTY-NOTICES.txt'));
  const manifest = Object.fromEntries(contentFiles(dist)
    .filter((file) => !['ohmnia-health.json', 'ohmnia-build.json'].includes(path.basename(file)))
    .map((file) => [path.relative(dist, file).split(path.sep).join('/'), digest(file)]));
  fs.writeFileSync(path.join(dist, 'ohmnia-build.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(dist, 'ohmnia-health.json'), JSON.stringify(buildIdentity(root)));
}

export function isBuildStale(root, expected = undefined) {
  try {
    const current = expected ?? buildIdentity(root);
    const dist = path.join(root, 'dist');
    const health = readJson(path.join(dist, 'ohmnia-health.json'));
    const manifest = readJson(path.join(dist, 'ohmnia-build.json'));
    if (health.service !== current.service || health.version !== current.version || health.buildId !== current.buildId ||
        typeof manifest['index.html'] !== 'string' || !Object.keys(manifest).some((file) => file.endsWith('.js'))) {
      return { stale: true, reason: 'Identidad de compilación incompatible o incompleta.' };
    }
    const assets = contentFiles(dist).filter((file) => !['ohmnia-health.json', 'ohmnia-build.json'].includes(path.basename(file)));
    if (Object.keys(manifest).length !== assets.length || assets.some((file) =>
      manifest[path.relative(dist, file).split(path.sep).join('/')] !== digest(file))) {
      return { stale: true, reason: 'Hay activos de compilación ausentes o distintos.' };
    }
    return { stale: false, reason: 'Compilación y activos verificados.' };
  } catch {
    return { stale: true, reason: 'Compilación ausente o incompleta.' };
  }
}

export function normalizePort(input) {
  const text = String(input).trim();
  if (!/^\d{1,5}$/.test(text)) return null;
  const value = Number(text);
  return value >= 1 && value <= 65535 ? value : null;
}

export async function acquireStartupLock(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer((connection) => connection.destroy());
    server.once('error', (error) => error.code === 'EADDRINUSE' ? resolve(null) : reject(error));
    server.listen(port, '127.0.0.1', () => resolve({
      port: server.address().port,
      release: () => new Promise((done) => server.close(() => done())),
    }));
  });
}

async function acquireWorkspaceLock(firstPort) {
  // Windows reserves some TCP ranges. All launchers try the same deterministic
  // sequence, but stop at an occupied port to avoid taking a second lock.
  for (let offset = 0; offset < 32; offset++) {
    try { return await acquireStartupLock(firstPort + offset); }
    catch (error) { if (error.code !== 'EACCES') throw error; }
  }
  throw new Error('Windows reserva todos los puertos de bloqueo de este directorio.');
}

function vite(root, args, env = process.env) {
  return spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), ...args], {
    cwd: root, env, stdio: 'inherit', windowsHide: true,
  });
}

function exitOf(child) {
  return new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
}

async function launch(root) {
  const node = checkNodeVersion();
  if (!node.ok) throw new Error(node.message);
  const testMode = process.env.OHMNIA_TEST_MODE === '1';
  const port = testMode ? normalizePort(process.env.OHMNIA_TEST_PORT) : DEFAULT_PORT;
  if (!port) throw new Error('Puerto de prueba inválido.');

  const firstPort = 20000 + createHash('sha256').update(fs.realpathSync(root).toLowerCase()).digest().readUInt16BE() % 16000;
  const lock = await acquireWorkspaceLock(firstPort);
  if (!lock) throw new Error('Hay otro arranque preparando esta copia.');
  let service;
  try {
    const expected = buildIdentity(root);
    const deps = checkDependencies(root);
    if (!deps.ok) throw new Error('Dependencias incompletas: ' + deps.missing.join(', ') + '. Prepara la copia con npm ci.');
    if (isBuildStale(root, expected).stale) {
      console.log('[INFO] Compilando Rheolyra con las dependencias locales.');
      if (await exitOf(vite(root, ['build'])) !== 0 || isBuildStale(root, expected).stale) {
        throw new Error('La compilación falló o sus activos no corresponden a las fuentes.');
      }
    }
    service = await startStaticServer(loadVerifiedApp(path.join(root, 'dist')), port);
  } finally {
    await lock.release();
  }
  process.once('SIGINT', service.stop);
  process.once('SIGTERM', service.stop);
  console.log('Rheolyra disponible en http://127.0.0.1:' + port + '/. Mantén esta consola abierta.');
  try {
    await service.ended;
  } finally {
    process.off('SIGINT', service.stop);
    process.off('SIGTERM', service.stop);
    service.stop();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  launch(fileURLToPath(new URL('..', import.meta.url))).catch((err) => {
    console.error('[ERROR]', err.message);
    process.exitCode = 1;
  });
}
