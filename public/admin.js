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
    if (!currentStaff) return;
    if (currentTab === 'orders' && canAccessTab('orders')) {
      fetchOrders(true);
      fetchStats();
    } else if (currentTab === 'orders-table' && canAccessTab('orders-table')) {
      fetchAllOrdersForTable();
      fetchStats();
    } else if (currentTab === 'dashboard' && canAccessTab('dashboard')) {
      fetchOwnerDashboard();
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

const ALL_ADMIN_TABS = ['dashboard', 'orders', 'orders-table', 'menu', 'reviews'];

function isAdminUser(staff = currentStaff) {
  return Boolean(staff && (staff.username === 'admin' || staff.role === 'admin' || staff.role === 'manager'));
}

function getAllowedTabsForStaff(staff = currentStaff) {
  if (!staff) return [];
  if (isAdminUser(staff)) return ['dashboard', 'orders', 'orders-table', 'menu', 'reviews'];
  if (staff.role === 'chef') return ['orders'];
  if (staff.role === 'cashier') return ['orders-table'];
  return ['orders'];
}

function canAccessTab(tab, staff = currentStaff) {
  return getAllowedTabsForStaff(staff).includes(tab);
}

function applyRolePermissions() {
  const allowedTabs = getAllowedTabsForStaff(currentStaff);
  const isChef = currentStaff && currentStaff.role === 'chef' && !isAdminUser(currentStaff);

  // แสดง/ซ่อนปุ่มแท็บตามสิทธิ์ของแต่ละตำแหน่ง
  ALL_ADMIN_TABS.forEach(tab => {
    const btn = document.getElementById(`tabBtn-${tab}`);
    const section = document.getElementById(`tab-${tab}`);
    const allowed = allowedTabs.includes(tab);
    if (btn) btn.classList.toggle('hidden', !allowed);
    if (section && !allowed) section.classList.add('hidden');
  });

  // หัวหน้าครัวไม่จำเป็นต้องเห็นการ์ดยอดขายรวมด้านบน
  const revCard = document.getElementById('statRevenueCard');
  const statsGrid = document.getElementById('overviewStatsGrid');
  if (revCard) revCard.classList.toggle('hidden', Boolean(isChef));
  if (statsGrid) {
    statsGrid.classList.toggle('lg:grid-cols-3', Boolean(isChef));
    statsGrid.classList.toggle('lg:grid-cols-4', !isChef);
  }

  // เลือกแท็บเริ่มต้นตามตำแหน่งอัตโนมัติ (รอ loadInitialData ดึงข้อมูลรอบเดียว)
  const defaultTab = allowedTabs[0] || 'orders';
  switchTab(defaultTab, true);
}

function showAdminApp() {
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('adminApp').classList.remove('hidden');

  // แสดงข้อมูลพนักงานใน Header
  if (currentStaff) {
    document.getElementById('staffDisplayName').textContent = currentStaff.full_name;

    const roleMap = {
      'manager': { label: 'ผู้จัดการร้าน / เจ้าของร้าน', avatar: '<i class="fa-solid fa-crown"></i>' },
      'admin': { label: 'ผู้ดูแลระบบ / เจ้าของร้าน', avatar: '<i class="fa-solid fa-crown"></i>' },
      'cashier': { label: 'พนักงานแคชเชียร์', avatar: '<i class="fa-solid fa-cash-register"></i>' },
      'chef': { label: 'หัวหน้าพ่อครัว', avatar: '<i class="fa-solid fa-kitchen-set"></i>' }
    };

    const roleInfo = roleMap[currentStaff.role] || { label: currentStaff.role, avatar: '<i class="fa-solid fa-user"></i>' };
    document.getElementById('staffDisplayRole').textContent = roleInfo.label;
    document.getElementById('staffAvatar').innerHTML = roleInfo.avatar;

    applyRolePermissions();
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
  fetchStats();

  if (canAccessTab('dashboard')) {
    fetchOwnerDashboard();
  }
  if (canAccessTab('orders')) {
    fetchOrders();
  }
  if (canAccessTab('orders-table')) {
    fetchAllOrdersForTable();
  }
  if (canAccessTab('menu')) {
    fetchCategories();
    fetchMenu();
  }
  if (canAccessTab('reviews')) {
    fetchReviews();
  }
}

function refreshAllPosData() {
  fetchStats();
  if (canAccessTab('dashboard')) fetchOwnerDashboard();
  if (canAccessTab('orders')) fetchOrders();
  if (canAccessTab('orders-table')) fetchAllOrdersForTable();
}

// Tab Switcher (ตรวจสอบสิทธิ์ตามบทบาทก่อนสลับหน้า)
function switchTab(tab, skipFetch = false) {
  const allowedTabs = getAllowedTabsForStaff(currentStaff);
  const targetTab = allowedTabs.includes(tab) ? tab : (allowedTabs[0] || 'orders');
  currentTab = targetTab;

  ALL_ADMIN_TABS.forEach(t => {
    const section = document.getElementById(`tab-${t}`);
    const btn = document.getElementById(`tabBtn-${t}`);
    if (section) section.classList.add('hidden');
    if (btn) btn.classList.remove('active');
  });

  const activeSection = document.getElementById(`tab-${targetTab}`);
  const activeBtn = document.getElementById(`tabBtn-${targetTab}`);
  if (activeSection) activeSection.classList.remove('hidden');
  if (activeBtn) activeBtn.classList.add('active');

  if (skipFetch) return;
  if (targetTab === 'dashboard') fetchOwnerDashboard();
  if (targetTab === 'orders') fetchOrders();
  if (targetTab === 'orders-table') fetchAllOrdersForTable();
  if (targetTab === 'menu') fetchMenu();
  if (targetTab === 'reviews') fetchReviews();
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
      refreshAllPosData();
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
      const optionParts = [
        it.soup_type ? `ซุป: ${escapeHtml(it.soup_type)}` : '',
        it.noodle_type ? `เส้น: ${escapeHtml(it.noodle_type)}` : '',
        it.extra_toppings ? `เพิ่มเติม: ${escapeHtml(it.extra_toppings)}` : ''
      ].filter(Boolean).join(' • ');
      return `
        <div class="text-xs text-stone-700 leading-snug">
          • ${it.quantity}x ${escapeHtml(it.item_name)}${sizeTag} <span class="text-stone-400">(${formatBaht(it.subtotal)})</span>
          ${optionParts ? `<div class="text-[11px] text-stone-500 pl-3">${optionParts}</div>` : ''}
        </div>
      `;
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

// ---------------- OWNER EXECUTIVE & STRATEGY DASHBOARD (ADMIN ONLY) ----------------
async function fetchOwnerDashboard() {
  if (!isAdminUser(currentStaff)) return;

  const range = document.getElementById('dashboardRangeFilter')?.value || 'all';
  try {
    const res = await authFetch(`${API_BASE}/api/dashboard?range=${encodeURIComponent(range)}`);
    const json = await res.json();
    if (json.success && json.data) {
      renderOwnerDashboard(json.data);
    }
  } catch (err) {
    console.error('Error fetching owner dashboard:', err);
  }
}

function renderOwnerDashboard(data) {
  const {
    kpis,
    dailySales = [],
    hourlyOrders = [],
    peakHour,
    topDishes = [],
    slowDishes = [],
    channelMix = [],
    paymentMix = [],
    soupPreferences = [],
    noodlePreferences = [],
    addonPerformance = [],
    customerInsights = {},
    strategicInsights = []
  } = data;

  // 1. KPI Cards
  const setText = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };

  setText('dashKpiRevenue', formatBaht(kpis.totalRevenue));
  setText('dashKpiToday', `วันนี้ ${formatBaht(kpis.todayRevenue)} (${kpis.todayOrders} บิล)`);
  setText('dashKpiAov', formatBaht(kpis.avgOrderValue));
  setText('dashKpiItemsSold', `ขายได้ ${Number(kpis.totalItemsSold || 0).toLocaleString()} รายการ`);
  setText('dashKpiValidOrders', `${Number(kpis.validOrders || 0).toLocaleString()} บิล`);
  setText('dashKpiCancelRate', `ยกเลิก ${kpis.cancelledOrders} บิล (${kpis.cancellationRate}%)`);
  setText('dashKpiAddonRate', `${kpis.addonAttachRate}%`);
  setText('dashKpiRepeatRate', `${customerInsights.repeatRate || 0}%`);
  setText('dashKpiUniqueCust', `ลูกค้า ${customerInsights.uniqueCustomers || 0} ราย (ซ้ำ ${customerInsights.repeatCustomers || 0})`);
  setText('dashKpiRating', kpis.reviewCount > 0 ? `${kpis.avgRating} / 5` : 'ยังไม่มีรีวิว');
  setText('dashKpiUnpaid', kpis.unpaidCount > 0 ? `รอชำระ ${formatBaht(kpis.unpaidAmount)} (${kpis.unpaidCount})` : 'ชำระครบทุกบิลแล้ว');

  // 2. Strategic Recommendations
  const insightsEl = document.getElementById('dashStrategicInsights');
  if (insightsEl) {
    if (strategicInsights.length === 0) {
      insightsEl.innerHTML = '<div class="col-span-full text-xs text-stone-400 py-4 text-center">ยังไม่มีข้อมูลเพียงพอสำหรับการวิเคราะห์กลยุทธ์</div>';
    } else {
      const styleMap = {
        success: 'bg-emerald-50/70 border-emerald-200 text-emerald-900',
        info: 'bg-blue-50/70 border-blue-200 text-blue-900',
        warning: 'bg-amber-50/80 border-amber-200 text-amber-950',
        danger: 'bg-red-50/80 border-red-200 text-red-900'
      };
      const iconStyleMap = {
        success: 'bg-emerald-100 text-emerald-700',
        info: 'bg-blue-100 text-blue-700',
        warning: 'bg-amber-100 text-amber-700',
        danger: 'bg-red-100 text-red-700'
      };

      insightsEl.innerHTML = strategicInsights.map(item => `
        <div class="p-3.5 rounded-xl border ${styleMap[item.type] || styleMap.info} flex items-start gap-3">
          <div class="w-9 h-9 rounded-lg ${iconStyleMap[item.type] || iconStyleMap.info} flex items-center justify-center shrink-0 mt-0.5">
            <i class="fa-solid ${escapeHtml(item.icon || 'fa-lightbulb')}"></i>
          </div>
          <div class="min-w-0">
            <div class="font-bold text-xs sm:text-sm leading-snug">${escapeHtml(item.title)}</div>
            <p class="text-xs opacity-85 mt-1 leading-relaxed">${escapeHtml(item.detail)}</p>
          </div>
        </div>
      `).join('');
    }
  }

  // 3. Daily Sales Trend Chart (Responsive HTML Bar Chart)
  const dailyEl = document.getElementById('dashDailySalesChart');
  if (dailyEl) {
    if (dailySales.length === 0) {
      dailyEl.innerHTML = '<div class="py-10 text-center text-xs text-stone-400">ยังไม่มีข้อมูลยอดขายในช่วงเวลานี้</div>';
    } else {
      const maxRev = Math.max(...dailySales.map(d => d.revenue), 1);
      dailyEl.innerHTML = `
        <div class="flex items-end gap-2 h-48 pt-6 pb-1 px-1 overflow-x-auto">
          ${dailySales.map(d => {
            const pct = Math.max(8, Math.round((d.revenue / maxRev) * 100));
            const dt = new Date(`${d.date}T00:00:00`);
            const shortDate = Number.isNaN(dt.getTime())
              ? d.date
              : dt.toLocaleDateString('th-TH', { day: '2-digit', month: 'short' });
            return `
              <div class="flex-1 min-w-[44px] flex flex-col items-center justify-end h-full group" title="${shortDate}: ${formatBaht(d.revenue)} (${d.order_count} ออเดอร์)">
                <div class="text-[10px] font-bold text-stone-700 mb-1 whitespace-nowrap">${formatBaht(d.revenue)}</div>
                <div class="w-full max-w-[36px] bg-red-600/85 group-hover:bg-red-700 rounded-t-lg transition-all relative" style="height: ${pct}%"></div>
                <div class="text-[10px] text-stone-500 mt-1.5 whitespace-nowrap">${shortDate}</div>
                <div class="text-[9px] text-stone-400">${d.order_count} บิล</div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }
  }

  // 4. Peak Hours Chart
  const peakBadge = document.getElementById('dashPeakHourBadge');
  if (peakBadge) {
    if (peakHour && peakHour.order_count > 0) {
      const sh = String(peakHour.hour).padStart(2, '0');
      const eh = String((peakHour.hour + 1) % 24).padStart(2, '0');
      peakBadge.textContent = `ช่วงทอง: ${sh}:00-${eh}:00 (${peakHour.order_count} บิล)`;
    } else {
      peakBadge.textContent = 'ช่วงทอง: ยังไม่มีข้อมูล';
    }
  }

  const hourlyEl = document.getElementById('dashHourlyChart');
  if (hourlyEl) {
    const activeHours = hourlyOrders.filter(h => h.order_count > 0 || (h.hour >= 8 && h.hour <= 20));
    const maxCount = Math.max(...activeHours.map(h => h.order_count), 0);

    if (maxCount === 0) {
      hourlyEl.innerHTML = '<div class="py-10 text-center text-xs text-stone-400">ยังไม่มีข้อมูลช่วงเวลาสั่งซื้อ</div>';
    } else {
      hourlyEl.innerHTML = `
        <div class="flex items-end gap-1.5 h-48 pt-6 pb-1 px-1 overflow-x-auto">
          ${activeHours.map(h => {
            const pct = h.order_count > 0 ? Math.max(10, Math.round((h.order_count / maxCount) * 100)) : 4;
            const isPeak = peakHour && h.hour === peakHour.hour && h.order_count > 0;
            const hrLabel = `${String(h.hour).padStart(2, '0')}น.`;
            return `
              <div class="flex-1 min-w-[26px] flex flex-col items-center justify-end h-full group" title="เวลา ${String(h.hour).padStart(2, '0')}:00 น. • ${h.order_count} ออเดอร์ (${formatBaht(h.revenue)})">
                <div class="text-[10px] font-bold ${isPeak ? 'text-red-700' : 'text-stone-500'} mb-1">${h.order_count > 0 ? h.order_count : ''}</div>
                <div class="w-full max-w-[24px] rounded-t-md transition-all ${isPeak ? 'bg-red-700' : (h.order_count > 0 ? 'bg-amber-400 group-hover:bg-amber-500' : 'bg-stone-100')}" style="height: ${pct}%"></div>
                <div class="text-[10px] ${isPeak ? 'font-bold text-red-700' : 'text-stone-400'} mt-1.5">${hrLabel}</div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }
  }

  // 5. Top Selling Dishes
  const topEl = document.getElementById('dashTopDishesList');
  if (topEl) {
    if (topDishes.length === 0) {
      topEl.innerHTML = '<div class="py-8 text-center text-xs text-stone-400">ยังไม่มีข้อมูลยอดขายเมนู</div>';
    } else {
      const maxSales = Math.max(...topDishes.map(d => d.total_sales), 1);
      topEl.innerHTML = topDishes.map((d, idx) => {
        const barPct = Math.max(6, Math.round((d.total_sales / maxSales) * 100));
        return `
          <div class="space-y-1">
            <div class="flex items-center justify-between gap-2 text-xs">
              <div class="flex items-center gap-2 min-w-0">
                <span class="w-5 h-5 rounded-md ${idx === 0 ? 'bg-red-700 text-white' : 'bg-stone-100 text-stone-600'} font-bold text-[11px] flex items-center justify-center shrink-0">${idx + 1}</span>
                <span class="font-semibold text-stone-800 truncate">${escapeHtml(d.item_name)}</span>
              </div>
              <div class="text-right whitespace-nowrap shrink-0">
                <span class="font-bold text-stone-900">${formatBaht(d.total_sales)}</span>
                <span class="text-[11px] text-stone-500 ml-1">(${d.sold_count} ชิ้น • ${d.revenue_share_pct}%)</span>
              </div>
            </div>
            <div class="w-full h-2 bg-stone-100 rounded-full overflow-hidden">
              <div class="h-full ${idx === 0 ? 'bg-red-700' : 'bg-red-400'} rounded-full" style="width: ${barPct}%"></div>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  // 6. Slow-Moving Dishes & Stock Watch
  const slowEl = document.getElementById('dashSlowDishesList');
  if (slowEl) {
    if (slowDishes.length === 0) {
      slowEl.innerHTML = '<div class="py-8 text-center text-xs text-stone-400">ไม่มีรายการเมนู</div>';
    } else {
      slowEl.innerHTML = slowDishes.map(m => `
        <div class="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-stone-50 border border-stone-200/80 text-xs">
          <div class="min-w-0">
            <div class="font-semibold text-stone-800 truncate">${escapeHtml(m.name)}</div>
            <div class="text-[11px] text-stone-500">${escapeHtml(m.category_name)} • ฿${m.price}</div>
          </div>
          <div class="text-right shrink-0">
            ${!m.in_stock
              ? '<span class="badge-clean bg-red-50 text-red-700 border border-red-200 text-[10px]">ปิดสต็อกหมด</span>'
              : (m.sold_count === 0
                  ? '<span class="badge-clean badge-amber text-[10px]">ยังไม่มียอดขาย</span>'
                  : `<span class="font-semibold text-stone-700">ขายได้ ${m.sold_count} ชิ้น</span>`)}
            <div class="text-[10px] text-stone-400 mt-0.5">${formatBaht(m.total_sales)}</div>
          </div>
        </div>
      `).join('');
    }
  }

  // 7. Channel Mix & Payment Mix
  const channelEl = document.getElementById('dashChannelMix');
  if (channelEl) {
    const colorMap = { 'dine-in': 'bg-red-700', 'takeaway': 'bg-amber-500', 'delivery': 'bg-blue-600' };
    channelEl.innerHTML = channelMix.map(c => `
      <div class="space-y-1 text-xs">
        <div class="flex items-center justify-between">
          <span class="font-semibold text-stone-800">${escapeHtml(c.label)}</span>
          <span class="text-stone-600"><b>${formatBaht(c.revenue)}</b> (${c.count} บิล • ${c.revenue_pct}%)</span>
        </div>
        <div class="w-full h-2 bg-stone-100 rounded-full overflow-hidden">
          <div class="h-full ${colorMap[c.key] || 'bg-stone-500'} rounded-full" style="width: ${Math.max(c.count > 0 ? 4 : 0, c.revenue_pct)}%"></div>
        </div>
        <div class="text-[10px] text-stone-400">ยอดเฉลี่ยต่อบิล: ${formatBaht(c.avg_order_value)}</div>
      </div>
    `).join('');
  }

  const payEl = document.getElementById('dashPaymentMix');
  if (payEl) {
    payEl.innerHTML = paymentMix.map(p => `
      <div class="flex items-center justify-between text-xs bg-stone-50 px-3 py-2 rounded-lg border border-stone-200/70">
        <span class="font-medium ${p.key === 'promptpay' ? 'text-blue-700' : 'text-emerald-700'}">
          <i class="fa-solid ${p.key === 'promptpay' ? 'fa-qrcode' : 'fa-money-bill-wave'} mr-1"></i>${escapeHtml(p.label)}
        </span>
        <span class="text-stone-700"><b>${formatBaht(p.revenue)}</b> <span class="text-stone-400">(${p.order_pct}%)</span></span>
      </div>
    `).join('');
  }

  // 8. Taste Preferences (Soup, Noodle, Add-ons)
  const prefEl = document.getElementById('dashPreferencesPanel');
  if (prefEl) {
    const renderTagList = (title, items, badgeClass) => {
      if (!items || items.length === 0) {
        return `<div><div class="text-xs font-bold text-stone-700 mb-1">${title}</div><div class="text-[11px] text-stone-400">ยังไม่มีข้อมูล</div></div>`;
      }
      return `
        <div>
          <div class="text-xs font-bold text-stone-700 mb-1.5">${title}</div>
          <div class="flex flex-wrap gap-1.5">
            ${items.slice(0, 5).map(it => `
              <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border ${badgeClass}">
                ${escapeHtml(it.name)} <b class="opacity-90">(${it.count})</b>
              </span>
            `).join('')}
          </div>
        </div>
      `;
    };

    prefEl.innerHTML =
      renderTagList('น้ำซุปยอดนิยม', soupPreferences, 'bg-red-50 text-red-800 border-red-200') +
      renderTagList('เส้นที่ลูกค้าเลือกบ่อย', noodlePreferences, 'bg-amber-50 text-amber-900 border-amber-200') +
      renderTagList('เมนูเพิ่มเติมขายดี (Add-ons)', addonPerformance, 'bg-emerald-50 text-emerald-800 border-emerald-200');
  }

  // 9. Top VIP Customers
  const custEl = document.getElementById('dashTopCustomersList');
  if (custEl) {
    const topCustomers = customerInsights.topCustomers || [];
    if (topCustomers.length === 0) {
      custEl.innerHTML = '<div class="py-8 text-center text-xs text-stone-400">ยังไม่มีข้อมูลลูกค้า</div>';
    } else {
      custEl.innerHTML = topCustomers.map((c, idx) => `
        <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-stone-50 border border-stone-200/80 text-xs">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-7 h-7 rounded-full ${idx === 0 ? 'bg-amber-100 text-amber-700' : 'bg-stone-200 text-stone-600'} font-bold flex items-center justify-center shrink-0">
              ${idx + 1}
            </div>
            <div class="min-w-0">
              <div class="font-semibold text-stone-900 truncate">${escapeHtml(c.name)}</div>
              <div class="text-[11px] text-stone-500">สั่งซื้อ ${c.order_count} ครั้ง${c.phone ? ` • ${escapeHtml(c.phone)}` : ''}</div>
            </div>
          </div>
          <div class="font-bold text-red-700 whitespace-nowrap shrink-0">${formatBaht(c.total_spent)}</div>
        </div>
      `).join('');
    }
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
