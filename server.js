
'use strict';
/**
 * DineFlow – QR restaurant ordering system
 * Zero dependencies: Node 22.5+ (built-in http + node:sqlite). Live updates via Server-Sent Events.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const STAFF_PIN = process.env.STAFF_PIN || '1234';
const RESTAURANT = process.env.RESTAURANT_NAME || 'Zaika';
const WIFI = { ssid: process.env.WIFI_SSID || 'Zaika_Guest', password: process.env.WIFI_PASS || 'zaika2026' };
const GST = 0.05;
const NUM_TABLES = 8;
const PUBLIC = path.join(__dirname, 'public');
const DATA = path.join(__dirname, 'data');
fs.mkdirSync(DATA, { recursive: true });

/* ------------------------------ database ------------------------------ */
const db = new DatabaseSync(process.env.DB_FILE || path.join(DATA, 'dineflow.db'));
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS menu (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, descr TEXT, category TEXT NOT NULL,
  price INTEGER NOT NULL, price_half INTEGER, deal_price INTEGER, station TEXT NOT NULL,
  spice INTEGER DEFAULT 0, allergens TEXT DEFAULT '[]', emoji TEXT, veg INTEGER DEFAULT 1,
  prep_min INTEGER DEFAULT 10, available INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS dtables (no INTEGER PRIMARY KEY, seats INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, table_no INTEGER NOT NULL, guest TEXT,
  created_at INTEGER NOT NULL, receipt_id TEXT
);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, menu_id INTEGER NOT NULL,
  name TEXT NOT NULL, size TEXT NOT NULL DEFAULT 'full', price INTEGER NOT NULL, qty INTEGER NOT NULL,
  station TEXT NOT NULL, prep_min INTEGER NOT NULL, note TEXT, status TEXT NOT NULL DEFAULT 'new',
  started_at INTEGER, ready_at INTEGER
);
CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT, table_no INTEGER NOT NULL, type TEXT NOT NULL,
  created_at INTEGER NOT NULL, resolved_at INTEGER
);
CREATE TABLE IF NOT EXISTS receipts (
  id TEXT PRIMARY KEY, table_no INTEGER NOT NULL, subtotal INTEGER NOT NULL, gst INTEGER NOT NULL,
  tip INTEGER NOT NULL, total INTEGER NOT NULL, method TEXT NOT NULL, created_at INTEGER NOT NULL, email TEXT
);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT, receipt_id TEXT NOT NULL, stars INTEGER NOT NULL, comment TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT, to_email TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL
);
`);

const MENU_SEED = [
  // name, descr, category, price, half, deal, station, spice, allergens, emoji, veg, prep
  ['Paneer Tikka', 'Charred cottage cheese, mint chutney', 'Starters', 240, 140, null, 'tandoor', 2, ['Dairy'], '🧀', 1, 14],
  ['Hara Bhara Kebab', 'Spinach and green pea patties', 'Starters', 180, null, null, 'tandoor', 1, [], '🥦', 1, 12],
  ['Chicken Tikka', 'Yoghurt-marinated, clay-oven grilled', 'Starters', 280, 160, null, 'tandoor', 2, ['Dairy'], '🍗', 0, 15],
  ['Paneer Makhani', 'Cottage cheese in a rich tomato-butter gravy', 'Mains', 320, 190, null, 'curry', 1, ['Dairy', 'Nuts'], '🍛', 1, 15],
  ['Dal Makhani', 'Slow-cooked black lentils, cream, butter', 'Mains', 280, 170, null, 'curry', 1, ['Dairy'], '🫘', 1, 18],
  ['Veg Biryani', 'Fragrant basmati layered with vegetables, raita', 'Mains', 260, 160, null, 'curry', 2, ['Dairy'], '🍚', 1, 20],
  ['Kadhai Paneer', 'Peppers, onion and paneer in a spicy kadhai masala', 'Mains', 300, 180, null, 'curry', 3, ['Dairy'], '🌶️', 1, 16],
  ['Butter Chicken', 'Tender chicken in creamy tomato gravy', 'Mains', 360, 210, null, 'curry', 1, ['Dairy', 'Nuts'], '🍗', 0, 18],
  ['Garlic Naan', 'Tandoor bread with garlic and butter', 'Breads', 70, null, null, 'tandoor', 0, ['Gluten', 'Dairy'], '🫓', 1, 8],
  ['Butter Roti', 'Whole-wheat flatbread', 'Breads', 30, null, null, 'tandoor', 0, ['Gluten', 'Dairy'], '🫓', 1, 6],
  ['Laccha Paratha', 'Flaky layered whole-wheat bread', 'Breads', 60, null, null, 'tandoor', 0, ['Gluten', 'Dairy'], '🥞', 1, 9],
  ['Mango Lassi', 'Chilled thick yoghurt and mango', 'Drinks', 120, null, 99, 'drinks', 0, ['Dairy'], '🥭', 1, 4],
  ['Masala Chai', 'Ginger and cardamom tea', 'Drinks', 60, null, null, 'drinks', 0, ['Dairy'], '☕', 1, 5],
  ['Fresh Lime Soda', 'Sweet, salted or mixed', 'Drinks', 80, null, null, 'drinks', 0, [], '🍋', 1, 3],
  ['Cold Coffee', 'Blended with ice cream', 'Drinks', 130, null, null, 'drinks', 0, ['Dairy'], '🧋', 1, 5],
  ['Gulab Jamun', 'Two warm milk dumplings in syrup', 'Desserts', 80, null, null, 'drinks', 0, ['Dairy', 'Gluten'], '🍮', 1, 5],
  ['Pista Kulfi', 'Traditional frozen dessert with pistachio', 'Desserts', 90, null, null, 'drinks', 0, ['Dairy', 'Nuts'], '🍨', 1, 4],
];
if (db.prepare('SELECT COUNT(*) c FROM menu').get().c === 0) {
  const ins = db.prepare(`INSERT INTO menu (name,descr,category,price,price_half,deal_price,station,spice,allergens,emoji,veg,prep_min)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const m of MENU_SEED) ins.run(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], JSON.stringify(m[8]), m[9], m[10], m[11]);
}
if (db.prepare('SELECT COUNT(*) c FROM dtables').get().c === 0) {
  const ins = db.prepare('INSERT INTO dtables (no, seats) VALUES (?,?)');
  for (let i = 1; i <= NUM_TABLES; i++) ins.run(i, i % 3 === 0 ? 6 : 4);
}

/* ------------------------------ helpers ------------------------------ */
const all = (sql, ...p) => db.prepare(sql).all(...p);
const get = (sql, ...p) => db.prepare(sql).get(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);
const now = () => Date.now();
const tx = (fn) => {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
};
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const bad = (msg, code = 400) => { throw new HttpError(code, msg); };
const clean = (s, n = 60) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);

const clients = new Set();
function broadcast(type, data = {}) {
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try { res.write(msg); } catch { clients.delete(res); }
  }
}

function menuView(m) {
  return { ...m, allergens: JSON.parse(m.allergens || '[]'), available: !!m.available, veg: !!m.veg };
}
function tableOrDie(n) {
  const t = get('SELECT * FROM dtables WHERE no = ?', Number(n));
  if (!t) bad('Unknown table', 404);
  return t;
}

/** Derived order status from item statuses. */
function orderStatus(items) {
  if (!items.length) return 'new';
  if (items.every((i) => i.status === 'served')) return 'served';
  if (items.every((i) => i.status === 'ready' || i.status === 'served')) return 'ready';
  if (items.some((i) => i.status === 'cooking' || i.status === 'ready' || i.status === 'served')) return 'cooking';
  return 'new';
}
function orderView(o) {
  const items = all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', o.id);
  const total = items.reduce((s, i) => s + i.price * i.qty, 0);
  return { ...o, items, total, status: orderStatus(items) };
}
const unpaidOrders = (tableNo) => all('SELECT * FROM orders WHERE table_no = ? AND receipt_id IS NULL ORDER BY id', tableNo).map(orderView);

function bill(orders, tipPct = 0) {
  const subtotal = orders.reduce((s, o) => s + o.total, 0);
  const gst = Math.round(subtotal * GST);
  const tip = Math.round(subtotal * (tipPct / 100));
  return { subtotal, gst, tip, total: subtotal + gst + tip };
}

/** How many unpaid orders from the whole restaurant are still being prepared, ahead of this one. */
function queueAhead(order) {
  const rows = all(`SELECT DISTINCT o.id FROM orders o JOIN order_items i ON i.order_id = o.id
    WHERE o.receipt_id IS NULL AND o.id < ? AND i.status IN ('new','cooking')`, order.id);
  return rows.length;
}

/* ------------------------------ routes ------------------------------ */
const safeEq = (a, b) => {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const isStaff = (req) => safeEq(req.headers['x-staff-pin'], STAFF_PIN);
const attempts = new Map(); // ip -> { n, until }  (blocks PIN guessing)
const needStaff = (req) => { if (!isStaff(req)) bad('Staff PIN required', 401); };

const routes = [];
const route = (method, pattern, handler) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler });

route('GET', '/api/config', () => ({
  restaurant: RESTAURANT, wifi: WIFI, gst: GST,
  tables: all('SELECT * FROM dtables ORDER BY no'),
}));

route('POST', '/api/staff/login', (req, body) => {
  const ip = req.socket.remoteAddress || '?';
  const a = attempts.get(ip) || { n: 0, until: 0 };
  if (a.until > now()) bad('Too many wrong PINs. Wait a minute and try again.', 429);
  if (!safeEq(clean(body.pin, 20), STAFF_PIN)) {
    a.n += 1; if (a.n >= 5) { a.until = now() + 60_000; a.n = 0; }
    attempts.set(ip, a); bad('Wrong PIN', 401);
  }
  attempts.delete(ip);
  return { ok: true };
});

route('GET', '/api/menu', () => all('SELECT * FROM menu ORDER BY id').map(menuView));

route('POST', '/api/menu/:id/availability', (req, body, p) => {
  needStaff(req);
  const r = run('UPDATE menu SET available = ? WHERE id = ?', body.available ? 1 : 0, Number(p.id));
  if (!r.changes) bad('No such item', 404);
  broadcast('menu');
  return { ok: true };
});

/* --- guest table state --- */
route('GET', '/api/tables/:no/state', (req, body, p) => {
  const t = tableOrDie(p.no);
  const orders = unpaidOrders(t.no).map((o) => {
    const unfinished = o.items.filter((i) => i.status === 'new' || i.status === 'cooking');
    let eta_at = null;
    if (unfinished.length) {
      const ahead = queueAhead(o);
      const secs = Math.max(...unfinished.map((i) => i.prep_min * 60)) + ahead * 45;
      eta_at = o.created_at + secs * 1000;
    }
    return { ...o, eta_at, ahead: unfinished.length ? queueAhead(o) : 0 };
  });
  const calls = all('SELECT * FROM calls WHERE table_no = ? AND resolved_at IS NULL', t.no);
  return { table: t, orders, calls, bill: bill(orders), server_time: now() };
});

/* --- orders --- */
route('POST', '/api/orders', (req, body) => {
  const t = tableOrDie(body.table);
  const lines = Array.isArray(body.items) ? body.items : [];
  if (!lines.length || lines.length > 30) bad('Add 1–30 items');
  const guest = clean(body.guest, 24) || 'Guest';

  const resolved = lines.map((l) => {
    const m = get('SELECT * FROM menu WHERE id = ?', Number(l.id));
    if (!m) bad('Unknown dish', 404);
    if (!m.available) bad(`${m.name} is sold out`);
    const qty = Math.floor(Number(l.qty));
    if (!(qty >= 1 && qty <= 20)) bad('Quantity must be 1–20');
    const size = l.size === 'half' ? 'half' : 'full';
    if (size === 'half' && !m.price_half) bad(`${m.name} has no half portion`);
    return { m, qty, size, note: clean(l.note, 100) };
  });

  // Combo deal: items with a deal price are discounted when the order contains a Main.
  let dealsLeft = resolved.filter((r) => r.m.category === 'Mains').reduce((s, r) => s + r.qty, 0);

  const order = tx(() => {
    const oid = Number(run('INSERT INTO orders (table_no, guest, created_at) VALUES (?,?,?)', t.no, guest, now()).lastInsertRowid);
    const ins = db.prepare(`INSERT INTO order_items (order_id,menu_id,name,size,price,qty,station,prep_min,note) VALUES (?,?,?,?,?,?,?,?,?)`);
    for (const r of resolved) {
      let price = r.size === 'half' ? r.m.price_half : r.m.price;
      if (r.m.deal_price && dealsLeft > 0) {
        const n = Math.min(dealsLeft, r.qty);
        dealsLeft -= n;
        if (n === r.qty) {
          price = r.m.deal_price;
        } else { // split the line: discounted part + full-price part
          ins.run(oid, r.m.id, r.m.name, r.size, r.m.deal_price, n, r.m.station, r.m.prep_min, r.note);
          ins.run(oid, r.m.id, r.m.name, r.size, price, r.qty - n, r.m.station, r.m.prep_min, r.note);
          continue;
        }
      }
      ins.run(oid, r.m.id, r.m.name, r.size, price, r.qty, r.m.station, r.m.prep_min, r.note);
    }
    return orderView(get('SELECT * FROM orders WHERE id = ?', oid));
  });
  broadcast('new-order', { table: t.no });
  return order;
});

route('POST', '/api/order-items/:id/status', (req, body, p) => {
  needStaff(req);
  const status = body.status;
  if (!['new', 'cooking', 'ready', 'served'].includes(status)) bad('Bad status');
  const it = get('SELECT * FROM order_items WHERE id = ?', Number(p.id));
  if (!it) bad('No such item', 404);
  const t = now();
  run(`UPDATE order_items SET status = ?, started_at = CASE WHEN ? = 'cooking' THEN ? ELSE started_at END,
       ready_at = CASE WHEN ? = 'ready' THEN ? ELSE ready_at END WHERE id = ?`, status, status, t, status, t, it.id);
  broadcast('update');
  return { ok: true };
});

/** Mark every ready item of an order as served (waiter delivered it). */
route('POST', '/api/orders/:id/served', (req, body, p) => {
  needStaff(req);
  run(`UPDATE order_items SET status = 'served' WHERE order_id = ? AND status = 'ready'`, Number(p.id));
  broadcast('update');
  return { ok: true };
});

/** Kitchen display feed. */
route('GET', '/api/kitchen', (req) => {
  needStaff(req);
  const rows = all(`SELECT i.*, o.table_no, o.guest, o.created_at AS order_created FROM order_items i
    JOIN orders o ON o.id = i.order_id WHERE i.status IN ('new','cooking','ready') AND o.receipt_id IS NULL
    ORDER BY o.created_at, i.id`);
  return { items: rows, server_time: now() };
});

/* --- waiter / bill calls --- */
route('POST', '/api/calls', (req, body) => {
  const t = tableOrDie(body.table);
  const type = ['waiter', 'bill', 'water'].includes(body.type) ? body.type : 'waiter';
  const existing = get('SELECT * FROM calls WHERE table_no = ? AND type = ? AND resolved_at IS NULL', t.no, type);
  if (existing) return existing;
  const id = Number(run('INSERT INTO calls (table_no, type, created_at) VALUES (?,?,?)', t.no, type, now()).lastInsertRowid);
  broadcast('call', { table: t.no, type });
  return get('SELECT * FROM calls WHERE id = ?', id);
});
route('POST', '/api/calls/:id/resolve', (req, body, p) => {
  needStaff(req);
  run('UPDATE calls SET resolved_at = ? WHERE id = ? AND resolved_at IS NULL', now(), Number(p.id));
  broadcast('update');
  return { ok: true };
});

/* --- floor overview (staff) --- */
route('GET', '/api/floor', (req) => {
  needStaff(req);
  const tables = all('SELECT * FROM dtables ORDER BY no').map((t) => {
    const orders = unpaidOrders(t.no);
    const items = orders.flatMap((o) => o.items);
    const calls = all('SELECT * FROM calls WHERE table_no = ? AND resolved_at IS NULL ORDER BY created_at', t.no);
    let status = 'free';
    if (orders.length) {
      if (items.some((i) => i.status === 'new' || i.status === 'cooking')) status = items.some((i) => i.status === 'cooking') ? 'cooking' : 'new';
      else if (items.some((i) => i.status === 'ready')) status = 'ready';
      else status = 'eating';
    }
    return {
      no: t.no, seats: t.seats, status, calls,
      guests: [...new Set(orders.map((o) => o.guest))],
      total: orders.reduce((s, o) => s + o.total, 0),
      orders: orders.map((o) => ({ id: o.id, guest: o.guest, status: o.status, created_at: o.created_at, items: o.items })),
    };
  });
  return { tables, server_time: now() };
});

route('GET', '/api/stats', (req) => {
  needStaff(req);
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const s = start.getTime();
  const rev = get('SELECT COUNT(*) n, COALESCE(SUM(total),0) revenue, COALESCE(SUM(tip),0) tips FROM receipts WHERE created_at >= ?', s);
  const top = all(`SELECT i.name, SUM(i.qty) qty FROM order_items i JOIN orders o ON o.id = i.order_id
    WHERE o.created_at >= ? GROUP BY i.name ORDER BY qty DESC LIMIT 5`, s);
  const rating = get('SELECT ROUND(AVG(stars),1) avg, COUNT(*) n FROM reviews WHERE created_at >= ?', s);
  return { bills: rev.n, revenue: rev.revenue, tips: rev.tips, top, rating };
});

/* --- payment, receipt, review --- */
route('POST', '/api/tables/:no/pay', (req, body, p) => {
  const t = tableOrDie(p.no);
  const method = ['cash', 'upi', 'card'].includes(body.method) ? body.method : bad('Pick a payment method');
  const tipPct = [0, 5, 10, 15, 20].includes(Number(body.tip_pct)) ? Number(body.tip_pct) : 0;
  let orders = unpaidOrders(t.no);
  if (Array.isArray(body.guests) && body.guests.length) {      // split bill: pay only these guests' orders
    const who = body.guests.map((g) => clean(g, 24));
    orders = orders.filter((o) => who.includes(o.guest));
  }
  if (!orders.length) bad('Nothing to pay');
  const b = bill(orders, tipPct);
  const id = crypto.randomBytes(6).toString('hex');
  tx(() => {
    run('INSERT INTO receipts (id,table_no,subtotal,gst,tip,total,method,created_at) VALUES (?,?,?,?,?,?,?,?)',
      id, t.no, b.subtotal, b.gst, b.tip, b.total, method, now());
    for (const o of orders) run('UPDATE orders SET receipt_id = ? WHERE id = ?', id, o.id);
    if (!get('SELECT 1 x FROM orders WHERE table_no = ? AND receipt_id IS NULL', t.no))
      run('UPDATE calls SET resolved_at = ? WHERE table_no = ? AND resolved_at IS NULL', now(), t.no);
  });
  broadcast('update');
  return { receipt_id: id };
});

function receiptView(id) {
  const r = get('SELECT * FROM receipts WHERE id = ?', id);
  if (!r) bad('Receipt not found', 404);
  const items = all(`SELECT i.name, i.size, i.price, SUM(i.qty) qty FROM order_items i JOIN orders o ON o.id = i.order_id
    WHERE o.receipt_id = ? GROUP BY i.name, i.size, i.price ORDER BY MIN(i.id)`, id);
  return { ...r, restaurant: RESTAURANT, items };
}
route('GET', '/api/receipts/:id', (req, body, p) => receiptView(p.id));

route('POST', '/api/receipts/:id/email', (req, body, p) => {
  const r = receiptView(p.id);
  const email = clean(body.email, 120);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) bad('Enter a valid email address');
  const lines = r.items.map((i) => `${i.name}${i.size === 'half' ? ' (half)' : ''} x${i.qty}  Rs ${i.price * i.qty}`).join('\n');
  const text = `Thank you for dining at ${RESTAURANT}!\n\nTable ${r.table_no} · Bill #${r.id}\n\n${lines}\n\n` +
    `Subtotal  Rs ${r.subtotal}\nGST 5%    Rs ${r.gst}\nTip       Rs ${r.tip}\nTOTAL     Rs ${r.total}\nPaid by ${r.method.toUpperCase()}\n`;
  tx(() => {
    run('UPDATE receipts SET email = ? WHERE id = ?', email, r.id);
    run('INSERT INTO outbox (to_email,subject,body,created_at) VALUES (?,?,?,?)', email, `Your ${RESTAURANT} receipt`, text, now());
  });
  console.log(`[outbox] receipt ${r.id} queued for ${email}`);
  return { ok: true };
});
route('GET', '/api/outbox', (req) => { needStaff(req); return all('SELECT * FROM outbox ORDER BY id DESC LIMIT 50'); });

route('POST', '/api/receipts/:id/review', (req, body, p) => {
  receiptView(p.id);
  const stars = Math.floor(Number(body.stars));
  if (!(stars >= 1 && stars <= 5)) bad('Stars must be 1–5');
  if (get('SELECT 1 x FROM reviews WHERE receipt_id = ?', p.id)) bad('Already reviewed');
  run('INSERT INTO reviews (receipt_id,stars,comment,created_at) VALUES (?,?,?,?)', p.id, stars, clean(body.comment, 300), now());
  broadcast('update');
  return { ok: true };
});

/* --- guest: cancel an order that the kitchen has not started --- */
route('POST', '/api/orders/:id/cancel', (req, body, p) => {
  const o = get('SELECT * FROM orders WHERE id = ? AND receipt_id IS NULL', Number(p.id));
  if (!o || o.table_no !== Number(body.table)) bad('Order not found', 404);
  if (clean(body.guest, 24) !== o.guest) bad('You can only cancel your own orders', 403);
  const items = all('SELECT status FROM order_items WHERE order_id = ?', o.id);
  if (items.some((i) => i.status !== 'new')) bad('The kitchen has already started this order');
  tx(() => { run('DELETE FROM order_items WHERE order_id = ?', o.id); run('DELETE FROM orders WHERE id = ?', o.id); });
  broadcast('update');
  return { ok: true };
});

/* --- staff: menu editor --- */
const CATEGORIES = ['Starters', 'Mains', 'Breads', 'Drinks', 'Desserts'];
function menuInput(b) {
  const int = (v, lo, hi, what) => { const n = Math.floor(Number(v)); if (!(n >= lo && n <= hi)) bad(`${what} must be ${lo}–${hi}`); return n; };
  const name = clean(b.name, 60); if (!name) bad('Name is required');
  const category = CATEGORIES.includes(b.category) ? b.category : bad('Pick a category');
  const station = ['tandoor', 'curry', 'drinks'].includes(b.station) ? b.station : bad('Pick a station');
  const price = int(b.price, 1, 5000, 'Price');
  const half = b.price_half === null || b.price_half === '' || b.price_half === undefined ? null : int(b.price_half, 1, price - 1 || 1, 'Half price');
  return { name, descr: clean(b.descr, 140), category, station, price, price_half: half,
    spice: int(b.spice ?? 0, 0, 3, 'Spice'), prep_min: int(b.prep_min ?? 10, 1, 90, 'Prep time'),
    allergens: JSON.stringify((Array.isArray(b.allergens) ? b.allergens : []).filter((a) => ['Dairy', 'Nuts', 'Gluten'].includes(a))),
    emoji: clean(b.emoji, 8) || '🍽️', veg: b.veg === false || b.veg === 0 ? 0 : 1 };
}
route('POST', '/api/menu', (req, body) => {
  needStaff(req);
  const m = menuInput(body);
  const id = Number(run(`INSERT INTO menu (name,descr,category,price,price_half,station,spice,allergens,emoji,veg,prep_min) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    m.name, m.descr, m.category, m.price, m.price_half, m.station, m.spice, m.allergens, m.emoji, m.veg, m.prep_min).lastInsertRowid);
  broadcast('menu');
  return menuView(get('SELECT * FROM menu WHERE id = ?', id));
});
route('POST', '/api/menu/:id', (req, body, p) => {
  needStaff(req);
  const cur = get('SELECT * FROM menu WHERE id = ?', Number(p.id)) || bad('No such item', 404);
  const m = menuInput({ ...menuView(cur), ...body });
  run(`UPDATE menu SET name=?,descr=?,category=?,price=?,price_half=?,station=?,spice=?,allergens=?,emoji=?,veg=?,prep_min=? WHERE id=?`,
    m.name, m.descr, m.category, m.price, m.price_half, m.station, m.spice, m.allergens, m.emoji, m.veg, m.prep_min, cur.id);
  broadcast('menu');
  return menuView(get('SELECT * FROM menu WHERE id = ?', cur.id));
});

/* --- staff: analytics dashboard --- */
route('GET', '/api/admin/analytics', (req) => {
  needStaff(req);
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const s0 = day.getTime(), week = s0 - 6 * 86400000;
  const rec = all('SELECT * FROM receipts WHERE created_at >= ?', week);
  const today = rec.filter((r) => r.created_at >= s0);
  const sum = (a, k) => a.reduce((s, r) => s + r[k], 0);
  const byHour = Array.from({ length: 24 }, (_, h) => ({ h, revenue: 0, bills: 0 }));
  today.forEach((r) => { const b = byHour[new Date(r.created_at).getHours()]; b.revenue += r.total; b.bills += 1; });
  const byDay = Array.from({ length: 7 }, (_, i) => {
    const d0 = s0 - (6 - i) * 86400000, rs = rec.filter((r) => r.created_at >= d0 && r.created_at < d0 + 86400000);
    return { label: new Date(d0).toLocaleDateString('en-IN', { weekday: 'short' }), revenue: sum(rs, 'total'), bills: rs.length };
  });
  const methods = {};
  rec.forEach((r) => { const m = (methods[r.method] = methods[r.method] || { bills: 0, revenue: 0 }); m.bills += 1; m.revenue += r.total; });
  const top = all(`SELECT i.name, SUM(i.qty) qty, SUM(i.qty * i.price) revenue FROM order_items i JOIN orders o ON o.id = i.order_id
    WHERE o.receipt_id IS NOT NULL AND o.created_at >= ? GROUP BY i.name ORDER BY qty DESC LIMIT 8`, week);
  const prep = all(`SELECT i.station, ROUND(AVG(i.ready_at - o.created_at) / 60000.0, 1) avg_min, COUNT(*) n FROM order_items i
    JOIN orders o ON o.id = i.order_id WHERE i.ready_at IS NOT NULL AND o.created_at >= ? GROUP BY i.station`, week);
  const rv = all('SELECT r.stars, r.comment, r.created_at, c.table_no FROM reviews r JOIN receipts c ON c.id = r.receipt_id WHERE r.created_at >= ? ORDER BY r.created_at DESC', week);
  const dist = [1, 2, 3, 4, 5].map((n) => rv.filter((x) => x.stars === n).length);
  return {
    server_time: now(),
    today: { revenue: sum(today, 'total'), bills: today.length, tips: sum(today, 'tip'), avgBill: today.length ? Math.round(sum(today, 'total') / today.length) : 0,
      orders: get('SELECT COUNT(*) n FROM orders WHERE created_at >= ?', s0).n },
    week: { revenue: sum(rec, 'total'), bills: rec.length, avgBill: rec.length ? Math.round(sum(rec, 'total') / rec.length) : 0 },
    byHour, byDay, methods, top, prep,
    rating: { avg: rv.length ? Math.round((rv.reduce((s, x) => s + x.stars, 0) / rv.length) * 10) / 10 : null, n: rv.length, dist, recent: rv.filter((x) => x.comment).slice(0, 5) },
    hasSample: !!get("SELECT 1 x FROM receipts WHERE id LIKE 'demo-%' LIMIT 1"),
  };
});

/* --- staff: sample data (so the charts have something to show) --- */
route('POST', '/api/admin/sample-data', (req) => {
  needStaff(req);
  if (get("SELECT 1 x FROM receipts WHERE id LIKE 'demo-%' LIMIT 1")) bad('Sample data is already loaded');
  const menu = all('SELECT * FROM menu');
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const names = ['Asha', 'Ravi', 'Meera', 'Kabir', 'Isha', 'Dev', 'Nisha', 'Arjun'];
  const comments = ['Loved the paneer!', 'Quick service', 'Food was a little cold', 'Great ambience', 'Will come again', 'Biryani was excellent'];
  const day = new Date(); day.setHours(0, 0, 0, 0);
  let bills = 0;
  tx(() => {
    for (let d = 6; d >= 0; d--) {
      const n = 9 + Math.floor(Math.random() * 8) - (d === 0 ? 3 : 0);
      for (let k = 0; k < n; k++) {
        let t = day.getTime() - d * 86400000 + (12 + Math.random() * 10) * 3600000;
        if (t > now() - 600000) t = now() - 600000 - Math.random() * 3600000 * 3;
        const tableNo = 1 + Math.floor(Math.random() * NUM_TABLES), guest = pick(names), id = 'demo-' + crypto.randomBytes(5).toString('hex');
        const oid = Number(run('INSERT INTO orders (table_no, guest, created_at, receipt_id) VALUES (?,?,?,?)', tableNo, guest, Math.round(t), id).lastInsertRowid);
        let subtotal = 0;
        for (let i = 0, c = 1 + Math.floor(Math.random() * 4); i < c; i++) {
          const m = pick(menu), qty = 1 + Math.floor(Math.random() * 2), ready = Math.round(t + m.prep_min * 60000 * (0.7 + Math.random() * 0.7));
          run(`INSERT INTO order_items (order_id,menu_id,name,size,price,qty,station,prep_min,status,started_at,ready_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
            oid, m.id, m.name, 'full', m.price, qty, m.station, m.prep_min, 'served', Math.round(t + 60000), ready);
          subtotal += m.price * qty;
        }
        const tip = Math.round(subtotal * pick([0, 5, 10, 10]) / 100), gst = Math.round(subtotal * GST);
        run('INSERT INTO receipts (id,table_no,subtotal,gst,tip,total,method,created_at) VALUES (?,?,?,?,?,?,?,?)',
          id, tableNo, subtotal, gst, tip, subtotal + gst + tip, pick(['upi', 'upi', 'upi', 'card', 'cash']), Math.round(t + 45 * 60000));
        if (Math.random() < 0.7) run('INSERT INTO reviews (receipt_id,stars,comment,created_at) VALUES (?,?,?,?)', id, pick([3, 4, 4, 5, 5, 5]), Math.random() < 0.6 ? pick(comments) : '', Math.round(t + 50 * 60000));
        bills++;
      }
    }
  });
  broadcast('update');
  return { ok: true, bills };
});
route('POST', '/api/admin/clear-sample', (req) => {
  needStaff(req);
  tx(() => {
    run("DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE receipt_id LIKE 'demo-%')");
    run("DELETE FROM orders WHERE receipt_id LIKE 'demo-%'");
    run("DELETE FROM reviews WHERE receipt_id LIKE 'demo-%'");
    run("DELETE FROM receipts WHERE id LIKE 'demo-%'");
  });
  broadcast('update');
  return { ok: true };
});

/* --- staff: CSV export of all bills --- */
route('GET', '/api/export/receipts.csv', (req) => {
  needStaff(req);
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const rows = all('SELECT * FROM receipts ORDER BY created_at DESC').map((r) => {
    const items = all(`SELECT i.name, SUM(i.qty) qty FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.receipt_id = ? GROUP BY i.name`, r.id)
      .map((i) => `${i.name} x${i.qty}`).join('; ');
    return [r.id, new Date(r.created_at).toISOString(), r.table_no, r.subtotal, r.gst, r.tip, r.total, r.method, r.email || '', items].map(q).join(',');
  });
  return { __raw: ['receipt,date,table,subtotal,gst,tip,total,method,email,items', ...rows].join('\n'), type: 'text/csv; charset=utf-8' };
});

/* --- live events --- */
route('GET', '/api/events', (req, body, p, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.write('retry: 2000\n\n');
  clients.add(res);
  const hb = setInterval(() => res.write(': hb\n\n'), 25000);
  req_close(res, () => { clearInterval(hb); clients.delete(res); });
  return STREAM;
});
const STREAM = Symbol('stream');
const req_close = (res, fn) => res.on('close', fn);

/* ------------------------------ static + server ------------------------------ */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const PAGES = { '/': 'index.html', '/kitchen': 'kitchen.html', '/floor': 'floor.html', '/qr': 'qr.html', '/admin': 'admin.html' };

function serveStatic(req, res, pathname) {
  let file = PAGES[pathname] || (/^\/t\/\d+$/.test(pathname) ? 'guest.html' : pathname.slice(1));
  const full = path.normalize(path.join(PUBLIC, file));
  if (!full.startsWith(PUBLIC + path.sep) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(full).pipe(res);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 100_000) { reject(new HttpError(413, 'Body too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new HttpError(400, 'Invalid JSON')); } });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);
  try {
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(pathname);
      if (!m) continue;
      const body = req.method === 'POST' ? await readBody(req) : {};
      const out = r.handler(req, body, m.groups || {}, res);
      if (out === STREAM) return;
      if (out && out.__raw !== undefined) {
        res.writeHead(200, { 'Content-Type': out.type, 'Content-Disposition': 'attachment; filename="dineflow-bills.csv"' });
        return res.end(out.__raw);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(out));
    }
    throw new HttpError(404, 'No such endpoint');
  } catch (e) {
    const code = e instanceof HttpError ? e.code : 500;
    if (code === 500) console.error(e);
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: code === 500 ? 'Server error' : e.message }));
  }
});

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`\n  DineFlow running on http://localhost:${PORT}`);
    console.log(`  Guest (table 5):  http://localhost:${PORT}/t/5`);
    console.log(`  Kitchen display:  http://localhost:${PORT}/kitchen`);
    console.log(`  Floor overview:   http://localhost:${PORT}/floor`);
    console.log(`  Admin dashboard:  http://localhost:${PORT}/admin`);
    console.log(`  QR codes:         http://localhost:${PORT}/qr`);
    console.log(`  Staff PIN:        ${STAFF_PIN}\n`);
  });
}
module.exports = { server };

