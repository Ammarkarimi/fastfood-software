/*
 * Built-in item photos (generated food photos, free to use in the app).
 * A product refers to one as image: 'lib:<id>'. Owners can also add their own photo.
 * `match` lists item names (lower case) that get this photo automatically.
 */
self.PHOTO_LIBRARY = [ // self = window in pages, and the service worker can read it too
  { id: 'khaman', name: 'Khaman', file: 'img/items/khaman.jpg', match: ['khaman', 'khaman dhokla', 'dhokla'] },
  { id: 'nylon-khaman', name: 'Nylon Khaman', file: 'img/items/nylon-khaman.jpg', match: ['nylon khaman'] },
  { id: 'white-dhokla', name: 'White Dhokla', file: 'img/items/white-dhokla.jpg', match: ['white dhokla', 'idada', 'idra'] },
  { id: 'fafda', name: 'Fafda', file: 'img/items/fafda.jpg', match: ['fafda'] },
  { id: 'khandvi', name: 'Khandvi', file: 'img/items/khandvi.jpg', match: ['khandvi'] },
  { id: 'patra', name: 'Patra', file: 'img/items/patra.jpg', match: ['patra', 'patra roll'] },
  { id: 'jalebi', name: 'Jalebi', file: 'img/items/jalebi.jpg', match: ['jalebi'] },
  { id: 'gathiya', name: 'Gathiya', file: 'img/items/gathiya.jpg', match: ['gathiya', 'bhavnagari gathiya'] },
  { id: 'sev-khamani', name: 'Sev Khamani', file: 'img/items/sev-khamani.jpg', match: ['sev khamani'] },
  { id: 'ratlami-sev', name: 'Ratlami Sev', file: 'img/items/ratlami-sev.jpg', match: ['ratlami sev', 'sev'] },
  { id: 'samosa', name: 'Samosa', file: 'img/items/samosa.jpg', match: ['samosa'] },
  { id: 'kachori', name: 'Kachori', file: 'img/items/kachori.jpg', match: ['kachori'] },
  { id: 'vada-pav', name: 'Vada Pav', file: 'img/items/vada-pav.jpg', match: ['vada pav', 'vadapav'] },
  { id: 'dabeli', name: 'Dabeli', file: 'img/items/dabeli.jpg', match: ['dabeli'] },
  { id: 'khaman-plate', name: 'Khaman Plate', file: 'img/items/khaman-plate.jpg', match: ['khaman plate'] },
  { id: 'masala-chaas', name: 'Masala Chaas', file: 'img/items/masala-chaas.jpg', match: ['masala chaas', 'chaas glass'] },
  { id: 'cutting-chai', name: 'Tea', file: 'img/items/cutting-chai.jpg', match: ['cutting chai', 'chai', 'tea', 'masala chai'] },
  { id: 'chaas-jug', name: 'Chaas (loose)', file: 'img/items/chaas-jug.jpg', match: ['chaas (loose)', 'chaas', 'buttermilk'] },
  { id: 'green-chutney', name: 'Green Chutney', file: 'img/items/green-chutney.jpg', match: ['green chutney', 'chutney'] },
  { id: 'fried-chilli', name: 'Fried Chilli', file: 'img/items/fried-chilli.jpg', match: ['fried chilli', 'fried chillies', 'fried mirchi'] },
  { id: 'methi-gota', name: 'Methi Gota', file: 'img/items/methi-gota.jpg', match: ['methi gota', 'methi na gota'] },
  { id: 'paneer-pakoda', name: 'Paneer Pakoda', file: 'img/items/paneer-pakoda.jpg', match: ['paneer pakoda', 'paneer pakora'] },
  { id: 'pav-bhaji', name: 'Pav Bhaji', file: 'img/items/pav-bhaji.jpg', match: ['pav bhaji'] },
  { id: 'pani-puri', name: 'Pani Puri', file: 'img/items/pani-puri.jpg', match: ['pani puri', 'panipuri', 'golgappa'] },
  { id: 'bhel-puri', name: 'Bhel Puri', file: 'img/items/bhel-puri.jpg', match: ['bhel puri', 'bhel'] },
  { id: 'veg-sandwich', name: 'Sandwich', file: 'img/items/veg-sandwich.jpg', match: ['sandwich', 'veg sandwich', 'grilled sandwich'] }
];
