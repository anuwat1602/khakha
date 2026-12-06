// API BASE URL - ใช้ same-origin เมื่อรันบนเซิร์ฟเวอร์จริง และรองรับ Live Server (5500/5501) หรือ file://
const API_BASE = (window.location.protocol === 'file:' || ['5500', '5501'].includes(window.location.port))
  ? 'http://localhost:3000'
  : '';

function resolveImageUrl(url) {
  if (!url) return '';
  if (/^(https?:|data:|blob:)/i.test(url)) return url;
  const clean = url.replace(/^\/+/, '');
  return API_BASE ? `${API_BASE}/${clean}` : clean;
}

// admin.js - สคริปต์จัดการครัวและระบบหลังร้าน POS (รองรับ Staff Authentication)
let currentTab = 'orders';
let orders = [];
let allOrders = [];
let menuList = [];
let categories = [];
let soundAlertEnabled = true;
let previousOrderCount = 0;
let currentStaff = null;
let isUploadingImage = false;

// Helper: ดึง Auth Token จาก LocalStorage
function getAuthToken() {
  return localStorage.getItem('khamoo_staff_token') || '';
}

function setAuthToken(token) {
  if (token) {
    localStorage.setItem('khamoo_staff_token', token);
  } else {
    localStorage.removeItem('khamoo_staff_token');
  }
}

// Helper: Custom fetch ที่แนบ Authorization Header
async function authFetch(url, options = {}) {
  const token = getAuthToken();
  const headers = {
    ...(options.headers || {}),
    'Authorization': `Bearer ${token}`
  };

  const response = await fetch(url, { ...options, headers });

  // หาก Token หมดอายุหรือไม่ถูกต้อง ให้บังคับออกจากระบบ
  if (response.status === 401) {
    setAuthToken(null);
    showLoginScreen();
    throw new Error('Unauthorized');
  }

  return response;
}

// Web Audio Beep Alert
function playKitchenAlert(type = 'new-order') {
  if (!soundAlertEnabled) return;
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    if (type === 'new-order') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, audioCtx.currentTime); // D5
      osc.frequency.setValueAtTime(880, audioCtx.currentTime + 0.15); // A5
      gain.gain.setValueAtTime(0.3, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.4);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.4);
    }
  } catch (e) {}
}

// ---------------- INIT & AUTH CHECK ----------------
document.addEventListener('DOMContentLoaded', () => {
  checkAuth();
  checkServerStatus();
  setInterval(checkServerStatus, 5000);

  // Auto refresh every 10 seconds เมื่อล็อกอินแล้ว
  setInterval(() => {
    if (currentStaff && (currentTab === 'orders' || currentTab === 'orders-table')) {
      fetchOrders(true);
      fetchAllOrdersForTable();
      fetchStats();
    }
  }, 10000);
});

async function checkAuth() {
  const token = getAuthToken();
  if (!token) {
    showLoginScreen();
    return;
  }

  try {
    const res = await fetch(API_BASE + '/api/auth/me', {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const json = await res.json();

    if (json.success && json.user) {
      currentStaff = json.user;
      showAdminApp();
      loadInitialData();
    } else {
      setAuthToken(null);
      showLoginScreen();
    }
  } catch (err) {
    showLoginScreen();
  }
}

function showLoginScreen() {
  currentStaff = null;
  document.getElementById('loginScreen').classList.remove('hidden');
  document.getElementById('adminApp').classList.add('hidden');
}

function showAdminApp() {
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('adminApp').classList.remove('hidden');

  // แสดงข้อมูลพนักงานใน Header
  if (currentStaff) {
    document.getElementById('staffDisplayName').textContent = currentStaff.full_name;

    const roleMap = {
      'manager': { label: 'ผู้จัดการร้าน', avatar: '<i class="fa-solid fa-crown"></i>' },
      'cashier': { label: 'พนักงานแคชเชียร์', avatar: '<i class="fa-solid fa-cash-register"></i>' },
      'chef': { label: 'หัวหน้าพ่อครัว', avatar: '<i class="fa-solid fa-kitchen-set"></i>' }
    };

    const roleInfo = roleMap[currentStaff.role] || { label: currentStaff.role, avatar: '<i class="fa-solid fa-user"></i>' };
    document.getElementById('staffDisplayRole').textContent = roleInfo.label;
    document.getElementById('staffAvatar').innerHTML = roleInfo.avatar;
  }
}

// ---------------- LOGIN / LOGOUT ----------------
async function handleStaffLogin(e) {
  e.preventDefault();
  const username = document.getElementById('loginUsername').value.trim();
  const password = document.getElementById('loginPassword').value.trim();
  const errorAlert = document.getElementById('loginErrorAlert');
  const errorMsg = document.getElementById('loginErrorMsg');
  const submitBtn = document.getElementById('btnLoginSubmit');

  errorAlert.classList.add('hidden');
  submitBtn.disabled = true;
  submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังตรวจสอบสิทธิ์...';

  try {
    const res = await fetch(API_BASE + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const json = await res.json();

    if (json.success && json.token) {
      setAuthToken(json.token);
      currentStaff = json.user;
      showAdminApp();
      loadInitialData();
    } else {
      errorMsg.textContent = json.error || 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง';
      errorAlert.classList.remove('hidden');
    }
  } catch (err) {
    console.error('Login Error:', err);
    if (window.location.protocol === 'file:') {
      errorMsg.innerHTML = '⚠️ <b>ตรวจพบการเปิดไฟล์แบบ file://</b><br>เบราว์เซอร์ไม่อนุญาตให้เชื่อมต่อ API จากไฟล์ตรงๆ<br>👉 <b>วิธีแก้:</b> กรุณารันไฟล์ <b>start.bat</b> ในไดร์ฟ <code>D:\\khamoo</code> แล้วเปิดที่ <a href="http://localhost:3000/admin.html" target="_blank" class="underline font-bold text-rose-700">http://localhost:3000/admin.html</a>';
    } else {
      errorMsg.innerHTML = '⚠️ <b>ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ Node.js ได้</b><br>👉 <b>วิธีแก้:</b> กรุณาเปิดรันไฟล์ <b>start.bat</b> หรือรันคำสั่ง <code>node server.js</code> ในโฟลเดอร์ <code>D:\\khamoo</code> (และห้ามปิดหน้าต่างสีดำขณะใช้งาน)';
    }
    errorAlert.classList.remove('hidden');
  } finally {
    submitBtn.disabled = false;
    submitBtn.innerHTML = '<i class="fa-solid fa-right-to-bracket"></i> เข้าสู่ระบบพนักงาน';
  }
}

async function handleStaffLogout() {
  if (!confirm('คุณต้องการออกจากระบบพนักงานใช่หรือไม่? 🚪')) return;

  try {
    await authFetch(API_BASE + '/api/auth/logout', { method: 'POST' });
  } catch (e) {}

  setAuthToken(null);
  currentStaff = null;
  showLoginScreen();
}

function fillTestAccount(user, pwd) {
  document.getElementById('loginUsername').value = user;
  document.getElementById('loginPassword').value = pwd;
}

function togglePasswordVisibility() {
  const pwdInput = document.getElementById('loginPassword');
  const icon = document.getElementById('eyeIcon');
  if (pwdInput.type === 'password') {
    pwdInput.type = 'text';
    icon.classList.remove('fa-eye');
    icon.classList.add('fa-eye-slash');
  } else {
    pwdInput.type = 'password';
    icon.classList.remove('fa-eye-slash');
    icon.classList.add('fa-eye');
  }
}

// ---------------- LOAD DATA ----------------
function loadInitialData() {
  fetchCategories();
  fetchOrders();
  fetchAllOrdersForTable();
  fetchStats();
  fetchMenu();
  fetchReviews();
}

function refreshAllPosData() {
  fetchOrders();
  fetchAllOrdersForTable();
  fetchStats();
}

// Tab Switcher
function switchTab(tab) {
  currentTab = tab;
  ['orders', 'orders-table', 'menu', 'reviews'].forEach(t => {
    document.getElementById(`tab-${t}`).classList.add('hidden');
    document.getElementById(`tabBtn-${t}`).classList.remove('active');
  });

  document.getElementById(`tab-${tab}`).classList.remove('hidden');
  document.getElementById(`tabBtn-${tab}`).classList.add('active');

  if (tab === 'orders-table') fetchAllOrdersForTable();
  if (tab === 'menu') fetchMenu();
  if (tab === 'reviews') fetchReviews();
}

function toggleSoundAlert() {
  soundAlertEnabled = !soundAlertEnabled;
  document.getElementById('soundAlertText').textContent = `เสียงแจ้งเตือน: ${soundAlertEnabled ? 'เปิด' : 'ปิด'}`;
  if (soundAlertEnabled) playKitchenAlert();
}

// ---------------- ORDERS POS ----------------
async function fetchOrders(isBackground = false) {
  try {
    const status = document.getElementById('orderStatusFilter').value;
    let url = API_BASE + '/api/orders';
    if (status && status !== 'all') url += `?status=${status}`;

    const res = await authFetch(url);
    const json = await res.json();

    if (json.success) {
      if (isBackground && json.data.length > previousOrderCount) {
        playKitchenAlert('new-order');
      }
      previousOrderCount = json.data.length;

      orders = json.data;
      renderOrdersGrid(orders);
      document.getElementById('ordersListCount').textContent = orders.length;
    }
  } catch (err) {
    console.error('Error fetching orders:', err);
  }
}

function renderOrdersGrid(list) {
  const container = document.getElementById('ordersGrid');

  if (!list || list.length === 0) {
    container.innerHTML = `
      <div class="col-span-full py-16 text-center text-stone-400 bg-white rounded-xl border border-stone-200">
        <i class="fa-solid fa-clipboard-list text-3xl mb-2"></i>
        <p class="font-semibold text-stone-600 text-sm">ไม่มีรายการคำสั่งซื้อในสถานะนี้</p>
      </div>
    `;
    return;
  }

  const statusBadges = {
    'pending': '<span class="badge-clean badge-amber font-semibold">รอเริ่มปรุง</span>',
    'cooking': '<span class="badge-clean badge-brand font-semibold">กำลังปรุง</span>',
    'ready': '<span class="badge-clean badge-emerald font-semibold">พร้อมเสิร์ฟ</span>',
    'completed': '<span class="badge-clean bg-stone-100 text-stone-700 border border-stone-200">เสร็จสิ้น</span>',
    'cancelled': '<span class="badge-clean bg-stone-200 text-stone-600">ยกเลิก</span>'
  };

  const typeLabels = {
    'dine-in': 'ทานที่ร้าน',
    'takeaway': 'สั่งกลับบ้าน',
    'delivery': 'เดลิเวอรี่'
  };

  container.innerHTML = list.map(order => `
    <div class="bg-white rounded-xl border border-stone-200 shadow-sm p-4 flex flex-col justify-between space-y-3 ${order.status === 'cooking' ? 'ring-2 ring-red-600/30 border-red-300' : ''}">
      
      <!-- Order Header -->
      <div class="flex items-start justify-between border-b border-stone-100 pb-2.5">
        <div>
          <span class="text-[11px] text-stone-400">${new Date(order.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}</span>
          <h4 class="font-bold text-red-700 text-sm tracking-wide">${order.order_number}</h4>
          <div class="text-xs font-medium text-stone-700 mt-0.5">
            ${typeLabels[order.order_type] || order.order_type}
            ${order.table_number ? `<span class="text-red-700 font-semibold ml-1">(${order.table_number})</span>` : ''}
          </div>
        </div>
        <div class="text-right">
          ${statusBadges[order.status] || order.status}
          <div class="text-[11px] text-stone-500 mt-1">ชำระ: ${order.payment_method === 'promptpay' ? 'พร้อมเพย์' : 'เงินสด'}</div>
        </div>
      </div>

      <!-- Customer Info -->
      <div class="text-xs bg-stone-50 p-2.5 rounded-lg border border-stone-200 space-y-0.5">
        <div><span class="text-stone-500">ลูกค้า:</span> <b class="text-stone-900">${order.customer_name}</b> ${order.customer_phone ? `(${order.customer_phone})` : ''}</div>
        ${order.delivery_address ? `<div class="text-[11px] text-stone-600"><i class="fa-solid fa-location-dot text-red-700"></i> ${order.delivery_address}</div>` : ''}
      </div>

      <!-- Items List -->
      <div class="space-y-2 text-xs flex-1">
        ${order.items.map(it => `
          <div class="border-b border-dashed border-stone-200 pb-1.5">
            <div class="flex justify-between font-semibold text-stone-900">
              <span>${it.quantity}x ${it.item_name} ${it.option_size === 'special' ? '<span class="text-red-700 text-[10px]">(พิเศษ)</span>' : ''}</span>
              <span>฿${it.subtotal}</span>
            </div>
            ${it.soup_type ? `<div class="text-[11px] text-stone-600">น้ำซุป: <b>${it.soup_type}</b></div>` : ''}
            ${it.noodle_type ? `<div class="text-[11px] text-stone-600">เส้น: <b>${it.noodle_type}</b></div>` : ''}
            ${it.pork_preference ? `<div class="text-[11px] text-stone-500">หมู: ${it.pork_preference}</div>` : ''}
            ${it.extra_toppings ? `<div class="text-[11px] text-stone-500">เพิ่ม: ${it.extra_toppings}</div>` : ''}
            ${it.notes ? `<div class="text-[11px] text-amber-700">หมายเหตุ: ${it.notes}</div>` : ''}
          </div>
        `).join('')}
      </div>

      <!-- Total Price -->
      <div class="border-t border-stone-100 pt-2 flex items-center justify-between font-bold text-stone-900 text-sm">
        <span>ยอดรวม</span>
        <span class="text-red-700 text-base">฿${order.total_amount}</span>
      </div>

      <!-- Action Buttons -->
      <div class="grid grid-cols-2 gap-2 pt-1 text-xs">
        ${order.status === 'pending' ? `
          <button onclick="updateOrderStatus(${order.id}, 'cooking')" class="col-span-2 btn-primary py-2 font-semibold">
            เริ่มทำอาหาร
          </button>
        ` : ''}

        ${order.status === 'cooking' ? `
          <button onclick="updateOrderStatus(${order.id}, 'ready')" class="col-span-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl py-2 font-semibold transition">
            พร้อมเสิร์ฟ / จัดส่ง
          </button>
        ` : ''}

        ${order.status === 'ready' ? `
          <button onclick="updateOrderStatus(${order.id}, 'completed', 'paid')" class="col-span-2 bg-stone-800 hover:bg-stone-900 text-white rounded-xl py-2 font-semibold transition">
            เช็คบิล / ปิดออเดอร์
          </button>
        ` : ''}

        ${order.status !== 'completed' && order.status !== 'cancelled' ? `
          <button onclick="updateOrderStatus(${order.id}, 'cancelled')" class="btn-secondary py-1.5 text-stone-500 hover:text-red-700">
            ยกเลิก
          </button>
        ` : ''}

        <button onclick="printOrderReceipt(${order.id})" class="btn-secondary py-1.5 ${order.status === 'completed' || order.status === 'cancelled' ? 'col-span-2' : ''}">
          <i class="fa-solid fa-print"></i> พิมพ์ใบสั่ง
        </button>
      </div>

    </div>
  `).join('');
}

async function updateOrderStatus(orderId, newStatus, paymentStatus = null) {
  try {
    const payload = { status: newStatus };
    if (paymentStatus) payload.payment_status = paymentStatus;

    const res = await authFetch(API_BASE + `/api/orders/${orderId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const json = await res.json();
    if (json.success) {
      fetchOrders();
      fetchAllOrdersForTable();
      fetchStats();
    }
  } catch (err) {
    alert('เกิดข้อผิดพลาดในการอัปเดตสถานะ');
  }
}

// ---------------- STATS ----------------
async function fetchStats() {
  try {
    const res = await authFetch(API_BASE + '/api/stats');
    const json = await res.json();
    if (json.success) {
      const data = json.data;
      document.getElementById('statRevenue').textContent = `฿${data.totalRevenue.toLocaleString()}`;
      document.getElementById('statTotalOrders').textContent = data.totalOrders;
      document.getElementById('statPendingOrders').textContent = data.pendingOrders;
      document.getElementById('statCompletedOrders').textContent = data.completedOrders;
    }
  } catch (err) {}
}

// ---------------- MENU MANAGEMENT ----------------
async function fetchCategories() {
  try {
    const res = await fetch(API_BASE + '/api/categories');
    const json = await res.json();
    if (json.success) {
      categories = json.data;
      const select = document.getElementById('menuFormCategory');
      select.innerHTML = categories.map(c => `<option value="${c.id}">${c.icon} ${c.name}</option>`).join('');
    }
  } catch (err) {}
}

async function fetchMenu() {
  try {
    const res = await fetch(API_BASE + '/api/menu');
    const json = await res.json();
    if (json.success) {
      menuList = json.data;
      renderMenuTable(menuList);
    }
  } catch (err) {}
}

function renderMenuTable(items) {
  const tbody = document.getElementById('adminMenuTableBody');
  tbody.innerHTML = items.map(item => `
    <tr class="hover:bg-stone-50 transition">
      <td class="p-3.5 flex items-center gap-3">
        <img src="${resolveImageUrl(item.image_url)}" class="w-12 h-12 rounded-lg object-cover bg-stone-100 border border-stone-200 shrink-0" onerror="this.src='${resolveImageUrl('image/imgkhamoo.jpg')}'">
        <div>
          <div class="font-semibold text-stone-900 text-sm">${item.name}</div>
          ${item.badge ? `<span class="badge-clean badge-brand text-[10px] mt-0.5">${item.badge}</span>` : ''}
        </div>
      </td>
      <td class="p-3.5 text-stone-600">${item.category_name}</td>
      <td class="p-3.5 font-bold text-stone-900">
        ฿${item.price} ${item.price_special ? `<span class="text-red-700 font-normal">/ ฿${item.price_special}</span>` : ''}
      </td>
      <td class="p-3.5">
        <button onclick="toggleInStock(${item.id}, ${item.in_stock ? 0 : 1})" class="badge-clean ${item.in_stock ? 'badge-emerald' : 'bg-stone-200 text-stone-600'} cursor-pointer">
          ${item.in_stock ? '● มีขาย' : '○ ของหมด'}
        </button>
      </td>
      <td class="p-3.5 text-right space-x-2">
        <button onclick="editMenuItem(${item.id})" class="text-stone-400 hover:text-stone-800 text-sm p-1">
          <i class="fa-solid fa-pen-to-square"></i>
        </button>
        <button onclick="deleteMenuItem(${item.id})" class="text-stone-400 hover:text-red-700 text-sm p-1">
          <i class="fa-solid fa-trash-can"></i>
        </button>
      </td>
    </tr>
  `).join('');
}

async function toggleInStock(id, newStatus) {
  try {
    await authFetch(API_BASE + `/api/menu/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ in_stock: newStatus })
    });
    fetchMenu();
  } catch (err) {}
}

function setMenuImagePreview(url) {
  const preview = document.getElementById('menuFormImagePreview');
  const placeholder = document.getElementById('menuFormImagePlaceholder');
  const clearBtn = document.getElementById('btnClearMenuImage');
  const statusEl = document.getElementById('menuImageUploadStatus');

  if (url) {
    preview.src = resolveImageUrl(url);
    preview.classList.remove('hidden');
    placeholder.classList.add('hidden');
    clearBtn.classList.remove('hidden');
  } else {
    preview.src = '';
    preview.classList.add('hidden');
    placeholder.classList.remove('hidden');
    clearBtn.classList.add('hidden');
  }
  if (statusEl) {
    statusEl.textContent = 'รองรับไฟล์ JPG, PNG, WEBP, GIF (ไม่เกิน 5 MB)';
    statusEl.className = 'text-[11px] text-stone-500';
  }
}

function clearMenuImage() {
  document.getElementById('menuFormImage').value = '';
  document.getElementById('menuFormImageFile').value = '';
  setMenuImagePreview('');
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function resizeImageToDataUrl(file, maxWidth = 800, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      let { width, height } = img;
      if (width > maxWidth) {
        height = Math.round((height * maxWidth) / width);
        width = maxWidth;
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(objUrl);
      reject(err);
    };
    img.src = objUrl;
  });
}

async function handleMenuImageUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  if (!file.type.startsWith('image/')) {
    alert('กรุณาเลือกไฟล์รูปภาพเท่านั้น');
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    alert('ขนาดไฟล์รูปภาพต้องไม่เกิน 5 MB');
    return;
  }

  const statusEl = document.getElementById('menuImageUploadStatus');
  statusEl.textContent = 'กำลังอัปโหลดรูปภาพ...';
  statusEl.className = 'text-[11px] text-red-700 font-medium';
  isUploadingImage = true;

  // แสดงตัวอย่างทันทีจากไฟล์ที่เลือก
  const instantUrl = URL.createObjectURL(file);
  setMenuImagePreview(instantUrl);

  try {
    // ย่อขนาดรูปภาพก่อนอัปโหลดหากไฟล์ใหญ่เกิน 400KB เพื่อให้อัปโหลดบนเซิร์ฟเวอร์ได้รวดเร็วและไม่ติด Payload Limit
    let dataUrl;
    if (file.size > 400 * 1024 && file.type !== 'image/gif') {
      dataUrl = await resizeImageToDataUrl(file, 900, 0.82);
    } else {
      dataUrl = await readFileAsDataUrl(file);
    }

    const res = await authFetch(API_BASE + '/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: file.name, dataUrl })
    });

    if (res.ok) {
      const json = await res.json();
      if (json.success && json.url) {
        document.getElementById('menuFormImage').value = json.url;
        const preview = document.getElementById('menuFormImagePreview');
        preview.onerror = () => { preview.src = dataUrl; };
        setMenuImagePreview(json.url);
        URL.revokeObjectURL(instantUrl);
        statusEl.textContent = 'อัปโหลดรูปภาพเรียบร้อยแล้ว';
        statusEl.className = 'text-[11px] text-emerald-700 font-medium';
        return;
      }
    }

    // กรณี /api/upload ไม่พร้อมใช้งาน ให้ใช้รูปที่ย่อขนาดแล้วแทนเพื่อให้บันทึกได้ทันที
    const compressedUrl = await resizeImageToDataUrl(file, 700, 0.78);
    document.getElementById('menuFormImage').value = compressedUrl;
    setMenuImagePreview(compressedUrl);
    URL.revokeObjectURL(instantUrl);
    statusEl.textContent = 'เตรียมรูปภาพเรียบร้อยแล้ว (กดบันทึกเมนูเพื่อใช้งาน)';
    statusEl.className = 'text-[11px] text-emerald-700 font-medium';
  } catch (err) {
    console.error('Upload error:', err);
    try {
      const compressedUrl = await resizeImageToDataUrl(file, 700, 0.78);
      document.getElementById('menuFormImage').value = compressedUrl;
      setMenuImagePreview(compressedUrl);
      statusEl.textContent = 'เตรียมรูปภาพเรียบร้อยแล้ว (กดบันทึกเมนูเพื่อใช้งาน)';
      statusEl.className = 'text-[11px] text-emerald-700 font-medium';
    } catch (e2) {
      statusEl.textContent = 'เกิดข้อผิดพลาดในการอัปโหลดรูปภาพ';
      statusEl.className = 'text-[11px] text-red-700 font-medium';
    }
    URL.revokeObjectURL(instantUrl);
  } finally {
    isUploadingImage = false;
  }
}

function openAddMenuModal() {
  isUploadingImage = false;
  document.getElementById('editMenuId').value = '';
  document.getElementById('menuModalTitle').textContent = 'เพิ่มเมนูอาหารใหม่';
  document.getElementById('menuFormName').value = '';
  document.getElementById('menuFormPrice').value = '';
  document.getElementById('menuFormPriceSpecial').value = '';
  document.getElementById('menuFormDesc').value = '';
  document.getElementById('menuFormImage').value = '';
  document.getElementById('menuFormImageFile').value = '';
  setMenuImagePreview('');
  document.getElementById('menuFormBadge').value = '';
  document.getElementById('menuFormInStock').checked = true;
  document.getElementById('menuFormPopular').checked = false;
  document.getElementById('menuItemModal').classList.remove('hidden');
}

function editMenuItem(id) {
  const item = menuList.find(i => i.id === id);
  if (!item) return;

  isUploadingImage = false;
  document.getElementById('editMenuId').value = item.id;
  document.getElementById('menuModalTitle').textContent = 'แก้ไขเมนูอาหาร';
  document.getElementById('menuFormName').value = item.name;
  document.getElementById('menuFormCategory').value = item.category_id;
  document.getElementById('menuFormPrice').value = item.price;
  document.getElementById('menuFormPriceSpecial').value = item.price_special || '';
  document.getElementById('menuFormDesc').value = item.description || '';
  document.getElementById('menuFormImage').value = item.image_url || '';
  document.getElementById('menuFormImageFile').value = '';
  setMenuImagePreview(item.image_url || '');
  document.getElementById('menuFormBadge').value = item.badge || '';
  document.getElementById('menuFormInStock').checked = item.in_stock === 1;
  document.getElementById('menuFormPopular').checked = item.is_popular === 1;

  document.getElementById('menuItemModal').classList.remove('hidden');
}

function closeMenuModal() {
  document.getElementById('menuItemModal').classList.add('hidden');
}

async function saveMenuItem(e) {
  e.preventDefault();
  if (isUploadingImage) {
    alert('กำลังอัปโหลดรูปภาพ กรุณารอสักครู่');
    return;
  }

  const submitBtn = e.target.querySelector('button[type="submit"]');
  const originalBtnText = submitBtn ? submitBtn.innerHTML : '';
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังบันทึก...';
  }

  const id = document.getElementById('editMenuId').value;
  const payload = {
    name: document.getElementById('menuFormName').value.trim(),
    category_id: Number(document.getElementById('menuFormCategory').value),
    price: Number(document.getElementById('menuFormPrice').value),
    price_special: document.getElementById('menuFormPriceSpecial').value ? Number(document.getElementById('menuFormPriceSpecial').value) : null,
    description: document.getElementById('menuFormDesc').value.trim(),
    image_url: document.getElementById('menuFormImage').value.trim(),
    badge: document.getElementById('menuFormBadge').value.trim(),
    in_stock: document.getElementById('menuFormInStock').checked ? 1 : 0,
    is_popular: document.getElementById('menuFormPopular').checked ? 1 : 0
  };

  try {
    const url = API_BASE + (id ? `/api/menu/${id}` : '/api/menu');
    const method = id ? 'PUT' : 'POST';

    const res = await authFetch(url, {
      method: method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const json = await res.json();
    if (json.success) {
      closeMenuModal();
      fetchMenu();
    } else {
      alert(json.message ? `${json.error}: ${json.message}` : (json.error || 'ไม่สามารถบันทึกเมนูได้'));
    }
  } catch (err) {
    if (err.message !== 'Unauthorized') {
      alert('ไม่สามารถบันทึกเมนูได้ กรุณาลองใหม่อีกครั้ง');
    }
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = originalBtnText;
    }
  }
}

async function deleteMenuItem(id) {
  if (!confirm('คุณต้องการลบเมนูนี้ใช่หรือไม่?')) return;
  try {
    const res = await authFetch(API_BASE + `/api/menu/${id}`, { method: 'DELETE' });
    const json = await res.json();
    if (json.success) fetchMenu();
  } catch (err) {}
}

// ---------------- REVIEWS ----------------
async function fetchReviews() {
  try {
    const res = await fetch(API_BASE + '/api/reviews');
    const json = await res.json();
    if (json.success) {
      const container = document.getElementById('adminReviewsContainer');
      container.innerHTML = json.data.map(r => `
        <div class="bg-white p-4 rounded-xl border border-stone-200 shadow-sm space-y-2">
          <div class="flex items-center justify-between">
            <span class="font-semibold text-stone-900 text-sm">${r.customer_name}</span>
            <div class="text-amber-400 text-xs">
              ${Array(r.rating).fill('<i class="fa-solid fa-star"></i>').join('')}
            </div>
          </div>
          <p class="text-xs sm:text-sm text-stone-600">"${r.comment}"</p>
          <div class="text-[11px] text-stone-400">${new Date(r.created_at).toLocaleString('th-TH')}</div>
        </div>
      `).join('');
    }
  } catch (err) {}
}

// ---------------- ORDERS TABLE & SALES SUMMARY ----------------
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBaht(num) {
  const n = Number(num) || 0;
  return '฿' + n.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function formatLocalDateYmd(dateStr) {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function fetchAllOrdersForTable() {
  try {
    const res = await authFetch(API_BASE + '/api/orders');
    const json = await res.json();
    if (json.success) {
      allOrders = json.data || [];
      renderOrdersTable();
    }
  } catch (err) {
    console.error('Error fetching all orders for table:', err);
  }
}

function resetOrdersTableFilters() {
  const searchEl = document.getElementById('tableOrderSearch');
  const statusEl = document.getElementById('tableOrderStatusFilter');
  const paymentEl = document.getElementById('tableOrderPaymentFilter');
  const dateEl = document.getElementById('tableOrderDateFilter');
  if (searchEl) searchEl.value = '';
  if (statusEl) statusEl.value = 'all';
  if (paymentEl) paymentEl.value = 'all';
  if (dateEl) dateEl.value = '';
  renderOrdersTable();
}

function renderOrdersTable() {
  const tbody = document.getElementById('ordersTableBody');
  const tfoot = document.getElementById('ordersTableFoot');
  if (!tbody || !tfoot) return;

  const query = (document.getElementById('tableOrderSearch')?.value || '').trim().toLowerCase();
  const statusFilter = document.getElementById('tableOrderStatusFilter')?.value || 'all';
  const paymentFilter = document.getElementById('tableOrderPaymentFilter')?.value || 'all';
  const dateFilter = document.getElementById('tableOrderDateFilter')?.value || '';

  const filtered = allOrders.filter(ord => {
    if (statusFilter !== 'all' && ord.status !== statusFilter) return false;
    if (paymentFilter !== 'all' && ord.payment_method !== paymentFilter) return false;
    if (dateFilter && formatLocalDateYmd(ord.created_at) !== dateFilter) return false;

    if (query) {
      const hay = [
        ord.order_number,
        ord.customer_name,
        ord.customer_phone,
        ord.table_number,
        ...(ord.items || []).map(i => i.item_name)
      ].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  // คำนวณสรุปยอดขาย (ไม่รวมออเดอร์ที่ยกเลิก)
  const validOrders = filtered.filter(o => o.status !== 'cancelled');
  const cancelledOrders = filtered.filter(o => o.status === 'cancelled');

  const totalSales = validOrders.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);
  const promptpayOrders = validOrders.filter(o => o.payment_method === 'promptpay');
  const cashOrders = validOrders.filter(o => o.payment_method === 'cash');
  const promptpaySales = promptpayOrders.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);
  const cashSales = cashOrders.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);

  document.getElementById('summaryTotalSales').textContent = formatBaht(totalSales);
  document.getElementById('summaryOrderCount').textContent = `${filtered.length} รายการ`;
  document.getElementById('summaryCancelledCount').textContent = `ใช้งาน ${validOrders.length} • ยกเลิก ${cancelledOrders.length}`;
  document.getElementById('summaryPromptpaySales').textContent = formatBaht(promptpaySales);
  document.getElementById('summaryPromptpayCount').textContent = `${promptpayOrders.length} ออเดอร์`;
  document.getElementById('summaryCashSales').textContent = formatBaht(cashSales);
  document.getElementById('summaryCashCount').textContent = `${cashOrders.length} ออเดอร์`;

  const statusBadges = {
    pending: '<span class="badge-clean badge-amber font-semibold">รอเริ่มปรุง</span>',
    cooking: '<span class="badge-clean badge-brand font-semibold">กำลังปรุง</span>',
    ready: '<span class="badge-clean badge-emerald font-semibold">พร้อมเสิร์ฟ</span>',
    completed: '<span class="badge-clean bg-stone-100 text-stone-700 border border-stone-200">เสร็จสิ้น</span>',
    cancelled: '<span class="badge-clean bg-stone-200 text-stone-600 line-through">ยกเลิก</span>'
  };

  const typeLabels = {
    'dine-in': 'ทานที่ร้าน',
    takeaway: 'สั่งกลับบ้าน',
    delivery: 'เดลิเวอรี่'
  };

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" class="p-10 text-center text-stone-400">
          <i class="fa-solid fa-table-list text-2xl mb-2 block"></i>
          ไม่พบรายการคำสั่งซื้อตามเงื่อนไขที่เลือก
        </td>
      </tr>
    `;
    tfoot.innerHTML = `
      <tr>
        <td colspan="5" class="p-3.5 text-right text-xs sm:text-sm text-stone-700">ยอดขายรวมสุทธิ (0 ออเดอร์):</td>
        <td class="p-3.5 text-right text-base text-red-700 whitespace-nowrap">฿0</td>
        <td class="p-3.5"></td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map(order => {
    const dt = new Date(order.created_at);
    const dateLabel = Number.isNaN(dt.getTime())
      ? '-'
      : dt.toLocaleDateString('th-TH', { day: '2-digit', month: 'short', year: '2-digit' });
    const timeLabel = Number.isNaN(dt.getTime())
      ? ''
      : dt.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });

    const itemsSummary = (order.items || []).map(it => {
      const sizeTag = it.option_size === 'special' ? ' (พิเศษ)' : '';
      return `<div class="text-xs text-stone-700 leading-snug">• ${it.quantity}x ${escapeHtml(it.item_name)}${sizeTag} <span class="text-stone-400">(${formatBaht(it.subtotal)})</span></div>`;
    }).join('');

    const isCancelled = order.status === 'cancelled';
    const paymentBadge = order.payment_method === 'promptpay'
      ? '<span class="inline-flex items-center gap-1 text-blue-700 font-medium"><i class="fa-solid fa-qrcode"></i> PromptPay</span>'
      : '<span class="inline-flex items-center gap-1 text-emerald-700 font-medium"><i class="fa-solid fa-money-bill-wave"></i> เงินสด</span>';
    const payStatusTag = order.payment_status === 'paid'
      ? '<div class="text-[10px] text-emerald-600 font-semibold mt-0.5">ชำระแล้ว</div>'
      : '<div class="text-[10px] text-amber-600 font-medium mt-0.5">รอชำระเงิน</div>';

    return `
      <tr class="hover:bg-stone-50/80 transition ${isCancelled ? 'opacity-65 bg-stone-50/50' : ''}">
        <td class="p-3.5 align-top whitespace-nowrap">
          <div class="font-bold text-red-700">${escapeHtml(order.order_number)}</div>
          <div class="text-[11px] text-stone-500 mt-0.5">${dateLabel} ${timeLabel}</div>
        </td>
        <td class="p-3.5 align-top">
          <div class="font-semibold text-stone-900">${escapeHtml(order.customer_name)}</div>
          ${order.customer_phone ? `<div class="text-[11px] text-stone-500">${escapeHtml(order.customer_phone)}</div>` : ''}
          <div class="text-[11px] text-stone-600 mt-0.5">
            ${typeLabels[order.order_type] || escapeHtml(order.order_type)}
            ${order.table_number ? `<span class="text-red-700 font-semibold">(${escapeHtml(order.table_number)})</span>` : ''}
          </div>
        </td>
        <td class="p-3.5 align-top">
          <div class="space-y-0.5">${itemsSummary || '<span class="text-stone-400">-</span>'}</div>
          ${order.special_note ? `<div class="text-[11px] text-amber-700 mt-1"><i class="fa-regular fa-note-sticky"></i> ${escapeHtml(order.special_note)}</div>` : ''}
        </td>
        <td class="p-3.5 align-top whitespace-nowrap text-xs">
          ${paymentBadge}
          ${payStatusTag}
        </td>
        <td class="p-3.5 align-top whitespace-nowrap">
          ${statusBadges[order.status] || escapeHtml(order.status)}
        </td>
        <td class="p-3.5 align-top text-right whitespace-nowrap font-bold ${isCancelled ? 'text-stone-400 line-through' : 'text-stone-900'}">
          ${formatBaht(order.total_amount)}
        </td>
        <td class="p-3.5 align-top text-right whitespace-nowrap">
          <div class="inline-flex items-center justify-end gap-1.5">
            <button type="button" onclick="openEditOrderModal(${order.id})"
              class="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-medium transition"
              title="แก้ไขรายการสั่งซื้อ">
              <i class="fa-solid fa-pen-to-square"></i> แก้ไข
            </button>
            <button type="button" onclick="printOrderReceipt(${order.id})"
              class="px-2 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 border border-stone-200 text-xs transition"
              title="พิมพ์ใบสั่งอาหาร">
              <i class="fa-solid fa-print"></i>
            </button>
            <button type="button" onclick="deleteOrder(${order.id}, '${escapeHtml(order.order_number)}')"
              class="px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-medium transition"
              title="ลบรายการสั่งซื้อ">
              <i class="fa-solid fa-trash"></i> ลบ
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  tfoot.innerHTML = `
    <tr>
      <td colspan="5" class="p-3.5 text-right text-xs sm:text-sm text-stone-800">
        สรุปยอดขายรวมสุทธิ (${validOrders.length} ออเดอร์ที่ใช้งาน${cancelledOrders.length > 0 ? `, ไม่รวมยกเลิก ${cancelledOrders.length} รายการ` : ''}):
      </td>
      <td class="p-3.5 text-right text-base sm:text-lg text-red-700 whitespace-nowrap">
        ${formatBaht(totalSales)}
      </td>
      <td class="p-3.5"></td>
    </tr>
  `;
}

// ---------------- EDIT / DELETE CUSTOMER ORDER ----------------
function openEditOrderModal(orderId) {
  const order = allOrders.find(o => o.id === orderId) || orders.find(o => o.id === orderId);
  if (!order) return;

  document.getElementById('editOrderId').value = order.id;
  document.getElementById('editOrderNumberDisplay').textContent = order.order_number;
  document.getElementById('editOrderCustomerName').value = order.customer_name || '';
  document.getElementById('editOrderCustomerPhone').value = order.customer_phone || '';
  document.getElementById('editOrderType').value = order.order_type || 'dine-in';
  document.getElementById('editOrderTableNumber').value = order.table_number || '';
  document.getElementById('editOrderStatus').value = order.status || 'pending';
  document.getElementById('editOrderPaymentMethod').value = order.payment_method || 'promptpay';
  document.getElementById('editOrderPaymentStatus').value = order.payment_status || 'pending';
  document.getElementById('editOrderDeliveryAddress').value = order.delivery_address || '';
  document.getElementById('editOrderSpecialNote').value = order.special_note || '';

  const container = document.getElementById('editOrderItemsContainer');
  container.innerHTML = '';

  const items = Array.isArray(order.items) && order.items.length > 0 ? order.items : [];
  if (items.length === 0) {
    addEditOrderItemRow();
  } else {
    items.forEach(it => addEditOrderItemRow(it));
  }

  recalcEditOrderTotal();
  document.getElementById('editOrderModal').classList.remove('hidden');
}

function closeEditOrderModal() {
  document.getElementById('editOrderModal').classList.add('hidden');
}

function addEditOrderItemRow(item = null) {
  const container = document.getElementById('editOrderItemsContainer');
  const row = document.createElement('div');
  row.className = 'edit-order-item-row grid grid-cols-12 gap-2 items-center bg-stone-50 p-2.5 rounded-xl border border-stone-200';
  row.dataset.menuItemId = item?.menu_item_id || '';
  row.dataset.porkPreference = item?.pork_preference || '';
  row.dataset.soupType = item?.soup_type || '';
  row.dataset.noodleType = item?.noodle_type || '';
  row.dataset.extraToppings = item?.extra_toppings || '';
  row.dataset.notes = item?.notes || '';

  row.innerHTML = `
    <div class="col-span-12 sm:col-span-5">
      <input type="text" required placeholder="ชื่อเมนูอาหาร"
        value="${escapeHtml(item?.item_name || '')}"
        class="item-name-input w-full px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white text-xs focus:border-red-700 focus:outline-none">
    </div>
    <div class="col-span-4 sm:col-span-2">
      <select class="item-size-input w-full px-2 py-1.5 rounded-lg border border-stone-300 bg-white text-xs focus:border-red-700 focus:outline-none">
        <option value="normal" ${item?.option_size !== 'special' ? 'selected' : ''}>ธรรมดา</option>
        <option value="special" ${item?.option_size === 'special' ? 'selected' : ''}>พิเศษ</option>
      </select>
    </div>
    <div class="col-span-3 sm:col-span-2">
      <input type="number" min="1" step="1" required placeholder="จำนวน"
        value="${item ? Number(item.quantity) || 1 : 1}"
        oninput="recalcEditOrderTotal()"
        class="item-qty-input w-full px-2 py-1.5 rounded-lg border border-stone-300 bg-white text-xs text-center focus:border-red-700 focus:outline-none">
    </div>
    <div class="col-span-4 sm:col-span-2">
      <input type="number" min="0" step="1" required placeholder="ราคา/หน่วย"
        value="${item ? Number(item.unit_price) || 0 : 0}"
        oninput="recalcEditOrderTotal()"
        class="item-price-input w-full px-2 py-1.5 rounded-lg border border-stone-300 bg-white text-xs text-right focus:border-red-700 focus:outline-none">
    </div>
    <div class="col-span-1 flex justify-end">
      <button type="button" onclick="removeEditOrderItemRow(this)"
        class="w-7 h-7 rounded-lg bg-white hover:bg-red-50 text-stone-400 hover:text-red-700 border border-stone-200 flex items-center justify-center transition"
        title="ลบรายการนี้">
        <i class="fa-solid fa-xmark text-xs"></i>
      </button>
    </div>
  `;

  container.appendChild(row);
  recalcEditOrderTotal();
}

function removeEditOrderItemRow(btn) {
  const container = document.getElementById('editOrderItemsContainer');
  if (container.querySelectorAll('.edit-order-item-row').length <= 1) {
    alert('ออเดอร์ต้องมีรายการอาหารอย่างน้อย 1 รายการ');
    return;
  }
  btn.closest('.edit-order-item-row').remove();
  recalcEditOrderTotal();
}

function recalcEditOrderTotal() {
  const rows = document.querySelectorAll('#editOrderItemsContainer .edit-order-item-row');
  let total = 0;
  rows.forEach(row => {
    const qty = Math.max(0, Number(row.querySelector('.item-qty-input')?.value) || 0);
    const price = Math.max(0, Number(row.querySelector('.item-price-input')?.value) || 0);
    total += qty * price;
  });
  const preview = document.getElementById('editOrderTotalPreview');
  if (preview) preview.textContent = formatBaht(total);
}

async function saveEditedOrder(e) {
  e.preventDefault();
  const orderId = Number(document.getElementById('editOrderId').value);
  if (!orderId) return;

  const rows = document.querySelectorAll('#editOrderItemsContainer .edit-order-item-row');
  const items = [];
  for (const row of rows) {
    const item_name = (row.querySelector('.item-name-input')?.value || '').trim();
    const option_size = row.querySelector('.item-size-input')?.value || 'normal';
    const quantity = Math.max(1, parseInt(row.querySelector('.item-qty-input')?.value, 10) || 1);
    const unit_price = Math.max(0, Number(row.querySelector('.item-price-input')?.value) || 0);

    if (!item_name) {
      alert('กรุณากรอกชื่อรายการอาหารให้ครบถ้วน');
      return;
    }

    items.push({
      menu_item_id: row.dataset.menuItemId ? Number(row.dataset.menuItemId) : null,
      item_name,
      option_size,
      quantity,
      unit_price,
      pork_preference: row.dataset.porkPreference || null,
      soup_type: row.dataset.soupType || null,
      noodle_type: row.dataset.noodleType || null,
      extra_toppings: row.dataset.extraToppings || '',
      notes: row.dataset.notes || null
    });
  }

  const payload = {
    customer_name: document.getElementById('editOrderCustomerName').value.trim(),
    customer_phone: document.getElementById('editOrderCustomerPhone').value.trim(),
    order_type: document.getElementById('editOrderType').value,
    table_number: document.getElementById('editOrderTableNumber').value.trim(),
    status: document.getElementById('editOrderStatus').value,
    payment_method: document.getElementById('editOrderPaymentMethod').value,
    payment_status: document.getElementById('editOrderPaymentStatus').value,
    delivery_address: document.getElementById('editOrderDeliveryAddress').value.trim(),
    special_note: document.getElementById('editOrderSpecialNote').value.trim(),
    items
  };

  const btn = document.getElementById('btnSaveEditedOrder');
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังบันทึก...';

  try {
    const res = await authFetch(API_BASE + `/api/orders/${orderId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const json = await res.json();
    if (json.success) {
      closeEditOrderModal();
      refreshAllPosData();
    } else {
      alert(json.error || 'ไม่สามารถแก้ไขรายการสั่งซื้อได้');
    }
  } catch (err) {
    console.error('Error saving edited order:', err);
    alert('เกิดข้อผิดพลาดในการบันทึกการแก้ไข');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> บันทึกการแก้ไข';
  }
}

async function deleteOrder(orderId, orderNumber) {
  if (!confirm(`ยืนยันการลบรายการสั่งซื้อ "${orderNumber}" ใช่หรือไม่?\nการลบจะไม่สามารถกู้คืนได้`)) {
    return;
  }

  try {
    const res = await authFetch(API_BASE + `/api/orders/${orderId}`, {
      method: 'DELETE'
    });
    const json = await res.json();
    if (json.success) {
      refreshAllPosData();
    } else {
      alert(json.error || 'ไม่สามารถลบรายการสั่งซื้อได้');
    }
  } catch (err) {
    console.error('Error deleting order:', err);
    alert('เกิดข้อผิดพลาดในการลบรายการสั่งซื้อ');
  }
}

// ---------------- PRINT RECEIPT ----------------
function printOrderReceipt(orderId) {
  const order = orders.find(o => o.id === orderId) || allOrders.find(o => o.id === orderId);
  if (!order) return;

  const printWindow = window.open('', '_blank', 'width=380,height=600');
  printWindow.document.write(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>ใบสั่งอาหาร ${order.order_number}</title>
      <style>
        body { font-family: 'Noto Sans Thai', sans-serif; padding: 20px; font-size: 13px; color: #1c1917; }
        .text-center { text-align: center; }
        .font-bold { font-weight: bold; }
        .divider { border-bottom: 1px dashed #bbb; margin: 10px 0; }
        .item-row { display: flex; justify-content: space-between; margin-bottom: 5px; }
      </style>
    </head>
    <body>
      <div class="text-center font-bold" style="font-size: 16px;">ก๋วยเตี๋ยวขาหมู เชียงใหม่</div>
      <div class="text-center" style="font-size: 11px;">ใบสั่งอาหารห้องครัว</div>
      <div class="divider"></div>
      <div><b>เลขที่:</b> ${order.order_number}</div>
      <div><b>ประเภท:</b> ${order.order_type} ${order.table_number ? '(' + order.table_number + ')' : ''}</div>
      <div><b>ลูกค้า:</b> ${order.customer_name} ${order.customer_phone ? '(' + order.customer_phone + ')' : ''}</div>
      <div class="divider"></div>
      <div class="font-bold">รายการอาหาร:</div>
      ${order.items.map(it => `
        <div class="item-row">
          <span>${it.quantity}x ${it.item_name} ${it.option_size === 'special' ? '(พิเศษ)' : ''}</span>
          <span>฿${it.subtotal}</span>
        </div>
        ${it.soup_type ? '<div style="font-size:11px;color:#444;">น้ำซุป: ' + it.soup_type + '</div>' : ''}
        ${it.noodle_type ? '<div style="font-size:11px;color:#444;">เส้น: ' + it.noodle_type + '</div>' : ''}
        ${it.pork_preference ? '<div style="font-size:11px;color:#666;">หมู: ' + it.pork_preference + '</div>' : ''}
        ${it.extra_toppings ? '<div style="font-size:11px;color:#666;">เพิ่ม: ' + it.extra_toppings + '</div>' : ''}
        ${it.notes ? '<div style="font-size:11px;color:#c00;">โน้ต: ' + it.notes + '</div>' : ''}
      `).join('')}
      <div class="divider"></div>
      <div class="item-row font-bold" style="font-size: 14px;">
        <span>ยอดรวมทั้งสิ้น:</span>
        <span>฿${order.total_amount}</span>
      </div>
      <div class="divider"></div>
      <div class="text-center" style="font-size: 11px; color: #888;">ขอบคุณที่อุดหนุนค่ะ 💖</div>
      <script>
        window.onload = function() { window.print(); window.close(); }
      </script>
    </body>
    </html>
  `);
  printWindow.document.close();
}


// ตรวจสอบสถานะการเชื่อมต่อเซิร์ฟเวอร์แบบ Real-time
async function checkServerStatus() {
  const badge = document.getElementById('serverStatusBadge');
  if (!badge) return;

  try {
    const res = await fetch(API_BASE + '/api/categories', { signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      badge.className = 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200';
      badge.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-500"></span> เซิร์ฟเวอร์ออนไลน์ (Online :3000)';
    } else {
      throw new Error('Server returned ' + res.status);
    }
  } catch (err) {
    badge.className = 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium bg-rose-50 text-rose-700 border border-rose-200';
    badge.innerHTML = '<span class="w-2 h-2 rounded-full bg-rose-500 animate-pulse"></span> เซิร์ฟเวอร์ยังไม่เปิด (Offline - กรุณารัน start.bat)';
  }
}
