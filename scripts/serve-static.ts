/**
 * Tiny zero-dependency static server for testing a static build under a subpath,
 * exactly as GitHub Pages serves a project site (https://<user>.github.io/MIDAS/).
 *   node scripts/serve-static.ts [dir=web/dist-showcase] [--base=/MIDAS/] [--port=4870]
 * Loopback only. Read-only. Refuses path traversal.
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';

const args = process.argv.slice(2);
const dir = resolve(args.find((a) => !a.startsWith('--')) ?? 'web/dist-showcase');
const base = (args.find((a) => a.startsWith('--base='))?.slice(7) ?? '/MIDAS/').replace(/\/?$/, '/');
const port = Number(args.find((a) => a.startsWith('--port='))?.slice(7) ?? process.env.PORT ?? 4870);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

if (!existsSync(join(dir, 'index.html'))) {
  console.error(`No index.html in ${dir}. Run "npm run build:showcase" first.`);
  process.exit(1);
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  if (url.pathname === base.slice(0, -1)) {
    res.writeHead(301, { Location: base }).end();
    return;
  }
  if (!url.pathname.startsWith(base)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end(`Not found — the showcase lives under ${base}`);
    return;
  }
  let rel: string;
  try {
    rel = decodeURIComponent(url.pathname.slice(base.length));
  } catch {
    res.writeHead(400).end();
    return;
  }
  const file = normalize(join(dir, rel || 'index.html'));
  if (!file.startsWith(dir + sep) && file !== dir) {
    res.writeHead(403).end();
    return;
  }
  const target = existsSync(file) && statSync(file).isFile() ? file : join(dir, 'index.html');
  res.writeHead(200, {
    'Content-Type': TYPES[extname(target)] ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': target.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(target).pipe(res);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`MIDAS showcase (static) → http://127.0.0.1:${port}${base}`);
});
process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
