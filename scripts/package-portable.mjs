// A verified Windows x64 package built with bsdtar (Windows System32 tar.exe).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { isBuildStale } from './launcher-helper.mjs';
import { loadVerifiedApp, verifyPackage } from './static-server.mjs';
import runtime from './node-runtime.json' with { type: 'json' };

const root = fileURLToPath(new URL('..', import.meta.url));
const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const zipName = `node-v${runtime.version}-${runtime.target}.zip`;
const timestamp = new Date(runtime.archiveTimestamp);

function checksumFromList(list, name) {
  const match = list.split(/\r?\n/).map(line => /^([a-f0-9]{64})\s+(\S+)$/.exec(line))
    .filter(entry => entry?.[2] === name);
  if (match.length !== 1) throw new Error(`The official checksum list must contain exactly one entry for ${name}.`);
  return match[0][1];
}

function verifyFile(file, expected) {
  const hash = sha256(file);
  if (hash !== expected) throw new Error(`SHA-256 mismatch for ${path.basename(file)}.`);
  return hash;
}

function copy(source, destination) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(source, destination, { recursive: true });
}

function sortedFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name < b.name ? -1 : a.name === b.name ? 0 : 1)
    .flatMap(entry => {
      const file = path.join(dir, entry.name);
      return entry.isDirectory() ? sortedFiles(file) : [file];
    });
}

function packagePortable() {
  const { values } = parseArgs({ options: {
    'node-zip': { type: 'string' }, shasums: { type: 'string' }, signature: { type: 'string' },
    out: { type: 'string' }, bsdtar: { type: 'string' },
    'node-release-key': { type: 'string' }, gpg: { type: 'string' }, 'gpg-cygpath': { type: 'string' },
  } });
  const { 'node-zip': nodeZip, shasums, signature } = values;
  const releaseKey = values['node-release-key'];
  if (!nodeZip || !shasums || !signature || !releaseKey) {
    throw new Error('Usage: npm run package:portable -- --node-zip <official ZIP> --shasums <SHASUMS256.txt> --signature <SHASUMS256.txt.sig> --node-release-key <public key .asc> [--gpg <executable>] [--gpg-cygpath <cygpath for MSYS GnuPG>] [--out <new folder>]');
  }
  if (path.basename(nodeZip) !== zipName) throw new Error(`Expected the pinned official runtime ${zipName}.`);
  verifyFile(shasums, runtime.shasumsSha256);
  verifyFile(signature, runtime.signatureSha256);
  const list = fs.readFileSync(shasums, 'utf8');
  const zipHash = verifyFile(nodeZip, checksumFromList(list, zipName));
  const nodeHash = checksumFromList(list, `${runtime.target}/node.exe`);

  const build = isBuildStale(root);
  if (build.stale) throw new Error(`${build.reason} Run npm run build.`);
  const app = loadVerifiedApp(path.join(root, 'dist'));
  const { version, buildId } = app.identity;
  const name = `Ohmnia-${version}-${runtime.target}`;
  const out = path.resolve(values.out ?? path.join(root, 'release', `${name}-node-${runtime.version}-${buildId.slice(0, 12)}`));
  const bsdtar = values.bsdtar ?? (process.platform === 'win32'
    ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : 'bsdtar');

  // Reserve the entire destination atomically. An existing package is never overwritten.
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.mkdirSync(out);
  const folder = path.join(out, name);
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'ohmnia-node-'));
  try {
    const keyHome = path.join(staging, 'gnupg');
    fs.mkdirSync(keyHome, { mode: 0o700 });
    const gpg = values.gpg ?? 'gpg';
    // MSYS GnuPG uses POSIX paths when launched by native Windows Node.
    // Keep Windows paths for filesystem operations and translate only GnuPG arguments.
    const cygpath = values['gpg-cygpath'];
    const gpgPath = file => {
      const absolute = path.resolve(file);
      if (!cygpath) return absolute;
      const converted = execFileSync(cygpath, ['-u', '--', absolute], { encoding: 'utf8' }).replace(/\r?\n$/, '');
      if (!converted.startsWith('/') || /[\r\n\0]/.test(converted)) {
        throw new Error('cygpath did not return one absolute POSIX path for GnuPG.');
      }
      return converted;
    };
    const options = ['--no-options', '--homedir', gpgPath(keyHome), '--batch', '--no-auto-key-retrieve', '--no-tty', '--no-autostart'];
    // Verification only needs the public key. Avoid import, which can start gpg-agent
    // and fail on Windows (for example with an overlong MSYS socket path).
    const keyring = gpgPath(path.join(keyHome, 'node-release.gpg'));
    execFileSync(gpg, [...options, '--output', keyring, '--dearmor', gpgPath(releaseKey)], { stdio: ['ignore', 'ignore', 'pipe'] });
    const status = execFileSync(gpg, [...options, '--no-default-keyring', '--keyring', keyring,
      '--status-fd', '1', '--verify', gpgPath(signature), gpgPath(shasums)], { encoding: 'utf8' });
    const valid = status.split(/\r?\n/).filter(line => line.startsWith('[GNUPG:] VALIDSIG '));
    const signatureFields = valid.length === 1 ? valid[0].trim().split(/\s+/) : [];
    const primary = signatureFields[11] ?? signatureFields[2];
    if (primary !== runtime.releaseKeyFingerprint) {
      throw new Error('Node.js release signature does not match the pinned primary key.');
    }
    console.log('Node release signature and ZIP checksum verified.');
    const inner = `node-v${runtime.version}-${runtime.target}`;
    execFileSync(bsdtar, ['-x', '-f', path.resolve(nodeZip), '-C', staging, `${inner}/node.exe`, `${inner}/LICENSE`], { stdio: 'inherit' });
    const extractedNode = path.join(staging, inner, 'node.exe');
    verifyFile(extractedNode, nodeHash);

    copy(path.join(root, 'dist'), path.join(folder, 'app'));
    for (const file of ['static-server.mjs', 'ohmnia-portable.mjs']) {
      copy(path.join(root, 'scripts', file), path.join(folder, 'server', file));
    }
    for (const [source, dest] of [
      ['MANUAL-DE-USUARIO.md', 'MANUAL-DE-USUARIO.md'], ['docs/screenshots', 'docs/screenshots'],
      ['LICENSE', 'LICENSE.txt'], ['THIRD-PARTY-NOTICES.md', 'THIRD-PARTY-NOTICES.md'],
    ]) copy(path.join(root, source), path.join(folder, dest));
    const notes = fs.readFileSync(path.join(root, 'packaging', 'LEEME.txt'), 'utf8');
    fs.writeFileSync(path.join(folder, 'LEEME.txt'), notes.replace(/\r?\n/g, '\r\n'));
    const launcher = path.join(out, 'Iniciar-Ohmnia.ps1');
    fs.copyFileSync(path.join(root, 'packaging', 'Iniciar-Ohmnia.ps1'), launcher, fs.constants.COPYFILE_EXCL);
    copy(extractedNode, path.join(folder, 'runtime/node.exe'));
    copy(path.join(staging, inner, 'LICENSE'), path.join(folder, 'runtime/LICENSE-NODE.txt'));
    copy(shasums, path.join(folder, 'runtime/SHASUMS256.txt'));
    copy(signature, path.join(folder, 'runtime/SHASUMS256.txt.sig'));
    fs.writeFileSync(path.join(folder, 'VERSION.txt'), [
      `Ohmnia ${version}`,
      `Build / Compilación: ${buildId}`,
      `Runtime: Node.js v${runtime.version} (${runtime.target})`,
      `Source: https://nodejs.org/dist/v${runtime.version}/${zipName}`,
      `ZIP SHA-256: ${zipHash}`,
      `node.exe SHA-256: ${nodeHash}`,
      `Node.js release key: ${runtime.releaseKeyFingerprint}`,
      '',
    ].join('\r\n'));

    const archivePath = file => path.relative(out, file).split(path.sep).join('/');
    const files = sortedFiles(folder);
    const manifest = path.join(folder, 'SHA256SUMS.txt');
    const listing = files.map(file => `${sha256(file)}  ${archivePath(file).slice(name.length + 1)}`);
    fs.writeFileSync(manifest, listing.join('\r\n') + '\r\n');
    verifyPackage(folder);

    // Stage a sorted USTAR first. Its headers carry only the normalized mtime, so
    // bsdtar cannot add the checkout's access or change times to the ZIP.
    const entries = [...files, manifest];
    for (const file of entries) {
      fs.chmodSync(file, 0o644);
      fs.utimesSync(file, timestamp, timestamp);
    }
    const environment = { cwd: out, env: { ...process.env, TZ: 'UTC' }, stdio: 'inherit' };
    const tar = path.join(staging, 'package.tar');
    const paths = path.join(staging, 'paths.txt');
    fs.writeFileSync(paths, entries.map(archivePath).sort().join('\n') + '\n');
    execFileSync(bsdtar, ['-c', '--format', 'ustar', '--uid', '0', '--gid', '0', '-f', tar, '-T', paths], environment);
    execFileSync(bsdtar, ['-a', '-c', '-f', `${name}.zip`, `@${tar}`], environment);
    const zip = path.join(out, `${name}.zip`);
    const hash = sha256(zip);
    const release = {
      format: 'ohmnia-portable-release-v1', package: path.basename(zip), sha256: hash,
      launcherSha256: sha256(launcher), buildId,
    };
    fs.writeFileSync(path.join(out, 'release-manifest.json'), JSON.stringify(release, null, 2) + '\n');
    // A separate release step signs these exact bytes with the independently trusted key.

    fs.writeFileSync(zip + '.sha256', `${hash}  ${name}.zip\r\n`);
    console.log(`[OK] ${zip}\n     ${fs.statSync(zip).size} bytes · SHA-256 ${hash}`);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

try {
  packagePortable();
} catch (error) {
  console.error('[ERROR]', error.message);
  process.exitCode = 1;
}
