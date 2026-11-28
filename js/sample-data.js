/* Sample farsan / fast food menu, offered on first start. Every item can be edited or deleted in Products. */
(function () {
  var C = { Farsan: '#c9a227', Sweets: '#d4802a', Namkeen: '#8a5a33', Snacks: '#c0502f', Drinks: '#3a78a8', Extras: '#3f8a4f' };
  function item(name, category, type, price, extra) {
    return Object.assign({ name: name, category: category, color: C[category], type: type, price: price }, extra);
  }
  window.SAMPLE_PRODUCTS = [
    // sold by weight, rate per kg
    item('Khaman',        'Farsan',  'weight', 240, { per: 1000, code: 'KH' }),
    item('Nylon Khaman',  'Farsan',  'weight', 280, { per: 1000, code: 'NK' }),
    item('White Dhokla',  'Farsan',  'weight', 220, { per: 1000, code: 'WD' }),
    item('Fafda',         'Farsan',  'weight', 400, { per: 1000, code: 'FF' }),
    item('Khandvi',       'Farsan',  'weight', 360, { per: 1000, code: 'KV' }),
    item('Patra',         'Farsan',  'weight', 320, { per: 1000, code: 'PT' }),
    item('Jalebi',        'Sweets',  'weight', 480, { per: 1000, code: 'JL' }),
    item('Gathiya',       'Namkeen', 'weight', 360, { per: 1000, code: 'GT' }),
    // sold by weight, rate per 100 g
    item('Sev Khamani',   'Farsan',  'weight', 30,  { per: 100, code: 'SK' }),
    item('Ratlami Sev',   'Namkeen', 'weight', 40,  { per: 100, code: 'RS' }),
    // sold by count
    item('Samosa',        'Snacks',  'count', 15, { unit: 'piece', code: 'SM' }),
    item('Kachori',       'Snacks',  'count', 20, { unit: 'piece', code: 'KC' }),
    item('Vada Pav',      'Snacks',  'count', 25, { unit: 'piece', code: 'VP' }),
    item('Dabeli',        'Snacks',  'count', 30, { unit: 'piece', code: 'DB' }),
    item('Khaman Plate',  'Snacks',  'count', 40, { unit: 'plate', code: 'KP' }),
    item('Masala Chaas',  'Drinks',  'count', 20, { unit: 'glass', code: 'MC' }),
    item('Cutting Chai',  'Drinks',  'count', 15, { unit: 'cup', code: 'CC' }),
    // sold by volume, rate per litre
    item('Chaas (loose)', 'Drinks',  'volume', 60, { per: 1000, code: 'CL' }),
    // extras
    item('Green Chutney', 'Extras',  'count', 10, { unit: 'packet', code: 'GC' }),
    item('Fried Chilli',  'Extras',  'weight', 20, { per: 100, code: 'FC' })
  ];
})();
