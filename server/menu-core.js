/*
 * Shop menu set by the seller in the admin panel. The items are stored in
 * sync/<CODE>/menu.json; the licence keeps only { rev, count, updatedAt }, so licence checks stay small.
 * A shop's app learns of a new menu from its licence check and fetches it from /api/menu.
 */
'use strict';
const BackupCheck = require('../js/backup-check.js');
const core = require('./licence-core');

const MAX_ITEMS = 1000;
const path = (code) => 'sync/' + code + '/menu.json';

/** Items from the admin panel -> clean product records (same rules as a backup restore). */
function cleanMenu(list) {
  if (!Array.isArray(list)) throw new core.InputError('The file has no items.');
  if (list.length > MAX_ITEMS) throw new core.InputError('A menu can have up to ' + MAX_ITEMS + ' items.');
  // items without an id (a hand-made list) get one, so every screen keeps the same ids
  const withIds = list.map((p, i) => (p && typeof p === 'object' && !Array.isArray(p) && !p.id ? Object.assign({}, p, { id: 'menu' + (i + 1) }) : p));
  const products = BackupCheck.clean({ products: withIds }, {}).products.map((p) => {
    // own photos stay on the shop's devices; only the built-in photos travel with the menu
    if (!/^lib:/.test(p.image)) p.image = '';
    p.stock = 0;
    return p;
  });
  if (!products.length) throw new core.InputError('No items found in the file.');
  return products;
}

module.exports = { cleanMenu, path, MAX_ITEMS };
