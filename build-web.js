/*
 * Copies only the files the web app needs into www/ (used for hosting, e.g. Vercel).
 * Desktop, test and build files are not published.
 */
const fs = require('fs');
const path = require('path');

const root = __dirname;
const out = path.join(root, 'www');
const items = ['index.html', 'admin.html', 'owner.html', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'icons', 'img'];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
for (const item of items) fs.cpSync(path.join(root, item), path.join(out, item), { recursive: true });

let count = 0;
(function walk(dir) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    if (f.isDirectory()) walk(path.join(dir, f.name)); else count++;
  }
})(out);
console.log(`Copied ${count} files to www/`);
