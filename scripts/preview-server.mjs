// Tiny local preview server (no packages required); when env vars are missing, the site uses localStorage.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const port = Number(process.env.PORT || 3000);
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const routes = { '/api/status': '../api/status.js', '/api/group': '../api/group.js', '/api/mark': '../api/mark.js', '/api/member': '../api/member.js' };

createServer(async (req, res) => {
  const path = new URL(req.url, `http://localhost:${port}`).pathname;
  try {
    if (path.startsWith('/api/')) {
      const file = routes[path];
      if (!file) { res.writeHead(404).end('Not found'); return; }
      const mod = await import(new URL(file, import.meta.url));
      const handler = mod[req.method];
      if (!handler) { res.writeHead(405).end('Method not allowed'); return; }
      const body = ['GET','HEAD'].includes(req.method) ? undefined : await new Promise((resolveBody, reject) => {
        const chunks = [];
        req.on('data', chunk => chunks.push(chunk));
        req.on('end', () => resolveBody(Buffer.concat(chunks)));
        req.on('error', reject);
      });
      const request = new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers: req.headers, body });
      const response = await handler(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    const name = path === '/' ? '/index.html' : path;
    if (!['/index.html','/app.js','/styles.css','/favicon.svg','/manifest.webmanifest'].includes(name)) {
      res.writeHead(404).end('Not found'); return;
    }
    const data = await readFile(resolve(root, '.' + name));
    res.writeHead(200, { 'Content-Type': mime[extname(name)] || 'application/octet-stream' });
    res.end(data);
  } catch (error) {
    console.error('preview error', error);
    res.writeHead(500, { 'Content-Type': 'text/plain' }).end('Internal error');
  }
}).listen(port, () => console.log(`Preview: http://localhost:${port}`));
