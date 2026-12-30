/* HTTP handlers shared by Vercel functions (api/*.js) and the local server (server.js). */
'use strict';
const crypto = require('crypto');
const zlib = require('zlib');
const core = require('./licence-core');
const sc = require('./sync-core');
const mc = require('./menu-core');
const pc = require('./push-core');
const { update, getStore, getFiles, Conflict, TooLarge } = require('./store');

const MAX_BODY = 16 * 1024;
const ADMIN_MAX_BODY = 1024 * 1024; // a shop menu
const isPlainObject = (o) => !!o && typeof o === 'object' && !Array.isArray(o) && !Buffer.isBuffer(o);

/** Buffer -> plain object, or null. Gzip bodies (from the shop app) are unpacked first. */
function parseBuf(buf, max) {
  if (!buf || buf.length > max) return null;
  try {
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf, { maxOutputLength: max * 12 });
    const o = JSON.parse(buf.length ? buf.toString('utf8') : '{}');
    return isPlainObject(o) ? o : null;
  } catch (e) { return null; }
}

/** Request body as a plain object, or null if it is missing, too big or not JSON. */
function readBody(req, max) {
  max = max || MAX_BODY;
  if (req.body !== undefined) {
    if (isPlainObject(req.body)) return Promise.resolve(JSON.stringify(req.body).length <= max * 12 ? req.body : null);
    if (Buffer.isBuffer(req.body)) return Promise.resolve(parseBuf(req.body, max));
    return Promise.resolve(parseBuf(Buffer.from(String(req.body || '')), max));
  }
  return new Promise((resolve) => {
    const chunks = []; let n = 0, done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    req.on('data', (c) => { n += c.length; if (n > max) { finish(null); req.destroy(); } else chunks.push(c); });
    req.on('end', () => finish(parseBuf(Buffer.concat(chunks), max)));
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

/** JSON reply, gzip-packed when it is large (bills of a month). */
function sendBig(req, res, obj, extraHeaders) {
  const raw = Buffer.from(JSON.stringify(obj));
  const gz = raw.length > 32 * 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Accept-Encoding');
  if (gz) res.setHeader('Content-Encoding', 'gzip');
  Object.entries(extraHeaders || {}).forEach(([k, v]) => res.setHeader(k, v));
  res.end(gz ? zlib.gzipSync(raw) : raw);
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

/** POST /api/licence  { code, deviceId, platform, shopName }  - called by the shop's app */
async function licence(req, res) {
  if (req.method === 'OPTIONS') { res.statusCode = 204; Object.entries(CORS).forEach(([k, v]) => res.setHeader(k, v)); return res.end(); }
  // GET: the seller's contact (name and phone from the admin panel), shown on the landing page
  if (req.method === 'GET') {
    try {
      const data = await readCached();
      const v = (data.settings && data.settings.vendor) || {};
      return send(res, 200, { ok: true, vendor: { name: v.name || '', phone: v.phone || '' }, turnstile: process.env.TURNSTILE_SITE_KEY || '' }, CORS);
    } catch (e) {
      console.error(e);
      return send(res, 500, { ok: false, error: 'Server error' }, CORS);
    }
  }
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

// ---- admin login token and 2-step login (authenticator app, RFC 6238)
function tokenKey() { return crypto.createHash('sha256').update((process.env.ADMIN_PASSWORD || '') + '|' + (process.env.ADMIN_TOTP_SECRET || '')).digest(); }
function adminToken() {
  const exp = String(Date.now() + 12 * 3600e3);
  return exp + '.' + crypto.createHmac('sha256', tokenKey()).update(exp).digest('hex');
}
function adminTokenOk(t) {
  const m = /^(\d{13})\.([0-9a-f]{64})$/.exec(String(t || ''));
  if (!m || !process.env.ADMIN_PASSWORD || Number(m[1]) < Date.now()) return false;
  const want = crypto.createHmac('sha256', tokenKey()).update(m[1]).digest();
  return crypto.timingSafeEqual(want, Buffer.from(m[2], 'hex'));
}
function base32(s) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of String(s).toUpperCase().replace(/[\s=-]/g, '')) { const v = A.indexOf(ch); if (v >= 0) bits += v.toString(2).padStart(5, '0'); }
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
function totpAt(key, step) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', key).update(b).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
function totpOk(code) {
  const secret = process.env.ADMIN_TOTP_SECRET;
  if (!secret) return true;
  const c = String(code || '').replace(/\s/g, ''), key = base32(secret), now = Math.floor(Date.now() / 30000);
  return /^\d{6}$/.test(c) && [-1, 0, 1].some((d) => totpAt(key, now + d) === c);
}

/** Cloudflare Turnstile on the contact form, when its keys are set on the server. */
async function humanOk(token, ip) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (!token || typeof token !== 'string' || token.length > 2048) return false;
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token, remoteip: ip }).toString()
    });
    const j = await r.json();
    return !!(j && j.success);
  } catch (e) { console.error(e); return false; }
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
  // a login (password, and the authenticator code when 2-step login is on) gives a token for 12 hours
  if (!adminTokenOk(req.headers['x-admin-token'])) {
    const pwOk = passwordOk(req.headers['x-admin-password']);
    // a wrong value in ADMIN_TOTP_SECRET (such as the 6-digit code) must not act as a weak key
    if (pwOk && process.env.ADMIN_TOTP_SECRET && base32(process.env.ADMIN_TOTP_SECRET).length < 16) {
      return send(res, 503, { ok: false, error: 'ADMIN_TOTP_SECRET on the server is not a full key. Put the 32-character key there (not the 6-digit code) and redeploy.' });
    }
    if (!pwOk || !totpOk(req.headers['x-admin-code'])) {
      recordFail(ip);
      await new Promise((r) => setTimeout(r, 600));
      return send(res, 401, { ok: false, error: process.env.ADMIN_TOTP_SECRET ? 'Wrong password or code' : 'Wrong password' });
    }
    res.setHeader('X-Admin-Token', adminToken());
  }
  fails.delete(ip);
  const body = await readBody(req, ADMIN_MAX_BODY);
  if (!body) return send(res, 400, { ok: false, error: 'Bad request' });
  try {
    if (/^(menu-|bills-clear$)/.test(String(body.action))) return send(res, 200, Object.assign({ ok: true }, await adminMenu(body)));
    if (/^leads?(-|$)/.test(String(body.action))) return send(res, 200, Object.assign({ ok: true }, await adminLeads(body)));
    const result = await update((data) => core.admin(data, body.action, body));
    cache = null;
    send(res, 200, Object.assign({ ok: true }, result));
  } catch (e) {
    if (e instanceof core.InputError) return send(res, 400, { ok: false, error: e.message });
    console.error(e);
    send(res, 500, { ok: false, error: 'Server error' });
  }
}

// ---------------------------------------------------------------- enquiries (landing page contact form)
const LEADS_FILE = 'sync/LEADS/list.json';
const MAX_LEADS = 500;
const LEADS_AN_HOUR = 40; // from everyone together, so a flood cannot push the real enquiries out of the list
const leadHits = new Map();

/** Changes the enquiry list with fn(list) -> list, retrying if it changed in between. */
async function changeLeads(fn) {
  const files = getFiles();
  for (let attempt = 0; attempt < 5; attempt++) {
    const cur = await files.read(LEADS_FILE, attempt >= 1);
    const list = fn(cur && Array.isArray(cur.data.leads) ? cur.data.leads : []).slice(0, MAX_LEADS);
    try { await files.write(LEADS_FILE, { leads: list }, cur ? cur.etag : undefined); return list; } catch (e) { if (!(e instanceof Conflict)) throw e; }
  }
  throw new Error('Could not save, please try again.');
}

/** POST /api/contact  { name, phone, shop, city, devices, message }  from the landing page */
async function contact(req, res) {
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'POST only' });
  const body = await readBody(req, 8 * 1024);
  if (!body) return send(res, 400, { ok: false, error: 'Bad request' });
  if (body.website) return send(res, 200, { ok: true }); // hidden field: filled only by bots
  const ip = clientIp(req), now = Date.now();
  if (leadHits.size > 5000) leadHits.clear();
  const hits = (leadHits.get(ip) || []).filter((t) => now - t < 3600e3);
  if (hits.length >= 5) return send(res, 429, { ok: false, error: 'Too many messages. Please call or WhatsApp us instead.' });
  const lead = {
    id: crypto.randomBytes(6).toString('hex'), at: new Date(now).toISOString(), status: 'new',
    name: core.text(body.name, 80), phone: core.text(body.phone, 20), shop: core.text(body.shop, 80),
    city: core.text(body.city, 60), devices: core.text(body.devices, 40), message: core.text(body.message, 1000)
  };
  if (!lead.name || String(lead.phone).replace(/\D/g, '').length < 10) return send(res, 400, { ok: false, error: 'Please enter your name and a 10-digit mobile number.' });
  if (!(await humanOk(body.turnstile, ip))) return send(res, 400, { ok: false, error: 'Please complete the check above the Send button and try again.' });
  try {
    hits.push(now); leadHits.set(ip, hits);
    let full = false;
    await changeLeads((list) => {
      full = list.filter((l) => now - Date.parse(l.at) < 3600e3).length >= LEADS_AN_HOUR;
      return full ? list : [lead].concat(list);
    });
    if (full) return send(res, 429, { ok: false, error: 'We are getting too many messages right now. Please try again later.' });
    send(res, 200, { ok: true });
  } catch (e) {
    console.error(e);
    send(res, 500, { ok: false, error: 'Server error' });
  }
}

/** Admin panel: leads (list), lead-status { id, status }, lead-delete { id }. */
async function adminLeads(body) {
  const id = String(body.id || '');
  if (body.action === 'leads') {
    const cur = await getFiles().read(LEADS_FILE);
    return { leads: cur && Array.isArray(cur.data.leads) ? cur.data.leads : [] };
  }
  if (body.action === 'lead-status') {
    const status = ['new', 'called', 'customer', 'closed'].includes(body.status) ? body.status : 'new';
    return { leads: await changeLeads((list) => list.map((l) => (l.id === id ? Object.assign({}, l, { status }) : l))) };
  }
  if (body.action === 'lead-delete') return { leads: await changeLeads((list) => list.filter((l) => l.id !== id)) };
  throw new core.InputError('Unknown action');
}

/** Admin panel: the menu of a shop. menu-get -> { products }, menu-set / menu-clear -> shop list. */
async function adminMenu(body) {
  const code = core.normCode(body.code);
  const shopOf = (data) => {
    const shop = code && data.shops[code];
    if (!shop) throw new core.InputError('Licence code not found.');
    return shop;
  };
  const files = getFiles();
  if (body.action === 'menu-get') {
    const shop = shopOf(await readFresh());
    const f = shop.menu ? await files.read(mc.path(code)) : null;
    return { products: (f && f.data && f.data.products) || [], rev: shop.menu ? shop.menu.rev : 0 };
  }
  if (body.action === 'menu-set') {
    const products = mc.cleanMenu(body.products);
    shopOf(await readFresh());
    const now = Date.now(), iso = new Date(now).toISOString();
    await files.write(mc.path(code), { rev: now, savedAt: iso, products });
    const result = await update((data) => {
      const shop = shopOf(data);
      shop.menu = { rev: now, count: products.length, updatedAt: iso };
      return { changed: true, result: core.admin(data, 'list').result };
    });
    cache = null;
    return result;
  }
  // the cloud copy's bills and expenses of one shop (items, settings, menu and owner changes stay)
  if (body.action === 'bills-clear') {
    const shop = shopOf(await readFresh());
    const base = 'sync/' + shop.code + '/';
    const paths = [];
    for (const dir of ['live/', 'm/']) (await files.list(base + dir)).forEach((p) => paths.push(base + dir + p));
    await files.remove(paths);
    const push = await readPush();
    if (push && Object.values(push.owners).some((o) => o.orders[shop.code])) await changePush((p) => Object.values(p.owners).forEach((o) => { delete o.orders[shop.code]; }));
    return { ok: true, removed: paths.length };
  }
  if (body.action === 'menu-clear') {
    const result = await update((data) => {
      const shop = shopOf(data);
      const had = !!shop.menu;
      delete shop.menu;
      return { changed: had, result: core.admin(data, 'list').result };
    });
    cache = null;
    return result;
  }
  throw new core.InputError('Unknown action.');
}

/** POST /api/menu  { code }  - the shop's app fetches the menu its seller set (see menu-core.js). */
async function menu(req, res) {
  if (req.method === 'OPTIONS') { res.statusCode = 204; Object.entries(CORS).forEach(([k, v]) => res.setHeader(k, v)); return res.end(); }
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'POST only' }, CORS);
  const body = await readBody(req);
  if (!body) return send(res, 400, { ok: false, error: 'Bad request' }, CORS);
  try {
    const code = core.normCode(body.code);
    let data = await readCached();
    let shop = code && data.shops[code];
    // a menu set a moment ago on another server instance
    if ((!shop || !shop.menu || (Number(body.rev) || 0) > shop.menu.rev) && Date.now() - cache.at >= REFRESH_GAP_MS) {
      data = await readFresh();
      shop = code && data.shops[code];
    }
    if (!shop) return send(res, 403, { ok: false, error: 'Unknown licence code.' }, CORS);
    if (shop.blocked) return send(res, 403, { ok: false, error: 'Licence blocked.' }, CORS);
    const f = shop.menu ? await getFiles().read(mc.path(shop.code)) : null;
    const m = f && f.data;
    sendBig(req, res, { ok: true, rev: (m && m.rev) || 0, products: (m && m.products) || [] }, CORS);
  } catch (e) {
    console.error(e);
    send(res, 500, { ok: false, error: 'Server error' }, CORS);
  }
}

// ---------------------------------------------------------------- owner's phone notifications (push-core.js)
/*
 * The file is read through the CDN (up to a minute old, not counted as a storage read), and written only
 * when an advance order changes, a message is sent or a phone is turned on or off.
 */
const PUSH_CACHE_MS = 30e3, PUSH_LEAD_MS = 15 * 60e3;
let pushCache = null;
async function readPush() {
  if (!pushCache || Date.now() - pushCache.at > PUSH_CACHE_MS) {
    const f = await getFiles().readCached(pc.FILE);
    pushCache = { data: f && f.data, at: Date.now() };
  }
  return pushCache.data;
}
/** Changes the file with fn(p), retrying if it changed in between. Saves only when something is different. */
async function changePush(fn) {
  const files = getFiles();
  for (let attempt = 0; attempt < 5; attempt++) {
    let cur;
    try { cur = await files.read(pc.FILE, attempt >= 1); } catch (e) { if (e instanceof Conflict) continue; throw e; }
    const p = cur ? cur.data : { keys: pc.newKeys(), owners: {} };
    const before = cur ? JSON.stringify(p) : '';
    fn(p);
    try {
      if (JSON.stringify(p) !== before) await files.write(pc.FILE, p, cur ? cur.etag : undefined, 3600);
      pushCache = { data: copy(p), at: Date.now() };
      return p;
    } catch (e) { if (!(e instanceof Conflict)) throw e; }
  }
  throw new Error('Could not save, please try again.');
}

/** Notes the advance orders a shop's devices sent: list = [{ shop, dev, advance }]. */
async function notePush(owner, list, now) {
  const p = await readPush();
  if (!p || !p.owners[owner.id]) return;
  const all = list.map((x) => ({ code: x.shop.code, dev: x.dev, orders: pc.entries(x.advance, x.shop.shopName, now) }));
  const put = (q) => all.filter((x) => pc.setOrders(q, owner.id, x.code, x.dev, x.orders, now)).length;
  if (put(copy(p))) await changePush(put);
}

/** Sends messages to phones; phones that turned notifications off are removed. Returns how many were sent. */
async function sendPush(keys, jobs) {
  const got = await Promise.all(jobs.map((j) => pc.send(keys, j.sub, j.msg)));
  const gone = jobs.filter((j, i) => got[i] === 'gone').map((j) => j.sub.endpoint);
  if (gone.length) await changePush((p) => { pc.removeSubs(p, gone); });
  return got.filter((x) => x === 'ok').length;
}

/** Sends the reminders that are due. They are marked as sent first, so none is sent twice. */
async function remindDue(now, lead) {
  const p = await readPush();
  if (!p || !pc.anyDue(p, now, lead)) return;
  const data = await readCached();
  let jobs = [];
  const saved = await changePush((q) => { jobs = pc.takeDue(q, data, now, lead); });
  if (jobs.length) await sendPush(saved.keys, jobs);
}

/** For shop data and the owner's page: notes the orders and sends what is due. Never holds up or fails the request. */
async function pushQuietly(owner, list, now) {
  try {
    await notePush(owner, list, now);
    await remindDue(now, 0);
  } catch (e) { console.error(e); }
}

/** GET /api/remind  - called by the schedule in vercel.json every 15 minutes. Takes and gives no data. */
async function remind(req, res) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.authorization !== 'Bearer ' + secret) return send(res, 401, { ok: false });
  try {
    await remindDue(Date.now(), PUSH_LEAD_MS);
    send(res, 200, { ok: true });
  } catch (e) {
    console.error(e);
    send(res, 500, { ok: false });
  }
}

// ---------------------------------------------------------------- owner dashboard: shop side
const ASK_MS = 10 * 60e3; // an older Refresh of the owner is not answered any more
const askFile = (shop) => 'sync/' + shop.code + '/ask.json';
/** Changes the shop's ask.json: { at: the owner's last Refresh, main: { dev, at } the device chosen for billing, room }. */
async function changeAsk(shop, fn) {
  for (let i = 0; ; i++) {
    try {
      const cur = await getFiles().read(askFile(shop), i > 0), d = (cur && cur.data) || {};
      fn(d);
      await getFiles().write(askFile(shop), d, cur ? cur.etag : undefined);
      return d;
    } catch (e) { if (!(e instanceof Conflict) || i >= 5) throw e; }
  }
}

// The live channel (cloudflare/live): the billing computer keeps a connection to its room there open, and the
// server knocks when there is something to ask for. Without it the computer asks every few seconds.
const LIVE_URL = process.env.LIVE_URL || (process.env.VERCEL ? 'https://live.yumtrix.com' : '');
/** Address of the shop's room. Its name is random and made once; whoever knows it can only knock or listen. */
async function roomUrl(shop, ask) {
  if (!LIVE_URL) return undefined;
  const d = ask && ask.room ? ask : await changeAsk(shop, (x) => { if (!x.room) x.room = crypto.randomBytes(32).toString('base64url'); });
  return LIVE_URL.replace(/^http/, 'ws') + '/' + d.room;
}
/** Never fails and never waits long: a computer that hears nothing asks by itself every few minutes. */
async function knock(asks) {
  if (!LIVE_URL) return;
  await Promise.all(asks.filter((d) => d && d.room).map((d) =>
    fetch(LIVE_URL + '/' + d.room, { method: 'POST', signal: AbortSignal.timeout(2500) }).then((r) => r.arrayBuffer()).catch(() => {})));
}
const SYNC_MAX_BODY = 4 * 1024 * 1024; // as sent (usually gzip); Vercel accepts up to 4.5 MB

/** Shop data at the server. A shop's device sends changed data and gets the owner's item changes. */
async function sync(req, res) {
  if (req.method === 'OPTIONS') { res.statusCode = 204; Object.entries(CORS).forEach(([k, v]) => res.setHeader(k, v)); return res.end(); }
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'POST only' }, CORS);
  const body = await readBody(req, SYNC_MAX_BODY);
  if (!body) return send(res, 413, { ok: false, error: 'Data too large or not readable.' }, CORS);
  try {
    const now = Date.now();
    let data = copy(await readCached());
    let auth;
    try { auth = sc.authShop(data, body); } catch (e) {
      // a device registered a moment ago on another server instance
      if (!(e instanceof sc.SyncError) || Date.now() - cache.at < REFRESH_GAP_MS) throw e;
      data = copy(await readFresh());
      auth = sc.authShop(data, body);
    }
    // restore works for every shop that has a copy (one may be there from earlier)
    if (body.restore) return restore(req, res, auth, body);
    if (!auth.backup) return send(res, 200, { ok: true, sync: false, backup: false }, CORS);
    // asked by the shop's billing computer when the live channel knocks, or every few seconds without it:
    // did the owner press Refresh?
    if (body.look) {
      const ask = auth.on ? await getFiles().read(askFile(auth.shop)) : null;
      const at = (ask && Number(ask.data.at)) || 0, main = ask && ask.data.main;
      return send(res, 200, { ok: true, ask: now - at < ASK_MS ? at : 0, main: main ? { me: main.dev === auth.deviceId, at: main.at } : null, items: sc.catalogMark(auth.shop, auth.deviceId),
        live: auth.on ? await roomUrl(auth.shop, ask && ask.data).catch((e) => { console.error(e); }) : undefined }, CORS);
    }
    // "This is the billing device" turned on or off on a device
    if (typeof body.main === 'boolean') {
      if (auth.on) await knock([await changeAsk(auth.shop, (d) => {
        if (body.main) d.main = { dev: auth.deviceId, at: now };
        else if (d.main && d.main.dev === auth.deviceId) delete d.main;
      })]);
      return send(res, 200, { ok: true, main: body.main ? { me: true, at: now } : null }, CORS);
    }
    // cloud copy; owner item changes only with the owner dashboard (auth.on)
    const code = auth.shop.code, dev = auth.deviceId;
    const parts = sc.readPush(body, now);
    const rev = (auth.shop.sync && auth.shop.sync.ownerRev) || 0;
    const applied = Number(body.ownerRev);
    const known = body.ownerRev != null && Number.isFinite(applied) && applied >= 0;
    // first time: this device's items count as up to date with the owner's changes so far
    if (parts.catalog && !known) parts.catalog.ownerRev = rev;
    const files = getFiles();
    const pushedAt = new Date(now).toISOString();
    const base = 'sync/' + code + '/';
    const jobs = [];
    if (parts.live) jobs.push(files.write(base + 'live/' + dev + '.json', Object.assign({ pushedAt }, parts.live)));
    parts.months.forEach((m) => jobs.push(files.write(base + 'm/' + m.month + '/' + dev + '.json', Object.assign({ pushedAt }, m))));
    if (parts.catalog) jobs.push(files.write(base + 'catalog/' + dev + '.json', Object.assign({ pushedAt }, parts.catalog)));
    await Promise.all(jobs);
    if (jobs.length && sc.noteDevice(copy(auth.shop), dev, now, !!parts.catalog)) {
      await update((d) => {
        const shop = d.shops[code];
        return { changed: !!shop && sc.noteDevice(shop, dev, now, !!parts.catalog), result: null };
      });
      cache = null;
      // the shop's other devices take over the new items and settings
      if (auth.on && parts.catalog && LIVE_URL) await knock([((await files.read(askFile(auth.shop)).catch(() => null)) || {}).data]);
    }
    let changes = [];
    // a device that has never synced starts from now: it sends its own item list instead of replaying old changes
    if (auth.on && known && applied < rev) {
      const feed = await files.read(base + 'owner.json');
      changes = sc.changesSince(feed && feed.data, applied);
    }
    if (auth.on && parts.live) await pushQuietly(auth.owner, [{ shop: auth.shop, dev, advance: parts.live.advance }], now);
    const reply = { ok: true, sync: auth.on, backup: true, savedAt: pushedAt };
    if (auth.on) Object.assign(reply, { ownerRev: rev, changes, syncMinutes: core.syncMinutes(data) });
    send(res, 200, reply, CORS);
  } catch (e) {
    if (e instanceof sc.SyncError) return send(res, e.status, { ok: false, error: e.message }, CORS);
    if (e instanceof TooLarge) return send(res, 413, { ok: false, error: e.message }, CORS);
    console.error(e);
    send(res, 500, { ok: false, error: 'Server error' }, CORS);
  }
}

/*
 * Restore from the cloud copy, for a new or replaced device of the shop:
 *   { restore: 'index' }             months that hold bills or expenses, and the latest items and settings
 *   { restore: 'items' }             the item lists of all devices of the shop ("Bring back items", lost.js)
 *   { restore: 'newer', mark }       items and settings the other devices sent, unless mark says they are known
 *   { restore: 'month', month }      one month of bills and expenses, from all devices of the shop
 */
async function restore(req, res, auth, body) {
  const shop = auth.shop, files = getFiles();
  const base = 'sync/' + shop.code + '/';
  if (body.restore === 'month') {
    if (!sc.MONTH_RE.test(String(body.month || ''))) return send(res, 400, { ok: false, error: 'Bad month.' }, CORS);
    return sendBig(req, res, Object.assign({ ok: true }, await monthData(shop, body.month)), CORS);
  }
  if (body.restore === 'items') {
    const lists = await Promise.all(sc.shopDevices(shop).map((d) => files.read(base + 'catalog/' + d + '.json').then((r) => (r && r.data && r.data.products) || [])));
    return sendBig(req, res, { ok: true, lists: lists.filter((l) => l.length) }, CORS);
  }
  if (body.restore === 'newer') {
    const mark = sc.catalogMark(shop, auth.deviceId);
    if (mark === String(body.mark || '')) return send(res, 200, { ok: true, same: true }, CORS);
    const devs = (shop.sync && shop.sync.devices) || {};
    const ids = Object.keys(devs).filter((d) => d !== auth.deviceId && devs[d].catalogAt).sort((a, b) => String(devs[b].catalogAt).localeCompare(String(devs[a].catalogAt)));
    const sent = await Promise.all(ids.map((d) => files.read(base + 'catalog/' + d + '.json').then((r) => r && r.data)));
    // a device with an older version of the app does not say when it changed what: left out
    const lists = sent.filter((c) => c && c.edits).map((c) => ({ products: c.products, settings: Object.assign({}, c.settings || {}, c.backup || {}), edits: c.edits, ownerRev: c.ownerRev || 0 }));
    return sendBig(req, res, { ok: true, mark, lists }, CORS);
  }
  if (body.restore !== 'index') return send(res, 400, { ok: false, error: 'Bad request.' }, CORS);
  const devs = sc.shopDevices(shop);
  const [names, lives] = await Promise.all([
    files.list(base + 'm/'),
    Promise.all(devs.map((d) => files.read(base + 'live/' + d + '.json').then((r) => r && r.data)))
  ]);
  const months = new Set();
  names.forEach((n) => { const m = n.split('/'); if (sc.MONTH_RE.test(m[0]) && devs.includes(String(m[1]).replace(/\.json$/, ''))) months.add(m[0]); });
  lives.forEach((l) => { if (l && core.isDate(l.date) && ((l.orders || []).length || (l.expenses || []).length)) months.add(l.date.slice(0, 7)); });
  const dev = sc.catalogDevice(shop);
  const cat = dev ? await files.read(base + 'catalog/' + dev + '.json') : null;
  let catalog = null;
  if (cat && cat.data) {
    const feed = auth.on ? await files.read(base + 'owner.json') : null;
    const oc = sc.ownerCatalog(cat.data, feed && feed.data);
    catalog = { products: oc.products, settings: Object.assign({}, cat.data.settings || {}, cat.data.backup || {}), pushedAt: oc.pushedAt, edits: cat.data.edits };
  }
  return sendBig(req, res, {
    ok: true, shopName: shop.shopName,
    months: Array.from(months).sort(),
    catalog,
    advance: sc.mergeAdvance(lives),
    ownerRev: auth.on ? ((shop.sync && shop.sync.ownerRev) || 0) : undefined,
    lastCopyAt: core.lastSyncOf(shop)
  }, CORS);
}

// ---------------------------------------------------------------- owner dashboard: owner side
const ownerFails = new Map(), pushTests = new Map();
function ownerTooMany(key) {
  const f = ownerFails.get(key);
  if (!f) return false;
  if (Date.now() - f.first > FAIL_WINDOW_MS) { ownerFails.delete(key); return false; }
  return f.n >= FAIL_LIMIT;
}
function ownerFail(key) {
  if (ownerFails.size > 5000) ownerFails.clear();
  const f = ownerFails.get(key);
  if (!f || Date.now() - f.first > FAIL_WINDOW_MS) ownerFails.set(key, { n: 1, first: Date.now() });
  else f.n++;
}

function shopInfo(shop, today) {
  return { code: shop.code, shopName: shop.shopName, status: core.statusOf(shop, today), paidUntil: shop.paidUntil };
}

/** Bills and expenses of one month of a shop, from all its devices. */
async function monthData(shop, month) {
  const files = getFiles();
  const base = 'sync/' + shop.code + '/';
  const devs = sc.shopDevices(shop);
  const reads = [];
  devs.forEach((d) => { reads.push(files.read(base + 'm/' + month + '/' + d + '.json')); reads.push(files.read(base + 'live/' + d + '.json')); });
  const got = (await Promise.all(reads)).map((r) => r && r.data);
  const parts = got.filter((p) => p && (p.month === month || String(p.date || '').slice(0, 7) === month));
  const m = sc.mergeParts(parts);
  const inMonth = (k) => String(k || '').slice(0, 7) === month;
  return {
    month,
    orders: m.orders.filter((o) => inMonth(o.day || core.todayIn(core.TZ, o.createdAt))),
    expenses: m.expenses.filter((x) => inMonth(x.date)),
    updatedAt: got.reduce((a, p) => (p && p.pushedAt && (!a || p.pushedAt > a) ? p.pushedAt : a), null)
  };
}

async function ownerFeed(code) {
  return getFiles().read('sync/' + code + '/owner.json');
}

/** POST /api/owner  { action, ... }  with header Authorization: Bearer <token> (except login) */
async function owner(req, res) {
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'POST only' });
  const body = await readBody(req, 3 * 1024 * 1024);
  if (!body) return send(res, 400, { ok: false, error: 'Bad request' });
  const now = Date.now();
  const today = core.todayIn(core.TZ, now);
  try {
    if (body.action === 'login') {
      const ip = clientIp(req);
      const phoneKey = 'p:' + core.normPhone(body.phone);
      if (ownerTooMany(ip) || ownerTooMany(phoneKey)) return send(res, 429, { ok: false, error: 'Too many wrong attempts. Try again in 15 minutes.' });
      const data = await readFresh();
      const o = core.findOwnerByPhone(data, body.phone);
      if (!o || !core.passwordMatches(o, String(body.password || '').slice(0, 200))) {
        ownerFail(ip); ownerFail(phoneKey);
        await new Promise((r) => setTimeout(r, 600));
        return send(res, 401, { ok: false, error: 'Wrong mobile number or password.' });
      }
      if (!o.dashboard) return send(res, 403, { ok: false, error: 'The owner dashboard is not active for this account. Please contact ' + (((data.settings || {}).vendor || {}).name || 'your software provider') + '.' });
      ownerFails.delete(ip); ownerFails.delete(phoneKey);
      return send(res, 200, { ok: true, token: sc.signSession(o, now), name: o.name });
    }

    const auth = String(req.headers.authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const data = await readCached();
    const o = sc.readSession(data, token, now);
    if (!o) return send(res, 401, { ok: false, error: 'Please log in again.', login: true });
    const vendor = (data.settings && data.settings.vendor) || { name: '', phone: '' };
    if (!o.dashboard) return send(res, 403, { ok: false, error: 'The owner dashboard has been turned off. Please contact ' + (vendor.name || 'your software provider') + '.', login: true });
    const shops = (o.shops || []).map((c) => data.shops[c]).filter(Boolean);
    const pick = () => {
      const shop = shops.find((s) => s.code === core.normCode(body.code));
      if (!shop) throw new sc.SyncError(404, 'Shop not found.');
      return shop;
    };

    switch (body.action) {
      case 'overview': {
        const files = getFiles(), seen = [];
        const list = await Promise.all(shops.map(async (shop) => {
          const devs = sc.shopDevices(shop);
          const lives = await Promise.all(devs.map((d) => files.read('sync/' + shop.code + '/live/' + d + '.json').then((r) => r && r.data)));
          devs.forEach((dev, i) => { if (lives[i]) seen.push({ shop, dev, advance: lives[i].advance }); });
          return Object.assign(shopInfo(shop, today), { today: sc.todaySummary(lives, today), advance: sc.openAdvance(lives, now), lastSyncAt: core.lastSyncOf(shop), devices: sc.shopDevices(shop).length });
        }));
        await pushQuietly(o, seen, now);
        let pushKey = '';
        try { pushKey = ((await readPush()) || (await changePush(() => {}))).keys.pub; } catch (e) { console.error(e); }
        return send(res, 200, { ok: true, owner: { name: o.name, phone: o.phone }, today, vendor, syncMinutes: core.syncMinutes(data), shops: list, pushKey });
      }
      // Refresh: the shops' computers see it within seconds and send their bills (sync, look) ...
      case 'ask': {
        const list = shops.filter((s) => core.statusOf(s, today) === 'active' && sc.shopDevices(s).length);
        await knock(await Promise.all(list.map((s) => changeAsk(s, (d) => { d.at = now; }))));
        return send(res, 200, { ok: true, at: now, shops: list.map((s) => s.code) });
      }
      // ... and the page asks which of them have answered
      case 'asked': {
        const at = Number(body.at);
        if (!(at > 0)) throw new sc.SyncError(400, 'Bad request');
        const want = shops.filter((s) => Array.isArray(body.shops) && body.shops.includes(s.code));
        const got = await Promise.all(want.map(async (s) => {
          const [ask, lives] = await Promise.all([getFiles().read(askFile(s)),
            Promise.all(sc.shopDevices(s).map((dev) => getFiles().read('sync/' + s.code + '/live/' + dev + '.json').then((r) => ({ dev, live: r && r.data }))))]);
          return sc.answered(lives, ask && ask.data.main, at, now) ? s.code : null;
        }));
        return send(res, 200, { ok: true, answered: got.filter(Boolean) });
      }
      // phone notifications: this phone on (also sent again when the page opens), off, and a test message
      case 'push-on': {
        const sub = pc.cleanSub(body.sub, body.lang);
        if (!sub) throw new sc.SyncError(400, 'This browser cannot get notifications.');
        await changePush((p) => { pc.addSub(p, o, sub, now); });
        return send(res, 200, { ok: true });
      }
      case 'push-off': {
        const at = String(body.endpoint || '');
        await changePush((p) => { const mine = p.owners[o.id]; if (mine && mine.subs.some((s) => s.endpoint === at)) pc.removeSubs(p, [at]); });
        return send(res, 200, { ok: true });
      }
      case 'push-test': {
        if (now - (pushTests.get(o.id) || 0) < 5000) throw new sc.SyncError(429, 'Please wait a few seconds and try again.');
        pushTests.set(o.id, now);
        const f = await getFiles().read(pc.FILE), mine = f && f.data.owners[o.id];
        const sub = mine && mine.subs.find((s) => s.endpoint === String(body.endpoint || ''));
        if (!sub) throw new sc.SyncError(404, 'Notifications are off for this phone. Turn them on again.');
        if (!(await sendPush(f.data.keys, [{ sub, msg: pc.testMessage(sub.lang) }]))) throw new sc.SyncError(502, 'The message could not be sent. Turn notifications off and on again.');
        return send(res, 200, { ok: true });
      }
      case 'advance': {
        const shop = pick();
        const lives = await Promise.all(sc.shopDevices(shop).map((d) => getFiles().read('sync/' + shop.code + '/live/' + d + '.json').then((r) => r && r.data)));
        return sendBig(req, res, { ok: true, code: shop.code, advance: sc.mergeAdvance(lives) });
      }
      case 'month': {
        const shop = pick();
        if (!sc.MONTH_RE.test(String(body.month || ''))) throw new sc.SyncError(400, 'Bad month.');
        return sendBig(req, res, Object.assign({ ok: true, code: shop.code }, await monthData(shop, body.month)));
      }
      case 'catalog': {
        const shop = pick();
        const dev = sc.catalogDevice(shop);
        const cat = dev ? await getFiles().read('sync/' + shop.code + '/catalog/' + dev + '.json') : null;
        const feed = await ownerFeed(shop.code);
        return sendBig(req, res, Object.assign({ ok: true, code: shop.code, rev: (shop.sync && shop.sync.ownerRev) || 0 }, sc.ownerCatalog(cat && cat.data, feed && feed.data)));
      }
      case 'items': {
        const shop = pick();
        if (!Array.isArray(body.changes) || !body.changes.length || body.changes.length > 500) throw new sc.SyncError(400, 'No item changes.');
        const changes = body.changes.map(sc.cleanChange);
        const files = getFiles();
        let rev = 0;
        for (let attempt = 0; ; attempt++) {
          try {
            const cur = await getFiles().read('sync/' + shop.code + '/owner.json', attempt >= 1);
            const feed = (cur && cur.data) || { rev: 0, changes: [] };
            feed.rev = Math.max(Number(feed.rev) || 0, (shop.sync && shop.sync.ownerRev) || 0);
            rev = sc.addChanges(feed, changes, now);
            await files.write('sync/' + shop.code + '/owner.json', feed, cur ? cur.etag : undefined);
            break;
          } catch (e) {
            if (!(e instanceof Conflict) || attempt >= 5) throw e;
          }
        }
        await update((d) => {
          const s = d.shops[shop.code];
          if (!s) return { changed: false, result: null };
          if (!s.sync || typeof s.sync !== 'object') s.sync = { ownerRev: 0, devices: {} };
          if ((s.sync.ownerRev || 0) >= rev) return { changed: false, result: null };
          s.sync.ownerRev = rev;
          return { changed: true, result: null };
        });
        cache = null;
        return send(res, 200, { ok: true, rev });
      }
      default:
        throw new sc.SyncError(400, 'Unknown action.');
    }
  } catch (e) {
    if (e instanceof sc.SyncError) return send(res, e.status, { ok: false, error: e.message });
    console.error(e);
    send(res, 500, { ok: false, error: 'Server error' });
  }
}

module.exports = { licence, admin, sync, owner, menu, contact, remind };
