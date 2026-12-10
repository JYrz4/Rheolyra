import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { buildIdentity, OHMNIA_SERVICE_ID } from '../../scripts/launcher-helper.mjs';
import { CONTENT_SECURITY_POLICY, loadVerifiedApp, startStaticServer, verifyPackage } from '../../scripts/static-server.mjs';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function fixtureApp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ohmnia-portable-'));
  dirs.push(dir);
  const files: Record<string, string> = { 'index.html': '<!doctype html><title>t</title>', 'assets/app-1.js': 'console.log(1)' };
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), body);
  }
  fs.writeFileSync(path.join(dir, 'ohmnia-build.json'), JSON.stringify(Object.fromEntries(Object.entries(files).map(([n, b]) => [n, sha(b)]))));
  fs.writeFileSync(path.join(dir, 'ohmnia-health.json'), JSON.stringify({ service: OHMNIA_SERVICE_ID, version: '1.3.0', buildId: 'b'.repeat(64) }));
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'not in the manifest');
  return dir;
}

function request(port: number, pathname: string, options: { host?: string; method?: string } = {}) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method: options.method ?? 'GET', agent: false,
      headers: { host: options.host ?? `127.0.0.1:${port}` } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('Portable distribution server', () => {
  it('refuses to start from a damaged or incomplete copy', () => {
    const dir = fixtureApp();
    expect(loadVerifiedApp(dir).files.size).toBe(4);
    fs.appendFileSync(path.join(dir, 'assets/app-1.js'), '//');
    expect(() => loadVerifiedApp(dir)).toThrow(/dañado o modificado/);
    fs.rmSync(path.join(dir, 'assets/app-1.js'));
    expect(() => loadVerifiedApp(dir)).toThrow(/Falta el archivo/);
  });

  it('serves only manifest files on loopback, with security headers and a strict Host', async () => {
    const app = loadVerifiedApp(fixtureApp());
    const service = await startStaticServer(app, 0);
    const port = (service.server.address() as { port: number }).port;
    try {
      const index = await request(port, '/');
      expect(index.status).toBe(200);
      expect(index.headers['content-type']).toContain('text/html');
      expect(index.headers['content-security-policy']).toBe(CONTENT_SECURITY_POLICY);
      expect(index.headers['x-content-type-options']).toBe('nosniff');
      expect(index.headers['cache-control']).toBe('no-store');
      const asset = await request(port, '/assets/app-1.js');
      expect(asset.headers['content-type']).toContain('text/javascript');
      expect(asset.headers['cache-control']).toContain('immutable');
      expect((await request(port, '/ohmnia-health.json')).body).toContain(OHMNIA_SERVICE_ID);
      for (const probe of ['/secret.txt', '/../secret.txt', '/%2e%2e/secret.txt', '/assets/..%2fsecret.txt', '/%E0%A4%A']) {
        expect([400, 404]).toContain((await request(port, probe)).status);
      }
      expect((await request(port, '/', { host: 'evil.example:80' })).status).toBe(421);
      expect((await request(port, '/', { method: 'POST' })).status).toBe(405);
      expect((await request(port, '/', { host: 'localhost:' + port })).status).toBe(421);
      expect(index.headers['cross-origin-resource-policy']).toBe('same-origin');
      expect(index.headers['content-security-policy']).toContain("connect-src 'none'");
      expect((await request(port, '/index.html', { method: 'HEAD' })).body).toBe('');
    } finally {
      service.stop();
      await service.ended;
    }
  });

  it('does not reuse or contact the HTTP service that already owns the port', async () => {
    let requests = 0;
    const occupant = http.createServer((_req, res) => {
      requests++;
      res.end('A different local service');
    });
    await new Promise<void>(resolve => occupant.listen(0, '127.0.0.1', resolve));
    try {
      const port = (occupant.address() as { port: number }).port;
      await expect(startStaticServer(loadVerifiedApp(fixtureApp()), port)).rejects.toThrow(/Puerto ocupado/);
      expect(requests).toBe(0);
    } finally {
      await new Promise<void>(resolve => occupant.close(() => resolve()));
    }
  });

  it('H6: detects damage anywhere in the package, metadata, server and runtime included', () => {
    const pkg = fs.mkdtempSync(path.join(os.tmpdir(), 'ohmnia-pkg-'));
    dirs.push(pkg);
    const files: Record<string, string> = {
      'LEEME.txt': 'notes', 'runtime/node.exe': 'MZ runtime', 'server/ohmnia-portable.mjs': '//a', 'server/static-server.mjs': '//b',
      'app/index.html': '<!doctype html>', 'app/ohmnia-health.json': '{"version":"1.3.0"}', 'app/ohmnia-build.json': '{}',
    };
    for (const [name, body] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(pkg, name)), { recursive: true });
      fs.writeFileSync(path.join(pkg, name), body);
    }
    const lines = Object.entries(files).map(([n, b]) => `${sha(b)}  ${n}`);
    fs.writeFileSync(path.join(pkg, 'SHA256SUMS.txt'), lines.join('\r\n') + '\r\n');
    expect(verifyPackage(pkg)).toBe(7);
    fs.appendFileSync(path.join(pkg, 'SHA256SUMS.txt'), `${sha('notes')}  LEEME.TXT\r\n`);
    expect(() => verifyPackage(pkg)).toThrow(/rutas duplicadas/);
    fs.writeFileSync(path.join(pkg, 'SHA256SUMS.txt'), lines.join('\r\n') + '\r\n');
    fs.writeFileSync(path.join(pkg, 'unexpected.txt'), 'extra file');
    expect(() => verifyPackage(pkg)).toThrow(/no cubre exactamente/);
    fs.rmSync(path.join(pkg, 'unexpected.txt'));
    for (const name of ['app/ohmnia-health.json', 'server/static-server.mjs', 'runtime/node.exe']) {
      const original = fs.readFileSync(path.join(pkg, name));
      fs.writeFileSync(path.join(pkg, name), Buffer.concat([original, Buffer.from('x')]));
      expect(() => verifyPackage(pkg), name).toThrow(/dañado o modificado/);
      fs.writeFileSync(path.join(pkg, name), original);
    }
    fs.writeFileSync(path.join(pkg, 'SHA256SUMS.txt'), lines.filter((l) => !l.includes('runtime/node.exe')).join('\r\n'));
    expect(() => verifyPackage(pkg)).toThrow(/no cubre exactamente/);
    fs.rmSync(path.join(pkg, 'SHA256SUMS.txt'));
    expect(() => verifyPackage(pkg)).toThrow(/Falta SHA256SUMS/);
  });

  it('H7: the build identity does not depend on the line endings of the checkout', () => {
    const make = (eol: string) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ohmnia-id-'));
      dirs.push(dir);
      const text = (body: string[]) => body.join(eol) + eol;
      for (const [name, body] of Object.entries({
        'src/main.ts': text(['const a = 1;', 'export {};']), 'public/ohmnia-health.json': text(['{}']),
        'package.json': JSON.stringify({ version: '1.3.0' }), 'package-lock.json': text(['{}']), 'index.html': text(['<html>', '</html>']),
        'vite.config.ts': text(['export default {};']), 'tsconfig.json': text(['{}']), '.node-version': text(['24.24.0']), 'LICENSE': text(['MIT']), 'scripts/launcher-helper.mjs': text(['// x']), 'scripts/static-server.mjs': text(['// x']),
        'THIRD-PARTY-NOTICES.md': text(['notices']), 'licenses/KaTeX-Fonts-OFL-1.1.txt': text(['OFL']),
        'licenses/KaTeX-Fonts-MIT.txt': text(['MIT']),
      })) {
        fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
        fs.writeFileSync(path.join(dir, name), body);
      }
      return dir;
    };
    const lf = make('\n'), crlf = make('\r\n');
    expect(buildIdentity(crlf).buildId).toBe(buildIdentity(lf).buildId);
    fs.appendFileSync(path.join(crlf, 'src/main.ts'), 'x');
    expect(buildIdentity(crlf).buildId).not.toBe(buildIdentity(lf).buildId);
  });
});
