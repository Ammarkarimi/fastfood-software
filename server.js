/*
 * Tiny local web server: `node server.js` then open http://localhost:8080 (admin panel: /admin).
 * Set ADMIN_PASSWORD to use the admin panel locally.
 * Serving over http lets the browser "install" the app and use it offline.
 * You can also just double-click index.html — that works too.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

// SITE=www serves the built website (node build-web.js) as Vercel does: landing page at /, app at /app.
// Without it the source folder is served, with the app at / and at /app, and the landing page at /home.
const SITE = process.env.SITE === 'www';
const root = SITE ? path.join(__dirname, 'www') : __dirname;
const port = Number(process.env.PORT) || 8080;
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon'
};

const api = require('./server/handlers');
// same security headers as the hosted version (vercel.json), so local testing shows CSP problems
const HEADERS = {};
const REDIRECTS = {};
const REWRITES = SITE ? {} : { '/app': '/index.html', '/home': '/home.html' };
try {
  const cfg = require('./vercel.json');
  (cfg.headers || []).filter((h) => h.source === '/(.*)').forEach((h) => h.headers.forEach((x) => { HEADERS[x.key] = x.value; }));
  (cfg.redirects || []).forEach((r) => { REDIRECTS[r.source] = r.destination; });
  if (SITE) (cfg.rewrites || []).forEach((r) => { REWRITES[r.source] = r.destination; });
} catch (e) { /* optional */ }

// from the source folder only the files of the website are served, never the server code or data
const PUBLIC = /^\/((index|home|admin|owner)\.html|(manifest|owner)\.webmanifest|(sw|owner-sw)\.js|(css|js|icons|img)\/.+)$/;

http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { res.writeHead(400); return res.end('Bad request'); }
  // licence API (same code as the Vercel functions in api/); data in .data/licences.json
  if (p === '/api/licence') return api.licence(req, res);
  if (p === '/api/admin') return api.admin(req, res);
  if (p === '/api/sync') return api.sync(req, res);
  if (p === '/api/owner') return api.owner(req, res);
  if (p === '/api/menu') return api.menu(req, res);
  if (p === '/api/contact') return api.contact(req, res);
  if (p === '/api/remind') return api.remind(req, res);
  if (Object.prototype.hasOwnProperty.call(REDIRECTS, p)) { res.writeHead(302, { Location: REDIRECTS[p] }); return res.end(); }
  if (p === '/admin') p = '/admin.html';
  if (p === '/owner') p = '/owner.html';
  if (Object.prototype.hasOwnProperty.call(REWRITES, p)) p = REWRITES[p];
  if (p === '/') p = '/index.html';
  p = path.posix.normalize(p);
  if (!SITE && !PUBLIC.test(p)) { res.writeHead(404); return res.end('Not found'); }
  const file = path.normalize(path.join(root, p));
  if (!file.startsWith(root + path.sep) || file.includes(`${path.sep}.`)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, Object.assign({ 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }, HEADERS));
    res.end(data);
  });
}).listen(port, () => console.log(`Fast Food POS running at http://localhost:${port}`));
