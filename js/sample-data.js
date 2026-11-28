/* A ready-made farsan / fast food menu so the shop can start billing in seconds.
   Every item can be edited or deleted from the Products screen. */
window.SAMPLE_PRODUCTS = [
  // Sold by weight, priced per kg
  { name: 'Khaman',        category: 'Farsan',   emoji: '🟨', color: '#f2c14e', type: 'weight', per: 1000, price: 240 },
  { name: 'Nylon Khaman',  category: 'Farsan',   emoji: '🧽', color: '#f6d365', type: 'weight', per: 1000, price: 280 },
  { name: 'White Dhokla',  category: 'Farsan',   emoji: '⬜', color: '#e9e4d4', type: 'weight', per: 1000, price: 220 },
  { name: 'Fafda',         category: 'Farsan',   emoji: '🥨', color: '#e0a458', type: 'weight', per: 1000, price: 400 },
  { name: 'Khandvi',       category: 'Farsan',   emoji: '🌀', color: '#f4d58d', type: 'weight', per: 1000, price: 360 },
  { name: 'Patra',         category: 'Farsan',   emoji: '🍃', color: '#8cb369', type: 'weight', per: 1000, price: 320 },
  { name: 'Jalebi',        category: 'Sweets',   emoji: '🍥', color: '#f4a259', type: 'weight', per: 1000, price: 480 },
  { name: 'Gathiya',       category: 'Namkeen',  emoji: '〰️', color: '#e9c46a', type: 'weight', per: 1000, price: 360 },

  // Sold by weight, priced per 100 g
  { name: 'Sev Khamani',   category: 'Farsan',   emoji: '🥣', color: '#f9dc5c', type: 'weight', per: 100, price: 30 },
  { name: 'Ratlami Sev',   category: 'Namkeen',  emoji: '🌶️', color: '#e76f51', type: 'weight', per: 100, price: 40 },

  // Sold per piece / plate
  { name: 'Samosa',        category: 'Snacks',   emoji: '🥟', color: '#e9a03b', type: 'count', unit: 'piece', price: 15 },
  { name: 'Kachori',       category: 'Snacks',   emoji: '🟤', color: '#c08552', type: 'count', unit: 'piece', price: 20 },
  { name: 'Vada Pav',      category: 'Snacks',   emoji: '🍔', color: '#d4a373', type: 'count', unit: 'piece', price: 25 },
  { name: 'Dabeli',        category: 'Snacks',   emoji: '🥯', color: '#bc6c25', type: 'count', unit: 'piece', price: 30 },
  { name: 'Khaman Plate',  category: 'Snacks',   emoji: '🍽️', color: '#f2c14e', type: 'count', unit: 'plate', price: 40 },

  // Drinks
  { name: 'Masala Chaas',  category: 'Drinks',   emoji: '🥛', color: '#cfe8ef', type: 'count', unit: 'glass', price: 20 },
  { name: 'Cutting Chai',  category: 'Drinks',   emoji: '☕', color: '#b08968', type: 'count', unit: 'cup',   price: 15 },
  { name: 'Chaas (loose)', category: 'Drinks',   emoji: '🫗', color: '#dbeef4', type: 'volume', per: 1000, price: 60 },

  // Extras
  { name: 'Green Chutney', category: 'Extras',   emoji: '🟩', color: '#90be6d', type: 'count', unit: 'packet', price: 10 },
  { name: 'Fried Chilli',  category: 'Extras',   emoji: '🌶', color: '#d62828', type: 'weight', per: 100, price: 20 }
];
