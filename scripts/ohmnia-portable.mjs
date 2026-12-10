import { fileURLToPath } from 'node:url';
import { loadVerifiedApp, startStaticServer } from './static-server.mjs';

try {
  const port = Number(process.argv[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535 ||
      !process.permission || process.permission.has('fs.write') || process.permission.has('child')) {
    throw new Error('Use el lanzador verificado y su perfil de mínimo privilegio.');
  }
  const app = loadVerifiedApp(fileURLToPath(new URL('../app', import.meta.url)).replace(/[\\/]$/, ''));
  const service = await startStaticServer(app, port);
  const stop = () => {
    process.stdin.pause();
    service.stop();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  process.stdin.once('end', stop);
  process.stdin.resume();
  console.log('OHMNIA_READY ' + port + ' ' + app.identity.buildId);
  await service.ended;
} catch (error) {
  console.error('[ERROR]', error.message);
  process.exitCode = 1;
}
