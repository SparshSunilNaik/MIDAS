/** `npm start`: build the web app if needed, then start MIDAS on http://127.0.0.1:4777 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [major, minor] = process.versions.node.split('.').map(Number) as [number, number];
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`MIDAS needs Node.js 22.18 or newer (found ${process.versions.node}). Install the current LTS from https://nodejs.org`);
  process.exit(1);
}

function newest(dir: string): number {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}

const index = join('web', 'dist', 'index.html');
const stale = !existsSync(index) || newest(join('web', 'src')) > statSync(index).mtimeMs || newest(join('src', 'core')) > statSync(index).mtimeMs;
if (stale) {
  console.log('Building the MIDAS web app…');
  const r = spawnSync(process.execPath, [join('node_modules', 'vite', 'bin', 'vite.js'), 'build', '--config', join('web', 'vite.config.ts'), '--logLevel', 'warn'], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
await import('../src/server/main.ts');
