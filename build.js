/*
 * Builds dist/FastFood-POS.html — the whole app in ONE file.
 * Copy that single file to the shop computer / phone and open it in Chrome. No internet needed.
 */
const fs = require('fs');
const path = require('path');

const root = __dirname;
let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, href) => `<style>\n${read(href)}\n</style>`);
html = html.replace(/<script src="([^"]+)"><\/script>/g, (_, src) => `<script>\n${read(src).replace(/<\/script/gi, '<\\/script')}\n</script>`);
const icon = 'data:image/svg+xml;base64,' + Buffer.from(read('icons/icon.svg')).toString('base64');
html = html.replace(/<link rel="manifest"[^>]*>\n?\s*/, '');
html = html.replace(/href="icons\/icon.svg"/g, `href="${icon}"`);
const png = 'data:image/png;base64,' + fs.readFileSync(path.join(root, 'icons/icon-192.png')).toString('base64');
html = html.replace(/href="icons\/icon-192.png"/g, `href="${png}"`);

// built-in item photos become data URLs, so the single file still shows them
html = html.replace(/'(img\/items\/[a-z0-9-]+\.jpg)'/g, (_, file) => "'data:image/jpeg;base64," + fs.readFileSync(path.join(root, file)).toString('base64') + "'");

fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
const out = path.join(root, 'dist', 'FastFood-POS.html');
fs.writeFileSync(out, html);
console.log(`Built ${path.relative(root, out)} (${Math.round(html.length / 1024)} KB)`);
