/* Item names in the chosen style (Settings, Appearance): App.nameCase of js/app.js. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const src = fs.readFileSync(require('path').join(__dirname, '../js/app.js'), 'utf8');
const App = { settings: {} };
new Function('App', src.slice(src.indexOf('  App.nameCase = '), src.indexOf('  App.$ = ')))(App);

test('item names in each style', () => {
  const n = (s, style) => App.nameCase(s, style);
  assert.equal(n('sev Khamani', ''), 'sev Khamani');
  assert.equal(n('sev Khamani'), 'sev Khamani');
  assert.equal(n('sev Khamani', 'something else'), 'sev Khamani');
  assert.deepEqual(['camel', 'upper', 'first'].map((x) => n('CHEESE vada-pav (4 pcs)', x)), ['Cheese Vada-Pav (4 Pcs)', 'CHEESE VADA-PAV (4 PCS)', 'Cheese vada-pav (4 pcs)']);
  assert.deepEqual(['camel', 'first'].map((x) => n("haldiram's sev 100g", x)), ["Haldiram's Sev 100g", "Haldiram's sev 100g"]);
  assert.equal(n('(loose) CHAAS', 'first'), '(Loose) chaas');
  for (const x of ['camel', 'upper', 'first']) { assert.equal(n('સેવ ખમણી', x), 'સેવ ખમણી'); assert.equal(n('सेव खमणी', x), 'सेव खमणी'); assert.equal(n(null, x), ''); }
  App.settings.itemCase = 'upper';
  assert.equal(n('khaman'), 'KHAMAN');
});
