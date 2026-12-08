const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const BackupCheck = require('../js/backup-check.js');

const root = path.join(__dirname, '..');
function load(file) {
  const ctx = { self: {}, window: {} };
  ctx.window = ctx.self;
  vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8'), ctx);
  return ctx.self;
}
const LIB = load('js/photo-library.js').PHOTO_LIBRARY;
const SAMPLE = load('js/sample-data.js').SAMPLE_PRODUCTS;

test('every built-in photo exists and is a small JPEG', () => {
  assert.ok(LIB.length >= 20);
  const ids = new Set();
  for (const x of LIB) {
    assert.ok(!ids.has(x.id), 'duplicate ' + x.id); ids.add(x.id);
    assert.equal(x.file, 'img/items/' + x.id + '.jpg');
    const buf = fs.readFileSync(path.join(root, x.file));
    assert.equal(buf[0], 0xff); assert.equal(buf[1], 0xd8); // JPEG
    assert.ok(buf.length < 80 * 1024, x.file + ' is ' + buf.length + ' bytes');
    x.match.forEach((m) => assert.equal(m, m.toLowerCase()));
  }
});

test('every sample menu item has a matching photo', () => {
  const names = new Set(LIB.flatMap((x) => x.match));
  for (const p of SAMPLE) assert.ok(names.has(p.name.toLowerCase()), 'no photo for ' + p.name);
});

test('backups keep valid photos and drop anything else', () => {
  const jpg = 'data:image/jpeg;base64,' + Buffer.from('abc').toString('base64');
  const d = BackupCheck.clean({ products: [
    { id: 'a', name: 'A', price: 1, image: 'lib:samosa' },
    { id: 'b', name: 'B', price: 1, image: jpg },
    { id: 'c', name: 'C', price: 1, image: 'javascript:alert(1)' },
    { id: 'd', name: 'D', price: 1, image: 'https://evil.example/x.jpg' },
    { id: 'e', name: 'E', price: 1, image: 'data:image/svg+xml;base64,PHN2Zz4=' },
    { id: 'f', name: 'F', price: 1, image: 'lib:../../x' }
  ] }, {});
  assert.deepEqual(d.products.map((p) => p.image), ['lib:samosa', jpg, '', '', '', '']);
});
