/*
 * Licence rules. Pure functions working on one data object:
 *   { version, shops: { CODE: shop }, owners: { ID: owner }, settings: { vendor: { name, phone }, syncMinutes } }
 * The caller loads and saves the data (see store.js).
 *
 * An owner is a person with several shops. When the vendor turns on the owner dashboard for them,
 * their shops send bills, expenses and items to the server (see sync-core.js) and the owner sees
 * all shops at /owner, logging in with phone number and password.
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
const NEW_DEVICES_A_DAY = 3;
const DEVICE_ID_RE = /^[A-Za-z0-9]{8,64}$/;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const SYNC_MINUTES = [15, 30, 60, 120];
const DEFAULT_SYNC_MINUTES = 60;

function emptyData() {
  return { version: 1, shops: {}, owners: {}, settings: { vendor: { name: '', phone: '' }, syncMinutes: DEFAULT_SYNC_MINUTES } };
}

function syncMinutes(data) {
  const m = Number(data.settings && data.settings.syncMinutes);
  return SYNC_MINUTES.includes(m) ? m : DEFAULT_SYNC_MINUTES;
}

/** Owner of a shop, or null. */
function ownerOfShop(data, code) {
  const owners = data.owners || {};
  for (const id of Object.keys(owners)) if ((owners[id].shops || []).includes(code)) return owners[id];
  return null;
}

/** Does this shop send its data to the server (owner dashboard turned on)? */
function syncOn(data, shop) {
  const o = ownerOfShop(data, shop.code);
  return !!(o && o.dashboard);
}

/**
 * Does this shop keep a cloud copy of its bills, items and settings? Shops with the owner dashboard
 * always do; all other shops when the vendor turns on "Cloud copy for every shop" (Your details).
 */
function backupOn(data, shop) {
  return syncOn(data, shop) || !!(data.settings && data.settings.backupAll === true);
}

// ---------------------------------------------------------------- owner passwords (scrypt)
function hashPassword(pw, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pw), Buffer.from(salt, 'hex'), 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  return { salt, hash };
}
const NO_OWNER_SALT = crypto.randomBytes(16).toString('hex');
function passwordMatches(owner, pw) {
  // an unknown mobile number takes as long as a wrong password, so the reply time does not tell them apart
  if (!owner || !owner.pw || !owner.pw.salt) { hashPassword(pw, NO_OWNER_SALT); return false; }
  const a = Buffer.from(hashPassword(pw, owner.pw.salt).hash, 'hex');
  const b = Buffer.from(owner.pw.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
/** Phone numbers are compared by their last 10 digits ("+91 98765 43210" = "9876543210"). */
function normPhone(p) { return String(p || '').replace(/\D/g, '').slice(-10); }

function findOwnerByPhone(data, phone) {
  const n = normPhone(phone);
  if (n.length < 10) return null;
  return Object.values(data.owners || {}).find((o) => normPhone(o.phone) === n) || null;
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

/** Latest time any device of the shop sent data, or null. */
function lastSyncOf(shop) {
  const devs = (shop.sync && shop.sync.devices) || {};
  return Object.values(devs).reduce((a, d) => (d.pushedAt && (!a || d.pushedAt > a) ? d.pushedAt : a), null);
}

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
  if (shop.noNewDevices && !(deviceId && own(shop.devices || {}, deviceId))) {
    return { changed: false, result: { ok: true, status: 'device', code, shopName: shop.shopName, vendor, serverDate: today } };
  }
  const iso = new Date(now).toISOString();
  const newDay = !shop.lastSeenAt || shop.lastSeenAt.slice(0, 10) !== iso.slice(0, 10);
  if (newDay) { shop.lastSeenAt = iso; changed = true; }
  const lastWrite = shop.lastWriteAt ? Date.parse(shop.lastWriteAt) : 0;
  // a new device is noted at once (it needs that to restore the cloud copy), at most
  // NEW_DEVICES_A_DAY of them, so a leaked code cannot force a storage write on every request
  const devsNow = shop.devices && typeof shop.devices === 'object' ? shop.devices : {};
  const fresh = deviceId && !own(devsNow, deviceId) &&
    Object.values(devsNow).filter((d) => d && d.firstSeenAt && now - Date.parse(d.firstSeenAt) < 864e5).length < NEW_DEVICES_A_DAY;
  if (deviceId && (newDay || fresh || now - lastWrite >= DEVICE_WRITE_GAP_MS)) {
    if (!shop.devices || typeof shop.devices !== 'object') shop.devices = {};
    const dev = own(shop.devices, deviceId) ? shop.devices[deviceId] : null;
    if (!dev || String(dev.lastSeenAt || '').slice(0, 10) !== iso.slice(0, 10)) {
      shop.devices[deviceId] = { firstSeenAt: (dev && dev.firstSeenAt) || iso, lastSeenAt: iso, platform: text(body.platform, 20), shopName: text(body.shopName, 80) };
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
  // menu set by the seller (admin panel); the app fetches the items from /api/menu
  if (shop.menu && shop.menu.count) result.menu = { rev: shop.menu.rev, count: shop.menu.count };
  // combined billing: two licences of one owner billed on one screen (set in the admin panel)
  const partner = shop.together && data.shops[shop.together.code];
  if (partner) result.together = { code: partner.code, main: !!shop.together.main, shopName: partner.shopName };
  // cloud copy of the shop's bills, items and settings (see backupOn)
  if (status !== 'blocked' && backupOn(data, shop)) result.backup = true;
  if (syncOn(data, shop)) {
    result.sync = true;
    result.ownerRev = (shop.sync && shop.sync.ownerRev) || 0;
    result.syncMinutes = syncMinutes(data);
  }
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
  // new devices can be turned off once a shop is set up, so a leaked code cannot add one
  if ('newDevices' in input) out.noNewDevices = input.newDevices === false;
  return out;
}

/** Links two licences for combined billing (both ways). The shop it is set on is the main one. */
function setTogether(data, shop, want) {
  const unlink = (s) => {
    const old = s.together && data.shops[s.together.code];
    if (old && old.together && old.together.code === s.code) delete old.together;
    delete s.together;
  };
  if (!want) { unlink(shop); return; }
  const partner = getShop(data, want);
  if (partner.code === shop.code) throw new InputError('A shop cannot be billed together with itself.');
  if (shop.together && shop.together.code === partner.code && shop.together.main) return;
  unlink(shop);
  unlink(partner);
  shop.together = { code: partner.code, main: true };
  partner.together = { code: shop.code, main: false };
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
  if (!data.owners) data.owners = {};
  const list = () => ({
    today,
    settings: Object.assign({}, data.settings, { syncMinutes: syncMinutes(data) }),
    shops: Object.values(data.shops)
      .map((s) => {
        const o = ownerOfShop(data, s.code);
        const out = Object.assign({}, s, { status: statusOf(s, today), daysLeft: s.paidUntil ? daysBetween(today, s.paidUntil) : null, deviceCount: Object.keys(s.devices || {}).length, desktop: desktopOn(s), ownerId: o ? o.id : '', ownerName: o ? o.name : '' });
        out.lastSyncAt = lastSyncOf(s);
        delete out.sync;
        return out;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    owners: Object.values(data.owners)
      .map((o) => ({ id: o.id, name: o.name, phone: o.phone, notes: o.notes || '', shops: (o.shops || []).filter((c) => data.shops[c]), dashboard: !!o.dashboard, createdAt: o.createdAt, updatedAt: o.updatedAt, lastLoginAt: o.lastLoginAt || null }))
      .sort((a, b) => a.name.localeCompare(b.name))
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
      if ('together' in p) setTogether(data, shop, p.together ? String(p.together) : '');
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
    case 'device-remove': {
      const shop = getShop(data, p.code);
      const id = String(p.deviceId || '');
      if (!own(shop.devices || {}, id)) throw new InputError('Device not found.');
      delete shop.devices[id];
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
      setTogether(data, shop, '');
      delete data.shops[shop.code];
      Object.values(data.owners).forEach((o) => { o.shops = (o.shops || []).filter((c) => c !== shop.code); });
      return { changed: true, result: list() };
    }
    case 'settings': {
      data.settings = data.settings || {};
      data.settings.vendor = { name: text(p.name, 80), phone: text(p.phone, 20) };
      if ('syncMinutes' in p) {
        if (!SYNC_MINUTES.includes(Number(p.syncMinutes))) throw new InputError('Choose how often shops send data: 15, 30, 60 or 120 minutes.');
        data.settings.syncMinutes = Number(p.syncMinutes);
      }
      if ('backupAll' in p) data.settings.backupAll = p.backupAll === true;
      return { changed: true, result: list() };
    }
    case 'owner-save': {
      const isNew = !p.id;
      const owner = isNew ? null : data.owners[String(p.id)];
      if (!isNew && (!owner || !own(data.owners, String(p.id)))) throw new InputError('Owner not found.');
      const name = text(p.name, 80);
      if (!name) throw new InputError('Owner name is required.');
      const phone = text(p.phone, 20);
      if (normPhone(phone).length < 10) throw new InputError('Enter the owner\'s 10 digit mobile number. It is used to log in.');
      const same = findOwnerByPhone(data, phone);
      if (same && (!owner || same.id !== owner.id)) throw new InputError('Another owner already uses this mobile number.');
      const pw = String(p.password || '');
      if (isNew && !pw) throw new InputError('Set a password for the owner.');
      if (pw && (pw.length < 8 || pw.length > 100)) throw new InputError('The password must be at least 8 characters.');
      if (!Array.isArray(p.shops)) throw new InputError('Choose the owner\'s shops.');
      const shops = [];
      for (const c of p.shops) {
        const code = normCode(c);
        if (!code || !data.shops[code]) throw new InputError('Licence code not found: ' + text(c, 20));
        const other = ownerOfShop(data, code);
        if (other && (!owner || other.id !== owner.id)) throw new InputError(data.shops[code].shopName + ' already belongs to ' + other.name + '.');
        if (!shops.includes(code)) shops.push(code);
      }
      const o = owner || { id: 'own_' + crypto.randomBytes(6).toString('hex'), createdAt: iso, sv: 1 };
      Object.assign(o, { name, phone, notes: text(p.notes, 300), shops, dashboard: p.dashboard === true, updatedAt: iso });
      if (pw) { o.pw = hashPassword(pw); if (!isNew) o.sv = (o.sv || 1) + 1; }
      data.owners[o.id] = o;
      return { changed: true, result: Object.assign(list(), isNew ? { createdOwner: o.id } : {}) };
    }
    case 'owner-delete': {
      if (!own(data.owners, String(p.id))) throw new InputError('Owner not found.');
      delete data.owners[String(p.id)];
      return { changed: true, result: list() };
    }
    default:
      throw new InputError('Unknown action.');
  }
}

module.exports = {
  emptyData, todayIn, isDate, daysBetween, addMonths, newCode, normCode, statusOf, check, admin, InputError, TZ,
  syncOn, backupOn, syncMinutes, ownerOfShop, hashPassword, passwordMatches, normPhone, findOwnerByPhone, lastSyncOf, text
};
