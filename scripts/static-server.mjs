import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createHash } from 'node:crypto';
export const OHMNIA_SERVICE_ID = 'ohmnia-electronics-lab';

// A manifest entry is a portable relative path, canonical on both Windows and POSIX.
function isManifestPath(name) {
  return name.length <= 240 && name.split('/').every(part =>
    /^[\w.-]+$/.test(part) && !part.endsWith('.') &&
    !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part));
}

const METADATA = ['ohmnia-health.json', 'ohmnia-build.json'];
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};
// The app runs entirely from its own origin; inline styles come from KaTeX and the UI.
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
  "font-src 'self' data:", "worker-src 'self'", "connect-src 'none'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ');

/**
 * Reads the compiled app into memory and checks every file against the build manifest, so a damaged
 * or altered copy (for example on a USB drive) refuses to start instead of serving partial assets.
 */
export function loadVerifiedApp(appDir) {
  const read = (name) => readRegularFile(appDir, name);
  let manifest, identity;
  try {
    manifest = JSON.parse(read('ohmnia-build.json').toString('utf8'));
    identity = JSON.parse(read('ohmnia-health.json').toString('utf8'));
  } catch {
    throw new Error('Faltan los metadatos de la compilación. Vuelve a extraer el paquete completo.');
  }
  if (identity?.service !== OHMNIA_SERVICE_ID || (typeof identity.version !== 'string' || identity.version.length > 64 || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/.test(identity.version)) || !/^[a-f0-9]{64}$/.test(identity.buildId)) {
    throw new Error('La identidad de la compilación no es válida.');
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) || Object.keys(manifest).length > 256) {
    throw new Error('Manifiesto de compilación incompatible.');
  }
  const files = new Map();
  const names = new Set(METADATA);
  for (const [name, hash] of Object.entries(manifest)) {
    const folded = name.toLowerCase();
    if (names.has(folded) || !/^[a-f0-9]{64}$/.test(hash)) throw new Error('Entrada de compilación no válida.');
    names.add(folded);
    if (!isManifestPath(name)) throw new Error(`Ruta no válida en el manifiesto: ${name}`);
    let body;
    try { body = read(name); } catch { throw new Error(`Falta el archivo ${name}. Vuelve a extraer el paquete completo.`); }
    if (createHash('sha256').update(body).digest('hex') !== hash) throw new Error(`El archivo ${name} está dañado o modificado.`);
    files.set('/' + name, body);
  }
  if (!files.has('/index.html')) throw new Error('La compilación no contiene index.html.');
  for (const name of METADATA) files.set('/' + name, read(name));
  return { identity, files };
}

/** Loopback-only static server for a verified app. Exact file list, GET/HEAD only, strict Host. */
export function createStaticServer(app, port) {
  let expectedHost = '127.0.0.1:' + port;
  const server = http.createServer({
    maxHeaderSize: 8192, headersTimeout: 5000, requestTimeout: 10000,
    keepAliveTimeout: 1500, connectionsCheckingInterval: 1000,
  }, (req, res) => {
    const send = (status, body, type = 'text/plain; charset=utf-8', extra = {}) => {
      res.writeHead(status, {
        'Content-Type': type,
        'Content-Length': Buffer.byteLength(body),
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=()',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': CONTENT_SECURITY_POLICY,
        ...extra,
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    // DNS rebinding: a foreign page resolving its name to 127.0.0.1 must not read the app.
    if (req.headers.host !== expectedHost) return send(421, 'Host no permitido.');
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Método no permitido.', undefined, { Allow: 'GET, HEAD' });
    if (req.headers['transfer-encoding'] !== undefined ||
        (req.headers['content-length'] !== undefined && req.headers['content-length'] !== '0')) {
      res.shouldKeepAlive = false;
      return send(400, 'La solicitud no admite un cuerpo.');
    }
    const target = req.url ?? '';
    let pathname = target.split('?', 1)[0];
    if (target.length > 2048 || !pathname.startsWith('/') ||
        (pathname !== '/' && !isManifestPath(pathname.slice(1)))) return send(400, 'Ruta no válida.');
    if (pathname === '/') pathname = '/index.html';
    const body = app.files.get(pathname);
    if (!body) return send(404, 'No encontrado.');
    const immutable = pathname.startsWith('/assets/');
    return send(200, body, MIME[path.extname(pathname).toLowerCase()] ?? 'application/octet-stream', {
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-store',
    });
  });
  server.maxConnections = 32;
  server.maxRequestsPerSocket = 64;
  server.setTimeout(10000, (socket) => socket.destroy());
  server.on('listening', () => { expectedHost = '127.0.0.1:' + server.address().port; });
  return server;
}

/** Starts the server; resolves with the launcher contract { ended, stop }. */
export function startStaticServer(app, port) {
  const server = createStaticServer(app, port);
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      if (err.code === 'EADDRINUSE') {
        reject(new Error('Puerto ocupado. Cierra la instancia por su propia consola y vuelve a arrancar.', { cause: err }));
      } else reject(err);
    };
    server.once('error', onError);
    server.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
      server.off('error', onError);
      const ended = new Promise((done) => server.once('close', done));
      resolve({ server, ended, stop: () => { if (server.listening) { server.close(); server.closeAllConnections(); } } });
    });
  });
}

/**
 * Checks every file of the portable package against SHA256SUMS.txt: server scripts, runtime,
 * launcher, build metadata and assets. This detects accidental damage (a bad copy, a failing USB
 * drive). Authenticity requires the signed, independently anchored release manifest.
 */
export function verifyPackage(root, required = ['runtime/node.exe', 'server/ohmnia-portable.mjs',
  'server/static-server.mjs', 'app/index.html', 'app/ohmnia-health.json', 'app/ohmnia-build.json']) {
  let listing;
  try { listing = readRegularFile(root, 'SHA256SUMS.txt').toString('utf8'); } catch { throw new Error('Falta SHA256SUMS.txt. Vuelve a extraer el paquete completo.'); }
  const entries = new Map();
  const names = new Set();
  for (const line of listing.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^([a-f0-9]{64}) [ *](.+)$/.exec(line);
    if (!match || !isManifestPath(match[2])) throw new Error('SHA256SUMS.txt no es válido.');
    const name = match[2].toLowerCase();
    if (names.has(name)) throw new Error('SHA256SUMS.txt contiene rutas duplicadas.');
    names.add(name);
    entries.set(match[2], match[1]);
  }
  const actual = packageFiles(root).filter(name => name !== 'SHA256SUMS.txt');
  if (actual.length !== entries.size || actual.some(name => !entries.has(name))) {
    throw new Error('SHA256SUMS.txt no cubre exactamente el paquete.');
  }
  for (const name of required) if (!entries.has(name)) throw new Error(`SHA256SUMS.txt no cubre ${name}.`);
  for (const [name, hash] of entries) {
    let body;
    try { body = readRegularFile(root, name); } catch { throw new Error(`Falta el archivo ${name}. Vuelve a extraer el paquete completo.`); }
    if (createHash('sha256').update(body).digest('hex') !== hash) throw new Error(`El archivo ${name} está dañado o modificado.`);
  }
  return entries.size;
}

function readRegularFile(root, name) {
  let file = root;
  if (!fs.lstatSync(file).isDirectory()) throw new Error('Raíz de activos no válida.');
  for (const component of name.split('/')) {
    file = path.join(file, component);
    if (fs.lstatSync(file).isSymbolicLink()) throw new Error('No se permiten enlaces en el paquete.');
  }
  if (!fs.lstatSync(file).isFile()) throw new Error('Se esperaba un archivo ordinario.');
  return fs.readFileSync(file);
}

function packageFiles(root) {
  if (!fs.lstatSync(root).isDirectory()) throw new Error('Raíz de paquete no válida.');
  return fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
    if (entry.isFile()) return [entry.name];
    if (entry.isDirectory()) return packageFiles(path.join(root, entry.name)).map(p => entry.name + '/' + p);
    throw new Error('El paquete contiene enlaces o archivos especiales.');
  });
}
