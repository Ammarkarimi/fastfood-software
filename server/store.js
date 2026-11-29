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

function blobStore() {
  const blob = require('@vercel/blob');
  return {
    kind: 'blob',
    async read() {
      let r = null;
      try {
        r = await blob.get(BLOB_PATH, { access: 'private', useCache: false });
      } catch (e) {
        if (!(e instanceof blob.BlobNotFoundError)) throw e;
      }
      if (!r || r.statusCode !== 200 || !r.stream) return { data: emptyData(), etag: null };
      const textBody = await new Response(r.stream).text();
      return { data: JSON.parse(textBody), etag: r.blob.etag };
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
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, etag } = await store.read();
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

module.exports = { getStore, update, fileStore, Conflict };
