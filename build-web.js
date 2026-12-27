/*
 * Copies only the files the web app needs into www/ (used for hosting, e.g. Vercel).
 * Desktop, test and build files are not published.
 */
const fs = require('fs');
const path = require('path');

const root = __dirname;
const out = path.join(root, 'www');
const items = ['index.html', 'admin.html', 'owner.html', 'manifest.webmanifest', 'owner.webmanifest', 'sw.js', 'owner-sw.js', 'robots.txt', 'sitemap.xml', 'css', 'js', 'icons', 'img'];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
for (const item of items) fs.cpSync(path.join(root, item), path.join(out, item), { recursive: true });
// the website: landing page at / (home.html), the billing app at /app (index.html, see vercel.json)
fs.renameSync(path.join(out, 'index.html'), path.join(out, 'app.html'));
fs.copyFileSync(path.join(root, 'home.html'), path.join(out, 'index.html'));

let count = 0;
(function walk(dir) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    if (f.isDirectory()) walk(path.join(dir, f.name)); else count++;
  }
})(out);
console.log(`Copied ${count} files to www/`);
