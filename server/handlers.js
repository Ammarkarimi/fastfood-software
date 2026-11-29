/* HTTP handlers shared by Vercel functions (api/*.js) and the local server (server.js). */
'use strict';
const crypto = require('crypto');
const core = require('./licence-core');
const { update } = require('./store');

function readBody(req) {
  if (req.body !== undefined) {
    if (typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body)) return Promise.resolve(req.body);
    try { return Promise.resolve(JSON.parse(String(req.body) || '{}')); } catch (e) { return Promise.resolve(null); }
  }
  return new Promise((resolve) => {
    let s = '';
    req.on('data', (c) => { s += c; if (s.length > 64 * 1024) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch (e) { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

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
    const result = await update((data) => core.check(data, body));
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

/** POST /api/admin  { action, ... }  with header X-Admin-Password - used by admin.html */
async function admin(req, res) {
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'POST only' });
  if (!process.env.ADMIN_PASSWORD) return send(res, 503, { ok: false, error: 'Admin password is not set on the server (ADMIN_PASSWORD).' });
  if (!passwordOk(req.headers['x-admin-password'])) {
    await new Promise((r) => setTimeout(r, 600));
    return send(res, 401, { ok: false, error: 'Wrong password' });
  }
  const body = await readBody(req);
  if (!body) return send(res, 400, { ok: false, error: 'Bad request' });
  try {
    const result = await update((data) => core.admin(data, body.action, body));
    send(res, 200, Object.assign({ ok: true }, result));
  } catch (e) {
    if (e instanceof core.InputError) return send(res, 400, { ok: false, error: e.message });
    console.error(e);
    send(res, 500, { ok: false, error: 'Server error' });
  }
}

module.exports = { licence, admin };
