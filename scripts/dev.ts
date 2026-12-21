/** `npm run dev`: API server on :4777 + Vite dev server on :5173 with hot reload. */
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const env = { ...process.env, MIDAS_ALLOWED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173', MIDAS_ALLOWED_HOSTS: 'localhost:5173,127.0.0.1:5173' };
const api = spawn(process.execPath, ['--watch-path=src', 'src/server/main.ts'], { stdio: 'inherit', env });
const web = spawn(process.execPath, [join('node_modules', 'vite', 'bin', 'vite.js'), '--config', join('web', 'vite.config.ts')], { stdio: 'inherit', env });
const stop = () => {
  api.kill();
  web.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
