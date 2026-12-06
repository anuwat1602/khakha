// server.js - Backend Web Server และ REST API สำหรับร้านก๋วยเตี๋ยวขาหมู เชียงใหม่ (MySQL)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pool, dbConfig, initDatabase, hashPassword } = require('./database');

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');

// ป้องกันการส่งออเดอร์ซ้ำจากคำขอเดียวกัน (Idempotency) โดยไม่บล็อกลูกค้าคนอื่นที่สั่งพร้อมกัน
const inFlightOrderRequests = new Map();
const completedOrderRequests = new Map();
const ORDER_IDEMPOTENCY_TTL_MS = 60 * 1000;

function pruneCompletedOrderRequests() {
  const now = Date.now();
  for (const [key, entry] of completedOrderRequests.entries()) {
    if (now - entry.createdAt > ORDER_IDEMPOTENCY_TTL_MS) {
      completedOrderRequests.delete(key);
    }
  }
}

function generateOrderNumber() {
  // ใช้วันที่ตามเวลาไทย (UTC+7) + ตัวเลขสุ่ม 6 หลักแบบ crypto ป้องกันเลขซ้ำเมื่อสั่งพร้อมกัน
  const bkkNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const datePart = bkkNow.toISOString().slice(0, 10).replace(/-/g, '');
  const randomPart = crypto.randomInt(100000, 1000000);
  return `KM-${datePart}-${randomPart}`;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// MIME Types
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

// Helper: JSON Response
function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-auth-token'
  });
  res.end(JSON.stringify(data));
}

// Helper: Read Request Body
function getRequestBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const json = body ? JSON.parse(body) : {};
        resolve(json);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

// Helper: ตรวจสอบบทบาทของพนักงาน
function isAdminStaff(staff) {
  return Boolean(staff && (staff.username === 'admin' || staff.role === 'admin' || staff.role === 'manager'));
}

// Helper: ตรวจสอบสิทธิ์พนักงาน (Staff Authentication)
async function getAuthStaff(req) {
  const authHeader = req.headers['authorization'] || req.headers['x-auth-token'];
  if (!authHeader) return null;
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
  if (!token) return null;

  try {
    const [rows] = await pool.execute(
      `SELECT s.token, u.id AS staff_id, u.username, u.full_name, u.role, u.status
       FROM staff_sessions s
       JOIN staff u ON s.staff_id = u.id
       WHERE s.token = ? AND u.status = 'active'`,
      [token]
    );
    return rows[0] || null;
  } catch (e) {
    return null;
  }
}

// Create Server
const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;
  const method = req.method.toUpperCase();

  // CORS Preflight
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-auth-token'
    });
    res.end();
    return;
  }

  try {
    // Health check endpoint สำหรับ Render
    if (pathname === '/api/health' && method === 'GET') {
      await pool.query('SELECT 1');
      return sendJson(res, 200, { success: true, status: 'ok', database: 'mysql' });
    }

    // ---------------- AUTHENTICATION APIS ----------------

    // 1. POST /api/auth/login (เข้าสู่ระบบพนักงาน)
    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await getRequestBody(req);
      const { username, password } = body;

      if (!username || !password) {
        return sendJson(res, 400, { success: false, error: 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน' });
      }

      const [users] = await pool.execute(
        "SELECT * FROM staff WHERE username = ? AND status = 'active'",
        [username.trim()]
      );
      const user = users[0];
      if (!user) {
        return sendJson(res, 401, { success: false, error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
      }

      const inputHash = hashPassword(password);
      if (user.password_hash !== inputHash) {
        return sendJson(res, 401, { success: false, error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
      }

      // สร้าง Session Token
      const token = crypto.randomBytes(32).toString('hex');
      await pool.execute('INSERT INTO staff_sessions (token, staff_id) VALUES (?, ?)', [token, user.id]);

      return sendJson(res, 200, {
        success: true,
        message: 'เข้าสู่ระบบสำเร็จ',
        token,
        user: {
          id: user.id,
          username: user.username,
          full_name: user.full_name,
          role: user.role
        }
      });
    }

    // 2. GET /api/auth/me (ตรวจสอบสถานะผู้ใช้งานปัจจุบัน)
    if (pathname === '/api/auth/me' && method === 'GET') {
      const staff = await getAuthStaff(req);
      if (!staff) {
        return sendJson(res, 401, { success: false, error: 'ยังไม่ได้เข้าสู่ระบบหรือ Session หมดอายุ' });
      }
      return sendJson(res, 200, {
        success: true,
        user: {
          id: staff.staff_id,
          username: staff.username,
          full_name: staff.full_name,
          role: staff.role
        }
      });
    }

    // 3. POST /api/auth/logout (ออกจากระบบ)
    if (pathname === '/api/auth/logout' && method === 'POST') {
      const authHeader = req.headers['authorization'] || req.headers['x-auth-token'];
      if (authHeader) {
        const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
        if (token) {
          await pool.execute('DELETE FROM staff_sessions WHERE token = ?', [token]);
        }
      }
      return sendJson(res, 200, { success: true, message: 'ออกจากระบบเรียบร้อยแล้ว' });
    }

    // ---------------- PUBLIC CUSTOMER APIS ----------------

    // 4. GET /api/categories
    if (pathname === '/api/categories' && method === 'GET') {
      const [categories] = await pool.query('SELECT * FROM categories ORDER BY sort_order ASC');
      return sendJson(res, 200, { success: true, data: categories });
    }

    // 5. GET /api/menu
    if (pathname === '/api/menu' && method === 'GET') {
      const categorySlug = parsedUrl.searchParams.get('category');
      const search = parsedUrl.searchParams.get('search');

      let sql = `
        SELECT m.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon
        FROM menu_items m
        JOIN categories c ON m.category_id = c.id
        WHERE 1=1
      `;
      const params = [];

      if (categorySlug && categorySlug !== 'all') {
        sql += ' AND c.slug = ?';
        params.push(categorySlug);
      }

      if (search) {
        sql += ' AND (m.name LIKE ? OR m.description LIKE ?)';
        params.push(`%${search}%`, `%${search}%`);
      }

      sql += ' ORDER BY m.is_recommended DESC, m.is_popular DESC, m.id ASC';

      const [items] = await pool.execute(sql, params);
      return sendJson(res, 200, { success: true, data: items });
    }

    // 6. POST /api/orders (ลูกค้าสร้างออเดอร์ - รองรับการสั่งพร้อมกันหลายคน)
    if (pathname === '/api/orders' && method === 'POST') {
      const body = await getRequestBody(req);
      const {
        order_type,
        table_number,
        customer_name,
        customer_phone,
        delivery_address,
        special_note,
        payment_method,
        items,
        client_request_id
      } = body;

      if (!order_type || !customer_name || !Array.isArray(items) || !items.length) {
        return sendJson(res, 400, { success: false, error: 'ข้อมูลคำสั่งซื้อไม่สมบูรณ์' });
      }

      const idempotencyKey = typeof client_request_id === 'string' && client_request_id.trim()
        ? client_request_id.trim().slice(0, 100)
        : null;

      if (idempotencyKey) {
        pruneCompletedOrderRequests();
        if (completedOrderRequests.has(idempotencyKey)) {
          return sendJson(res, 201, completedOrderRequests.get(idempotencyKey).response);
        }
        if (inFlightOrderRequests.has(idempotencyKey)) {
          const sharedResponse = await inFlightOrderRequests.get(idempotencyKey);
          return sendJson(res, 201, sharedResponse);
        }
      }

      const createOrderTask = async () => {
        // ตรวจสอบสถานะสินค้าคงเหลือแบบ Batch (ลดจำนวน Query เพื่อรองรับการสั่งพร้อมกัน)
        const menuIds = [...new Set(
          items
            .map(it => (it.menu_item_id ? Number(it.menu_item_id) : null))
            .filter(id => Number.isInteger(id) && id > 0)
        )];

        if (menuIds.length > 0) {
          const idPlaceholders = menuIds.map(() => '?').join(', ');
          const [menuRows] = await pool.execute(
            `SELECT id, name, in_stock FROM menu_items WHERE id IN (${idPlaceholders})`,
            menuIds
          );
          const outOfStockMenu = menuRows.find(r => Number(r.in_stock) === 0);
          if (outOfStockMenu) {
            const err = new Error(`ขออภัย เมนู "${outOfStockMenu.name}" หมดชั่วคราว`);
            err.statusCode = 400;
            throw err;
          }
        }

        // ตรวจสอบสถานะเมนูเพิ่มเติม (extra_toppings) ที่ลูกค้าเลือก
        const requestedAddons = [...new Set(
          items.flatMap(it => {
            if (!it.extra_toppings) return [];
            if (Array.isArray(it.extra_toppings)) return it.extra_toppings.map(x => String(x).trim()).filter(Boolean);
            return String(it.extra_toppings).split(',').map(x => x.trim()).filter(Boolean);
          })
        )];

        if (requestedAddons.length > 0) {
          const addonPlaceholders = requestedAddons.map(() => '?').join(', ');
          const [addonRows] = await pool.execute(
            `SELECT name, in_stock FROM menu_items WHERE name IN (${addonPlaceholders})`,
            requestedAddons
          );
          const outOfStockAddon = addonRows.find(r => Number(r.in_stock) === 0);
          if (outOfStockAddon) {
            const err = new Error(`ขออภัย เมนูเพิ่มเติม "${outOfStockAddon.name}" หมดชั่วคราว`);
            err.statusCode = 400;
            throw err;
          }
        }

        // เตรียมรายการและคำนวณยอดรวม
        let total = 0;
        const normalizedItems = items.map(it => {
          const unitPrice = Math.max(0, Number(it.unit_price) || 0);
          const qty = Math.max(1, parseInt(it.quantity, 10) || 1);
          const subtotal = Number((unitPrice * qty).toFixed(2));
          total += subtotal;
          return {
            menu_item_id: it.menu_item_id ? Number(it.menu_item_id) : null,
            item_name: String(it.item_name || '').trim() || 'รายการอาหาร',
            option_size: it.option_size || 'normal',
            pork_preference: it.pork_preference || null,
            soup_type: it.soup_type || null,
            noodle_type: it.noodle_type || null,
            extra_toppings: it.extra_toppings
              ? (Array.isArray(it.extra_toppings) ? it.extra_toppings.join(', ') : String(it.extra_toppings))
              : null,
            notes: it.notes || null,
            unit_price: unitPrice,
            quantity: qty,
            subtotal
          };
        });
        total = Number(total.toFixed(2));

        // บันทึกคำสั่งซื้อพร้อม Retry อัตโนมัติกรณีเลขที่ออเดอร์ชนกันหรือเกิด Deadlock เมื่อสั่งพร้อมกันหลายคน
        const MAX_ATTEMPTS = 5;
        let lastErr = null;

        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
          const orderNumber = generateOrderNumber();
          const conn = await pool.getConnection();

          try {
            await conn.beginTransaction();

            const [result] = await conn.execute(
              `INSERT INTO orders
               (order_number, order_type, table_number, customer_name, customer_phone, delivery_address, special_note, total_amount, payment_method, payment_status, status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                orderNumber,
                order_type,
                table_number || null,
                String(customer_name).trim(),
                customer_phone || null,
                delivery_address || null,
                special_note || null,
                total,
                payment_method || 'promptpay',
                payment_method === 'cash' ? 'pending' : 'paid',
                'pending'
              ]
            );

            const orderId = Number(result.insertId);

            // Batch insert รายการอาหารทั้งหมดในคำสั่งเดียวเพื่อลดระยะเวลาล็อก Transaction
            const rowPlaceholders = normalizedItems.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
            const itemValues = [];
            for (const it of normalizedItems) {
              itemValues.push(
                orderId,
                it.menu_item_id,
                it.item_name,
                it.option_size,
                it.pork_preference,
                it.soup_type,
                it.noodle_type,
                it.extra_toppings,
                it.notes,
                it.unit_price,
                it.quantity,
                it.subtotal
              );
            }

            await conn.execute(
              `INSERT INTO order_items
               (order_id, menu_item_id, item_name, option_size, pork_preference, soup_type, noodle_type, extra_toppings, notes, unit_price, quantity, subtotal)
               VALUES ${rowPlaceholders}`,
              itemValues
            );

            await conn.commit();

            return {
              success: true,
              order_id: orderId,
              order_number: orderNumber,
              total_amount: total
            };
          } catch (txErr) {
            try { await conn.rollback(); } catch (rbErr) {}
            lastErr = txErr;

            const isRetryable =
              txErr.code === 'ER_DUP_ENTRY' ||
              txErr.code === 'ER_LOCK_DEADLOCK' ||
              txErr.code === 'ER_LOCK_WAIT_TIMEOUT';

            if (isRetryable && attempt < MAX_ATTEMPTS) {
              await sleep(25 + crypto.randomInt(0, 50));
              continue;
            }
            throw txErr;
          } finally {
            conn.release();
          }
        }

        throw lastErr || new Error('ไม่สามารถสร้างคำสั่งซื้อได้');
      };

      try {
        const taskPromise = createOrderTask();
        if (idempotencyKey) inFlightOrderRequests.set(idempotencyKey, taskPromise);

        const responsePayload = await taskPromise;

        if (idempotencyKey) {
          completedOrderRequests.set(idempotencyKey, {
            response: responsePayload,
            createdAt: Date.now()
          });
        }

        return sendJson(res, 201, responsePayload);
      } catch (orderErr) {
        if (orderErr.statusCode === 400) {
          return sendJson(res, 400, { success: false, error: orderErr.message });
        }
        throw orderErr;
      } finally {
        if (idempotencyKey) inFlightOrderRequests.delete(idempotencyKey);
      }
    }

    // 7. GET /api/orders/:id (ลูกค้าติดตามสถานะออเดอร์)
    if (pathname.startsWith('/api/orders/') && !pathname.endsWith('/status') && method === 'GET') {
      const param = decodeURIComponent(pathname.split('/')[3] || '');
      let rows;

      if (/^\d+$/.test(param)) {
        [rows] = await pool.execute('SELECT * FROM orders WHERE id = ?', [Number(param)]);
      } else {
        [rows] = await pool.execute('SELECT * FROM orders WHERE order_number = ?', [param]);
      }

      const order = rows[0];
      if (!order) {
        return sendJson(res, 404, { success: false, error: 'ไม่พบคำสั่งซื้อนี้' });
      }

      const [items] = await pool.execute('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC', [order.id]);
      return sendJson(res, 200, { success: true, data: { ...order, items } });
    }

    // 8. GET & POST /api/reviews
    if (pathname === '/api/reviews' && method === 'GET') {
      const [reviews] = await pool.query('SELECT * FROM reviews ORDER BY id DESC LIMIT 20');
      return sendJson(res, 200, { success: true, data: reviews });
    }

    if (pathname === '/api/reviews' && method === 'POST') {
      const body = await getRequestBody(req);
      const { customer_name, rating, comment } = body;

      if (!customer_name || !rating) {
        return sendJson(res, 400, { success: false, error: 'กรุณาระบุชื่อและคะแนนดาว' });
      }

      await pool.execute(
        'INSERT INTO reviews (customer_name, rating, comment) VALUES (?, ?, ?)',
        [customer_name, Math.min(5, Math.max(1, Number(rating))), comment || '']
      );
      return sendJson(res, 201, { success: true, message: 'บันทึกรีวิวเรียบร้อยแล้ว' });
    }

    // 9. GET /api/settings (ข้อมูลทั่วไปของร้าน)
    if (pathname === '/api/settings' && method === 'GET') {
      const [rows] = await pool.query('SELECT `key`, `value` FROM settings');
      const settings = {};
      rows.forEach(r => { settings[r.key] = r.value; });
      return sendJson(res, 200, { success: true, data: settings });
    }

    // ---------------- PROTECTED STAFF APIS (เฉพาะพนักงานที่มีสิทธิ์) ----------------

    const isStaffEndpoint =
      (pathname === '/api/orders' && method === 'GET') ||
      (pathname.startsWith('/api/orders/') && pathname.endsWith('/status')) ||
      (pathname.startsWith('/api/orders/') && ['PUT', 'DELETE'].includes(method)) ||
      (pathname === '/api/menu' && method === 'POST') ||
      (pathname.startsWith('/api/menu/') && ['PUT', 'DELETE'].includes(method)) ||
      (pathname === '/api/upload' && method === 'POST') ||
      (pathname === '/api/stats' && method === 'GET') ||
      (pathname === '/api/dashboard' && method === 'GET') ||
      (pathname === '/api/settings' && method === 'POST');

    let authStaff = null;
    if (isStaffEndpoint) {
      authStaff = await getAuthStaff(req);
      if (!authStaff) {
        return sendJson(res, 401, {
          success: false,
          error: 'Unauthorized: เฉพาะพนักงานที่เข้าสู่ระบบเท่านั้นจึงจะสามารถเข้าถึงส่วนนี้ได้'
        });
      }

      // ตรวจสอบสิทธิ์ตามบทบาท (Role-Based Access Control)
      const isAdminOnlyEndpoint =
        (pathname === '/api/dashboard' && method === 'GET') ||
        (pathname === '/api/menu' && method === 'POST') ||
        (pathname.startsWith('/api/menu/') && ['PUT', 'DELETE'].includes(method)) ||
        (pathname === '/api/upload' && method === 'POST') ||
        (pathname === '/api/settings' && method === 'POST');

      if (isAdminOnlyEndpoint && !isAdminStaff(authStaff)) {
        return sendJson(res, 403, {
          success: false,
          error: 'Forbidden: เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถเข้าถึงส่วนนี้ได้'
        });
      }

      // หัวหน้าครัว (chef) ใช้เฉพาะบอร์ดคำสั่งซื้อ (ดูและอัปเดตสถานะเท่านั้น ไม่สามารถแก้ไข/ลบออเดอร์ได้)
      const isOrderModifyEndpoint =
        pathname.startsWith('/api/orders/') && !pathname.endsWith('/status') && ['PUT', 'DELETE'].includes(method);
      if (isOrderModifyEndpoint && !isAdminStaff(authStaff) && authStaff.role !== 'cashier') {
        return sendJson(res, 403, {
          success: false,
          error: 'Forbidden: บัญชีของคุณไม่มีสิทธิ์แก้ไขหรือลบรายการสั่งซื้อ'
        });
      }
    }

    // 9.5 POST /api/upload (อัปโหลดรูปภาพเมนูอาหาร)
    if (pathname === '/api/upload' && method === 'POST') {
      const body = await getRequestBody(req);
      const { dataUrl } = body;

      if (!dataUrl || typeof dataUrl !== 'string') {
        return sendJson(res, 400, { success: false, error: 'ไม่พบข้อมูลรูปภาพ' });
      }

      const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i);
      if (!match) {
        return sendJson(res, 400, { success: false, error: 'รองรับเฉพาะไฟล์รูปภาพ PNG, JPG, WEBP หรือ GIF เท่านั้น' });
      }

      const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
      const buffer = Buffer.from(match[2], 'base64');

      if (buffer.length > 5 * 1024 * 1024) {
        return sendJson(res, 400, { success: false, error: 'ขนาดไฟล์รูปภาพต้องไม่เกิน 5 MB' });
      }

      const uploadDir = path.join(PUBLIC_DIR, 'uploads');
      fs.mkdirSync(uploadDir, { recursive: true });

      const safeFilename = `menu-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
      fs.writeFileSync(path.join(uploadDir, safeFilename), buffer);

      return sendJson(res, 201, {
        success: true,
        url: `uploads/${safeFilename}`
      });
    }

    // 10. GET /api/orders (รายการออเดอร์สำหรับห้องครัว & POS)
    if (pathname === '/api/orders' && method === 'GET') {
      const status = parsedUrl.searchParams.get('status');
      let sql = 'SELECT * FROM orders WHERE 1=1';
      const params = [];

      if (status && status !== 'all') {
        sql += ' AND status = ?';
        params.push(status);
      }
      sql += ' ORDER BY id DESC';

      const [orders] = await pool.execute(sql, params);

      if (orders.length === 0) {
        return sendJson(res, 200, { success: true, data: [] });
      }

      const orderIds = orders.map(o => o.id);
      const placeholders = orderIds.map(() => '?').join(', ');
      const [allItems] = await pool.execute(
        `SELECT * FROM order_items WHERE order_id IN (${placeholders}) ORDER BY id ASC`,
        orderIds
      );

      const itemsByOrder = new Map();
      for (const item of allItems) {
        if (!itemsByOrder.has(item.order_id)) {
          itemsByOrder.set(item.order_id, []);
        }
        itemsByOrder.get(item.order_id).push(item);
      }

      const populatedOrders = orders.map(ord => ({
        ...ord,
        items: itemsByOrder.get(ord.id) || []
      }));

      return sendJson(res, 200, { success: true, data: populatedOrders });
    }

    // 11. PATCH /api/orders/:id/status (อัปเดตสถานะออเดอร์)
    if (pathname.startsWith('/api/orders/') && pathname.endsWith('/status') && method === 'PATCH') {
      const id = Number(pathname.split('/')[3]);
      const body = await getRequestBody(req);
      const { status, payment_status } = body;

      const validStatuses = ['pending', 'cooking', 'ready', 'completed', 'cancelled'];
      if (status && !validStatuses.includes(status)) {
        return sendJson(res, 400, { success: false, error: 'สถานะไม่ถูกต้อง' });
      }

      if (status && payment_status) {
        await pool.execute('UPDATE orders SET status = ?, payment_status = ? WHERE id = ?', [status, payment_status, id]);
      } else if (status) {
        await pool.execute('UPDATE orders SET status = ? WHERE id = ?', [status, id]);
      } else if (payment_status) {
        await pool.execute('UPDATE orders SET payment_status = ? WHERE id = ?', [payment_status, id]);
      }

      return sendJson(res, 200, { success: true, message: 'อัปเดตสถานะสำเร็จ' });
    }

    // 11.1 PUT /api/orders/:id (พนักงานแก้ไขรายละเอียดและรายการอาหารในออเดอร์)
    if (pathname.startsWith('/api/orders/') && !pathname.endsWith('/status') && method === 'PUT') {
      const id = Number(pathname.split('/')[3]);
      if (!Number.isInteger(id) || id <= 0) {
        return sendJson(res, 400, { success: false, error: 'รหัสออเดอร์ไม่ถูกต้อง' });
      }

      const [existingRows] = await pool.execute('SELECT * FROM orders WHERE id = ?', [id]);
      const existingOrder = existingRows[0];
      if (!existingOrder) {
        return sendJson(res, 404, { success: false, error: 'ไม่พบคำสั่งซื้อนี้' });
      }

      const body = await getRequestBody(req);
      const {
        customer_name,
        customer_phone,
        order_type,
        table_number,
        delivery_address,
        special_note,
        payment_method,
        payment_status,
        status,
        items
      } = body;

      const validStatuses = ['pending', 'cooking', 'ready', 'completed', 'cancelled'];
      if (status && !validStatuses.includes(status)) {
        return sendJson(res, 400, { success: false, error: 'สถานะออเดอร์ไม่ถูกต้อง' });
      }

      const validOrderTypes = ['dine-in', 'takeaway', 'delivery'];
      if (order_type && !validOrderTypes.includes(order_type)) {
        return sendJson(res, 400, { success: false, error: 'ประเภทการสั่งไม่ถูกต้อง' });
      }

      const validPaymentMethods = ['promptpay', 'cash'];
      if (payment_method && !validPaymentMethods.includes(payment_method)) {
        return sendJson(res, 400, { success: false, error: 'วิธีชำระเงินไม่ถูกต้อง' });
      }

      const validPaymentStatuses = ['pending', 'paid'];
      if (payment_status && !validPaymentStatuses.includes(payment_status)) {
        return sendJson(res, 400, { success: false, error: 'สถานะการชำระเงินไม่ถูกต้อง' });
      }

      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();

        let totalAmount = Number(existingOrder.total_amount || 0);

        if (Array.isArray(items)) {
          if (items.length === 0) {
            await conn.rollback();
            return sendJson(res, 400, { success: false, error: 'ต้องมีรายการอาหารอย่างน้อย 1 รายการ' });
          }

          await conn.execute('DELETE FROM order_items WHERE order_id = ?', [id]);

          totalAmount = 0;
          for (const it of items) {
            const itemName = String(it.item_name || '').trim();
            const quantity = Math.max(1, parseInt(it.quantity, 10) || 1);
            const unitPrice = Math.max(0, Number(it.unit_price) || 0);
            if (!itemName) {
              await conn.rollback();
              return sendJson(res, 400, { success: false, error: 'กรุณาระบุชื่อรายการอาหารให้ครบถ้วน' });
            }
            const subtotal = Number((unitPrice * quantity).toFixed(2));
            totalAmount += subtotal;

            await conn.execute(
              `INSERT INTO order_items
               (order_id, menu_item_id, item_name, option_size, pork_preference, soup_type, noodle_type, extra_toppings, notes, unit_price, quantity, subtotal)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                id,
                it.menu_item_id ? Number(it.menu_item_id) : null,
                itemName,
                it.option_size === 'special' ? 'special' : 'normal',
                it.pork_preference || null,
                it.soup_type || null,
                it.noodle_type || null,
                it.extra_toppings || '',
                it.notes || null,
                unitPrice,
                quantity,
                subtotal
              ]
            );
          }
          totalAmount = Number(totalAmount.toFixed(2));
        }

        await conn.execute(
          `UPDATE orders SET
             customer_name = ?,
             customer_phone = ?,
             order_type = ?,
             table_number = ?,
             delivery_address = ?,
             special_note = ?,
             payment_method = ?,
             payment_status = ?,
             status = ?,
             total_amount = ?
           WHERE id = ?`,
          [
            customer_name !== undefined ? String(customer_name).trim() || existingOrder.customer_name : existingOrder.customer_name,
            customer_phone !== undefined ? (String(customer_phone).trim() || null) : existingOrder.customer_phone,
            order_type || existingOrder.order_type,
            table_number !== undefined ? (String(table_number).trim() || null) : existingOrder.table_number,
            delivery_address !== undefined ? (String(delivery_address).trim() || null) : existingOrder.delivery_address,
            special_note !== undefined ? (String(special_note).trim() || null) : existingOrder.special_note,
            payment_method || existingOrder.payment_method,
            payment_status || existingOrder.payment_status,
            status || existingOrder.status,
            totalAmount,
            id
          ]
        );

        await conn.commit();

        const [[updatedOrder]] = await pool.execute('SELECT * FROM orders WHERE id = ?', [id]);
        const [updatedItems] = await pool.execute('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC', [id]);

        return sendJson(res, 200, {
          success: true,
          message: 'แก้ไขรายการสั่งซื้อสำเร็จ',
          data: { ...updatedOrder, items: updatedItems }
        });
      } catch (txErr) {
        await conn.rollback();
        throw txErr;
      } finally {
        conn.release();
      }
    }

    // 11.2 DELETE /api/orders/:id (พนักงานลบรายการสั่งซื้อ)
    if (pathname.startsWith('/api/orders/') && !pathname.endsWith('/status') && method === 'DELETE') {
      const id = Number(pathname.split('/')[3]);
      if (!Number.isInteger(id) || id <= 0) {
        return sendJson(res, 400, { success: false, error: 'รหัสออเดอร์ไม่ถูกต้อง' });
      }

      const [existingRows] = await pool.execute('SELECT id FROM orders WHERE id = ?', [id]);
      if (existingRows.length === 0) {
        return sendJson(res, 404, { success: false, error: 'ไม่พบคำสั่งซื้อนี้' });
      }

      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        await conn.execute('DELETE FROM order_items WHERE order_id = ?', [id]);
        await conn.execute('DELETE FROM orders WHERE id = ?', [id]);
        await conn.commit();
      } catch (txErr) {
        await conn.rollback();
        throw txErr;
      } finally {
        conn.release();
      }

      return sendJson(res, 200, { success: true, message: 'ลบรายการสั่งซื้อเรียบร้อยแล้ว' });
    }

    // 12. POST /api/menu (พนักงานเพิ่มเมนูใหม่)
    if (pathname === '/api/menu' && method === 'POST') {
      const body = await getRequestBody(req);
      const { category_id, name, description, price, price_special, image_url, badge, is_popular, is_recommended, in_stock } = body;

      if (!category_id || !name || price === undefined) {
        return sendJson(res, 400, { success: false, error: 'กรุณากรอกข้อมูลที่จำเป็นให้ครบถ้วน' });
      }

      const [result] = await pool.execute(
        `INSERT INTO menu_items
         (category_id, name, description, price, price_special, image_url, badge, is_popular, is_recommended, in_stock)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          Number(category_id),
          name,
          description || '',
          Number(price),
          price_special ? Number(price_special) : null,
          image_url || 'image/imgkhamoo.jpg',
          badge || '',
          is_popular ? 1 : 0,
          is_recommended ? 1 : 0,
          in_stock !== undefined ? (in_stock ? 1 : 0) : 1
        ]
      );

      return sendJson(res, 201, { success: true, id: Number(result.insertId) });
    }

    // 13. PUT /api/menu/:id (พนักงานแก้ไขเมนู)
    if (pathname.startsWith('/api/menu/') && method === 'PUT') {
      const id = Number(pathname.split('/')[3]);
      const body = await getRequestBody(req);
      const { category_id, name, description, price, price_special, image_url, badge, is_popular, is_recommended, in_stock } = body;

      const hasPriceSpecial = Object.prototype.hasOwnProperty.call(body, 'price_special');
      const parsedPriceSpecial =
        price_special !== undefined && price_special !== null && price_special !== ''
          ? Number(price_special)
          : null;

      await pool.execute(
        `UPDATE menu_items SET
           category_id = COALESCE(?, category_id),
           name = COALESCE(?, name),
           description = COALESCE(?, description),
           price = COALESCE(?, price),
           price_special = IF(? = 1, ?, price_special),
           image_url = COALESCE(?, image_url),
           badge = COALESCE(?, badge),
           is_popular = COALESCE(?, is_popular),
           is_recommended = COALESCE(?, is_recommended),
           in_stock = COALESCE(?, in_stock)
         WHERE id = ?`,
        [
          category_id !== undefined && category_id !== null ? Number(category_id) : null,
          name ?? null,
          description ?? null,
          price !== undefined && price !== null && price !== '' ? Number(price) : null,
          hasPriceSpecial ? 1 : 0,
          parsedPriceSpecial,
          image_url ?? null,
          badge ?? null,
          is_popular !== undefined ? (is_popular ? 1 : 0) : null,
          is_recommended !== undefined ? (is_recommended ? 1 : 0) : null,
          in_stock !== undefined ? (in_stock ? 1 : 0) : null,
          id
        ]
      );

      return sendJson(res, 200, { success: true, message: 'อัปเดตเมนูสำเร็จ' });
    }

    // 14. DELETE /api/menu/:id (พนักงานลบเมนู)
    if (pathname.startsWith('/api/menu/') && method === 'DELETE') {
      const id = Number(pathname.split('/')[3]);
      await pool.execute('DELETE FROM menu_items WHERE id = ?', [id]);
      return sendJson(res, 200, { success: true, message: 'ลบเมนูเรียบร้อยแล้ว' });
    }

    // 15. GET /api/stats (สถิติรายรับและยอดขาย)
    if (pathname === '/api/stats' && method === 'GET') {
      const [[revRow]] = await pool.query("SELECT COALESCE(SUM(total_amount), 0) AS total FROM orders WHERE status != 'cancelled'");
      const [[totalRow]] = await pool.query('SELECT COUNT(*) AS count FROM orders');
      const [[pendingRow]] = await pool.query("SELECT COUNT(*) AS count FROM orders WHERE status IN ('pending', 'cooking')");
      const [[completedRow]] = await pool.query("SELECT COUNT(*) AS count FROM orders WHERE status = 'completed'");

      const [topDishesRows] = await pool.query(`
        SELECT item_name, SUM(quantity) AS sold_count, SUM(subtotal) AS total_sales
        FROM order_items
        GROUP BY item_name
        ORDER BY sold_count DESC
        LIMIT 5
      `);

      return sendJson(res, 200, {
        success: true,
        data: {
          totalRevenue: Number(revRow.total || 0),
          totalOrders: Number(totalRow.count || 0),
          pendingOrders: Number(pendingRow.count || 0),
          completedOrders: Number(completedRow.count || 0),
          topDishes: topDishesRows.map(r => ({
            item_name: r.item_name,
            sold_count: Number(r.sold_count || 0),
            total_sales: Number(r.total_sales || 0)
          }))
        }
      });
    }

    // 15.5 GET /api/dashboard (แดชบอร์ดเจ้าของร้าน & วิเคราะห์กลยุทธ์ - เฉพาะ Admin เท่านั้น)
    if (pathname === '/api/dashboard' && method === 'GET') {
      const rangeParam = (parsedUrl.searchParams.get('range') || 'all').toLowerCase();
      const rangeDaysMap = { '7d': 7, '30d': 30, '90d': 90 };
      const rangeDays = rangeDaysMap[rangeParam] || null;

      let ordersSql = 'SELECT * FROM orders';
      const ordersParams = [];
      if (rangeDays) {
        ordersSql += ' WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)';
        ordersParams.push(rangeDays);
      }
      ordersSql += ' ORDER BY created_at ASC';

      const [ordersRows] = await pool.execute(ordersSql, ordersParams);
      const [menuRows] = await pool.query(`
        SELECT m.id, m.name, m.price, m.in_stock, c.name AS category_name, c.slug AS category_slug
        FROM menu_items m
        LEFT JOIN categories c ON m.category_id = c.id
        ORDER BY m.id ASC
      `);
      const [reviewRows] = await pool.query('SELECT rating, created_at FROM reviews');

      let orderItemsRows = [];
      if (ordersRows.length > 0) {
        const orderIds = ordersRows.map(o => o.id);
        const placeholders = orderIds.map(() => '?').join(', ');
        const [itemsRes] = await pool.execute(
          `SELECT * FROM order_items WHERE order_id IN (${placeholders})`,
          orderIds
        );
        orderItemsRows = itemsRes;
      }

      const validOrders = ordersRows.filter(o => o.status !== 'cancelled');
      const cancelledOrders = ordersRows.filter(o => o.status === 'cancelled');
      const validOrderIdSet = new Set(validOrders.map(o => o.id));
      const validItems = orderItemsRows.filter(it => validOrderIdSet.has(it.order_id));

      // วันที่ปัจจุบันตามเวลาไทย (UTC+7)
      const toBkkDateKey = (dateVal) => {
        const d = new Date(dateVal);
        if (Number.isNaN(d.getTime())) return '';
        const bkk = new Date(d.getTime() + 7 * 60 * 60 * 1000);
        return bkk.toISOString().slice(0, 10);
      };
      const toBkkHour = (dateVal) => {
        const d = new Date(dateVal);
        if (Number.isNaN(d.getTime())) return 0;
        const bkk = new Date(d.getTime() + 7 * 60 * 60 * 1000);
        return bkk.getUTCHours();
      };

      const todayKey = toBkkDateKey(new Date());
      let totalRevenue = 0;
      let todayRevenue = 0;
      let todayOrders = 0;
      let unpaidAmount = 0;
      let unpaidCount = 0;

      const dailyMap = new Map();
      const hourlyMap = new Map();
      for (let h = 0; h < 24; h++) {
        hourlyMap.set(h, { hour: h, order_count: 0, revenue: 0 });
      }

      const channelMap = {
        'dine-in': { key: 'dine-in', label: 'ทานที่ร้าน', count: 0, revenue: 0 },
        'takeaway': { key: 'takeaway', label: 'สั่งกลับบ้าน', count: 0, revenue: 0 },
        'delivery': { key: 'delivery', label: 'เดลิเวอรี่', count: 0, revenue: 0 }
      };
      const paymentMap = {
        'promptpay': { key: 'promptpay', label: 'PromptPay', count: 0, revenue: 0 },
        'cash': { key: 'cash', label: 'เงินสด', count: 0, revenue: 0 }
      };
      const customerMap = new Map();

      for (const ord of validOrders) {
        const amt = Number(ord.total_amount || 0);
        totalRevenue += amt;

        const dKey = toBkkDateKey(ord.created_at);
        if (dKey === todayKey) {
          todayRevenue += amt;
          todayOrders += 1;
        }

        if (ord.payment_status !== 'paid') {
          unpaidAmount += amt;
          unpaidCount += 1;
        }

        if (dKey) {
          const dEntry = dailyMap.get(dKey) || { date: dKey, revenue: 0, order_count: 0 };
          dEntry.revenue += amt;
          dEntry.order_count += 1;
          dailyMap.set(dKey, dEntry);
        }

        const hr = toBkkHour(ord.created_at);
        const hEntry = hourlyMap.get(hr);
        if (hEntry) {
          hEntry.order_count += 1;
          hEntry.revenue += amt;
        }

        const ch = channelMap[ord.order_type] || { key: ord.order_type, label: ord.order_type, count: 0, revenue: 0 };
        ch.count += 1;
        ch.revenue += amt;
        channelMap[ord.order_type] = ch;

        const pm = paymentMap[ord.payment_method] || { key: ord.payment_method, label: ord.payment_method, count: 0, revenue: 0 };
        pm.count += 1;
        pm.revenue += amt;
        paymentMap[ord.payment_method] = pm;

        const custKey = (ord.customer_phone && ord.customer_phone.trim().length >= 6)
          ? ord.customer_phone.trim()
          : (ord.customer_name || 'ลูกค้าทั่วไป').trim().toLowerCase();
        const cEntry = customerMap.get(custKey) || {
          name: (ord.customer_name || 'ลูกค้าทั่วไป').trim(),
          phone: (ord.customer_phone || '').trim(),
          order_count: 0,
          total_spent: 0
        };
        cEntry.order_count += 1;
        cEntry.total_spent += amt;
        customerMap.set(custKey, cEntry);
      }

      // วิเคราะห์เมนูขายดี / เมนูขายช้า / ซุป / เส้น / เมนูเพิ่มเติม
      const dishMap = new Map();
      const soupMap = new Map();
      const noodleMap = new Map();
      const addonMap = new Map();
      const ordersWithAddonSet = new Set();
      let totalItemsSold = 0;

      for (const it of validItems) {
        const qty = Number(it.quantity || 1);
        const sub = Number(it.subtotal || 0);
        totalItemsSold += qty;

        const name = (it.item_name || 'ไม่ระบุชื่อ').trim();
        const dEntry = dishMap.get(name) || { item_name: name, sold_count: 0, total_sales: 0 };
        dEntry.sold_count += qty;
        dEntry.total_sales += sub;
        dishMap.set(name, dEntry);

        if (it.soup_type && it.soup_type.trim()) {
          const s = it.soup_type.trim();
          soupMap.set(s, (soupMap.get(s) || 0) + qty);
        }
        if (it.noodle_type && it.noodle_type.trim()) {
          const n = it.noodle_type.trim();
          noodleMap.set(n, (noodleMap.get(n) || 0) + qty);
        }
        if (it.extra_toppings && String(it.extra_toppings).trim()) {
          const parts = String(it.extra_toppings).split(',').map(x => x.trim()).filter(Boolean);
          if (parts.length > 0) {
            ordersWithAddonSet.add(it.order_id);
            for (const addonName of parts) {
              addonMap.set(addonName, (addonMap.get(addonName) || 0) + qty);
            }
          }
        }
      }

      const topDishes = [...dishMap.values()]
        .sort((a, b) => b.total_sales - a.total_sales || b.sold_count - a.sold_count)
        .slice(0, 8)
        .map(d => ({
          ...d,
          total_sales: Number(d.total_sales.toFixed(2)),
          revenue_share_pct: totalRevenue > 0 ? Number(((d.total_sales / totalRevenue) * 100).toFixed(1)) : 0
        }));

      const slowDishes = menuRows
        .map(m => {
          const sold = dishMap.get(m.name) || { sold_count: 0, total_sales: 0 };
          return {
            id: m.id,
            name: m.name,
            category_name: m.category_name || '',
            price: Number(m.price || 0),
            in_stock: Number(m.in_stock) !== 0,
            sold_count: sold.sold_count,
            total_sales: Number(sold.total_sales.toFixed(2))
          };
        })
        .sort((a, b) => a.sold_count - b.sold_count || a.total_sales - b.total_sales)
        .slice(0, 6);

      const outOfStockMenus = menuRows.filter(m => Number(m.in_stock) === 0).map(m => m.name);

      const dailySales = [...dailyMap.values()]
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-14)
        .map(d => ({ ...d, revenue: Number(d.revenue.toFixed(2)) }));

      const hourlyOrders = [...hourlyMap.values()].map(h => ({
        ...h,
        revenue: Number(h.revenue.toFixed(2))
      }));

      const peakHourObj = hourlyOrders.reduce(
        (best, cur) => (cur.order_count > best.order_count ? cur : best),
        { hour: -1, order_count: 0, revenue: 0 }
      );

      const channelMix = Object.values(channelMap).map(c => ({
        ...c,
        revenue: Number(c.revenue.toFixed(2)),
        order_pct: validOrders.length > 0 ? Number(((c.count / validOrders.length) * 100).toFixed(1)) : 0,
        revenue_pct: totalRevenue > 0 ? Number(((c.revenue / totalRevenue) * 100).toFixed(1)) : 0,
        avg_order_value: c.count > 0 ? Number((c.revenue / c.count).toFixed(2)) : 0
      }));

      const paymentMix = Object.values(paymentMap).map(p => ({
        ...p,
        revenue: Number(p.revenue.toFixed(2)),
        order_pct: validOrders.length > 0 ? Number(((p.count / validOrders.length) * 100).toFixed(1)) : 0,
        revenue_pct: totalRevenue > 0 ? Number(((p.revenue / totalRevenue) * 100).toFixed(1)) : 0
      }));

      const soupPreferences = [...soupMap.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count);

      const noodlePreferences = [...noodleMap.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count);

      const addonPerformance = [...addonMap.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6);

      const customersList = [...customerMap.values()];
      const uniqueCustomers = customersList.length;
      const repeatCustomers = customersList.filter(c => c.order_count > 1).length;
      const repeatRate = uniqueCustomers > 0 ? Number(((repeatCustomers / uniqueCustomers) * 100).toFixed(1)) : 0;
      const topCustomers = customersList
        .sort((a, b) => b.total_spent - a.total_spent || b.order_count - a.order_count)
        .slice(0, 5)
        .map(c => ({ ...c, total_spent: Number(c.total_spent.toFixed(2)) }));

      const avgOrderValue = validOrders.length > 0 ? Number((totalRevenue / validOrders.length).toFixed(2)) : 0;
      const cancellationRate = ordersRows.length > 0
        ? Number(((cancelledOrders.length / ordersRows.length) * 100).toFixed(1))
        : 0;
      const addonAttachRate = validOrders.length > 0
        ? Number(((ordersWithAddonSet.size / validOrders.length) * 100).toFixed(1))
        : 0;

      const avgRating = reviewRows.length > 0
        ? Number((reviewRows.reduce((s, r) => s + Number(r.rating || 0), 0) / reviewRows.length).toFixed(1))
        : 0;

      // สร้างคำแนะนำเชิงกลยุทธ์อัตโนมัติจากข้อมูลจริงของร้าน
      const strategicInsights = [];

      if (topDishes.length > 0) {
        const star = topDishes[0];
        strategicInsights.push({
          type: 'success',
          icon: 'fa-trophy',
          title: `เมนูทำเงินอันดับ 1: "${star.item_name}"`,
          detail: `สร้างยอดขาย ฿${star.total_sales.toLocaleString()} (${star.revenue_share_pct}% ของยอดขายรวม, ขายได้ ${star.sold_count} รายการ) แนะนำจัดเป็นชุดคอมโบคู่เครื่องเคียงเพื่อดันยอดต่อบิลเพิ่ม`
        });
      }

      if (peakHourObj.order_count > 0) {
        const startHr = String(peakHourObj.hour).padStart(2, '0');
        const endHr = String((peakHourObj.hour + 1) % 24).padStart(2, '0');
        strategicInsights.push({
          type: 'info',
          icon: 'fa-clock',
          title: `ช่วงเวลาทอง (Peak Hour): ${startHr}:00 - ${endHr}:00 น.`,
          detail: `มียอดสั่งซื้อสูงสุด ${peakHourObj.order_count} ออเดอร์ (฿${peakHourObj.revenue.toLocaleString()}) ควรเตรียมลวกเส้นและตุ๋นขาหมูสำรองก่อนถึงเวลานี้เพื่อลดเวลารอคิว`
        });
      }

      if (validOrders.length > 0) {
        if (addonAttachRate < 40) {
          strategicInsights.push({
            type: 'warning',
            icon: 'fa-arrow-trend-up',
            title: `โอกาสเพิ่มยอดต่อบิล (Upsell Add-on อยู่ที่ ${addonAttachRate}%)`,
            detail: `ยอดเฉลี่ยต่อบิลอยู่ที่ ฿${avgOrderValue.toLocaleString()} มีเพียง ${addonAttachRate}% ของออเดอร์ที่สั่งเมนูเพิ่มเติม แนะนำจัดโปร "เพิ่มข้าวเปล่า/เกี๊ยวทอด/แคบหมู ราคาพิเศษเมื่อสั่งคู่ก๋วยเตี๋ยว"`
          });
        } else {
          strategicInsights.push({
            type: 'success',
            icon: 'fa-chart-line',
            title: `กลยุทธ์เมนูเพิ่มเติมได้ผลดีมาก (${addonAttachRate}% ของออเดอร์)`,
            detail: `ลูกค้า ${ordersWithAddonSet.size} จาก ${validOrders.length} ออเดอร์สั่งเครื่องเคียงเพิ่ม ช่วยดันยอดเฉลี่ยต่อบิลเป็น ฿${avgOrderValue.toLocaleString()} สามารถเพิ่มท็อปปิ้งพรีเมียม (เช่น ไข่ยางมะตูม/คากิเพิ่ม) เพื่อเพิ่มกำไร`
          });
        }
      }

      const mainChannel = [...channelMix].sort((a, b) => b.revenue - a.revenue)[0];
      if (mainChannel && mainChannel.count > 0) {
        const deliveryCh = channelMix.find(c => c.key === 'delivery');
        strategicInsights.push({
          type: 'info',
          icon: 'fa-store',
          title: `ช่องทางขายหลัก: ${mainChannel.label} (${mainChannel.revenue_pct}%)`,
          detail: deliveryCh && deliveryCh.order_pct < 20
            ? `รายได้หลักมาจาก "${mainChannel.label}" (เฉลี่ย ฿${mainChannel.avg_order_value}/บิล) ขณะที่เดลิเวอรี่ยังมีสัดส่วน ${deliveryCh.order_pct}% สามารถโปรโมต QR สั่งออนไลน์ในชุมชน/ออฟฟิศใกล้ร้านเพื่อขยายฐานลูกค้า`
            : `ช่องทาง "${mainChannel.label}" ทำรายได้เด่นที่สุด (เฉลี่ย ฿${mainChannel.avg_order_value}/บิล) ควรรักษาความเร็วและคุณภาพแพ็กเกจในช่องทางนี้เป็นพิเศษ`
        });
      }

      const zeroSalesActive = slowDishes.filter(d => d.in_stock && d.sold_count === 0);
      if (zeroSalesActive.length > 0) {
        const names = zeroSalesActive.slice(0, 3).map(d => d.name).join(', ');
        strategicInsights.push({
          type: 'warning',
          icon: 'fa-bullhorn',
          title: `เมนูที่ยังไม่มียอดขายในช่วงนี้ (${zeroSalesActive.length} เมนู)`,
          detail: `ได้แก่ ${names} แนะนำติดป้าย "แนะนำ" เพิ่มรูปภาพให้น่าทาน หรือลองทำโปรโมชันชิมคู่เมนูหลักเพื่อกระตุ้นการสั่ง`
        });
      }

      if (outOfStockMenus.length > 0) {
        strategicInsights.push({
          type: 'danger',
          icon: 'fa-box-open',
          title: `มีเมนูปิดสถานะ "สินค้าหมด" อยู่ ${outOfStockMenus.length} รายการ`,
          detail: `เมนูที่หมดชั่วคราว: ${outOfStockMenus.slice(0, 4).join(', ')} ตรวจสอบวัตถุดิบและเปิดขายทันทีเมื่อพร้อมเพื่อไม่ให้เสียโอกาสยอดขาย`
        });
      }

      if (cancellationRate >= 10) {
        strategicInsights.push({
          type: 'danger',
          icon: 'fa-triangle-exclamation',
          title: `อัตราการยกเลิกออเดอร์ค่อนข้างสูง (${cancellationRate}%)`,
          detail: `มีการยกเลิก ${cancelledOrders.length} จาก ${ordersRows.length} ออเดอร์ ควรตรวจสอบสาเหตุ เช่น เวลารออาหารนานเกินไป หรือสต็อกวัตถุดิบหมดกะทันหัน`
        });
      } else if (uniqueCustomers >= 2) {
        strategicInsights.push({
          type: 'success',
          icon: 'fa-users',
          title: `ฐานลูกค้าซื้อซ้ำ: ${repeatRate}% (${repeatCustomers}/${uniqueCustomers} ราย)`,
          detail: repeatRate >= 30
            ? `ร้านมีลูกค้าประจำเหนียวแน่น แนะนำสร้างแคมเปญสะสมแต้ม (เช่น ทานครบ 10 ชาม ฟรี 1 ชาม) เพื่อรักษาฐานลูกค้าประจำ`
            : `มีโอกาสเพิ่มลูกค้าขาประจำด้วยการเก็บไลน์/โปรโมชันลด 10% สำหรับการสั่งครั้งถัดไป`
        });
      }

      return sendJson(res, 200, {
        success: true,
        data: {
          range: rangeParam,
          kpis: {
            totalRevenue: Number(totalRevenue.toFixed(2)),
            todayRevenue: Number(todayRevenue.toFixed(2)),
            todayOrders,
            totalOrders: ordersRows.length,
            validOrders: validOrders.length,
            cancelledOrders: cancelledOrders.length,
            cancellationRate,
            avgOrderValue,
            totalItemsSold,
            addonAttachRate,
            unpaidAmount: Number(unpaidAmount.toFixed(2)),
            unpaidCount,
            avgRating,
            reviewCount: reviewRows.length,
            outOfStockCount: outOfStockMenus.length
          },
          dailySales,
          hourlyOrders,
          peakHour: peakHourObj,
          topDishes,
          slowDishes,
          channelMix,
          paymentMix,
          soupPreferences,
          noodlePreferences,
          addonPerformance,
          customerInsights: {
            uniqueCustomers,
            repeatCustomers,
            repeatRate,
            topCustomers
          },
          strategicInsights
        }
      });
    }

    // 16. POST /api/settings (อัปเดตการตั้งค่าร้าน)
    if (pathname === '/api/settings' && method === 'POST') {
      const body = await getRequestBody(req);
      for (const [k, v] of Object.entries(body)) {
        const valStr = String(v);
        await pool.execute(
          'INSERT INTO settings (`key`, `value`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `value` = ?',
          [k, valStr, valStr]
        );
      }
      return sendJson(res, 200, { success: true, message: 'บันทึกการตั้งค่าแล้ว' });
    }

    // ---------------- STATIC FILE SERVER ----------------
    const filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);

    // ป้องกัน Path Traversal
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.stat(filePath, (err, stats) => {
      if (err || !stats.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 Not Found - ร้านข้าวขาหมูพาสเทล');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';

      res.writeHead(200, { 'Content-Type': contentType });
      fs.createReadStream(filePath).pipe(res);
    });

  } catch (error) {
    console.error('Server Error:', error);
    sendJson(res, 500, { success: false, error: 'Internal Server Error', message: error.message });
  }
});

// ปรับค่า Timeout ให้รองรับการเชื่อมต่อพร้อมกันจากลูกค้าหลายเครื่องได้อย่างเสถียร
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

// เริ่มต้นเชื่อมต่อฐานข้อมูล MySQL แล้วจึงเปิด Server
async function startServer() {
  try {
    await initDatabase();
    server.listen(PORT, HOST, () => {
      console.log('----------------------------------------------------');
      console.log('🌸 ร้านก๋วยเตี๋ยวขาหมู เชียงใหม่ Web Application 🌸');
      console.log(`✨ เว็บแอปพลิเคชันกำลังทำงานที่: http://localhost:${PORT} (Bind: ${HOST})`);
      console.log(`🔐 ระบบพนักงาน / POS Admin: http://localhost:${PORT}/admin.html`);
      console.log(`💾 เชื่อมต่อฐานข้อมูล MySQL (${dbConfig.host}:${dbConfig.port}/${dbConfig.database}) เรียบร้อยแล้ว`);
      console.log('----------------------------------------------------');
    });
  } catch (err) {
    console.error('----------------------------------------------------');
    console.error('❌ ไม่สามารถเชื่อมต่อฐานข้อมูล MySQL ได้:', err.message);
    console.error(`   ตรวจสอบค่าเชื่อมต่อ: host=${dbConfig.host}, port=${dbConfig.port}, user=${dbConfig.user}, database=${dbConfig.database}`);
    console.error('   - หากรันในเครื่อง: เปิด XAMPP/MySQL แล้วตั้งค่าในไฟล์ .env และ Import ไฟล์ khamoo.sql');
    console.error('   - หากรันบน Render: ตั้งค่า MYSQL_URL หรือ MYSQL_HOST/MYSQL_USER/MYSQL_PASSWORD/MYSQL_DATABASE ใน Environment');
    console.error('----------------------------------------------------');
    process.exit(1);
  }
}

function shutdown() {
  server.close(async () => {
    try {
      await pool.end();
    } catch (e) {}
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

startServer();
