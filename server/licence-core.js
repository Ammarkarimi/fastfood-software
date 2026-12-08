/*
 * Licence rules. Pure functions working on one data object:
 *   { version, shops: { CODE: shop }, settings: { vendor: { name, phone } } }
 * The caller loads and saves the data (see store.js).
 */
'use strict';
const crypto = require('crypto');

const TZ = process.env.LICENCE_TIMEZONE || 'Asia/Kolkata';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DEVICES = 20;
// A new device is recorded at most this often per shop (the first check of each day always is),
// so a leaked code cannot be used to force endless storage writes.
const DEVICE_WRITE_GAP_MS = 10 * 60 * 1000;
const DEVICE_ID_RE = /^[A-Za-z0-9]{8,64}$/;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function emptyData() {
  return { version: 1, shops: {}, settings: { vendor: { name: '', phone: '' } } };
}

function todayIn(tz, now) {
  return new Date(now || Date.now()).toLocaleDateString('en-CA', { timeZone: tz || TZ });
}

function isDate(s) {
  if (!DATE_RE.test(String(s || ''))) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}

/** Whole days from date a to date b (both YYYY-MM-DD). */
function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
}

/** Add months, keeping the end of month sensible (31 Jan + 1 month = 28/29 Feb). */
function addMonths(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

function newCode(existing) {
  for (;;) {
    const bytes = crypto.randomBytes(8);
    let s = '';
    for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
    const code = 'FFP-' + s.slice(0, 4) + '-' + s.slice(4);
    if (!existing || !existing[code]) return code;
  }
}

/** Accepts "ffp xxxx xxxx", "FFPXXXXXXXX" etc. Returns "FFP-XXXX-XXXX" or ''. */
function normCode(input) {
  const s = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const body = s.startsWith('FFP') ? s.slice(3) : s;
  if (body.length !== 8) return '';
  return 'FFP-' + body.slice(0, 4) + '-' + body.slice(4);
}

function statusOf(shop, today) {
  if (shop.blocked) return 'blocked';
  if (!shop.paidUntil || shop.paidUntil < today) return 'expired';
  return 'active';
}

/** Windows desktop app allowed? Shops created before this option existed keep it. */
function desktopOn(shop) { return shop.desktop !== false; }

function text(v, max) { return String(v == null ? '' : v).trim().slice(0, max); }

/** Licence check from a shop's app. Returns { result, changed }. */
function check(data, body, now) {
  now = now || Date.now();
  const today = todayIn(TZ, now);
  const vendor = (data.settings && data.settings.vendor) || { name: '', phone: '' };
  const code = normCode(body && body.code);
  const shop = code && data.shops[code];
  if (!shop) {
    return { changed: false, result: { ok: true, status: 'invalid', vendor, serverDate: today } };
  }
  const status = statusOf(shop, today);
  let changed = false;
  const deviceId = DEVICE_ID_RE.test(String(body.deviceId || '')) ? String(body.deviceId) : '';
  const iso = new Date(now).toISOString();
  const newDay = !shop.lastSeenAt || shop.lastSeenAt.slice(0, 10) !== iso.slice(0, 10);
  if (newDay) { shop.lastSeenAt = iso; changed = true; }
  const lastWrite = shop.lastWriteAt ? Date.parse(shop.lastWriteAt) : 0;
  if (deviceId && (newDay || now - lastWrite >= DEVICE_WRITE_GAP_MS)) {
    if (!shop.devices || typeof shop.devices !== 'object') shop.devices = {};
    const dev = own(shop.devices, deviceId) ? shop.devices[deviceId] : null;
    if (!dev || String(dev.lastSeenAt || '').slice(0, 10) !== iso.slice(0, 10)) {
      shop.devices[deviceId] = { lastSeenAt: iso, platform: text(body.platform, 20), shopName: text(body.shopName, 80) };
      const ids = Object.keys(shop.devices);
      if (ids.length > MAX_DEVICES) {
        ids.sort((a, b) => shop.devices[a].lastSeenAt.localeCompare(shop.devices[b].lastSeenAt));
        ids.slice(0, ids.length - MAX_DEVICES).forEach((id) => delete shop.devices[id]);
      }
      changed = true;
    }
  }
  if (changed) shop.lastWriteAt = iso;
  const result = {
    ok: true, status, code,
    shopName: shop.shopName, phone: shop.phone,
    paidUntil: shop.paidUntil,
    daysLeft: shop.paidUntil ? daysBetween(today, shop.paidUntil) : null,
    desktop: desktopOn(shop),
    vendor, serverDate: today
  };
  // Desktop app on a licence without it: "blocked" so that older app versions also stop billing;
  // newer versions read the reason and explain it.
  if (status === 'active' && body.platform === 'windows' && !desktopOn(shop)) {
    result.status = 'blocked';
    result.reason = 'desktop';
  }
  return { changed, result };
}

class InputError extends Error {}

function shopFields(input, partial) {
  const out = {};
  if (!partial || 'shopName' in input) {
    out.shopName = text(input.shopName, 80);
    if (!out.shopName) throw new InputError('Shop name is required.');
  }
  if (!partial || 'phone' in input) out.phone = text(input.phone, 20);
  if (!partial || 'notes' in input) out.notes = text(input.notes, 300);
  if (!partial || 'paidUntil' in input) {
    if (!isDate(input.paidUntil)) throw new InputError('Paid until must be a valid date.');
    out.paidUntil = input.paidUntil;
  }
  // new shops get the desktop app only when it is ticked
  if (!partial || 'desktop' in input) out.desktop = input.desktop === true;
  return out;
}

function getShop(data, code) {
  const c = normCode(code);
  const shop = c && data.shops[c];
  if (!shop) throw new InputError('Licence code not found.');
  return shop;
}

/** Admin panel actions. Returns { result, changed }. */
function admin(data, action, p, now) {
  now = now || Date.now();
  p = p || {};
  const iso = new Date(now).toISOString();
  const today = todayIn(TZ, now);
  const list = () => ({
    today,
    settings: data.settings,
    shops: Object.values(data.shops)
      .map((s) => Object.assign({}, s, { status: statusOf(s, today), daysLeft: s.paidUntil ? daysBetween(today, s.paidUntil) : null, deviceCount: Object.keys(s.devices || {}).length, desktop: desktopOn(s) }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  });

  switch (action) {
    case 'list':
      return { changed: false, result: list() };
    case 'create': {
      const f = shopFields(p, false);
      const code = newCode(data.shops);
      data.shops[code] = Object.assign({ code, blocked: false, createdAt: iso, updatedAt: iso, lastSeenAt: null, devices: {} }, f);
      return { changed: true, result: Object.assign(list(), { created: code }) };
    }
    case 'update': {
      const shop = getShop(data, p.code);
      Object.assign(shop, shopFields(p, true), { updatedAt: iso });
      return { changed: true, result: list() };
    }
    case 'extend': {
      const shop = getShop(data, p.code);
      const months = Number(p.months);
      if (![1, 3, 6, 12].includes(months)) throw new InputError('Choose 1, 3, 6 or 12 months.');
      const base = shop.paidUntil && shop.paidUntil >= today ? shop.paidUntil : today;
      shop.paidUntil = addMonths(base, months);
      shop.updatedAt = iso;
      return { changed: true, result: list() };
    }
    case 'block':
    case 'unblock': {
      const shop = getShop(data, p.code);
      shop.blocked = action === 'block';
      shop.updatedAt = iso;
      return { changed: true, result: list() };
    }
    case 'delete': {
      const shop = getShop(data, p.code);
      delete data.shops[shop.code];
      return { changed: true, result: list() };
    }
    case 'settings': {
      data.settings = data.settings || {};
      data.settings.vendor = { name: text(p.name, 80), phone: text(p.phone, 20) };
      return { changed: true, result: list() };
    }
    default:
      throw new InputError('Unknown action.');
  }
}

module.exports = { emptyData, todayIn, isDate, daysBetween, addMonths, newCode, normCode, statusOf, check, admin, InputError, TZ };
