/*
 * Second copy of the bills on this device (see copy.js): plain files, separate from the browser
 * database. One folder per licence code, one file per day, one line per change. Each line is
 * flushed to the disk before the reply, so it is there after a power cut. A line that was cut
 * off half way is skipped when the file is read.
 */
'use strict';
var ROOT = 'second-copy', queue = Promise.resolve();

function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function folder(code, create) {
  return navigator.storage.getDirectory().then(function (d) { return d.getDirectoryHandle(ROOT, { create: create }); })
    .then(function (d) { return code ? d.getDirectoryHandle(code, { create: create }) : d; });
}
/** Another tab may be writing the same file at this moment: tried again for about 5 seconds. */
async function openFile(fh) {
  for (var i = 0; ; i++) {
    try { return await fh.createSyncAccessHandle(); } catch (e) {
      if (i >= 100 || e.name !== 'NoModificationAllowedError') throw e;
      await wait(50);
    }
  }
}
async function files(dir) {
  var names = [];
  for await (var n of dir.keys()) if (/^\d{4}-\d\d-\d\d\.txt$/.test(n)) names.push(n);
  return names.sort();
}

var jobs = {
  async add(x) {
    var dir = await folder(x.code, true);
    var h = await openFile(await dir.getFileHandle(x.day + '.txt', { create: true }));
    try {
      var bytes = new TextEncoder().encode('\n' + x.lines.map(function (l) { return JSON.stringify(l); }).join('\n') + '\n');
      if (h.write(bytes, { at: h.getSize() }) !== bytes.length) throw new Error('The disk is full.');
      h.flush();
    } finally { h.close(); }
    return Date.now();
  },
  /** What the copy holds now: { orders, expenses, advance, at }. Files from before the day `from` are removed. */
  async read(x) {
    var out = { orders: {}, expenses: {}, advance: {} }, at = 0, dir;
    try { dir = await folder(x.code, false); } catch (e) { if (e.name !== 'NotFoundError') throw e; dir = null; }
    var names = dir ? await files(dir) : [];
    for (var n of names) {
      if (n.slice(0, 10) < x.from) { if (x.prune) await dir.removeEntry(n).catch(function () {}); continue; }
      var f = await (await dir.getFileHandle(n)).getFile();
      if (f.size) at = Math.max(at, f.lastModified);
      (await f.text()).split('\n').forEach(function (line) {
        var l;
        if (!line) return;
        try { l = JSON.parse(line); } catch (e) { return; }
        if (!l) return;
        if (l.clear && out[l.clear]) out[l.clear] = {};
        else if (!out[l.s]) return;
        else if (l.v && l.v.id) out[l.s][l.v.id] = l.v;
        else if (l.del) delete out[l.s][l.del];
      });
    }
    var list = function (o) { return Object.keys(o).map(function (k) { return o[k]; }); };
    return { orders: list(out.orders), expenses: list(out.expenses), advance: list(out.advance), at: at };
  },
  async remove(x) {
    try {
      if (x.code) await (await folder('', false)).removeEntry(x.code, { recursive: true });
      else await (await navigator.storage.getDirectory()).removeEntry(ROOT, { recursive: true });
    } catch (e) { if (e.name !== 'NotFoundError') throw e; }
  }
};

self.onmessage = function (e) {
  var m = e.data;
  queue = queue.then(function () { return jobs[m.job](m.x); }).then(function (r) { self.postMessage({ id: m.id, r: r }); },
    function (err) { self.postMessage({ id: m.id, error: String((err && err.message) || err) }); });
};
