/* HTTP handlers shared by Vercel functions (api/*.js) and the local server (server.js). */
'use strict';
const crypto = require('crypto');
const core = require('./licence-core');
const { update, getStore } = require('./store');

const MAX_BODY = 16 * 1024;
const isPlainObject = (o) => !!o && typeof o === 'object' && !Array.isArray(o) && !Buffer.isBuffer(o);
function parseJson(s) {
  if (s.length > MAX_BODY) return null;
  try { const o = JSON.parse(s || '{}'); return isPlainObject(o) ? o : null; } catch (e) { return null; }
}

/** Request body as a plain object, or null if it is missing, too big or not JSON. */
function readBody(req) {
  if (req.body !== undefined) {
    if (isPlainObject(req.body)) return Promise.resolve(req.body);
    return Promise.resolve(parseJson(String(req.body || '')));
  }
  return new Promise((resolve) => {
    let s = '', done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    req.on('data', (c) => { s += c; if (s.length > MAX_BODY) { finish(null); req.destroy(); } });
    req.on('end', () => finish(parseJson(s)));
    req.on('error', () => finish(null));
    req.on('close', () => finish(null));
  });
}

// Licence checks read the data through a short per-instance cache, so a flood of checks
// (or of random codes) does not turn into a flood of storage reads. Writes always read fresh.
// Several server instances run at once and only the one that saved a change knows about it,
// so any answer other than "active" is confirmed with a fresh read (at most one per second):
// a code created or unblocked a moment ago must not be reported as invalid or blocked.
const CACHE_MS = 5 * 1000, REFRESH_GAP_MS = 1000;
let cache = null;
async function readFresh() {
  const { data } = await getStore().read();
  cache = { data, at: Date.now() };
  return data;
}
async function readCached() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.data;
  return readFresh();
}
const copy = (o) => JSON.parse(JSON.stringify(o));

function send(res, status, obj, extraHeaders) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  Object.entries(extraHeaders || {}).forEach(([k, v]) => res.setHeader(k, v));
  res.end(JSON.stringify(obj));
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

/** POST /api/licence  { code, deviceId, platform, shopName }  - called by the shop's app */
async function licence(req, res) {
  if (req.method === 'OPTIONS') { res.statusCode = 204; Object.entries(CORS).forEach(([k, v]) => res.setHeader(k, v)); return res.end(); }
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'POST only' }, CORS);
  const body = await readBody(req);
  if (!body) return send(res, 400, { ok: false, error: 'Bad request' }, CORS);
  try {
    let peek = core.check(copy(await readCached()), body);
    if (peek.result.status !== 'active' && Date.now() - cache.at >= REFRESH_GAP_MS) peek = core.check(copy(await readFresh()), body);
    if (!peek.changed) return send(res, 200, peek.result, CORS);
    const result = await update((data) => core.check(data, body));
    cache = null;
    send(res, 200, result, CORS);
  } catch (e) {
    console.error(e);
    send(res, 500, { ok: false, error: 'Server error' }, CORS);
  }
}

function passwordOk(given) {
  const real = process.env.ADMIN_PASSWORD || '';
  if (!real) return false;
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(real).digest();
  return crypto.timingSafeEqual(a, b);
}

// Wrong admin passwords: after 10 within 15 minutes from one address, refuse for 15 minutes.
const FAIL_LIMIT = 10, FAIL_WINDOW_MS = 15 * 60 * 1000;
const fails = new Map();
function clientIp(req) {
  const h = req.headers || {};
  return String(h['x-real-ip'] || String(h['x-forwarded-for'] || '').split(',')[0] || (req.socket && req.socket.remoteAddress) || '?').trim();
}
function tooManyFails(ip) {
  const f = fails.get(ip);
  if (!f) return false;
  if (Date.now() - f.first > FAIL_WINDOW_MS) { fails.delete(ip); return false; }
  return f.n >= FAIL_LIMIT;
}
function recordFail(ip) {
  if (fails.size > 5000) fails.clear();
  const f = fails.get(ip);
  if (!f || Date.now() - f.first > FAIL_WINDOW_MS) fails.set(ip, { n: 1, first: Date.now() });
  else f.n++;
}

/** POST /api/admin  { action, ... }  with header X-Admin-Password - used by admin.html */
async function admin(req, res) {
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'POST only' });
  if (!process.env.ADMIN_PASSWORD) return send(res, 503, { ok: false, error: 'Admin password is not set on the server (ADMIN_PASSWORD).' });
  const ip = clientIp(req);
  if (tooManyFails(ip)) return send(res, 429, { ok: false, error: 'Too many wrong passwords. Try again in 15 minutes.' });
  if (!passwordOk(req.headers['x-admin-password'])) {
    recordFail(ip);
    await new Promise((r) => setTimeout(r, 600));
    return send(res, 401, { ok: false, error: 'Wrong password' });
  }
  fails.delete(ip);
  const body = await readBody(req);
  if (!body) return send(res, 400, { ok: false, error: 'Bad request' });
  try {
    const result = await update((data) => core.admin(data, body.action, body));
    cache = null;
    send(res, 200, Object.assign({ ok: true }, result));
  } catch (e) {
    if (e instanceof core.InputError) return send(res, 400, { ok: false, error: e.message });
    console.error(e);
    send(res, 500, { ok: false, error: 'Server error' });
  }
}

module.exports = { licence, admin };
