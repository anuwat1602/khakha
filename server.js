// server.js - Backend Web Server และ REST API สำหรับร้านก๋วยเตี๋ยวขาหมู เชียงใหม่ (MySQL)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pool, dbConfig, initDatabase, hashPassword } = require('./database');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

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

    // 6. POST /api/orders (ลูกค้าสร้างออเดอร์)
    if (pathname === '/api/orders' && method === 'POST') {
      const body = await getRequestBody(req);
      const { order_type, table_number, customer_name, customer_phone, delivery_address, special_note, payment_method, items } = body;

      if (!order_type || !customer_name || !items || !items.length) {
        return sendJson(res, 400, { success: false, error: 'ข้อมูลคำสั่งซื้อไม่สมบูรณ์' });
      }

      // ตรวจสอบสถานะสินค้าคงเหลือ
      for (const item of items) {
        if (item.menu_item_id) {
          const [menuRows] = await pool.execute(
            'SELECT name, in_stock FROM menu_items WHERE id = ?',
            [Number(item.menu_item_id)]
          );
          const menuRow = menuRows[0];
          if (menuRow && Number(menuRow.in_stock) === 0) {
            return sendJson(res, 400, { success: false, error: `ขออภัย เมนู "${menuRow.name}" หมดชั่วคราว` });
          }
        }
      }

      // คำนวณยอดรวม
      let total = 0;
      for (const item of items) {
        total += Number(item.unit_price) * Number(item.quantity);
      }

      const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const randomPart = Math.floor(1000 + Math.random() * 9000);
      const orderNumber = `KM-${datePart}-${randomPart}`;

      const conn = await pool.getConnection();
      let orderId;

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
            customer_name,
            customer_phone || null,
            delivery_address || null,
            special_note || null,
            total,
            payment_method || 'promptpay',
            payment_method === 'cash' ? 'pending' : 'paid',
            'pending'
          ]
        );

        orderId = Number(result.insertId);

        for (const it of items) {
          const unitPrice = Number(it.unit_price);
          const qty = Number(it.quantity);
          await conn.execute(
            `INSERT INTO order_items
             (order_id, menu_item_id, item_name, option_size, pork_preference, soup_type, noodle_type, extra_toppings, notes, unit_price, quantity, subtotal)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              orderId,
              it.menu_item_id ? Number(it.menu_item_id) : null,
              it.item_name,
              it.option_size || 'normal',
              it.pork_preference || null,
              it.soup_type || null,
              it.noodle_type || null,
              it.extra_toppings ? (Array.isArray(it.extra_toppings) ? it.extra_toppings.join(', ') : it.extra_toppings) : null,
              it.notes || null,
              unitPrice,
              qty,
              unitPrice * qty
            ]
          );
        }

        await conn.commit();
      } catch (txErr) {
        await conn.rollback();
        throw txErr;
      } finally {
        conn.release();
      }

      return sendJson(res, 201, {
        success: true,
        order_id: orderId,
        order_number: orderNumber,
        total_amount: total
      });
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
      (pathname === '/api/settings' && method === 'POST');

    if (isStaffEndpoint) {
      const authStaff = await getAuthStaff(req);
      if (!authStaff) {
        return sendJson(res, 401, {
          success: false,
          error: 'Unauthorized: เฉพาะพนักงานที่เข้าสู่ระบบเท่านั้นจึงจะสามารถเข้าถึงส่วนนี้ได้'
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

// เริ่มต้นเชื่อมต่อฐานข้อมูล MySQL แล้วจึงเปิด Server
async function startServer() {
  try {
    await initDatabase();
    server.listen(PORT, () => {
      console.log('----------------------------------------------------');
      console.log('🌸 ร้านก๋วยเตี๋ยวขาหมู เชียงใหม่ Web Application 🌸');
      console.log(`✨ เว็บแอปพลิเคชันกำลังทำงานที่: http://localhost:${PORT}`);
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
