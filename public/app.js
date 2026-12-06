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

// app.js - ระบบหน้าร้านและการสั่งอาหาร (ก๋วยเตี๋ยวขาหมู เชียงใหม่)

// State
let allMenuItems = [];
let allCatalogItems = [];
let categories = [];
let activeCategory = 'all';
let cart = [];
let currentModalItem = null;
let currentModalQty = 1;
let currentRating = 5;
let isSubmittingOrder = false;
let pendingOrderRequestId = null;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createClientRequestId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// กฎตัวเลือกที่สอดคล้องกับแต่ละรายการอาหาร
function getItemOptionRules(item) {
  const isAddon = item.category_slug === 'addon';
  const isYentafo = item.category_slug === 'yentafo';
  const isKaolao = item.name.includes('เกาเหลา');

  return {
    hasSoupChoice: !isAddon && !isYentafo,
    fixedSoupLabel: isYentafo
      ? (item.name.includes('ต้มยำ') ? 'ซุปเย็นตาโฟต้มยำ' : 'ซุปเย็นตาโฟ')
      : null,
    hasNoodleChoice: !isAddon && !isKaolao,
    hasAddons: !isAddon
  };
}

// Sound Effects via Web Audio API (Zero dependency)
function playUiSound(type = 'pop') {
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    if (type === 'pop') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, audioCtx.currentTime + 0.1);
      gain.gain.setValueAtTime(0.12, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.1);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.1);
    } else if (type === 'success') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(523.25, audioCtx.currentTime);
      osc.frequency.setValueAtTime(659.25, audioCtx.currentTime + 0.1);
      osc.frequency.setValueAtTime(783.99, audioCtx.currentTime + 0.2);
      gain.gain.setValueAtTime(0.18, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.35);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.35);
    }
  } catch (e) {
    // AudioContext blocked or not supported
  }
}

// ---------------- INIT ----------------
document.addEventListener('DOMContentLoaded', () => {
  loadCategories();
  loadMenuItems();
  loadReviews();
  loadCartFromStorage();

  // อัปเดตสถานะสินค้าคงเหลืออัตโนมัติทุก 15 วินาที
  setInterval(() => {
    const q = document.getElementById('searchInput')?.value.trim() || '';
    loadMenuItems(activeCategory, q, true);
  }, 15000);
});

// ---------------- API CALLS ----------------

// 1. โหลดหมวดหมู่
async function loadCategories() {
  try {
    const res = await fetch(API_BASE + '/api/categories');
    const json = await res.json();
    if (json.success) {
      categories = json.data;
      renderCategoryTabs();
    }
  } catch (err) {
    console.error('Error loading categories:', err);
  }
}

function renderCategoryTabs() {
  const container = document.getElementById('categoryTabs');
  const allBtn = `
    <button class="category-btn ${activeCategory === 'all' ? 'active' : ''}" data-category="all" onclick="selectCategory('all', this)">
      ทั้งหมด
    </button>
  `;

  const tabsHtml = categories.map(cat => `
    <button class="category-btn ${activeCategory === cat.slug ? 'active' : ''}" data-category="${cat.slug}" onclick="selectCategory('${cat.slug}', this)">
      <span>${cat.icon || ''}</span> ${cat.name}
    </button>
  `).join('');

  container.innerHTML = allBtn + tabsHtml;
}

// 2. โหลดเมนูอาหาร
async function loadMenuItems(category = 'all', search = '', isBackground = false) {
  try {
    let url = '/api/menu';
    const params = [];
    if (category && category !== 'all') params.push(`category=${encodeURIComponent(category)}`);
    if (search) params.push(`search=${encodeURIComponent(search)}`);
    if (params.length) url += '?' + params.join('&');

    const [res, catalogRes] = await Promise.all([
      fetch(API_BASE + url),
      (category !== 'all' || search) ? fetch(API_BASE + '/api/menu') : Promise.resolve(null)
    ]);
    const json = await res.json();

    if (catalogRes) {
      const catalogJson = await catalogRes.json();
      if (catalogJson.success) allCatalogItems = catalogJson.data;
    } else if (json.success) {
      allCatalogItems = json.data;
    }

    if (json.success) {
      allMenuItems = json.data;
      renderMenuGrid(allMenuItems);
      const inStockCount = allMenuItems.filter(i => i.in_stock !== 0).length;
      const outStockCount = allMenuItems.length - inStockCount;
      document.getElementById('menuCountBadge').textContent = outStockCount > 0
        ? `พร้อมขาย ${inStockCount} • หมด ${outStockCount} รายการ`
        : `พร้อมขาย ${inStockCount} รายการ`;
    }
  } catch (err) {
    if (isBackground) return;
    console.error('Error loading menu:', err);
    document.getElementById('menuGrid').innerHTML = `
      <div class="col-span-full py-16 text-center text-red-700">
        <i class="fa-solid fa-triangle-exclamation text-2xl mb-2"></i>
        <p class="text-sm">ไม่สามารถโหลดเมนูอาหารได้ กรุณาลองใหม่อีกครั้ง</p>
      </div>
    `;
  }
}

// 3. แสดงผลเมนู
function renderMenuGrid(items) {
  const grid = document.getElementById('menuGrid');

  if (!items || items.length === 0) {
    grid.innerHTML = `
      <div class="col-span-full py-16 text-center text-stone-400">
        <i class="fa-solid fa-magnifying-glass text-3xl mb-3"></i>
        <p class="text-base font-semibold text-stone-700">ไม่พบเมนูอาหารที่ค้นหา</p>
        <p class="text-xs text-stone-500 mt-1">ลองเปลี่ยนคำค้นหาหรือเลือกหมวดหมู่อื่น</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = items.map(item => {
    const isOutOfStock = item.in_stock === 0;
    const rules = getItemOptionRules(item);
    const optionHints = [];
    if (rules.hasSoupChoice) optionHints.push('เลือกน้ำซุป');
    if (rules.hasNoodleChoice) optionHints.push('เลือกเส้น');
    if (rules.hasAddons) optionHints.push('เพิ่มเครื่องเคียง');

    return `
      <div class="menu-card group ${isOutOfStock ? 'bg-stone-100/80 border-stone-200' : ''}">
        <div class="menu-card-img-wrapper">
          <img src="${resolveImageUrl(item.image_url)}" alt="${item.name}" class="menu-card-img ${isOutOfStock ? 'grayscale opacity-60' : ''}" onerror="this.src='${resolveImageUrl('image/imgkhamoo.jpg')}'">
          
          ${item.badge && !isOutOfStock ? `<span class="badge-clean badge-brand absolute top-3 left-3 shadow-sm">${item.badge}</span>` : ''}
          ${isOutOfStock ? `
            <div class="absolute inset-0 bg-stone-900/45 flex items-center justify-center">
              <span class="px-3.5 py-1.5 rounded-lg bg-stone-900/90 text-white text-xs font-semibold tracking-wide shadow">
                สินค้าหมดชั่วคราว
              </span>
            </div>
          ` : ''}
        </div>

        <div class="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-3">
          <div>
            <div class="flex items-center justify-between gap-2 mb-1.5">
              <span class="text-[11px] font-medium text-stone-500 truncate">${item.category_name || ''}</span>
              ${isOutOfStock
                ? `<span class="badge-clean bg-stone-200 text-stone-700 text-[10px] shrink-0"><span class="w-1.5 h-1.5 rounded-full bg-stone-500"></span> สินค้าหมด</span>`
                : `<span class="badge-clean badge-emerald text-[10px] shrink-0"><span class="w-1.5 h-1.5 rounded-full bg-emerald-600"></span> พร้อมขาย</span>`
              }
            </div>
            <h4 class="font-bold text-base sm:text-lg leading-snug ${isOutOfStock ? 'text-stone-500' : 'text-stone-900 group-hover:text-red-700'} transition-colors">
              ${item.name}
            </h4>
            <p class="text-xs text-stone-500 line-clamp-2 mt-1 leading-relaxed">
              ${item.description || ''}
            </p>
            ${optionHints.length > 0 && !isOutOfStock ? `
              <div class="mt-2 flex flex-wrap gap-1">
                ${optionHints.map(h => `<span class="text-[10px] px-2 py-0.5 rounded bg-stone-100 text-stone-600">${h}</span>`).join('')}
              </div>
            ` : ''}
          </div>

          <div class="pt-3 border-t border-stone-100 flex items-center justify-between gap-2">
            <div>
              <span class="text-[11px] text-stone-400 block">ราคา</span>
              <div class="text-lg font-bold ${isOutOfStock ? 'text-stone-400' : 'text-red-700'}">฿${item.price}</div>
            </div>

            ${!isOutOfStock ? `
              <button onclick="openFoodModal(${item.id})" class="btn-primary py-2 px-4 text-xs sm:text-sm font-medium">
                <i class="fa-solid fa-plus text-xs"></i> สั่งเลย
              </button>
            ` : `
              <button type="button" disabled class="px-4 py-2 rounded-xl bg-stone-200 text-stone-500 text-xs sm:text-sm font-medium cursor-not-allowed">
                หมดชั่วคราว
              </button>
            `}
          </div>
        </div>
      </div>
    `;
  }).join('');
}

// ---------------- CATEGORY & SEARCH ----------------
function selectCategory(slug, btn) {
  activeCategory = slug;
  document.querySelectorAll('.category-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  playUiSound('pop');
  loadMenuItems(slug, document.getElementById('searchInput').value.trim());
}

function performSearch() {
  const q = document.getElementById('searchInput').value.trim();
  playUiSound('pop');
  loadMenuItems(activeCategory, q);
}

document.getElementById('searchInput')?.addEventListener('keyup', (e) => {
  if (e.key === 'Enter') performSearch();
});

// ---------------- FOOD CUSTOMIZATION MODAL ----------------
function openFoodModal(itemId) {
  const item = allMenuItems.find(i => i.id === itemId);
  if (!item) return;
  if (item.in_stock === 0) {
    alert('ขออภัย เมนูนี้หมดชั่วคราว');
    return;
  }

  currentModalItem = item;
  currentModalQty = 1;
  const rules = getItemOptionRules(item);

  document.getElementById('modalItemId').value = item.id;
  document.getElementById('modalItemName').textContent = item.name;
  document.getElementById('modalItemDesc').textContent = item.description || '';
  document.getElementById('modalItemImg').src = resolveImageUrl(item.image_url);
  document.getElementById('modalItemBasePrice').textContent = `฿${item.price}`;
  document.getElementById('modalQtyDisplay').textContent = 1;
  document.getElementById('modalSpecialNotes').value = '';

  // Badge
  const badgeEl = document.getElementById('modalItemBadge');
  badgeEl.innerHTML = item.badge
    ? `<span class="badge-clean badge-brand text-[11px]">${item.badge}</span>`
    : '';

  // 1. Soup Options
  const soupSection = document.getElementById('soupOptionSection');
  const fixedSoupInfo = document.getElementById('fixedSoupInfo');
  if (rules.hasSoupChoice) {
    soupSection.classList.remove('hidden');
    fixedSoupInfo.classList.add('hidden');
    const defaultSoup = document.querySelector('input[name="opt_soup"][value="น้ำใส"]');
    if (defaultSoup) defaultSoup.checked = true;
  } else if (rules.fixedSoupLabel) {
    soupSection.classList.add('hidden');
    fixedSoupInfo.classList.remove('hidden');
    document.getElementById('fixedSoupText').textContent = rules.fixedSoupLabel;
  } else {
    soupSection.classList.add('hidden');
    fixedSoupInfo.classList.add('hidden');
  }

  // 2. Noodle Options
  const noodleSection = document.getElementById('noodleOptionSection');
  if (rules.hasNoodleChoice) {
    noodleSection.classList.remove('hidden');
    const defaultNoodle = document.querySelector('input[name="opt_noodle"][value="เส้นเล็ก"]');
    if (defaultNoodle) defaultNoodle.checked = true;
  } else {
    noodleSection.classList.add('hidden');
  }

  // 3. Add-on Options (ดึงรายการเมนูเพิ่มเติมจริงจากฐานข้อมูล พร้อมแสดงชื่อและราคาชัดเจน)
  const extraSection = document.getElementById('extraToppingSection');
  const extraListEl = document.getElementById('extraToppingList');
  const addonItems = allCatalogItems.filter(m => m.category_slug === 'addon');

  if (extraListEl && addonItems.length > 0) {
    extraListEl.innerHTML = addonItems.map(addon => {
      const addonOut = Number(addon.in_stock) === 0;
      const safeName = escapeHtml(addon.name);
      const addonPrice = Number(addon.price || 0);
      return `
        <label class="flex items-center justify-between p-3 rounded-xl border border-stone-200 hover:bg-stone-50 transition ${addonOut ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}">
          <div class="flex items-center gap-2.5 min-w-0">
            <input type="checkbox" name="opt_extra" value="${safeName}" data-price="${addonPrice}"
              ${addonOut ? 'disabled' : ''}
              onchange="updateModalCalculatedPrice()" class="w-4 h-4 accent-red-700 rounded shrink-0">
            <span data-addon-name class="text-stone-800 text-xs sm:text-sm font-medium">${safeName}</span>
          </div>
          <span data-addon-price class="${addonOut ? 'text-xs font-medium text-stone-500' : 'text-xs sm:text-sm font-semibold text-red-700'} shrink-0 ml-2">
            ${addonOut ? 'สินค้าหมด' : `+฿${addonPrice}`}
          </span>
        </label>
      `;
    }).join('');
  } else {
    document.querySelectorAll('input[name="opt_extra"]').forEach(cb => {
      cb.checked = false;
      const addonItem = allCatalogItems.find(m => m.name === cb.value);
      const addonOut = addonItem && addonItem.in_stock === 0;
      cb.disabled = Boolean(addonOut);
      const labelEl = cb.closest('label');
      if (labelEl) {
        labelEl.classList.toggle('opacity-50', Boolean(addonOut));
        labelEl.classList.toggle('cursor-not-allowed', Boolean(addonOut));
        const priceSpan = labelEl.querySelector('[data-addon-price]');
        if (priceSpan) {
          priceSpan.textContent = addonOut ? 'สินค้าหมด' : `+฿${cb.dataset.price}`;
          priceSpan.className = addonOut
            ? 'text-xs font-medium text-stone-500 shrink-0 ml-2'
            : 'text-xs sm:text-sm font-semibold text-red-700 shrink-0 ml-2';
        }
      }
    });
  }

  if (rules.hasAddons) {
    extraSection.classList.remove('hidden');
  } else {
    extraSection.classList.add('hidden');
  }

  updateModalCalculatedPrice();

  document.getElementById('foodModal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  playUiSound('pop');
}

function closeFoodModal() {
  document.getElementById('foodModal').classList.add('hidden');
  document.body.style.overflow = '';
  currentModalItem = null;
}

function adjustModalQty(delta) {
  currentModalQty = Math.max(1, currentModalQty + delta);
  document.getElementById('modalQtyDisplay').textContent = currentModalQty;
  updateModalCalculatedPrice();
  playUiSound('pop');
}

function updateModalCalculatedPrice() {
  if (!currentModalItem) return;

  const basePrice = Number(currentModalItem.price || 0);
  let extraTotal = 0;
  document.querySelectorAll('input[name="opt_extra"]:checked').forEach(cb => {
    extraTotal += Number(cb.dataset.price || 0);
  });

  const unitPrice = basePrice + extraTotal;
  const grandTotal = unitPrice * currentModalQty;

  document.getElementById('modalTotalPriceDisplay').textContent = `• ฿${grandTotal}`;
}

// ---------------- CART SYSTEM ----------------
function confirmAddToCart(e) {
  e.preventDefault();
  if (!currentModalItem) return;

  const rules = getItemOptionRules(currentModalItem);
  const basePrice = Number(currentModalItem.price || 0);

  let soupType = null;
  if (rules.hasSoupChoice) {
    soupType = document.querySelector('input[name="opt_soup"]:checked')?.value || 'น้ำใส';
  } else if (rules.fixedSoupLabel) {
    soupType = rules.fixedSoupLabel;
  }

  let noodleType = null;
  if (rules.hasNoodleChoice) {
    noodleType = document.querySelector('input[name="opt_noodle"]:checked')?.value || 'เส้นเล็ก';
  }

  let extraToppings = [];
  let extraCost = 0;
  if (rules.hasAddons) {
    document.querySelectorAll('input[name="opt_extra"]:checked').forEach(cb => {
      extraToppings.push(cb.value);
      extraCost += Number(cb.dataset.price || 0);
    });
  }

  const notes = document.getElementById('modalSpecialNotes').value.trim();
  const unitPrice = basePrice + extraCost;

  const cartItem = {
    cart_id: Date.now() + Math.random().toString(36).substring(2, 6),
    menu_item_id: currentModalItem.id,
    item_name: currentModalItem.name,
    option_size: 'normal',
    pork_preference: null,
    soup_type: soupType,
    noodle_type: noodleType,
    extra_toppings: extraToppings,
    notes: notes,
    unit_price: unitPrice,
    quantity: currentModalQty,
    image_url: currentModalItem.image_url
  };

  cart.push(cartItem);
  pendingOrderRequestId = null;
  saveCartToStorage();
  updateCartUI();
  closeFoodModal();
  playUiSound('success');
}

function updateCartUI() {
  const totalCount = cart.reduce((sum, it) => sum + it.quantity, 0);
  const totalAmount = cart.reduce((sum, it) => sum + (it.unit_price * it.quantity), 0);

  const headerBadge = document.getElementById('headerCartCount');
  if (totalCount > 0) {
    headerBadge.textContent = totalCount;
    headerBadge.classList.remove('hidden');
  } else {
    headerBadge.classList.add('hidden');
  }

  const floatingBtn = document.getElementById('floatingCart');
  const floatingBadge = document.getElementById('floatingCartBadge');
  const floatingTotal = document.getElementById('floatingCartTotal');

  if (totalCount > 0) {
    floatingBtn.classList.remove('hidden');
    floatingBadge.textContent = totalCount;
    floatingTotal.textContent = `฿${totalAmount}`;
  } else {
    floatingBtn.classList.add('hidden');
  }

  renderCartDrawerItems(totalAmount);
}

function renderCartDrawerItems(totalAmount) {
  const container = document.getElementById('cartItemsContainer');
  const totalDisplay = document.getElementById('cartDrawerTotalPrice');
  if (totalDisplay) totalDisplay.textContent = `฿${totalAmount}`;

  if (!cart || cart.length === 0) {
    container.innerHTML = `
      <div class="py-12 text-center text-stone-400">
        <i class="fa-solid fa-basket-shopping text-3xl mb-3"></i>
        <p class="font-semibold text-stone-600 text-sm">ยังไม่มีรายการในตะกร้า</p>
        <p class="text-xs text-stone-400 mt-1">เลือกรายการอาหารที่ต้องการได้เลย</p>
      </div>
    `;
    return;
  }

  container.innerHTML = cart.map(item => `
    <div class="bg-white p-3.5 rounded-xl border border-stone-200 shadow-sm flex items-start justify-between gap-3">
      <div class="flex-1 min-w-0">
        <div class="font-bold text-stone-900 text-sm">${item.item_name}</div>

        <div class="text-xs text-stone-500 mt-1 space-y-0.5">
          ${item.soup_type ? `<div>น้ำซุป: <span class="text-stone-800 font-medium">${item.soup_type}</span></div>` : ''}
          ${item.noodle_type ? `<div>เส้น: <span class="text-stone-800 font-medium">${item.noodle_type}</span></div>` : ''}
          ${item.extra_toppings && item.extra_toppings.length ? `<div>เพิ่มเติม: <span class="text-stone-800 font-medium">${item.extra_toppings.join(', ')}</span></div>` : ''}
          ${item.notes ? `<div class="text-amber-700">หมายเหตุ: ${item.notes}</div>` : ''}
        </div>

        <div class="text-red-700 font-bold text-sm mt-2">฿${item.unit_price * item.quantity}</div>
      </div>

      <div class="flex flex-col items-end gap-2 shrink-0">
        <button onclick="removeCartItem('${item.cart_id}')" class="text-stone-400 hover:text-red-700 text-xs transition p-1" aria-label="ลบรายการ">
          <i class="fa-solid fa-trash-can"></i>
        </button>

        <div class="flex items-center border border-stone-200 rounded-lg bg-stone-50 px-1.5 py-0.5 text-xs">
          <button onclick="changeCartQty('${item.cart_id}', -1)" class="text-stone-700 hover:text-red-700 font-bold px-2 py-0.5">-</button>
          <span class="w-5 text-center font-bold text-stone-900">${item.quantity}</span>
          <button onclick="changeCartQty('${item.cart_id}', 1)" class="text-stone-700 hover:text-red-700 font-bold px-2 py-0.5">+</button>
        </div>
      </div>
    </div>
  `).join('');
}

function changeCartQty(cartId, delta) {
  const item = cart.find(i => i.cart_id === cartId);
  if (!item) return;

  item.quantity += delta;
  if (item.quantity <= 0) {
    cart = cart.filter(i => i.cart_id !== cartId);
  }
  pendingOrderRequestId = null;
  saveCartToStorage();
  updateCartUI();
  playUiSound('pop');
}

function removeCartItem(cartId) {
  cart = cart.filter(i => i.cart_id !== cartId);
  pendingOrderRequestId = null;
  saveCartToStorage();
  updateCartUI();
  playUiSound('pop');
}

function openCartDrawer() {
  document.getElementById('cartDrawer').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  updateCartUI();
}

function closeCartDrawer() {
  document.getElementById('cartDrawer').classList.add('hidden');
  document.body.style.overflow = '';
}

function toggleOrderTypeInputs() {
  const type = document.querySelector('input[name="order_type"]:checked').value;
  const tableGroup = document.getElementById('tableInputGroup');
  const addressGroup = document.getElementById('addressInputGroup');

  if (type === 'dine-in') {
    tableGroup.classList.remove('hidden');
    addressGroup.classList.add('hidden');
  } else if (type === 'delivery') {
    tableGroup.classList.add('hidden');
    addressGroup.classList.remove('hidden');
  } else {
    tableGroup.classList.add('hidden');
    addressGroup.classList.add('hidden');
  }
}

// ---------------- SUBMIT ORDER ----------------
async function submitOrder() {
  if (isSubmittingOrder) return;

  if (cart.length === 0) {
    alert('กรุณาเลือกรายการอาหารก่อนทำการสั่งซื้อ');
    return;
  }

  const orderType = document.querySelector('input[name="order_type"]:checked').value;
  const customerName = document.getElementById('orderCustomerName').value.trim();
  const customerPhone = document.getElementById('orderCustomerPhone').value.trim();
  const paymentMethod = document.querySelector('input[name="payment_method"]:checked').value;

  if (!customerName) {
    alert('กรุณากรอกชื่อลูกค้า');
    document.getElementById('orderCustomerName').focus();
    return;
  }

  let tableNumber = null;
  let deliveryAddress = null;

  if (orderType === 'dine-in') {
    tableNumber = document.getElementById('orderTableNo').value.trim();
    if (!tableNumber) {
      alert('กรุณาระบุหมายเลขโต๊ะ');
      document.getElementById('orderTableNo').focus();
      return;
    }
  } else if (orderType === 'delivery') {
    deliveryAddress = document.getElementById('orderAddress').value.trim();
    if (!deliveryAddress) {
      alert('กรุณาระบุที่อยู่สำหรับจัดส่ง');
      document.getElementById('orderAddress').focus();
      return;
    }
  }

  if (!pendingOrderRequestId) {
    pendingOrderRequestId = createClientRequestId();
  }

  const payload = {
    order_type: orderType,
    table_number: tableNumber,
    customer_name: customerName,
    customer_phone: customerPhone,
    delivery_address: deliveryAddress,
    payment_method: paymentMethod,
    items: cart,
    client_request_id: pendingOrderRequestId
  };

  const btn = document.getElementById('btnSubmitOrder');
  isSubmittingOrder = true;
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังส่งออเดอร์...';

  try {
    const res = await fetch(API_BASE + '/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();

    if (result.success) {
      cart = [];
      pendingOrderRequestId = null;
      saveCartToStorage();
      updateCartUI();
      closeCartDrawer();

      document.getElementById('successOrderNumber').textContent = result.order_number;
      document.getElementById('successCustomerName').textContent = customerName;
      document.getElementById('successTotalAmount').textContent = `฿${result.total_amount}`;

      const qrSection = document.getElementById('promptpaySection');
      if (paymentMethod === 'promptpay') {
        qrSection.classList.remove('hidden');
      } else {
        qrSection.classList.add('hidden');
      }

      document.getElementById('orderSuccessModal').classList.remove('hidden');
      playUiSound('success');
    } else {
      pendingOrderRequestId = null;
      alert(result.error || 'เกิดข้อผิดพลาดในการสั่งอาหาร');
    }
  } catch (err) {
    console.error('Error submitting order:', err);
    alert('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง');
  } finally {
    isSubmittingOrder = false;
    btn.disabled = false;
    btn.innerHTML = '<span>ยืนยันการสั่งอาหาร</span>';
  }
}

function closeSuccessModal() {
  document.getElementById('orderSuccessModal').classList.add('hidden');
}

function trackThisOrder() {
  const orderNum = document.getElementById('successOrderNumber').textContent;
  closeSuccessModal();
  openTrackerModal();
  document.getElementById('trackerInput').value = orderNum;
  searchOrderStatus();
}

// ---------------- ORDER TRACKER ----------------
function openTrackerModal() {
  document.getElementById('trackerModal').classList.remove('hidden');
}

function closeTrackerModal() {
  document.getElementById('trackerModal').classList.add('hidden');
}

async function searchOrderStatus() {
  const query = document.getElementById('trackerInput').value.trim();
  if (!query) return;

  const resultContainer = document.getElementById('trackerResult');
  resultContainer.classList.remove('hidden');
  resultContainer.innerHTML = '<div class="py-8 text-center text-red-700"><i class="fa-solid fa-spinner fa-spin text-xl"></i> กำลังตรวจสอบ...</div>';

  try {
    const res = await fetch(API_BASE + `/api/orders/${encodeURIComponent(query)}`);
    const json = await res.json();

    if (!json.success || !json.data) {
      resultContainer.innerHTML = `
        <div class="p-4 rounded-xl bg-red-50 text-red-800 text-center text-xs border border-red-200">
          <i class="fa-solid fa-circle-question text-lg mb-1"></i>
          <p>ไม่พบคำสั่งซื้อหมายเลข <b>${query}</b></p>
        </div>
      `;
      return;
    }

    const order = json.data;
    const statusMap = {
      'pending': { text: 'รอเริ่มปรุง', step: 1, desc: 'ครัวได้รับออเดอร์แล้ว รอคิวจัดเตรียม' },
      'cooking': { text: 'กำลังปรุง', step: 2, desc: 'กำลังปรุงอาหารตามรายการที่คุณเลือก' },
      'ready': { text: 'พร้อมเสิร์ฟ / จัดส่ง', step: 3, desc: 'อาหารเสร็จเรียบร้อย พร้อมเสิร์ฟหรือจัดส่ง' },
      'completed': { text: 'เสร็จสิ้น', step: 4, desc: 'ดำเนินการเสร็จสิ้น ขอบคุณที่ใช้บริการ' },
      'cancelled': { text: 'ยกเลิกออเดอร์', step: 0, desc: 'คำสั่งซื้อนี้ถูกยกเลิกแล้ว' }
    };

    const currentStatus = statusMap[order.status] || { text: order.status, step: 1, desc: '' };

    resultContainer.innerHTML = `
      <div class="bg-stone-50 p-4 rounded-xl border border-stone-200 space-y-4">
        <div class="flex items-center justify-between border-b border-stone-200 pb-3">
          <div>
            <div class="text-xs text-stone-500">เลขที่คำสั่งซื้อ</div>
            <div class="font-bold text-red-700 text-sm">${order.order_number}</div>
          </div>
          <span class="badge-clean badge-brand font-semibold">${currentStatus.text}</span>
        </div>

        <div class="relative py-1">
          <div class="flex items-center justify-between text-xs font-medium text-stone-600">
            <span class="${currentStatus.step >= 1 ? 'text-red-700 font-bold' : 'opacity-40'}">1. ได้รับ</span>
            <span class="${currentStatus.step >= 2 ? 'text-red-700 font-bold' : 'opacity-40'}">2. กำลังปรุง</span>
            <span class="${currentStatus.step >= 3 ? 'text-red-700 font-bold' : 'opacity-40'}">3. พร้อมเสิร์ฟ</span>
            <span class="${currentStatus.step >= 4 ? 'text-red-700 font-bold' : 'opacity-40'}">4. เสร็จสิ้น</span>
          </div>
          <div class="w-full bg-stone-200 h-2 rounded-full mt-2 overflow-hidden">
            <div class="bg-red-700 h-full rounded-full transition-all duration-500" style="width: ${Math.min(100, currentStatus.step * 25)}%"></div>
          </div>
          <p class="text-xs text-stone-600 text-center mt-2">${currentStatus.desc}</p>
        </div>

        <div class="border-t border-stone-200 pt-3 text-xs space-y-2">
          <div class="font-bold text-stone-800">รายการอาหาร (${order.items.length} รายการ)</div>
          ${order.items.map(it => {
            const details = [
              it.soup_type ? `ซุป: ${it.soup_type}` : '',
              it.noodle_type ? `เส้น: ${it.noodle_type}` : '',
              it.extra_toppings ? `เพิ่ม: ${it.extra_toppings}` : ''
            ].filter(Boolean).join(' • ');
            return `
              <div class="flex justify-between gap-2 text-stone-700">
                <div>
                  <span class="font-medium">${it.item_name} x${it.quantity}</span>
                  ${details ? `<div class="text-[11px] text-stone-500">${details}</div>` : ''}
                </div>
                <span class="font-semibold shrink-0">฿${it.subtotal}</span>
              </div>
            `;
          }).join('')}
          <div class="border-t border-dashed border-stone-300 pt-2 flex justify-between font-bold text-stone-900 text-sm">
            <span>ยอดชำระ</span>
            <span class="text-red-700">฿${order.total_amount}</span>
          </div>
        </div>
      </div>
    `;
  } catch (err) {
    resultContainer.innerHTML = '<p class="text-xs text-red-700 text-center">เกิดข้อผิดพลาดในการค้นหา</p>';
  }
}

// ---------------- REVIEWS ----------------
async function loadReviews() {
  try {
    const res = await fetch(API_BASE + '/api/reviews');
    const json = await res.json();
    if (json.success && json.data.length > 0) {
      const container = document.getElementById('reviewsList');
      container.innerHTML = json.data.slice(0, 3).map(rev => `
        <div class="bg-stone-50 p-5 rounded-xl border border-stone-200 flex flex-col justify-between space-y-3">
          <div>
            <div class="flex text-amber-400 text-xs gap-1 mb-2">
              ${Array(rev.rating).fill('<i class="fa-solid fa-star"></i>').join('')}
            </div>
            <p class="text-xs sm:text-sm text-stone-700 leading-relaxed">
              "${rev.comment}"
            </p>
          </div>
          <div class="text-xs font-semibold text-stone-900">
            — ${rev.customer_name}
          </div>
        </div>
      `).join('');
    }
  } catch (err) {
    console.error('Error loading reviews:', err);
  }
}

function openReviewModal() {
  document.getElementById('reviewModal').classList.remove('hidden');
}

function closeReviewModal() {
  document.getElementById('reviewModal').classList.add('hidden');
}

function setStarRating(num) {
  currentRating = num;
  document.getElementById('reviewRating').value = num;
  const stars = document.querySelectorAll('#starRatingGroup i');
  stars.forEach((s, idx) => {
    if (idx < num) {
      s.classList.add('text-amber-400');
      s.classList.remove('text-stone-300');
    } else {
      s.classList.remove('text-amber-400');
      s.classList.add('text-stone-300');
    }
  });
}

async function submitReview(e) {
  e.preventDefault();
  const name = document.getElementById('reviewName').value.trim();
  const comment = document.getElementById('reviewComment').value.trim();
  const rating = Number(document.getElementById('reviewRating').value || 5);

  try {
    const res = await fetch(API_BASE + '/api/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customer_name: name, comment, rating })
    });
    const json = await res.json();
    if (json.success) {
      alert('ขอบคุณสำหรับความคิดเห็น');
      closeReviewModal();
      loadReviews();
      playUiSound('success');
    }
  } catch (err) {
    alert('ไม่สามารถส่งรีวิวได้ในขณะนี้');
  }
}

// ---------------- LOCAL STORAGE CACHE ----------------
function saveCartToStorage() {
  try {
    localStorage.setItem('khamoo_cart', JSON.stringify(cart));
  } catch (e) {}
}

function loadCartFromStorage() {
  try {
    const raw = localStorage.getItem('khamoo_cart');
    if (raw) {
      cart = JSON.parse(raw);
      updateCartUI();
    }
  } catch (e) {}
}
