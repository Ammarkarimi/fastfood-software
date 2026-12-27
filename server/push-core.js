/*
 * Phone notifications for the owner (Web Push): which advance orders are due for a message, the
 * text of it, and sending it (RFC 8291 encryption, RFC 8292 server key). handlers.js does the storage.
 *
 * Everything is in one small file, so that the check every 15 minutes needs a single (cached) read:
 *   { keys: { pub, jwk },
 *     owners: { <owner id>: {
 *       since                         when the first phone was turned on: no messages for earlier times
 *       subs: [{ endpoint, p256dh, auth, lang, sv }]
 *       orders: { <CODE>: { <device>: [{ id, u, due, from, open, name, shop, items, bal }] } }
 *       sent: { '#' + <order id>: { due, h } }   last message sent, in hours before delivery
 *     } } }
 */
'use strict';
const crypto = require('crypto');
const core = require('./licence-core');
const Pricing = require('../js/pricing');
const { advanceNewer } = require('../js/backup-check');

const FILE = 'sync/PUSH/data.json';
const STAGES = [24, 12, 1]; // hours before delivery, as in js/advance.js
const HOUR = 3600e3, DAY = 24 * HOUR;
const MAX_SUBS = 10, MAX_ORDERS = 500;
const b64 = (b) => Buffer.from(b).toString('base64url');
const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

function newKeys() {
  const jwk = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
  return { pub: b64(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])), jwk };
}

// ---------------------------------------------------------------- phones
// only the browsers' own push services: the server must not be made to call other addresses
const HOSTS = /^(fcm\.googleapis\.com|web\.push\.apple\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)$/;
function endpointOk(s) {
  if (typeof s !== 'string' || s.length > 1000) return false;
  let u;
  try { u = new URL(s); } catch (e) { return false; }
  if (!process.env.VERCEL && u.hostname === 'localhost') return true; // tests
  return u.protocol === 'https:' && !u.port && !u.username && HOSTS.test(u.hostname);
}

/** A phone's subscription as sent by its browser, or null when it is not a proper one. */
function cleanSub(s, lang) {
  if (!isObj(s) || !isObj(s.keys) || !endpointOk(s.endpoint)) return null;
  const key = Buffer.from(String(s.keys.p256dh || ''), 'base64url'), auth = Buffer.from(String(s.keys.auth || ''), 'base64url');
  if (key.length !== 65 || key[0] !== 4 || auth.length !== 16) return null;
  return { endpoint: s.endpoint, p256dh: b64(key), auth: b64(auth), lang: own(TEXT, String(lang)) ? lang : 'en' };
}

/** Turns a phone on for this owner (and off for any other). Returns true if something changed. */
function addSub(p, owner, sub, now) {
  sub = Object.assign({}, sub, { sv: owner.sv || 1 });
  const cur = p.owners[owner.id];
  if (cur && cur.subs.some((x) => JSON.stringify(x) === JSON.stringify(sub))) return false;
  removeSubs(p, [sub.endpoint], owner.id);
  const o = p.owners[owner.id] || (p.owners[owner.id] = { since: now, subs: [], orders: {}, sent: {} });
  o.subs = o.subs.filter((x) => x.endpoint !== sub.endpoint).concat([sub]).slice(-MAX_SUBS);
  return true;
}

/** Removes phones; an owner without any is forgotten. keep: an owner whose entry stays. */
function removeSubs(p, endpoints, keep) {
  let changed = false;
  for (const id of Object.keys(p.owners)) {
    const o = p.owners[id], left = o.subs.filter((x) => !endpoints.includes(x.endpoint));
    if (left.length === o.subs.length) continue;
    changed = true;
    o.subs = left;
    if (!left.length && id !== keep) delete p.owners[id];
  }
  return changed;
}

// ---------------------------------------------------------------- orders
const cut = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '\u2026' : s; };
function itemText(i) {
  let q = '';
  try { q = ' ' + Pricing.lineQty(i); } catch (e) { /* the name alone */ }
  return cut(i.name, 60) + q;
}

/** What is kept of a device's advance orders: those still to come, open or not (a closed copy ends an older open one). */
function entries(advance, shopName, now) {
  return (advance || []).filter((e) => e.dueAt > now).sort((a, b) => a.dueAt - b.dueAt).slice(0, MAX_ORDERS).map((e) => {
    const x = { id: String(e.id), u: e.updatedAt, due: e.dueAt, open: e.status === 'open' };
    const at = x.open ? e.reopenedAt : e.deliveredAt || e.cancelledAt;
    if (Number(at) > 0) x.at = Number(at); // when it was opened again, delivered or cancelled
    if (!x.open) return x;
    return Object.assign(x, {
      from: Number(e.from) || Number(e.createdAt) || 0,
      name: cut(e.customerName, 60), shop: cut(e.shopName || shopName, 80), items: cut(e.items.map(itemText).join(', '), 240),
      bal: Pricing.round2((Number(e.total) || 0) - (Number(e.advance) || 0))
    });
  });
}

/** Takes over the orders of one device. Returns true if they changed. */
function setOrders(p, ownerId, code, dev, list, now) {
  const o = p.owners[ownerId];
  if (!o) return false;
  const shop = o.orders[code] || {};
  const old = (own(shop, dev) || []).filter((e) => e.due > now);
  if (JSON.stringify(old) === JSON.stringify(list)) return false;
  if (list.length) shop[dev] = list; else delete shop[dev];
  if (Object.keys(shop).length) o.orders[code] = shop; else delete o.orders[code];
  return true;
}

const full = (e) => ({ status: e.open ? 'open' : 'delivered', updatedAt: e.u, reopenedAt: e.at, deliveredAt: e.at });
const newer = (a, b) => advanceNewer(full(a), full(b));

/** Messages of one owner that are due: the last stage reached, if none was sent for it yet. */
function dueOf(o, codes, now, lead) {
  const by = new Map();
  for (const code of Object.keys(o.orders)) {
    if (codes && !codes.includes(code)) continue;
    for (const list of Object.values(o.orders[code])) for (const e of list) { const x = by.get(e.id); if (!x || newer(e, x)) by.set(e.id, e); }
  }
  const out = [];
  for (const e of by.values()) {
    if (!e.open || e.due <= now) continue;
    const s = o.sent['#' + e.id], last = s && s.due === e.due ? s.h : Infinity;
    const h = STAGES.filter((k) => k < last && e.due - k * HOUR <= now + lead && e.due - k * HOUR > Math.max(e.from, o.since)).pop();
    if (h) out.push({ e, h });
  }
  return out;
}
/** Quick look (on a copy that may be a minute old): is there anything to send? */
function anyDue(p, now, lead) { return Object.values(p.owners).some((o) => dueOf(o, null, now, lead).length > 0); }

/** Marks what is due as sent and returns the messages [{ sub, msg }]. data: the licence data. */
function takeDue(p, data, now, lead) {
  const out = [];
  for (const id of Object.keys(p.owners)) {
    const o = p.owners[id], owner = data.owners && data.owners[id];
    if (!owner) { delete p.owners[id]; continue; }
    // a phone turned on before the owner's password was changed gets nothing until it logs in again
    const subs = owner.dashboard ? o.subs.filter((s) => s.sv === (owner.sv || 1)) : [];
    for (const { e, h } of dueOf(o, null, now, lead)) {
      o.sent['#' + e.id] = { due: e.due, h };
      if ((owner.shops || []).some((c) => Object.values(o.orders[c] || {}).some((l) => l.some((x) => x.id === e.id)))) subs.forEach((sub) => out.push({ sub, msg: orderMessage(e, h, sub.lang, now) }));
    }
    for (const k of Object.keys(o.sent)) if (o.sent[k].due < now - DAY) delete o.sent[k];
  }
  return out;
}

// ---------------------------------------------------------------- texts
const TEXT = {
  en: { locale: 'en-IN', title: (l, n) => 'Deliver in ' + l + ': ' + n, min: (n) => n + (n === 1 ? ' minute' : ' minutes'), hour: (n) => n + (n === 1 ? ' hour' : ' hours'),
    today: 'Today', tomorrow: 'Tomorrow', bal: 'Balance to take', test: ['Yumtrix notifications are on', 'Reminders for advance orders will come here like this.'] },
  hi: { locale: 'hi-IN', title: (l, n) => l + ' में डिलीवरी: ' + n, min: (n) => n + ' मिनट', hour: (n) => n + ' घंटे',
    today: 'आज', tomorrow: 'कल', bal: 'बाकी लेना है', test: ['Yumtrix नोटिफिकेशन चालू हैं', 'एडवांस ऑर्डर की याद यहाँ इसी तरह आएगी।'] },
  gu: { locale: 'gu-IN', title: (l, n) => l + 'માં ડિલિવરી: ' + n, min: (n) => n + ' મિનિટ', hour: (n) => n + ' કલાક',
    today: 'આજે', tomorrow: 'આવતીકાલે', bal: 'બાકી લેવાના', test: ['Yumtrix નોટિફિકેશન ચાલુ છે', 'એડવાન્સ ઓર્ડરની યાદ અહીં આ રીતે આવશે.'] }
};

function orderMessage(e, h, lang, now) {
  const t = TEXT[lang] || TEXT.en, ms = e.due - now;
  const left = ms < 59.5 * 60e3 ? t.min(Math.max(1, Math.round(ms / 60e3))) : t.hour(Math.round(ms / HOUR));
  const day = core.todayIn(core.TZ, e.due), at = new Date(e.due);
  const word = day === core.todayIn(core.TZ, now) ? t.today + ', ' : day === core.todayIn(core.TZ, now + DAY) ? t.tomorrow + ', ' : '';
  // with the date: the message may be read a day later
  const when = word + at.toLocaleDateString(t.locale, { day: 'numeric', month: 'short', timeZone: core.TZ, numberingSystem: 'latn' }) +
    ', ' + at.toLocaleTimeString(t.locale, { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: core.TZ, numberingSystem: 'latn' });
  return {
    title: t.title(left, e.name),
    body: when + ', ' + e.shop + '\n' + e.items + (e.bal > 0 ? '\n' + t.bal + ' \u20b9' + e.bal.toLocaleString('en-IN') : ''),
    tag: 'adv-' + e.id, order: e.id,
    ttl: Math.max(60, Math.round(Math.min(ms, h === 1 ? HOUR : 6 * HOUR) / 1000))
  };
}
function testMessage(lang) {
  const t = (TEXT[lang] || TEXT.en).test;
  return { title: t[0], body: t[1], tag: 'test', order: '', ttl: 300 };
}

// ---------------------------------------------------------------- sending
/** RFC 8291: only the phone's browser can read the message. eph and salt are given in tests only. */
function encrypt(sub, plain, eph, salt) {
  const ecdh = crypto.createECDH('prime256v1');
  if (eph) ecdh.setPrivateKey(eph); else ecdh.generateKeys();
  salt = salt || crypto.randomBytes(16);
  const ua = Buffer.from(sub.p256dh, 'base64url'), as = ecdh.getPublicKey();
  const hk = (secret, s, info, n) => Buffer.from(crypto.hkdfSync('sha256', secret, s, info, n));
  const ikm = hk(ecdh.computeSecret(ua), Buffer.from(sub.auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32);
  const c = crypto.createCipheriv('aes-128-gcm', hk(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hk(ikm, salt, 'Content-Encoding: nonce\0', 12));
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([as.length]), as, c.update(Buffer.concat([plain, Buffer.from([2])])), c.final(), c.getAuthTag()]);
}

function vapid(keys, endpoint, now) {
  const part = (o) => b64(JSON.stringify(o));
  const body = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: 'https://yumtrix.com' });
  const sig = crypto.sign('sha256', Buffer.from(body), { key: crypto.createPrivateKey({ key: keys.jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' });
  return 'vapid t=' + body + '.' + b64(sig) + ', k=' + keys.pub;
}

/** Sends one message. Resolves 'ok', 'gone' (the phone turned notifications off) or 'failed'. */
async function send(keys, sub, msg) {
  const body = encrypt(sub, Buffer.from(JSON.stringify({ title: msg.title, body: msg.body, tag: msg.tag, order: msg.order })));
  for (let attempt = 0; ; attempt++) {
    let status = 0;
    try {
      const r = await fetch(sub.endpoint, {
        method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: {
          Authorization: vapid(keys, sub.endpoint, Date.now()), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
          TTL: String(msg.ttl), Urgency: 'high', Topic: crypto.createHash('sha256').update(msg.tag).digest('base64url').slice(0, 32)
        }
      });
      status = r.status;
    } catch (e) { /* no answer: once more */ }
    if (status >= 200 && status < 300) return 'ok';
    if (status === 404 || status === 410) return 'gone';
    if (attempt || (status >= 400 && status < 500 && status !== 429)) {
      console.error('Push not sent, status ' + status + ' from ' + new URL(sub.endpoint).hostname);
      return 'failed';
    }
  }
}

module.exports = { FILE, newKeys, cleanSub, addSub, removeSubs, entries, setOrders, anyDue, takeDue, orderMessage, testMessage, encrypt, vapid, send };
