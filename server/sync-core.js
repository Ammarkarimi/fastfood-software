/*
 * Owner dashboard: rules for the data that shops send and the owner reads.
 * Pure functions; handlers.js does the storage.
 *
 * Files per shop (gzip JSON, see store.js files()):
 *   sync/<CODE>/live/<device>.json         today's bills and expenses of one device
 *   sync/<CODE>/m/<YYYY-MM>/<device>.json  one month of one device (days before "today" when sent)
 *   sync/<CODE>/catalog/<device>.json      items and bill settings of one device
 *   sync/<CODE>/owner.json                 item changes made by the owner, for the shop's devices to apply
 *   sync/<CODE>/ask.json                   when the owner last pressed Refresh; the shop's devices then send at once.
 *                                          Also the device chosen for billing: main { dev, at }
 * Each device writes only its own files, so two devices of a shop never overwrite each other.
 */
'use strict';
const crypto = require('crypto');
const core = require('./licence-core');
const { advanceNewer } = require('../js/backup-check');

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DEVICE_ID_RE = /^[A-Za-z0-9]{8,64}$/;
const MAX_ORDERS = 40000;          // per month per device
const MAX_EXPENSES = 5000;
const MAX_ADVANCE = 2000;
const MAX_PRODUCTS = 2000;
const MAX_OWNER_CHANGES = 400;     // kept in owner.json, oldest dropped
const DEVICE_KEEP_DAYS = 400;      // a device that has not sent data for this long is forgotten
const SESSION_DAYS = 30;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

class SyncError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---------------------------------------------------------------- shop side
/** May this device of this shop send data? Returns { shop, owner } or throws SyncError. */
function authShop(data, body) {
  const code = core.normCode(body && body.code);
  const shop = code && data.shops[code];
  if (!shop) throw new SyncError(403, 'Unknown licence code.');
  const deviceId = String(body.deviceId || '');
  if (!DEVICE_ID_RE.test(deviceId) || !own(shop.devices || {}, deviceId)) throw new SyncError(403, 'This device is not registered. Check the licence first.');
  if (shop.blocked) throw new SyncError(403, 'Licence blocked.');
  const owner = core.ownerOfShop(data, code);
  return { shop, owner, deviceId, on: !!(owner && owner.dashboard), backup: core.backupOn(data, shop) };
}

function cleanList(list, max, what, check) {
  if (list == null) return [];
  if (!Array.isArray(list)) throw new SyncError(400, what + ' must be a list.');
  if (list.length > max) throw new SyncError(413, 'Too many ' + what + '.');
  for (const x of list) if (!isObj(x) || !ID_RE.test(String(x.id || '')) || !check(x)) throw new SyncError(400, 'Bad ' + what + ' record.');
  return list;
}
const okOrder = (o) => Number.isFinite(o.createdAt) && Array.isArray(o.items);
const okExpense = (x) => core.isDate(x.date) && Number.isFinite(Number(x.amount));
const okAdvance = (e) => Number.isFinite(e.dueAt) && Number.isFinite(e.updatedAt) && Array.isArray(e.items) && e.items.length <= 300 && e.items.every(isObj) && ['open', 'delivered', 'cancelled'].includes(e.status) && (e.pays == null || (Array.isArray(e.pays) && e.pays.every(isObj)));
const okProduct = (p) => typeof p.name === 'string';

/** Validates a push from a shop. Returns the parts to store. */
function readPush(body, now) {
  const out = { live: null, months: [], catalog: null };
  const today = core.todayIn(core.TZ, now), lastMonth = core.addMonths(today, 1).slice(0, 7);
  if (body.live != null) {
    const l = body.live;
    if (!isObj(l) || !core.isDate(l.date) || core.daysBetween(today, l.date) > 1) throw new SyncError(400, 'Bad live data.');
    out.live = { date: l.date, orders: cleanList(l.orders, MAX_ORDERS, 'bills', okOrder), expenses: cleanList(l.expenses, MAX_EXPENSES, 'expenses', okExpense) };
    // advance orders: the device's whole list goes with every live file
    const adv = cleanList(l.advance, MAX_ADVANCE, 'advance orders', okAdvance);
    if (adv.length) out.live.advance = adv;
    // the owner's Refresh this file answers, and when a bill was last made on this device
    for (const k of ['asked', 'made']) if (l[k] > 0 && Number.isFinite(l[k])) out.live[k] = Math.min(l[k], now);
  }
  if (body.months != null) {
    if (!Array.isArray(body.months) || body.months.length > 3) throw new SyncError(400, 'Send at most 3 months at a time.');
    for (const m of body.months) {
      // only real months: a leaked code must not be able to fill the storage with made-up ones
      if (!isObj(m) || !MONTH_RE.test(String(m.month || '')) || m.month < '2015-01' || m.month > lastMonth) throw new SyncError(400, 'Bad month.');
      out.months.push({ month: m.month, orders: cleanList(m.orders, MAX_ORDERS, 'bills', okOrder), expenses: cleanList(m.expenses, MAX_EXPENSES, 'expenses', okExpense) });
    }
  }
  if (body.catalog != null) {
    const c = body.catalog;
    if (!isObj(c)) throw new SyncError(400, 'Bad items.');
    out.catalog = { products: cleanList(c.products, MAX_PRODUCTS, 'items', okProduct), settings: cleanSettings(c.settings), ownerRev: Number(c.ownerRev) || 0 };
    if (c.backup != null) out.catalog.backup = cleanBackupSettings(c.backup);
    if (c.edits != null) out.catalog.edits = cleanEdits(c.edits, now);
  }
  return out;
}

// bill settings the owner's screens need (receipt preview, money format); never the PIN
const SETTING_KEYS = ['shopName', 'tagline', 'address', 'phone', 'gstin', 'footer', 'currency', 'locale', 'taxEnabled', 'taxRate', 'taxInclusive', 'taxLabel',
  'rounding', 'upiId', 'upiName', 'showUpiOnReceipt', 'paperWidth', 'billPrefix', 'tokenReset', 'orderTypes', 'defaultOrderType', 'itemCase'];
function cleanSettings(s) {
  const out = {};
  if (!isObj(s)) return out;
  for (const k of SETTING_KEYS) {
    if (!own(s, k)) continue;
    const v = s[k];
    if (typeof v === 'string') out[k] = v.slice(0, 300);
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
  }
  return out;
}

/*
 * All settings of the shop for the cloud copy, so a new device is ready at once.
 * Never the PIN; the printer and direct printing belong to the device.
 */
const BACKUP_SKIP = ['pin', 'pinHash', 'printerName', 'directPrint', 'lastBackupAt'];
const SETTING_NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
function cleanBackupSettings(s) {
  const out = {};
  if (!isObj(s)) return out;
  let n = 0;
  for (const k of Object.keys(s)) {
    if (!SETTING_NAME.test(k) || BACKUP_SKIP.includes(k) || ++n > 120) continue;
    const v = s[k];
    if (typeof v === 'string') out[k] = v.slice(0, 2000);
    else if ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean') out[k] = v;
  }
  return out;
}

/** When settings were changed and items deleted on that device, and when a bill was last made there. */
function cleanEdits(e, now) {
  const out = { set: {}, gone: {} };
  if (!isObj(e)) return out;
  for (const part of ['set', 'gone']) {
    if (!isObj(e[part])) continue;
    for (const k of Object.keys(e[part]).slice(-4000)) {
      const t = e[part][k];
      if (k && k.length <= 90 && k !== '__proto__' && Number.isFinite(t) && t > 0) out[part][k] = Math.min(t, now);
    }
  }
  if (Number.isFinite(e.made) && e.made > 0) out.made = Math.min(e.made, now);
  return out;
}

/** Changes when another device of the shop has sent its items or settings. Holds no device id. */
function catalogMark(shop, deviceId) {
  const devs = (shop.sync && shop.sync.devices) || {};
  const l = Object.keys(devs).filter((d) => d !== deviceId && devs[d].catalogAt).sort().map((d) => d + '|' + devs[d].catalogAt);
  return l.length ? require('crypto').createHash('sha256').update(l.join('\n')).digest('hex').slice(0, 16) : '';
}

/**
 * Notes in the licence data that a device sent data (at most once a day, or when its items change),
 * so the owner's screens know which device files to read. Returns true if the data changed.
 */
function noteDevice(shop, deviceId, now, catalogSent) {
  const iso = new Date(now).toISOString();
  if (!isObj(shop.sync)) shop.sync = { ownerRev: 0, devices: {} };
  if (!isObj(shop.sync.devices)) shop.sync.devices = {};
  const devs = shop.sync.devices;
  const d = own(devs, deviceId) ? devs[deviceId] : null;
  let changed = false;
  if (!d || String(d.pushedAt || '').slice(0, 10) !== iso.slice(0, 10) || catalogSent) {
    devs[deviceId] = Object.assign({}, d || {}, { pushedAt: iso });
    if (catalogSent) devs[deviceId].catalogAt = iso;
    changed = true;
  }
  for (const id of Object.keys(devs)) {
    if (now - Date.parse(devs[id].pushedAt || 0) > DEVICE_KEEP_DAYS * 864e5) { delete devs[id]; changed = true; }
  }
  return changed;
}

/** Device ids of a shop that have sent data, newest first. */
function shopDevices(shop) {
  const devs = (shop.sync && shop.sync.devices) || {};
  return Object.keys(devs).sort((a, b) => String(devs[b].pushedAt).localeCompare(String(devs[a].pushedAt)));
}

/** The device whose item list the owner sees: the one that sent its items last. */
function catalogDevice(shop) {
  const devs = (shop.sync && shop.sync.devices) || {};
  let best = null;
  for (const id of Object.keys(devs)) if (devs[id].catalogAt && (!best || devs[id].catalogAt > devs[best].catalogAt)) best = id;
  return best;
}

// ---------------------------------------------------------------- owner item changes
const PRODUCT_FIELDS = ['name', 'category', 'code', 'type', 'per', 'unit', 'price', 'color', 'image', 'active', 'trackStock', 'stock', 'lowStock', 'sort'];

/** Checks one change sent by the owner's screen: { id, name, fields } or { id, name, delete: true }. */
function cleanChange(c) {
  if (!isObj(c) || !ID_RE.test(String(c.id || ''))) throw new SyncError(400, 'Bad item change.');
  const out = { id: String(c.id), name: core.text(c.name, 80) };
  if (c.delete === true) { out.delete = true; return out; }
  if (!isObj(c.fields)) throw new SyncError(400, 'Bad item change.');
  out.fields = {};
  for (const k of PRODUCT_FIELDS) {
    if (!own(c.fields, k)) continue;
    const v = c.fields[k];
    if (k === 'image') {
      if (v !== '' && !(typeof v === 'string' && (/^lib:[a-z0-9-]{1,40}$/.test(v) || (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 600000)))) throw new SyncError(400, 'Bad photo.');
      out.fields.image = v;
    } else if (['price', 'per', 'stock', 'lowStock', 'sort'].includes(k)) {
      const n = Number(v);
      if (!Number.isFinite(n) || n < -1e9 || n > 1e9) throw new SyncError(400, 'Bad number for ' + k + '.');
      out.fields[k] = n;
    } else if (['active', 'trackStock'].includes(k)) {
      out.fields[k] = v === true;
    } else if (k === 'type') {
      if (!['weight', 'count', 'volume'].includes(v)) throw new SyncError(400, 'Bad item type.');
      out.fields.type = v;
    } else if (k === 'unit' && v == null) {
      out.fields.unit = null;
    } else {
      out.fields[k] = core.text(v, k === 'name' ? 80 : 40);
    }
  }
  if (c.isNew === true) {
    if (!out.fields.name || !out.fields.type || !(out.fields.price >= 0)) throw new SyncError(400, 'A new item needs a name, type and rate.');
    out.isNew = true;
  }
  if ('name' in out.fields && !out.fields.name) throw new SyncError(400, 'Item name is required.');
  return out;
}

/** Adds owner changes to the feed { rev, changes: [...] }. Returns the new revision. */
function addChanges(feed, changes, now) {
  if (!Array.isArray(feed.changes)) feed.changes = [];
  feed.rev = Number(feed.rev) || 0;
  const at = new Date(now).toISOString();
  for (const c of changes) {
    feed.rev += 1;
    feed.changes.push(Object.assign({ rev: feed.rev, at }, c));
  }
  if (feed.changes.length > MAX_OWNER_CHANGES) feed.changes = feed.changes.slice(-MAX_OWNER_CHANGES);
  return feed.rev;
}

/** Changes a device has not applied yet. */
function changesSince(feed, rev) {
  return (feed && Array.isArray(feed.changes) ? feed.changes : []).filter((c) => c.rev > rev);
}

/** The shop's items as the owner should see them: last item list from the shop with newer owner changes on top. */
function ownerCatalog(catalog, feed) {
  const products = (catalog && Array.isArray(catalog.products) ? catalog.products : []).map((p) => Object.assign({}, p));
  const pending = changesSince(feed, (catalog && catalog.ownerRev) || 0);
  for (const c of pending) applyChange(products, c);
  return { products, settings: (catalog && catalog.settings) || {}, pushedAt: (catalog && catalog.pushedAt) || null, pending: pending.length };
}

/** Same matching as the shop app: by id, otherwise by the item's name. Mutates list. */
function applyChange(list, c) {
  let i = list.findIndex((p) => p.id === c.id);
  if (i < 0 && c.name) i = list.findIndex((p) => String(p.name || '').toLowerCase() === c.name.toLowerCase());
  if (c.delete) { if (i >= 0) list.splice(i, 1); return; }
  if (i >= 0) {
    Object.assign(list[i], c.fields);
    if (list[i].unit == null) delete list[i].unit;
  } else if (c.isNew) {
    const p = Object.assign({ id: c.id, active: true, trackStock: false, stock: 0, lowStock: 0, createdAt: Date.parse(c.at) || Date.now() }, c.fields);
    if (p.unit == null) delete p.unit;
    list.push(p);
  }
}

// ---------------------------------------------------------------- owner reads
/** Joins device files into one list per kind. Newer copy of the same bill wins. */
function mergeParts(parts) {
  const orders = new Map(), expenses = new Map();
  parts.filter(Boolean).sort((a, b) => String(a.pushedAt).localeCompare(String(b.pushedAt))).forEach((p) => {
    (p.orders || []).forEach((o) => orders.set(o.id, o));
    (p.expenses || []).forEach((x) => expenses.set(x.id, x));
  });
  return { orders: Array.from(orders.values()), expenses: Array.from(expenses.values()) };
}

/** Advance orders of a shop from its devices' live files (of any date); the copy of each that counts. */
function mergeAdvance(lives) {
  const by = new Map();
  lives.forEach((l) => ((l && l.advance) || []).forEach((e) => { const x = by.get(e.id); if (!x || advanceNewer(e, x)) by.set(e.id, e); }));
  return Array.from(by.values()).sort((a, b) => a.dueAt - b.dueAt);
}
/** For the owner's first page: orders still to deliver (one long past is left out: its device is no longer used). */
function openAdvance(lives, now) {
  return mergeAdvance(lives).filter((e) => e.status === 'open' && e.dueAt > now - 7 * 864e5);
}

/**
 * Has the shop answered the owner's Refresh of the time at? Every device that made a bill in the
 * last day must have; a device that only looks (a restored laptop) does not count for them.
 * main: the device chosen for billing. The others then count only for bills made after that, so a
 * computer without power is not waited for. lives: [{ dev, live }]
 */
function answered(lives, main, at, now) {
  const all = lives.filter((x) => x.live), yes = (x) => (x.live.asked || 0) >= at;
  const since = (main && main.at) || 0, day = (t) => now - t < 864e5;
  if (since && day(since) && !all.some((x) => x.dev === main.dev)) return false;
  const made = (x) => { const t = x.live.made || 0; return since && x.dev === main.dev ? Math.max(t, since) : t > since ? t : 0; };
  return all.some(yes) && all.filter((x) => day(made(x))).every(yes);
}

/** Today's figures of a shop from its devices' live files. */
function todaySummary(lives, today) {
  const parts = lives.filter((l) => l && l.date === today);
  const m = mergeParts(parts);
  const ok = m.orders.filter((o) => o.status !== 'cancelled');
  const r2 = (n) => Math.round(n * 100) / 100;
  const pay = { cash: 0, upi: 0, card: 0, due: 0, advance: 0 };
  ok.forEach((o) => { const k = o.status === 'due' ? 'due' : o.payment; if (k in pay) pay[k] = r2(pay[k] + (Number(o.total) || 0) - (Number(o.advance) || 0)); pay.advance = r2(pay.advance + (Number(o.advance) || 0)); });
  // money taken today for advance orders, less what was given back
  const advanceTaken = r2(mergeAdvance(lives).reduce((a, e) => a + (e.pays || []).reduce((b, p) => b + (p.day === today ? Number(p.amount) || 0 : 0), 0), 0));
  return {
    date: today,
    bills: ok.length,
    sales: r2(ok.reduce((a, o) => a + (Number(o.total) || 0), 0)),
    expenses: r2(m.expenses.reduce((a, x) => a + (Number(x.amount) || 0), 0)),
    cancelled: m.orders.length - ok.length,
    combined: ok.map((o) => o.combo && o.combo.id).filter(Boolean), // to count a bill of two shops once
    pay,
    advanceTaken,
    lastBillAt: ok.reduce((a, o) => Math.max(a, o.createdAt || 0), 0) || null,
    updatedAt: lives.reduce((a, l) => (l && l.pushedAt && (!a || l.pushedAt > a) ? l.pushedAt : a), null)
  };
}

function monthsBetween(from, to) {
  const out = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number);
  const [ty, tm] = to.slice(0, 7).split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(y + '-' + String(m).padStart(2, '0'));
    if (++m > 12) { m = 1; y++; }
    if (out.length > 24) break;
  }
  return out;
}

// ---------------------------------------------------------------- owner sessions
function sessionKey() {
  const base = process.env.OWNER_SESSION_SECRET || process.env.BLOB_READ_WRITE_TOKEN || process.env.ADMIN_PASSWORD;
  if (!base) {
    if (!sessionKey.dev) sessionKey.dev = crypto.randomBytes(32).toString('hex');
    return sessionKey.dev;
  }
  return crypto.createHash('sha256').update('owner-session|' + base).digest('hex');
}
const b64u = (s) => Buffer.from(s).toString('base64url');

function signSession(owner, now) {
  const body = b64u(JSON.stringify({ o: owner.id, v: owner.sv || 1, exp: (now || Date.now()) + SESSION_DAYS * 864e5 }));
  const mac = crypto.createHmac('sha256', sessionKey()).update(body).digest('base64url');
  return body + '.' + mac;
}

/** Owner for a session token, or null when it is wrong, expired, or the password was changed since. */
function readSession(data, token, now) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2 || parts[0].length > 400) return null;
  const want = crypto.createHmac('sha256', sessionKey()).update(parts[0]).digest();
  let got;
  try { got = Buffer.from(parts[1], 'base64url'); } catch (e) { return null; }
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  let s;
  try { s = JSON.parse(Buffer.from(parts[0], 'base64url').toString()); } catch (e) { return null; }
  if (!s || s.exp < (now || Date.now())) return null;
  const owner = data.owners && own(data.owners, String(s.o)) ? data.owners[s.o] : null;
  if (!owner || (owner.sv || 1) !== s.v) return null;
  return owner;
}

module.exports = {
  SyncError, authShop, readPush, cleanSettings, cleanBackupSettings, BACKUP_SKIP, noteDevice, shopDevices, catalogDevice, catalogMark, cleanEdits,
  cleanChange, addChanges, changesSince, ownerCatalog, applyChange,
  mergeParts, mergeAdvance, openAdvance, answered, todaySummary, monthsBetween, signSession, readSession, MONTH_RE
};
