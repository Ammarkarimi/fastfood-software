/* Phone notifications for owners: encryption, which reminders are due, and the whole way from shop to phone. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffp-push-'));
process.env.LICENCE_FILE = path.join(dir, 'licences.json');
process.env.SYNC_DIR = dir;
process.env.ADMIN_PASSWORD = 'test-admin-pw';
for (const k of ['BLOB_READ_WRITE_TOKEN', 'VERCEL', 'CRON_SECRET']) delete process.env[k];
const pc = require('../server/push-core.js');
const api = require('../server/handlers.js');
const HOUR = 3600e3;
const b = (s) => Buffer.from(s, 'base64url');

/** A phone's browser: its keys, and reading a message (RFC 8291). */
function phone(url) {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return {
    sub: { endpoint: url, keys: { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') } },
    read(m) {
      const salt = m.subarray(0, 16), as = m.subarray(21, 21 + m[20]), data = m.subarray(21 + m[20]);
      const hk = (k, s, i, n) => Buffer.from(crypto.hkdfSync('sha256', k, s, i, n));
      const ikm = hk(ecdh.computeSecret(as), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), as]), 32);
      const d = crypto.createDecipheriv('aes-128-gcm', hk(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hk(ikm, salt, 'Content-Encoding: nonce\0', 12));
      d.setAuthTag(data.subarray(-16));
      const plain = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]);
      return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString());
    }
  };
}

test('encryption gives the result of the standard (RFC 8291, appendix A)', () => {
  const sub = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
  const out = pc.encrypt(sub, Buffer.from('When I grow up, I want to be a watermelon'), b('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), b('DGv6ra1nlYgDCS1FRnbzlw'));
  assert.equal(out.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('the server key signature is valid and made for the push service only', () => {
  const keys = pc.newKeys(), [, t, k] = /^vapid t=(\S+), k=(\S+)$/.exec(pc.vapid(keys, 'https://web.push.apple.com/abc', Date.now()));
  const [h, c, s] = t.split('.');
  assert.equal(k, keys.pub);
  assert.ok(crypto.verify('sha256', Buffer.from(h + '.' + c), { key: crypto.createPublicKey({ key: keys.jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, b(s)));
  assert.equal(JSON.parse(b(c)).aud, 'https://web.push.apple.com');
});

test('only real push services are accepted', () => {
  const s = phone('https://fcm.googleapis.com/fcm/send/x').sub;
  assert.ok(pc.cleanSub(s, 'gu'));
  assert.equal(pc.cleanSub(s, '__proto__').lang, 'en');
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x', 'https://169.254.169.254/x', '', null]) {
    assert.equal(pc.cleanSub(Object.assign({}, s, { endpoint }), 'en'), null, String(endpoint));
  }
  assert.equal(pc.cleanSub({ endpoint: s.endpoint, keys: { p256dh: 'AAAA', auth: s.keys.auth } }, 'en'), null);
});

const T0 = Date.parse('2026-12-25T11:00:00Z'); // 4:30 pm in India
const item = { name: 'Khaman', type: 'weight', per: 1000, price: 200, qty: 2000, amount: 400 };
const adv = (x) => Object.assign({ id: 'a1', createdAt: T0 - 48 * HOUR, updatedAt: 1, dueAt: T0 + 30 * HOUR, status: 'open', items: [item], total: 400, advance: 100, customerName: 'Rameshbhai' }, x);
function setup(list) {
  const p = { keys: pc.newKeys(), owners: {} }, owner = { id: 'own_1', dashboard: true, shops: ['C1'], sv: 1 };
  pc.addSub(p, owner, pc.cleanSub(phone('https://fcm.googleapis.com/1').sub, 'en'), T0 - 40 * HOUR);
  pc.setOrders(p, 'own_1', 'C1', 'dev1', pc.entries(list, 'Jalaram Khaman', T0), T0);
  const data = { owners: { own_1: owner } };
  return { p, owner, data, take: (at, lead) => pc.takeDue(p, data, at, lead || 0).map((x) => x.msg) };
}

test('three reminders, each once, at the right time', () => {
  const s = setup([adv()]), due = T0 + 30 * HOUR;
  const got = [];
  for (let t = T0; t < due + HOUR; t += 5 * 60e3) s.take(t).forEach((m) => got.push([(due - t) / HOUR, m.title]));
  assert.deepEqual(got, [[24, 'Deliver in 24 hours: Rameshbhai'], [12, 'Deliver in 12 hours: Rameshbhai'], [1, 'Deliver in 1 hour: Rameshbhai']]);
});

test('the check every 15 minutes, up to 15 minutes late itself, stays within 15 minutes', () => {
  for (const jitter of [0, 7, 14]) {
    const s = setup([adv()]), due = T0 + 30 * HOUR, got = [];
    for (let i = 0; i < 140; i++) { const t = T0 + (i * 15 + (i % 2 ? jitter : 0)) * 60e3; s.take(t, 15 * 60e3).forEach(() => got.push((due - t) / 60e3)); }
    assert.equal(got.length, 3);
    [24, 12, 1].forEach((h, i) => assert.ok(Math.abs(got[i] - h * 60) <= 15, jitter + ': ' + got[i]));
  }
});

test('no message for: closed orders, passed times, late or moved orders get only what is still to come', () => {
  assert.equal(setup([adv({ status: 'delivered' })]).take(T0 + 29.5 * HOUR).length, 0);
  assert.equal(setup([adv()]).take(T0 + 31 * HOUR).length, 0);
  // taken 5 hours before delivery: only the 1 hour message
  let s = setup([adv({ dueAt: T0 + 5 * HOUR, createdAt: T0 })]);
  assert.equal(s.take(T0 + 60e3).length, 0);
  assert.equal(s.take(T0 + 4 * HOUR).length, 1);
  // a delivered copy on another device ends the older open one
  s = setup([adv()]);
  pc.setOrders(s.p, 'own_1', 'C1', 'dev2', pc.entries([adv({ status: 'delivered', updatedAt: 2 })], '', T0), T0);
  assert.equal(s.take(T0 + 7 * HOUR).length, 0);
  // moved to a later day after the first message: reminded again for the new time
  s = setup([adv()]);
  assert.equal(s.take(T0 + 6 * HOUR).length, 1);
  pc.setOrders(s.p, 'own_1', 'C1', 'dev1', pc.entries([adv({ dueAt: T0 + 60 * HOUR, from: T0 + 7 * HOUR, updatedAt: 3 })], '', T0), T0);
  assert.equal(s.take(T0 + 20 * HOUR).length, 0);
  assert.equal(s.take(T0 + 36 * HOUR)[0].title, 'Deliver in 24 hours: Rameshbhai');
  // the server was not reached for hours: one message, not two
  assert.equal(setup([adv()]).take(T0 + 20 * HOUR).length, 1);
});

test('no message after: dashboard off, password changed, shop moved to another owner, owner removed', () => {
  const at = T0 + 6 * HOUR;
  for (const f of [(s) => { s.owner.dashboard = false; }, (s) => { s.owner.sv = 2; }, (s) => { s.owner.shops = []; }, (s) => { delete s.data.owners.own_1; }]) {
    const s = setup([adv()]); f(s);
    assert.equal(s.take(at).length, 0);
  }
});

test('the text in three languages, with the date and the Indian time', () => {
  const e = pc.entries([adv({ dueAt: T0 + 12 * HOUR })], 'Jalaram Khaman', T0)[0];
  const en = pc.orderMessage(e, 12, 'en', T0);
  assert.equal(en.title, 'Deliver in 12 hours: Rameshbhai');
  assert.match(en.body, /^Tomorrow, 26 Dec, 4:30\sam, Jalaram Khaman\nKhaman 2 kg\nBalance to take \u20b9300$/i);
  assert.match(pc.orderMessage(e, 12, 'hi', T0).title, /12 घंटे में/);
  assert.match(pc.orderMessage(e, 12, 'gu', T0).body, /^આવતીકાલે, 26/);
  assert.match(pc.orderMessage(e, 1, 'en', T0 + 11.25 * HOUR).title, /in 45 minutes/);
});

test('from the shop to the phone', async () => {
  const got = [];
  let answer = 201;
  const push = http.createServer((q, r) => { const c = []; q.on('data', (x) => c.push(x)); q.on('end', () => { got.push({ url: q.url, h: q.headers, m: Buffer.concat(c) }); r.writeHead(answer); r.end(); }); });
  const site = http.createServer((q, r) => api[q.url.split('/').pop()](q, r));
  await Promise.all([push, site].map((s) => new Promise((r) => s.listen(0, r))));
  const base = 'http://localhost:' + site.address().port + '/api/';
  const post = async (u, x, h) => { const r = await fetch(base + u, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, h), body: JSON.stringify(x) }); return Object.assign(await r.json(), { status: r.status }); };
  try {
    const admin = (x) => post('admin', x, { 'X-Admin-Password': 'test-admin-pw' });
    const code = (await admin({ action: 'create', shopName: 'Jalaram Khaman', paidUntil: '2099-12-31' })).created;
    await admin({ action: 'owner-save', name: 'Owner', phone: '9811111111', password: 'secret123', shops: [code], dashboard: true });
    await post('licence', { code, deviceId: 'device000001' });
    const login = () => post('owner', { action: 'login', phone: '9811111111', password: 'secret123' });
    let token = (await login()).token;
    const own = (x) => post('owner', x, { Authorization: 'Bearer ' + token });
    assert.equal((await own({ action: 'overview' })).pushKey.length, 87);

    const ph = phone('http://localhost:' + push.address().port + '/phone1');
    assert.equal((await own({ action: 'push-on', sub: { endpoint: 'https://evil.example/', keys: ph.sub.keys } })).status, 400);
    assert.equal((await own({ action: 'push-on', sub: ph.sub, lang: 'en' })).status, 200);
    assert.equal((await own({ action: 'push-test', endpoint: ph.sub.endpoint })).status, 200);
    assert.equal(ph.read(got[0].m).title, 'Yumtrix notifications are on');
    assert.equal(got[0].h['content-encoding'], 'aes128gcm');
    assert.equal((await own({ action: 'push-test', endpoint: ph.sub.endpoint })).status, 429);

    // an order for 24 hours and 2 seconds from now: noted when the shop sends it, sent when its time comes
    const now = Date.now(), day = require('../server/licence-core').todayIn('Asia/Kolkata', now);
    const o = { id: 'x1', createdAt: now, updatedAt: now, dueAt: now + 24 * HOUR + 2000, status: 'open', items: [item], total: 400, advance: 0, customerName: 'Meenaben' };
    const live = (list) => post('sync', { code, deviceId: 'device000001', live: { date: day, orders: [], expenses: [], advance: list } });
    assert.equal((await live([o])).status, 200);
    assert.equal(got.length, 1);
    await new Promise((r) => setTimeout(r, 2100));
    await Promise.all([1, 2, 3].map(() => fetch(base + 'remind')).concat([live([o]), own({ action: 'overview' })]));
    assert.equal(got.length, 2);
    assert.deepEqual([ph.read(got[1].m).title, ph.read(got[1].m).order], ['Deliver in 24 hours: Meenaben', 'x1']);

    // the phone removed the site: the address is dropped
    answer = 410;
    await live([Object.assign({}, o, { id: 'x2', createdAt: now - HOUR, dueAt: now + 12 * HOUR + 1000 })]);
    await fetch(base + 'remind');
    assert.equal(got.length, 3);
    assert.equal(Object.keys((await require('../server/store').getFiles().read(pc.FILE)).data.owners).length, 0);

    // on, then off again
    answer = 201;
    await own({ action: 'push-on', sub: ph.sub, lang: 'hi' });
    await own({ action: 'push-off', endpoint: ph.sub.endpoint });
    process.env.CRON_SECRET = 'x'.repeat(20);
    assert.equal((await fetch(base + 'remind')).status, 401);
    assert.equal((await fetch(base + 'remind', { headers: { Authorization: 'Bearer ' + process.env.CRON_SECRET } })).status, 200);
    delete process.env.CRON_SECRET;
    assert.equal(got.length, 3);
  } finally { push.close(); site.close(); push.closeAllConnections(); site.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); }
});
