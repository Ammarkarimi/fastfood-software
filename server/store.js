/*
 * Where licence data is kept.
 *  - On Vercel: one private JSON file in Vercel Blob (BLOB_READ_WRITE_TOKEN).
 *  - Locally (npm run web): .data/licences.json
 * Writes are conditional (ETag), so two changes at the same time cannot overwrite each other.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { emptyData } = require('./licence-core');

class Conflict extends Error {}

const BLOB_PATH = 'licences/data.json';

/*
 * Reads a private blob with its ETag, for a conditional write after it.
 * The blob is asked for without compression: a compressed reply (files over about 1 KB)
 * can carry a changed ETag that never matches on write. With verify, the ETag comes from the
 * Blob API (before and after reading), which is always the exact one.
 */
const normTag = (t) => String(t || '').replace(/^W\//, '');
async function blobRead(blob, p, verify, cached) {
  const tagNow = async () => { try { return normTag((await blob.head(p)).etag); } catch (e) { return null; } };
  const before = verify ? await tagNow() : null;
  let r = null;
  try {
    r = await blob.get(p, { access: 'private', useCache: !!cached, headers: { 'accept-encoding': 'identity' } });
  } catch (e) {
    if (!(e instanceof blob.BlobNotFoundError)) throw e;
  }
  if (!r || r.statusCode !== 200 || !r.stream) return null;
  const buf = Buffer.from(await new Response(r.stream).arrayBuffer());
  let etag = normTag(r.blob.etag);
  if (verify && before) {
    const after = await tagNow();
    if (after !== before) throw new Conflict(); // changed while reading: try again
    etag = before;
  }
  return { buf, etag };
}

function blobStore() {
  const blob = require('@vercel/blob');
  return {
    kind: 'blob',
    async read(verify) {
      const r = await blobRead(blob, BLOB_PATH, verify);
      if (!r) return { data: emptyData(), etag: null };
      return { data: JSON.parse(r.buf.toString('utf8')), etag: r.etag };
    },
    async write(data, etag) {
      const opts = { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 60 };
      if (etag) opts.ifMatch = etag;
      try {
        await blob.put(BLOB_PATH, JSON.stringify(data), opts);
      } catch (e) {
        if (e instanceof blob.BlobPreconditionFailedError) throw new Conflict();
        throw e;
      }
    }
  };
}

function fileStore(file) {
  const tag = (s) => crypto.createHash('sha1').update(s).digest('hex');
  return {
    kind: 'file',
    async read() {
      let s;
      try { s = fs.readFileSync(file, 'utf8'); } catch (e) { return { data: emptyData(), etag: null }; }
      return { data: JSON.parse(s), etag: tag(s) };
    },
    async write(data, etag) {
      let current = null;
      try { current = tag(fs.readFileSync(file, 'utf8')); } catch (e) { /* new file */ }
      if (current !== etag) throw new Conflict();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data, null, 1));
    }
  };
}

/*
 * Other files (owner dashboard data, see sync-core.js), stored as gzip JSON.
 *   read(path) -> { data, etag } or null      write(path, data, etag?)  (etag: only if unchanged)
 */
const zlib = require('zlib');
const MAX_FILE = 40 * 1024 * 1024; // unpacked
class TooLarge extends Error {}
/** A file that could not be read back (over MAX_FILE) is never written: it would block the shop's reports. */
function pack(data) {
  const raw = Buffer.from(JSON.stringify(data));
  if (raw.length > MAX_FILE) throw new TooLarge('Data too large.');
  return zlib.gzipSync(raw);
}
const unpack = (buf) => JSON.parse(zlib.gunzipSync(buf, { maxOutputLength: MAX_FILE }).toString('utf8'));
const SAFE_PATH = /^sync\/[A-Z0-9-]+\/[A-Za-z0-9/._-]+$/;
function checkPath(p) { if (!SAFE_PATH.test(p) || p.includes('..')) throw new Error('Bad file path: ' + p); }

function blobFiles() {
  const blob = require('@vercel/blob');
  return {
    /** Paths of the files under a folder ("sync/CODE/m/"), without the folder. */
    async list(prefix) {
      checkPath(prefix + 'x');
      const out = [];
      let cursor;
      for (let i = 0; i < 50; i++) {
        const r = await blob.list({ prefix, cursor, limit: 1000 });
        r.blobs.forEach((b) => out.push(b.pathname.slice(prefix.length)));
        if (!r.hasMore) break;
        cursor = r.cursor;
      }
      return out;
    },
    async remove(paths) {
      paths.forEach(checkPath);
      for (let i = 0; i < paths.length; i += 100) await blob.del(paths.slice(i, i + 100));
    },
    async read(p, verify) {
      checkPath(p);
      const r = await blobRead(blob, p, verify);
      return r && { data: unpack(r.buf), etag: r.etag };
    },
    /** May be up to a minute old, but does not count as a storage read while the CDN has it (see maxAge of write). */
    async readCached(p) {
      checkPath(p);
      const r = await blobRead(blob, p, false, true);
      return r && { data: unpack(r.buf) };
    },
    async write(p, data, etag, maxAge) {
      checkPath(p);
      const opts = { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/gzip', cacheControlMaxAge: maxAge || 60 };
      if (etag) opts.ifMatch = etag;
      try {
        await blob.put(p, pack(data), opts);
      } catch (e) {
        if (e instanceof blob.BlobPreconditionFailedError) throw new Conflict();
        throw e;
      }
    }
  };
}

function localFiles(dir) {
  const tag = (b) => crypto.createHash('sha1').update(b).digest('hex');
  const full = (p) => { checkPath(p); return path.join(dir, p + '.gz'); };
  return {
    async list(prefix) {
      checkPath(prefix + 'x');
      const root = path.join(dir, prefix);
      const out = [];
      const walk = (d, rel) => {
        let names;
        try { names = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
        names.forEach((n) => {
          if (n.isDirectory()) walk(path.join(d, n.name), rel + n.name + '/');
          else if (n.name.endsWith('.gz')) out.push(rel + n.name.slice(0, -3));
        });
      };
      walk(root, '');
      return out;
    },
    async remove(paths) {
      paths.forEach((p) => { try { fs.unlinkSync(full(p)); } catch (e) { /* already gone */ } });
    },
    async read(p) {
      let b;
      try { b = fs.readFileSync(full(p)); } catch (e) { return null; }
      return { data: unpack(b), etag: tag(b) };
    },
    readCached(p) { return this.read(p); },
    async write(p, data, etag) {
      const f = full(p);
      if (etag !== undefined && etag !== null) {
        let cur = null;
        try { cur = tag(fs.readFileSync(f)); } catch (e) { /* new */ }
        if (cur !== etag) throw new Conflict();
      }
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, pack(data));
    }
  };
}

let filesCached = null;
function getFiles() {
  if (filesCached) return filesCached;
  if (process.env.BLOB_READ_WRITE_TOKEN) filesCached = blobFiles();
  else if (process.env.VERCEL) throw new Error('Storage is not configured (BLOB_READ_WRITE_TOKEN missing).');
  else filesCached = localFiles(process.env.SYNC_DIR || path.join(__dirname, '..', '.data'));
  return filesCached;
}

let cached = null;
function getStore() {
  if (cached) return cached;
  if (process.env.BLOB_READ_WRITE_TOKEN) cached = blobStore();
  else if (process.env.VERCEL) throw new Error('Licence storage is not configured (BLOB_READ_WRITE_TOKEN missing).');
  else cached = fileStore(process.env.LICENCE_FILE || path.join(__dirname, '..', '.data', 'licences.json'));
  return cached;
}

/** Read, change with fn(data) -> { result, changed }, save. Retries if someone else saved in between. */
async function update(fn, store) {
  store = store || getStore();
  for (let attempt = 0; attempt < 6; attempt++) {
    let got;
    try { got = await store.read(attempt >= 1); } catch (e) {
      if (e instanceof Conflict) continue;
      throw e;
    }
    const { data, etag } = got;
    const out = fn(data);
    if (!out.changed) return out.result;
    try {
      await store.write(data, etag);
      return out.result;
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;
    }
  }
  throw new Error('Could not save, please try again.');
}

module.exports = { getStore, update, fileStore, Conflict, TooLarge, getFiles, localFiles, blobRead };
