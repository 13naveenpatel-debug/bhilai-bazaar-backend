const express = require('express');
const cors = require('cors');
const multer = require('multer');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
const https = require('https');

const app = express();
app.use(cors());
app.use(express.json());

// 1. Photos Folder (Shop Photo, Product Photo, DL Photo, Vehicle Photo)
if (!fs.existsSync('uploads')) fs.mkdirSync('uploads');
app.use('/uploads', express.static('uploads'));
app.use(express.static(path.join(__dirname, '../frontend_app/build/web')));

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, 'uploads/'),
  filename: (req, file, cb) => cb(null, Date.now() + '-' + Math.round(Math.random() * 1E9) + path.extname(file.originalname))
});
const upload = multer({ storage: storage });

// 2. Database Setup (bhilai_bazaar.db)
const db = new sqlite3.Database('./bhilai_bazaar.db');
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, 
    name TEXT, 
    phone TEXT UNIQUE, 
    password TEXT, 
    role TEXT
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS shops (
    id INTEGER PRIMARY KEY AUTOINCREMENT, 
    owner_id INTEGER, 
    shop_name TEXT, 
    owner_name TEXT,
    phone TEXT,
    address TEXT, 
    shop_image TEXT,
    lat REAL, 
    lng REAL
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS delivery_agents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    name TEXT,
    phone TEXT,
    dl_image TEXT,
    vehicle_image TEXT,
    is_available INTEGER DEFAULT 1
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT, 
    shop_id INTEGER, 
    name TEXT, 
    owner_price REAL, 
    stock INTEGER, 
    image_url TEXT
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT, 
    customer_id INTEGER, 
    shop_id INTEGER, 
    agent_id INTEGER,
    items_json TEXT, 
    items_total REAL,
    admin_commission REAL, 
    delivery_fee REAL,
    final_bill REAL,
    delivery_address TEXT,
    delivery_phone TEXT,
    cust_lat REAL,
    cust_lng REAL,
    status TEXT
  )`);
});

// ==========================================
// REAL MOBILE SMS FUNCTION (Fast2SMS / MSG91 Ready)
// ==========================================
const FAST2SMS_API_KEY = "YAHAN_APNI_FAST2SMS_API_KEY_DALEIN"; // Fast2SMS se free/paid key lekar yahan dalein

function sendRealMobileSMS(phone, messageText) {
  console.log(`[SMS SENT TO ${phone}]: ${messageText}`);
  if (FAST2SMS_API_KEY === "YAHAN_APNI_FAST2SMS_API_KEY_DALEIN") return;

  const postData = JSON.stringify({
    route: "q",
    message: messageText,
    language: "english",
    flash: 0,
    numbers: phone,
  });

  const req = https.request({
    hostname: 'fast2sms.com',
    path: '/dev/bulkV2',
    method: 'POST',
    headers: {
      'authorization': FAST2SMS_API_KEY,
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(postData)
    }
  }, (res) => {
    res.on('data', () => {});
  });
  req.on('error', (e) => console.error("SMS Error:", e));
  req.write(postData);
  req.end();
}

// 20km Distance Calculator
function getDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

// API 1: Customer Register
app.post('/register-customer', (req, res) => {
  const { name, phone, password } = req.body;
  db.run(`INSERT INTO users (name, phone, password, role) VALUES (?, ?, ?, 'customer')`, [name, phone, password], function(err) {
    if (err) return res.status(400).json({ error: "Yeh mobile number pehle se register hai!" });
    sendRealMobileSMS(phone, `Bhilai Bazaar mein swagat hai ${name}! Aapka account ban gaya hai.`);
    res.json({ userId: this.lastID, name, phone, role: 'customer' });
  });
});

// API 2: Shop Owner Register (With Shop Photo & GPS Location)
app.post('/register-shop', upload.single('shopImage'), (req, res) => {
  const { ownerName, phone, password, shopName, address, lat, lng } = req.body;
  const shopImageUrl = req.file ? `http://localhost:3000/uploads/${req.file.filename}` : "";

  db.run(`INSERT INTO users (name, phone, password, role) VALUES (?, ?, ?, 'shop_owner')`, [ownerName, phone, password], function(err) {
    if (err) return res.status(400).json({ error: "Yeh mobile number pehle se register hai!" });
    const userId = this.lastID;

    db.run(`INSERT INTO shops (owner_id, shop_name, owner_name, phone, address, shop_image, lat, lng) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [userId, shopName, ownerName, phone, address, shopImageUrl, parseFloat(lat) || 21.1938, parseFloat(lng) || 81.3509],
      function(err) {
        sendRealMobileSMS(phone, `Bhilai Bazaar: Aapki dukaan '${shopName}' register ho gayi hai!`);
        res.json({ userId, name: ownerName, phone, role: 'shop_owner', shopId: this.lastID, shopName });
      });
  });
});

// API 3: Delivery Agent Register (With DL Photo & Vehicle Photo)
app.post('/register-agent', upload.fields([{ name: 'dlImage', maxCount: 1 }, { name: 'vehicleImage', maxCount: 1 }]), (req, res) => {
  const { name, phone, password } = req.body;
  const dlUrl = req.files['dlImage'] ? `http://localhost:3000/uploads/${req.files['dlImage'][0].filename}` : "";
  const vehUrl = req.files['vehicleImage'] ? `http://localhost:3000/uploads/${req.files['vehicleImage'][0].filename}` : "";

  db.run(`INSERT INTO users (name, phone, password, role) VALUES (?, ?, ?, 'delivery_agent')`, [name, phone, password], function(err) {
    if (err) return res.status(400).json({ error: "Yeh mobile number pehle se register hai!" });
    const userId = this.lastID;

    db.run(`INSERT INTO delivery_agents (user_id, name, phone, dl_image, vehicle_image) VALUES (?, ?, ?, ?, ?)`,
      [userId, name, phone, dlUrl, vehUrl],
      function(err) {
        sendRealMobileSMS(phone, `Bhilai Bazaar Delivery Partner ${name}, aapka account active ho gaya hai!`);
        res.json({ userId, name, phone, role: 'delivery_agent', agentId: this.lastID });
      });
  });
});

// API 4: Common Login (Customer, Shop Owner, Delivery Agent, Admin)
app.post('/login', (req, res) => {
  const { phone, password } = req.body;

  // Special Admin Login (Aapke liye: Phone = 9999999999, Pass = admin123)
  if (phone === "9999999999" && password === "admin123") {
    return res.json({ userId: 0, name: "Bhilai Bazaar Admin", phone, role: 'admin' });
  }

  db.get(`SELECT * FROM users WHERE phone = ? AND password = ?`, [phone, password], (err, user) => {
    if (!user) return res.status(401).json({ error: "Galat mobile number ya password!" });
    sendRealMobileSMS(phone, `Bhilai Bazaar Login Alert: Aapke account mein abhi login hua hai.`);

    if (user.role === 'shop_owner') {
      db.get(`SELECT * FROM shops WHERE owner_id = ?`, [user.id], (err, shop) => {
        res.json({ userId: user.id, name: user.name, phone: user.phone, role: user.role, shopId: shop ? shop.id : 1, shopName: shop ? shop.shop_name : "" });
      });
    } else if (user.role === 'delivery_agent') {
      db.get(`SELECT * FROM delivery_agents WHERE user_id = ?`, [user.id], (err, agent) => {
        res.json({ userId: user.id, name: user.name, phone: user.phone, role: user.role, agentId: agent ? agent.id : 1 });
      });
    } else {
      res.json({ userId: user.id, name: user.name, phone: user.phone, role: 'customer' });
    }
  });
});

// API 5: Public Shops List (20km Range - Bhilai Default: 21.1938, 81.3509)
app.get('/shops', (req, res) => {
  const custLat = parseFloat(req.query.lat) || 21.1938;
  const custLng = parseFloat(req.query.lng) || 81.3509;
  db.all(`SELECT * FROM shops`, [], (err, rows) => {
    const nearby = rows.filter(s => getDistanceKm(custLat, custLng, s.lat, s.lng) <= 20);
    res.json(nearby);
  });
});

// API 6: Products for Customer (Owner Price + ₹2 Admin Commission)
app.get('/products/:shopId', (req, res) => {
  db.all(`SELECT * FROM products WHERE shop_id = ? AND stock > 0`, [req.params.shopId], (err, rows) => {
    const list = rows.map(p => ({
      id: p.id,
      name: p.name,
      displayPrice: p.owner_price + 2, // Har saman par ₹2 aapka commission juda hai
      stock: p.stock,
      imageUrl: p.image_url
    }));
    res.json(list);
  });
});

// API 7: Shop Owner Products & Upload
app.get('/owner-products/:shopId', (req, res) => {
  db.all(`SELECT * FROM products WHERE shop_id = ?`, [req.params.shopId], (err, rows) => res.json(rows || []));
});

app.post('/add-product', upload.single('image'), (req, res) => {
  const { shopId, name, ownerPrice, stock } = req.body;
  const imageUrl = req.file ? `http://localhost:3000/uploads/${req.file.filename}` : "";
  db.run(`INSERT INTO products (shop_id, name, owner_price, stock, image_url) VALUES (?, ?, ?, ?, ?)`,
    [shopId, name, Number(ownerPrice), Number(stock), imageUrl],
    function(err) {
      res.json({ message: "Saman Add Ho Gaya!", id: this.lastID });
    });
});

// API 8: Place Order (Dynamic Pricing: ₹2/item Admin + ₹9/item Delivery capped at Max ₹40/shop)
app.post('/place-order', (req, res) => {
  const { customerId, shopId, cartItems, deliveryAddress, deliveryPhone, custLat, custLng } = req.body;
  let itemsTotal = 0;
  let totalCommission = 0;
  let totalQty = 0;

  cartItems.forEach(item => {
    itemsTotal += item.displayPrice * item.qty;
    totalCommission += 2 * item.qty; // Har saman par ₹2 aapka
    totalQty += item.qty;
    db.run(`UPDATE products SET stock = stock - ? WHERE id = ?`, [item.qty, item.id]);
  });

  // Delivery Agent ko ₹9/item, lekin ek shop se MAX ₹40 hi milega
  const deliveryFee = Math.min(totalQty * 9, 40);
  const finalBill = itemsTotal + deliveryFee;

  db.run(
    `INSERT INTO orders (customer_id, shop_id, agent_id, items_json, items_total, admin_commission, delivery_fee, final_bill, delivery_address, delivery_phone, cust_lat, cust_lng, status) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'New Order')`,
    [customerId, shopId, JSON.stringify(cartItems), itemsTotal, totalCommission, deliveryFee, finalBill, deliveryAddress, deliveryPhone, custLat, custLng],
    function(err) {
      const orderId = this.lastID;
      db.get(`SELECT * FROM shops WHERE id = ?`, [shopId], (err, shop) => {
        if (shop) sendRealMobileSMS(shop.phone, `Bhilai Bazaar Naya Order #${orderId}! Bill: Rs.${itemsTotal}. Jaldi pack karein.`);
      });
      sendRealMobileSMS(deliveryPhone, `Bhilai Bazaar: Aapka Order #${orderId} (Total Rs.${finalBill}) confirm ho gaya hai!`);
      res.json({ message: "Order Confirm!", orderId, finalBill, deliveryFee });
    }
  );
});

// API 9: Customer, Shop Owner, Delivery Agent & Admin Orders
app.get('/customer-orders/:customerId', (req, res) => {
  db.all(`SELECT orders.*, shops.shop_name FROM orders JOIN shops ON orders.shop_id = shops.id WHERE customer_id = ? ORDER BY orders.id DESC`,
    [req.params.customerId], (err, rows) => res.json(rows || []));
});

app.get('/shop-orders/:shopId', (req, res) => {
  db.all(`SELECT orders.*, users.name as customer_name FROM orders JOIN users ON orders.customer_id = users.id WHERE shop_id = ? ORDER BY orders.id DESC`,
    [req.params.shopId], (err, rows) => res.json(rows || []));
});

app.get('/agent-orders', (req, res) => {
  db.all(`SELECT orders.*, shops.shop_name, shops.address as shop_address, shops.lat as shop_lat, shops.lng as shop_lng, shops.phone as shop_phone, users.name as customer_name 
          FROM orders 
          JOIN shops ON orders.shop_id = shops.id 
          JOIN users ON orders.customer_id = users.id 
          ORDER BY orders.id DESC`, [], (err, rows) => res.json(rows || []));
});

app.post('/update-order-status', (req, res) => {
  const { orderId, status, agentId } = req.body;
  db.run(`UPDATE orders SET status = ?, agent_id = COALESCE(?, agent_id) WHERE id = ?`, [status, agentId || null, orderId], () => {
    res.json({ message: "Order Updated!" });
  });
});

// API 10: Admin Full Monitoring Dashboard
app.get('/admin-dashboard', (req, res) => {
  db.all(`SELECT orders.*, shops.shop_name, shops.address as shop_address, shops.lat as shop_lat, shops.lng as shop_lng, users.name as customer_name 
          FROM orders 
          LEFT JOIN shops ON orders.shop_id = shops.id 
          LEFT JOIN users ON orders.customer_id = users.id 
          ORDER BY orders.id DESC`, [], (err, orders) => {
    db.all(`SELECT * FROM delivery_agents`, [], (err, agents) => {
      db.all(`SELECT * FROM shops`, [], (err, shops) => {
        const totalCommission = (orders || []).reduce((sum, o) => sum + o.admin_commission, 0);
        res.json({
          totalCommission,
          totalOrders: (orders || []).length,
          activeAgentsCount: (agents || []).length,
          shops: shops || [],
          agents: agents || [],
          orders: orders || []
        });
      });
    });
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Bhilai Bazaar Server Chalu on port ${PORT}`));
