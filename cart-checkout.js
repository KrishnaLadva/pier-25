import { isDailySpecialActive } from './daily-specials.js';
import {
  ORDER_JOURNEY_STEPS,
  dispatchBrowserNotification,
  formatCustomerPaymentAlertCopy,
  getBrowserNotificationPermission,
  normalizeOrderJourneyStatus,
  requestBrowserNotificationPermission,
} from './order-notifications.js';

export const CART_STORAGE_KEY = 'krazzy_cart_items';
const ORDER_TOKENS_STORAGE_KEY = 'pier25_order_access_tokens';
const PENDING_RAZORPAY_STORAGE_KEY = 'pier25_pending_razorpay_order';

export const PAYMENT_STATUS_LABELS = {
  pending: 'Pending',
  paid: 'Paid',
  failed: 'Failed',
  refund_pending: 'Refund Pending',
  refunded: 'Refunded',
  verified: 'Paid',
};

export const KITCHEN_STATUS_LABELS = {
  awaiting_acceptance: 'Awaiting Acceptance',
  accepted: 'Accepted',
  preparing: 'Preparing',
  ready: 'Ready',
  completed: 'Completed',
  cancelled: 'Cancelled',
  confirmed: 'Awaiting Acceptance',
  out_for_delivery: 'Ready',
};

export function formatPaymentStatusLabel(status) {
  const key = String(status || 'pending').trim().toLowerCase();
  return PAYMENT_STATUS_LABELS[key] || key.replace(/_/g, ' ');
}

export function formatKitchenStatusLabel(status) {
  const key = String(status || 'awaiting_acceptance').trim().toLowerCase();
  return KITCHEN_STATUS_LABELS[key] || key.replace(/_/g, ' ');
}

export function getComboItemPrice(item) {
  const combo = Number(item?.comboPrice);
  if (!Number.isFinite(combo) || combo <= 0) return null;
  return Math.round(combo * 100) / 100;
}

export function getEffectiveItemPrice(item, pricingMode = 'individual', nowMs = Date.now()) {
  if (pricingMode === 'combo') {
    const combo = getComboItemPrice(item);
    if (combo !== null) return combo;
  }
  const base = Number(item?.price);
  if (!Number.isFinite(base) || base <= 0) return null;
  if (isDailySpecialActive(item, nowMs)) {
    return Math.round(Number(item.dailySpecialPrice) * 100) / 100;
  }
  const disc = Number(item?.discountPrice);
  if (Number.isFinite(disc) && disc > 0 && disc < base) {
    return Math.round(disc * 100) / 100;
  }
  return Math.round(base * 100) / 100;
}

export function buildCartKey(itemId, customisations = null, pricingMode = 'individual') {
  const modeSuffix = pricingMode === 'combo' ? '::mode=combo' : '';
  if (!customisations || typeof customisations !== 'object') return `${itemId}${modeSuffix}`;
  const entries = Object.entries(customisations)
    .filter(([, val]) => String(val || '').trim())
    .sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return `${itemId}${modeSuffix}`;
  return `${itemId}${modeSuffix}::${entries.map(([k, v]) => `${k}=${v}`).join('|')}`;
}

export function formatINR(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '₹0';
  return Number.isInteger(num)
    ? `₹${num.toLocaleString('en-IN')}`
    : `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function addItemToCart(cartItems, item, qty = 1, customisations = null, pricingMode = 'individual') {
  const useCombo = pricingMode === 'combo' && getComboItemPrice(item) !== null;
  const effectiveMode = useCombo ? 'combo' : 'individual';
  const unitPrice = getEffectiveItemPrice(item, effectiveMode);
  if (unitPrice === null) return cartItems;
  const safeQty = Math.max(1, Math.min(20, Math.floor(Number(qty) || 1)));
  const cartKey = buildCartKey(item.id, customisations, effectiveMode);
  const existing = cartItems.find((entry) => (entry.cartKey || entry.id) === cartKey);
  if (existing) {
    return cartItems.map((entry) =>
      (entry.cartKey || entry.id) === cartKey
        ? { ...entry, quantity: Math.min(50, entry.quantity + safeQty) }
        : entry
    );
  }
  return [
    ...cartItems,
    {
      id: item.id,
      cartKey,
      name: item.name,
      pricingMode: effectiveMode,
      ...(useCombo && item.comboLabel ? { comboLabel: item.comboLabel } : {}),
      price: unitPrice,
      originalPrice: Number(item.price || unitPrice),
      imageUrl: item.imageUrl,
      ...(customisations && Object.keys(customisations).length > 0 ? { customisations } : {}),
      quantity: safeQty,
    },
  ];
}

export function updateCartItemQty(cartItems, keyOrId, nextQty) {
  const qty = Math.floor(Number(nextQty));
  if (!Number.isFinite(qty) || qty <= 0) {
    return cartItems.filter((entry) => (entry.cartKey || entry.id) !== keyOrId);
  }
  return cartItems.map((entry) =>
    (entry.cartKey || entry.id) === keyOrId
      ? { ...entry, quantity: Math.min(50, qty) }
      : entry
  );
}

export function removeCartItem(cartItems, keyOrId) {
  return cartItems.filter((entry) => (entry.cartKey || entry.id) !== keyOrId);
}

export function getCartTotalCount(cartItems) {
  return cartItems.reduce((sum, entry) => sum + Number(entry.quantity || 0), 0);
}

export function computeLocalCartPreview(cartItems, { orderType = 'delivery', settings = {} } = {}) {
  const subtotal =
    Math.round(cartItems.reduce((sum, entry) => sum + Number(entry.price) * Number(entry.quantity), 0) * 100) / 100;
  const taxRate = Number(settings.taxRate ?? 0.05);
  const tax = Math.round(subtotal * taxRate * 100) / 100;
  const threshold = Number(settings.freeDeliveryThreshold ?? 499);
  const fee = Number(settings.deliveryFee ?? 40);
  const deliveryFee = orderType === 'delivery' && subtotal > 0 && subtotal < threshold ? fee : 0;
  const total = Math.round((subtotal + tax + deliveryFee) * 100) / 100;
  return { subtotal, tax, deliveryFee, total };
}

export function parseStoredCart(rawJson) {
  if (!rawJson) return [];
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry) =>
          entry &&
          typeof entry.id === 'string' &&
          typeof entry.name === 'string' &&
          Number.isFinite(Number(entry.price)) &&
          Number(entry.price) > 0 &&
          Number.isInteger(entry.quantity) &&
          entry.quantity > 0
      )
      .map((entry) => ({
        ...entry,
        pricingMode: entry.pricingMode === 'combo' ? 'combo' : 'individual',
        cartKey:
          entry.cartKey ||
          buildCartKey(entry.id, entry.customisations || null, entry.pricingMode === 'combo' ? 'combo' : 'individual'),
      }));
  } catch {
    return [];
  }
}

const TRACKING_STEPS = ORDER_JOURNEY_STEPS;

function normalizeTrackingStep(status) {
  return normalizeOrderJourneyStatus(status);
}

function escapeHtmlSafe(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function normalizeIndianContact(rawPhone = '') {
  const digits = String(rawPhone || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  if (digits.length >= 10 && digits.length <= 15) return `+${digits}`;
  return '';
}

export function formatReceiptText(order) {
  if (!order) return '';
  const payStatus = formatPaymentStatusLabel(order.paymentStatus);
  const modeLabel = order.mode === 'test' ? 'Test Mode' : order.mode === 'live' ? 'Live' : 'Pay at Delivery / Table';
  const instrumentLabel = order.paymentInstrument || (order.paymentMethod === 'razorpay' ? 'Razorpay' : 'Pay on Delivery / Table');
  const payerNum = order.payerPhone || order.customerPhone || '';
  const ts = order.paidAt || order.updatedAt || order.createdAt || new Date().toISOString();
  const lines = [
    'PIER 25 — PAYMENT RECEIPT',
    '25 Heritage Courtyard, Navrangpura, Ahmedabad',
    '----------------------------------------',
    `Order ID        : ${order.id}`,
    `Timestamp       : ${ts}`,
    `Guest           : ${order.customerName || 'Guest'}`,
    ...(payerNum ? [`Paid From Phone : ${payerNum}`] : []),
    `Fulfillment     : ${String(order.orderType || 'delivery').replace(/_/g, ' ')}${order.tableNumber ? ` (${order.tableNumber})` : ''}`,
    `Payment Method  : ${instrumentLabel} (${modeLabel})`,
    `Payment Status  : ${payStatus}`,
    ...(order.razorpayOrderId ? [`Razorpay Order  : ${order.razorpayOrderId}`] : []),
    ...(order.razorpayPaymentId ? [`Payment ID      : ${order.razorpayPaymentId}`] : []),
    ...(order.paymentReference && order.paymentMethod !== 'razorpay' ? [`Reference       : ${order.paymentReference}`] : []),
    ...(order.razorpayRefundId ? [`Refund ID       : ${order.razorpayRefundId}`] : []),
    '----------------------------------------',
    'ITEMS',
    ...(order.items || []).map(
      (i) =>
        `${i.quantity}x ${i.name}${i.customisationSummary ? ` (${i.customisationSummary})` : ''} — ${formatINR(
          i.lineTotal ?? Number(i.unitPrice || 0) * Number(i.quantity || 1)
        )}`
    ),
    '----------------------------------------',
    `Subtotal        : ${formatINR(order.subtotal ?? 0)}`,
    ...(Number(order.promoDiscount || 0) > 0 ? [`Promo Discount  : -${formatINR(order.promoDiscount)}`] : []),
    ...(Number(order.loyaltyDiscount || 0) > 0 ? [`Loyalty Savings : -${formatINR(order.loyaltyDiscount)}`] : []),
    `GST             : ${formatINR(order.tax ?? 0)}`,
    `Delivery Fee    : ${Number(order.deliveryFee || 0) === 0 ? 'Free' : formatINR(order.deliveryFee)}`,
    `TOTAL           : ${formatINR(order.total ?? 0)}`,
    '----------------------------------------',
    'Thank you for dining with Pier 25.',
  ];
  return lines.join('\n');
}

function loadRazorpayCheckoutScript() {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Razorpay Checkout requires a browser environment.'));
  }
  if (typeof window.Razorpay === 'function') {
    return Promise.resolve(window.Razorpay);
  }
  if (window.__pier25RazorpayPromise) {
    return window.__pier25RazorpayPromise;
  }

  window.__pier25RazorpayPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-razorpay-checkout="true"]');
    const script = existing || document.createElement('script');
    let settled = false;

    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        window.__pier25RazorpayPromise = null;
        reject(new Error('Razorpay Checkout timed out while loading. Check your network connection and retry.'));
      }
    }, 12000);

    const onReady = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (typeof window.Razorpay === 'function') {
        resolve(window.Razorpay);
      } else {
        window.__pier25RazorpayPromise = null;
        reject(new Error('Razorpay Checkout SDK failed to initialize.'));
      }
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.__pier25RazorpayPromise = null;
      reject(new Error('Unable to load Razorpay Checkout. Please check your connection or try Pay on Delivery.'));
    };

    script.addEventListener('load', onReady, { once: true });
    script.addEventListener('error', onError, { once: true });
    if (!existing) {
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      script.dataset.razorpayCheckout = 'true';
      document.head.appendChild(script);
    }
  });

  return window.__pier25RazorpayPromise;
}

export function createCartController({
  apiFetch,
  getUser,
  onUserUpdated,
  onOrderCompleted,
  onCartChanged,
  getSettings,
  getMenuItems,
}) {
  let cartItems = [];
  let activeOrder = null;
  let pollTimer = null;
  let activeTableNumber = '';
  let paymentConfig = {
    configured: false,
    mode: 'unconfigured',
    liveBlocked: false,
    currency: 'INR',
    message: 'Payment setup incomplete',
  };
  let isSubmittingPayment = false;
  let lastAttemptFingerprint = '';
  let currentIdempotencyKey = '';

  try {
    cartItems = parseStoredCart(window.localStorage.getItem(CART_STORAGE_KEY));
  } catch {
    cartItems = [];
  }

  const drawer = document.querySelector('#cart-drawer');
  const backdrop = document.querySelector('#drawer-backdrop');
  const closeBtn = document.querySelector('#close-cart-btn');
  const cartListEl = document.querySelector('#cart-items-list');
  const cartEmptyEl = document.querySelector('#cart-empty-state');
  const checkoutForm = document.querySelector('#checkout-form');
  const checkoutTableBadge = document.querySelector('#checkout-table-banner');
  const summaryEl = document.querySelector('#checkout-summary');
  const statusEl = document.querySelector('#checkout-status');
  const orderTypeSelect = document.querySelector('#checkout-order-type');
  const addressGroup = document.querySelector('#checkout-address-group');
  const addressInput = document.querySelector('#checkout-address');
  const nameInput = document.querySelector('#checkout-name');
  const phoneInput = document.querySelector('#checkout-phone');
  const notesInput = document.querySelector('#checkout-notes');
  const promoInput = document.querySelector('#checkout-promo');
  const applyPromoBtn = document.querySelector('#apply-promo-btn');
  const redeemPointsCheckbox = document.querySelector('#checkout-redeem-points');
  const redeemPointsLabel = document.querySelector('#checkout-redeem-label');
  const paymentMethodSelect = document.querySelector('#checkout-payment-method');
  const paymentBadgeEl = document.querySelector('#checkout-payment-badge');
  const submitBtn = document.querySelector('#checkout-submit-btn');
  const trackingPanel = document.querySelector('#order-tracking-panel');
  const trackingLookupForm = document.querySelector('#order-lookup-form');
  const trackingLookupInput = document.querySelector('#order-lookup-input');
  const receiptModal = document.querySelector('#receipt-modal');
  const receiptModalContent = document.querySelector('#receipt-modal-content');
  const closeReceiptBtn = document.querySelector('#close-receipt-modal');
  const printReceiptBtn = document.querySelector('#receipt-print-btn');
  const downloadReceiptBtn = document.querySelector('#receipt-download-btn');

  let quoteState = null;
  let lastMobileReturnSyncAt = 0;
  let currentReceiptOrder = null;
  const seenCustomerNotifKeys = new Set();

  function notifyCustomerOrderEvent(order, { event = 'status' } = {}) {
    if (!order?.id) return;
    const kitchenStatus = normalizeTrackingStep(order.kitchenStatus || order.status);
    const payStatus = String(order.paymentStatus || 'pending').toLowerCase();
    const payerPhone = order.payerPhone || order.customerPhone || '';
    const phonePart = payerPhone ? ` · Paid From: ${payerPhone}` : '';
    if (event === 'payment_completed' && payStatus === 'paid') {
      const copy = formatCustomerPaymentAlertCopy(order);
      dispatchBrowserNotification({
        dedupeKey: `cust-paid-${order.id}`,
        title: copy.title,
        body: copy.body,
        tag: copy.tag,
        seenKeys: seenCustomerNotifKeys,
      });
      return;
    }
    if (event === 'order_placed') {
      seenCustomerNotifKeys.add(`cust-status-${order.id}-${kitchenStatus}`);
      dispatchBrowserNotification({
        dedupeKey: `cust-placed-${order.id}`,
        title: `Order Placed · ${order.id}`,
        body: `${formatINR(order.total || 0)}${payerPhone ? ` · Phone: ${payerPhone}` : ''}. Status: ${formatKitchenStatusLabel(kitchenStatus)}.`,
        tag: `pier25-cust-placed-${order.id}`,
        seenKeys: seenCustomerNotifKeys,
      });
      return;
    }
    dispatchBrowserNotification({
      dedupeKey: `cust-status-${order.id}-${kitchenStatus}`,
      title: `Order ${order.id} · ${formatKitchenStatusLabel(kitchenStatus)}`,
      body: `Your Pier 25 order is now ${formatKitchenStatusLabel(kitchenStatus)}${phonePart}.`,
      tag: `pier25-cust-status-${order.id}`,
      seenKeys: seenCustomerNotifKeys,
    });
  }

  function readStoredOrderTokens() {
    try {
      return JSON.parse(window.localStorage.getItem(ORDER_TOKENS_STORAGE_KEY) || '{}') || {};
    } catch {
      return {};
    }
  }

  function saveOrderToken(orderId, token) {
    if (!orderId || !token) return;
    try {
      const map = readStoredOrderTokens();
      map[orderId] = token;
      window.localStorage.setItem(ORDER_TOKENS_STORAGE_KEY, JSON.stringify(map));
    } catch {
      // Ignore storage error
    }
  }

  function getOrderToken(orderId) {
    if (!orderId) return '';
    return readStoredOrderTokens()[orderId] || '';
  }

  function savePendingAttempt(entry) {
    try {
      if (!entry) {
        window.localStorage.removeItem(PENDING_RAZORPAY_STORAGE_KEY);
      } else {
        window.localStorage.setItem(PENDING_RAZORPAY_STORAGE_KEY, JSON.stringify(entry));
      }
    } catch {
      // Ignore storage error
    }
  }

  function getPendingAttempt() {
    try {
      return JSON.parse(window.localStorage.getItem(PENDING_RAZORPAY_STORAGE_KEY) || 'null');
    } catch {
      return null;
    }
  }

  function getCartFingerprint() {
    return JSON.stringify({
      items: cartItems.map((c) => ({
        id: c.id,
        quantity: c.quantity,
        pricingMode: c.pricingMode || 'individual',
        customisations: c.customisations || null,
      })),
      orderType: orderTypeSelect?.value || 'delivery',
      tableNumber: (orderTypeSelect?.value || 'delivery') === 'dine_in' ? activeTableNumber : '',
      promoCode: String(promoInput?.value || '').trim().toUpperCase(),
      redeemPoints: Boolean(redeemPointsCheckbox?.checked),
    });
  }

  function getOrRotateIdempotencyKey() {
    const fp = getCartFingerprint();
    if (fp !== lastAttemptFingerprint || !currentIdempotencyKey) {
      lastAttemptFingerprint = fp;
      currentIdempotencyKey = `rzp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }
    return currentIdempotencyKey;
  }

  function invalidateAttemptKey() {
    lastAttemptFingerprint = '';
    currentIdempotencyKey = '';
  }

  function resolveSelectedPaymentChannel() {
    const raw = String(paymentMethodSelect?.value || 'razorpay');
    if (raw === 'cash_on_delivery') return { method: 'cash_on_delivery', channel: 'cash_on_delivery' };
    if (raw === 'razorpay_card') return { method: 'razorpay', channel: 'card' };
    if (raw === 'razorpay_netbanking') return { method: 'razorpay', channel: 'netbanking' };
    return { method: 'razorpay', channel: 'online' };
  }

  function updatePaymentUi() {
    const { method, channel } = resolveSelectedPaymentChannel();
    const channelText =
      channel === 'card'
        ? 'Credit / Debit Cards'
        : channel === 'netbanking'
          ? 'Net-Banking (All Major Banks)'
          : 'UPI, Cards, Netbanking & Wallets';
    if (paymentBadgeEl) {
      paymentBadgeEl.hidden = false;
      if (method === 'cash_on_delivery') {
        paymentBadgeEl.className = 'checkout-payment-badge is-cod';
        paymentBadgeEl.textContent = 'Pay via cash or counter terminal upon delivery or table service.';
      } else if (!paymentConfig.configured) {
        paymentBadgeEl.className = 'checkout-payment-badge is-incomplete';
        paymentBadgeEl.textContent = paymentConfig.message || 'Payment setup incomplete';
      } else if (paymentConfig.mode === 'test') {
        paymentBadgeEl.className = 'checkout-payment-badge is-test';
        paymentBadgeEl.textContent = `Razorpay Test Mode · ${channelText} · Confirmation sent to payer phone & Owner Studio`;
      } else {
        paymentBadgeEl.className = 'checkout-payment-badge is-live';
        paymentBadgeEl.textContent = `Razorpay Live Checkout · ${channelText} · Confirmation sent to payer phone & Owner Studio`;
      }
    }

    if (submitBtn) {
      if (isSubmittingPayment) {
        submitBtn.disabled = true;
        submitBtn.textContent = method === 'razorpay' ? 'Opening Secure Checkout...' : 'Placing Order...';
      } else if (method === 'razorpay' && !paymentConfig.configured) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Payment setup incomplete';
      } else if (method === 'razorpay') {
        submitBtn.disabled = false;
        const labelPrefix =
          channel === 'card'
            ? 'Pay by Card'
            : channel === 'netbanking'
              ? 'Pay by Net-Banking'
              : 'Pay with Razorpay';
        submitBtn.textContent = paymentConfig.mode === 'test' ? `${labelPrefix} (Test Mode)` : labelPrefix;
      } else {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Place Order (Pay on Delivery / Table)';
      }
    }
  }

  async function loadPaymentConfig() {
    try {
      const cfg = await apiFetch('/api/payments/config');
      if (cfg && typeof cfg === 'object') {
        paymentConfig = cfg;
      }
    } catch {
      paymentConfig = {
        configured: false,
        mode: 'unconfigured',
        currency: 'INR',
        message: 'Payment setup incomplete',
      };
    }
    updatePaymentUi();
    return paymentConfig;
  }

  function syncTableBannerUi() {
    if (!checkoutTableBadge) return;
    if (activeTableNumber) {
      checkoutTableBadge.hidden = false;
      checkoutTableBadge.textContent = `Dine-In Service · ${activeTableNumber}`;
    } else {
      checkoutTableBadge.hidden = true;
      checkoutTableBadge.textContent = '';
    }
  }

  function persistCart() {
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cartItems));
    } catch {
      // Ignore storage failures
    }
    getOrRotateIdempotencyKey();
    onCartChanged?.(getCartTotalCount(cartItems), cartItems);
  }

  function openDrawer() {
    if (!drawer) return;
    drawer.hidden = false;
    drawer.setAttribute('aria-hidden', 'false');
    if (backdrop) backdrop.hidden = false;
    prefillUserFields();
    loadPaymentConfig();
    refreshQuoteAndRender();

    const pending = getPendingAttempt();
    if (pending?.orderId && !activeOrder) {
      loadOrderById(pending.orderId, { refreshPayment: true, silent: true });
    }
  }

  function closeDrawer() {
    if (!drawer) return;
    drawer.hidden = true;
    drawer.setAttribute('aria-hidden', 'true');
    if (backdrop && document.querySelector('#ai-drawer')?.hidden !== false) {
      backdrop.hidden = true;
    }
  }

  function prefillUserFields() {
    const user = getUser();
    if (user) {
      if (nameInput && !nameInput.value) nameInput.value = user.displayName || '';
      if (phoneInput && !phoneInput.value) phoneInput.value = user.phone || '';
      if (addressInput && !addressInput.value) addressInput.value = user.address || '';
    }
    if (redeemPointsLabel) {
      const pts = user?.loyaltyPoints || 0;
      redeemPointsLabel.textContent = user
        ? `Redeem ${pts} Loyalty Points (worth up to ${formatINR(pts / 10)} off)`
        : 'Sign in to earn & redeem Loyalty Points';
    }
    if (redeemPointsCheckbox) {
      redeemPointsCheckbox.disabled = !user || (user.loyaltyPoints || 0) < 50;
      if (redeemPointsCheckbox.disabled) redeemPointsCheckbox.checked = false;
    }
  }

  async function refreshQuoteAndRender() {
    renderCartItems();
    if (cartItems.length === 0) {
      quoteState = null;
      renderSummary();
      return;
    }
    try {
      const res = await apiFetch('/api/orders/quote', {
        method: 'POST',
        body: JSON.stringify({
          items: cartItems.map((c) => ({
            id: c.id,
            quantity: c.quantity,
            pricingMode: c.pricingMode === 'combo' ? 'combo' : 'individual',
            ...(c.customisations ? { customisations: c.customisations } : {}),
          })),
          orderType: orderTypeSelect?.value || 'delivery',
          promoCode: promoInput?.value || '',
          redeemPoints: redeemPointsCheckbox?.checked ? (getUser()?.loyaltyPoints || 0) : 0,
        }),
      });
      quoteState = res.totals;
    } catch {
      quoteState = computeLocalCartPreview(cartItems, {
        orderType: orderTypeSelect?.value || 'delivery',
        settings: getSettings(),
      });
    }
    renderSummary();
    updatePaymentUi();
  }

  function renderCartItems() {
    if (!cartListEl || !cartEmptyEl || !checkoutForm) return;
    cartListEl.innerHTML = '';

    if (cartItems.length === 0) {
      cartEmptyEl.hidden = false;
      checkoutForm.hidden = true;
      return;
    }

    cartEmptyEl.hidden = true;
    checkoutForm.hidden = false;

    const menuMap = new Map((getMenuItems?.() || []).map((m) => [m.id, m]));

    for (const item of cartItems) {
      const latest = menuMap.get(item.id);
      const itemMode = item.pricingMode === 'combo' ? 'combo' : 'individual';
      const effectivePrice = latest ? (getEffectiveItemPrice(latest, itemMode) ?? item.price) : item.price;
      const key = item.cartKey || item.id;

      const li = document.createElement('li');
      li.className = 'cart-row';

      const img = document.createElement('img');
      img.src = latest?.imageUrl || item.imageUrl;
      img.alt = item.name;
      img.className = 'cart-row-img';

      const info = document.createElement('div');
      info.className = 'cart-row-info';
      const title = document.createElement('strong');
      title.textContent = itemMode === 'combo' ? `${item.name} (Combo)` : item.name;
      const meta = document.createElement('span');
      meta.className = 'tabular-nums';
      meta.textContent = `${formatINR(effectivePrice)} each`;
      info.append(title, meta);

      if (itemMode === 'combo' && (latest?.comboLabel || item.comboLabel)) {
        const comboNote = document.createElement('small');
        comboNote.className = 'cart-customisation-note';
        comboNote.textContent = `Combo: ${latest?.comboLabel || item.comboLabel}`;
        info.appendChild(comboNote);
      }

      if (item.customisations && Object.keys(item.customisations).length > 0) {
        const cust = document.createElement('small');
        cust.className = 'cart-customisation-note';
        cust.textContent = Object.entries(item.customisations)
          .map(([k, v]) => `${k}: ${v}`)
          .join(' · ');
        info.appendChild(cust);
      }

      const controls = document.createElement('div');
      controls.className = 'cart-qty-controls';

      const decBtn = document.createElement('button');
      decBtn.type = 'button';
      decBtn.className = 'qty-btn';
      decBtn.setAttribute('aria-label', `Decrease quantity of ${item.name}`);
      decBtn.textContent = '−';
      decBtn.addEventListener('click', () => {
        cartItems = updateCartItemQty(cartItems, key, item.quantity - 1);
        persistCart();
        refreshQuoteAndRender();
      });

      const qtySpan = document.createElement('span');
      qtySpan.className = 'qty-val tabular-nums';
      qtySpan.textContent = String(item.quantity);

      const incBtn = document.createElement('button');
      incBtn.type = 'button';
      incBtn.className = 'qty-btn';
      incBtn.setAttribute('aria-label', `Increase quantity of ${item.name}`);
      incBtn.textContent = '+';
      incBtn.addEventListener('click', () => {
        cartItems = updateCartItemQty(cartItems, key, item.quantity + 1);
        persistCart();
        refreshQuoteAndRender();
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'cart-remove-btn';
      removeBtn.setAttribute('aria-label', `Remove ${item.name} from cart`);
      removeBtn.innerHTML = '<i class="fa-solid fa-trash-can"></i>';
      removeBtn.addEventListener('click', () => {
        cartItems = removeCartItem(cartItems, key);
        persistCart();
        refreshQuoteAndRender();
      });

      controls.append(decBtn, qtySpan, incBtn, removeBtn);
      li.append(img, info, controls);
      cartListEl.appendChild(li);
    }
  }

  function renderSummary() {
    if (!summaryEl) return;
    if (!quoteState) {
      summaryEl.innerHTML = '';
      return;
    }
    const taxRatePct = Math.round(Number(getSettings?.()?.taxRate ?? 0.05) * 100);
    const rows = [
      ['Subtotal', formatINR(quoteState.subtotal)],
      ...(quoteState.promoDiscount > 0 ? [[`Promo (${quoteState.promoCode})`, `−${formatINR(quoteState.promoDiscount)}`]] : []),
      ...(quoteState.loyaltyDiscount > 0 ? [[`Loyalty Points (${quoteState.pointsRedeemed} pts)`, `−${formatINR(quoteState.loyaltyDiscount)}`]] : []),
      [`GST (${taxRatePct}%)`, formatINR(quoteState.tax)],
      ['Delivery Fee', quoteState.deliveryFee === 0 ? 'Free' : formatINR(quoteState.deliveryFee)],
    ];

    summaryEl.innerHTML =
      rows
        .map(([label, val]) => `<div class="summary-line"><span>${label}</span><span class="tabular-nums">${val}</span></div>`)
        .join('') +
      `<div class="summary-line summary-total"><span>Total</span><span class="tabular-nums">${formatINR(quoteState.total)}</span></div>`;
  }

  function renderTrackingOrder(order) {
    if (!trackingPanel) return;
    if (!order) {
      trackingPanel.hidden = true;
      trackingPanel.innerHTML = '';
      return;
    }

    trackingPanel.hidden = false;
    const kitchenStatus = normalizeTrackingStep(order.kitchenStatus || order.status);
    const paymentStatus = String(order.paymentStatus || 'pending').toLowerCase();
    const activeIdx = TRACKING_STEPS.indexOf(kitchenStatus);
    const isCancelled = kitchenStatus === 'cancelled';

    const stepsHtml = isCancelled
      ? `<p class="order-cancelled-banner">Kitchen Status: Cancelled · Payment Status: ${escapeHtmlSafe(formatPaymentStatusLabel(paymentStatus))}</p>`
      : `<ol class="tracking-steps">
          ${TRACKING_STEPS.map((step, idx) => {
            const done = idx <= activeIdx;
            const isCurrent = idx === activeIdx;
            const label = formatKitchenStatusLabel(step);
            return `<li class="${done ? 'step-done' : ''}${isCurrent ? ' step-current' : ''}"><span>${escapeHtmlSafe(label)}</span></li>`;
          }).join('')}
        </ol>`;

    const verifyingBannerHtml =
      order.paymentMethod === 'razorpay' && paymentStatus === 'pending'
        ? `<div class="payment-verifying-banner">
            <strong>Verifying payment</strong>
            <p>Awaiting captured confirmation from Razorpay for order <code>${escapeHtmlSafe(order.razorpayOrderId || order.id)}</code>.</p>
            <button type="button" class="btn-gold-sm" id="sync-payment-status-btn">Check Latest Payment Status</button>
          </div>`
        : '';

    const staffReviewHtml = order.needsStaffReview
      ? `<div class="payment-review-banner">
          <strong>Staff Review Required</strong>
          <p>${escapeHtmlSafe(order.staffReviewReason || 'Our kitchen team is reviewing item availability before preparation.')}</p>
        </div>`
      : '';

    const modeBadge = order.mode === 'test' ? ' · Test Mode' : order.mode === 'live' ? ' · Live' : '';
    const refText = order.razorpayPaymentId || order.razorpayOrderId || order.paymentReference || 'Awaiting Ref';
    const notifPerm = getBrowserNotificationPermission();
    const payerPhone = order.payerPhone || order.customerPhone || '';
    const safeTelDigits = payerPhone.replace(/[^\d+]/g, '');
    const phoneDisplay = payerPhone
      ? `<a href="tel:${escapeHtmlSafe(safeTelDigits)}"><i class="fa-solid fa-phone" aria-hidden="true"></i> ${escapeHtmlSafe(payerPhone)}</a>`
      : '<span>Phone not attached</span>';
    const instrumentLabel = order.paymentInstrument || (order.paymentMethod === 'razorpay' ? 'Online (Razorpay)' : 'Pay on Delivery / Table');
    const phoneNotif = order.phoneNotification || null;
    const smsText =
      phoneNotif?.message ||
      `Pier 25: Payment of ${formatINR(order.total || 0)} confirmed via ${instrumentLabel} for Order ${order.id}. Ref: ${refText}.`;
    const smsHref = safeTelDigits ? `sms:${encodeURIComponent(safeTelDigits)}?body=${encodeURIComponent(smsText)}` : '';
    const phoneAlertBannerHtml =
      paymentStatus === 'paid' && payerPhone
        ? `<div class="customer-phone-notif-card" role="status">
            <div class="customer-phone-notif-head">
              <strong><i class="fa-solid fa-mobile-screen-button" aria-hidden="true"></i> Payment Notification Confirmed</strong>
              <span class="phone-notif-pill">${phoneNotif?.customerSmsSent ? 'SMS + Phone Alert Sent' : 'Phone &amp; Owner Studio Notified'}</span>
            </div>
            <p>Paid via <strong>${escapeHtmlSafe(instrumentLabel)}</strong> from <strong>${escapeHtmlSafe(payerPhone)}</strong>. Both your phone and Owner Studio received this confirmation.</p>
            <div class="customer-phone-notif-actions">
              <button type="button" class="btn-outline-sm" id="resend-phone-notif-btn">Re-send Phone Alert</button>
              ${smsHref ? `<a class="btn-outline-sm" href="${escapeHtmlSafe(smsHref)}"><i class="fa-solid fa-comment-sms" aria-hidden="true"></i> Save SMS Copy</a>` : ''}
            </div>
          </div>`
        : '';

    trackingPanel.innerHTML = `
      <div class="tracking-header">
        <div>
          <strong>Order ${escapeHtmlSafe(order.id)}</strong>
          <div class="tracking-status-pills">
            <span class="pay-pill pay-${escapeHtmlSafe(paymentStatus)}">Payment: ${escapeHtmlSafe(formatPaymentStatusLabel(paymentStatus))}</span>
            <span class="kitchen-pill kitchen-${escapeHtmlSafe(kitchenStatus)}">Kitchen: ${escapeHtmlSafe(formatKitchenStatusLabel(kitchenStatus))}</span>
          </div>
          <div class="tracking-meta">${escapeHtmlSafe(order.orderType.replace(/_/g, ' '))}${order.tableNumber ? ` · ${escapeHtmlSafe(order.tableNumber)}` : ''} · ${escapeHtmlSafe(instrumentLabel)} · ${Number(order.itemCount || 1)} items · ${formatINR(order.total)}${escapeHtmlSafe(modeBadge)} · Ref ${escapeHtmlSafe(refText)}</div>
        </div>
        <div class="tracking-actions-col">
          <button type="button" class="btn-outline-sm" id="view-receipt-btn">Receipt</button>
          <button type="button" class="btn-outline-sm" id="refresh-tracking-btn">Refresh</button>
        </div>
      </div>
      <div class="tracking-phone-bar">
        <span>Payer Number &amp; Owner Alert: ${phoneDisplay}</span>
        ${
          notifPerm === 'default'
            ? '<button type="button" class="btn-outline-sm" id="tracking-enable-notif-btn">Enable Browser Alerts</button>'
            : notifPerm === 'granted'
              ? '<span class="pay-pill pay-paid">Phone Browser Alerts On</span>'
              : ''
        }
      </div>
      ${phoneAlertBannerHtml}
      ${verifyingBannerHtml}
      ${staffReviewHtml}
      ${stepsHtml}
    `;

    trackingPanel.querySelector('#view-receipt-btn')?.addEventListener('click', () => {
      openPaymentReceiptModal(order);
    });
    trackingPanel.querySelector('#refresh-tracking-btn')?.addEventListener('click', () => {
      loadOrderById(order.id, { refreshPayment: order.paymentMethod === 'razorpay' });
    });
    trackingPanel.querySelector('#sync-payment-status-btn')?.addEventListener('click', () => {
      loadOrderById(order.id, { refreshPayment: true });
    });
    trackingPanel.querySelector('#tracking-enable-notif-btn')?.addEventListener('click', async () => {
      await requestBrowserNotificationPermission();
      renderTrackingOrder(activeOrder || order);
    });
    trackingPanel.querySelector('#resend-phone-notif-btn')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Sending...';
      try {
        const token = getOrderToken(order.id);
        const res = await apiFetch(`/api/payments/orders/${encodeURIComponent(order.id)}/notify-phone`, {
          method: 'POST',
          headers: token ? { 'x-order-access-token': token } : {},
          body: JSON.stringify({ orderAccessToken: token }),
        });
        if (res?.order) {
          activeOrder = res.order;
          const copy = formatCustomerPaymentAlertCopy(res.order);
          dispatchBrowserNotification({
            dedupeKey: `cust-paid-resend-${res.order.id}-${Date.now()}`,
            title: copy.title,
            body: copy.body,
            tag: copy.tag,
          });
          renderTrackingOrder(activeOrder);
        }
      } catch (err) {
        if (statusEl) {
          statusEl.textContent = err.message || 'Unable to resend phone notification.';
          statusEl.className = 'form-status error';
        }
        btn.disabled = false;
        btn.textContent = 'Re-send Phone Alert';
      }
    });
  }

  function openPaymentReceiptModal(order) {
    if (!order || !receiptModal || !receiptModalContent) return;
    currentReceiptOrder = order;
    const payStatus = String(order.paymentStatus || 'pending').toLowerCase();
    const modeLabel = order.mode === 'test' ? 'Test Mode' : order.mode === 'live' ? 'Live' : 'Pay at Delivery / Table';
    const instrumentLabel = order.paymentInstrument || (order.paymentMethod === 'razorpay' ? 'Razorpay' : 'Cash / Counter');
    const payerPhone = order.payerPhone || order.customerPhone || '';
    const tsRaw = order.paidAt || order.updatedAt || order.createdAt || new Date().toISOString();
    let tsLabel = tsRaw;
    try {
      tsLabel = new Date(tsRaw).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
    } catch {
      tsLabel = tsRaw;
    }

    receiptModalContent.innerHTML = `
      <div class="receipt-sheet">
        <div class="receipt-head">
          <div>
            <p class="eyebrow">Pier 25 · Navrangpura, Ahmedabad</p>
            <h3 id="receipt-modal-title">Payment Receipt</h3>
          </div>
          <span class="pay-pill pay-${escapeHtmlSafe(payStatus)}">${escapeHtmlSafe(formatPaymentStatusLabel(payStatus))}</span>
        </div>
        <div class="receipt-meta-grid">
          <div><span>Order ID</span><strong class="tabular-nums">${escapeHtmlSafe(order.id)}</strong></div>
          <div><span>Date &amp; Time</span><strong>${escapeHtmlSafe(tsLabel)}</strong></div>
          <div><span>Guest</span><strong>${escapeHtmlSafe(order.customerName || 'Guest')}</strong></div>
          ${payerPhone ? `<div><span>Paid From Number</span><strong>${escapeHtmlSafe(payerPhone)}</strong></div>` : ''}
          <div><span>Service Mode</span><strong>${escapeHtmlSafe(String(order.orderType || 'delivery').replace(/_/g, ' '))}${order.tableNumber ? ` · ${escapeHtmlSafe(order.tableNumber)}` : ''}</strong></div>
          <div><span>Gateway / Method</span><strong>${escapeHtmlSafe(instrumentLabel)} (${escapeHtmlSafe(modeLabel)})</strong></div>
          ${order.razorpayOrderId ? `<div><span>Razorpay Order ID</span><code>${escapeHtmlSafe(order.razorpayOrderId)}</code></div>` : ''}
          ${order.razorpayPaymentId ? `<div><span>Transaction / Payment ID</span><code>${escapeHtmlSafe(order.razorpayPaymentId)}</code></div>` : ''}
          ${order.paymentReference && order.paymentMethod !== 'razorpay' ? `<div><span>Reference</span><code>${escapeHtmlSafe(order.paymentReference)}</code></div>` : ''}
          ${order.razorpayRefundId ? `<div><span>Refund ID</span><code>${escapeHtmlSafe(order.razorpayRefundId)}</code></div>` : ''}
        </div>
        <div class="receipt-items">
          <h4>Order Breakdown</h4>
          <ul class="compact-list">
            ${(order.items || [])
              .map(
                (i) =>
                  `<li><span>${Number(i.quantity || 1)}× ${escapeHtmlSafe(i.name)}${i.customisationSummary ? ` <small>(${escapeHtmlSafe(i.customisationSummary)})</small>` : ''}</span><strong class="tabular-nums">${formatINR(i.lineTotal ?? Number(i.unitPrice || 0) * Number(i.quantity || 1))}</strong></li>`
              )
              .join('')}
          </ul>
        </div>
        <div class="receipt-totals">
          <div class="summary-line"><span>Subtotal</span><span class="tabular-nums">${formatINR(order.subtotal ?? 0)}</span></div>
          ${Number(order.promoDiscount || 0) > 0 ? `<div class="summary-line"><span>Promo (${escapeHtmlSafe(order.promoCode || '')})</span><span class="tabular-nums">−${formatINR(order.promoDiscount)}</span></div>` : ''}
          ${Number(order.loyaltyDiscount || 0) > 0 ? `<div class="summary-line"><span>Loyalty Points</span><span class="tabular-nums">−${formatINR(order.loyaltyDiscount)}</span></div>` : ''}
          <div class="summary-line"><span>GST</span><span class="tabular-nums">${formatINR(order.tax ?? 0)}</span></div>
          <div class="summary-line"><span>Delivery Fee</span><span class="tabular-nums">${Number(order.deliveryFee || 0) === 0 ? 'Free' : formatINR(order.deliveryFee)}</span></div>
          <div class="summary-line summary-total"><span>Total</span><span class="tabular-nums">${formatINR(order.total ?? 0)}</span></div>
        </div>
      </div>
    `;
    receiptModal.hidden = false;
  }

  closeReceiptBtn?.addEventListener('click', () => {
    if (receiptModal) receiptModal.hidden = true;
  });

  printReceiptBtn?.addEventListener('click', () => {
    if (!currentReceiptOrder) return;
    document.body.classList.add('printing-receipt');
    const cleanup = () => {
      document.body.classList.remove('printing-receipt');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    window.setTimeout(cleanup, 1200);
  });

  downloadReceiptBtn?.addEventListener('click', () => {
    if (!currentReceiptOrder) return;
    const text = formatReceiptText(currentReceiptOrder);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `pier25-receipt-${currentReceiptOrder.id}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  async function loadOrderById(orderId, { refreshPayment = false, silent = false } = {}) {
    if (!orderId) return null;
    const token = getOrderToken(orderId);
    const headers = token ? { 'x-order-access-token': token } : {};

    try {
      let result;
      if (refreshPayment) {
        result = await apiFetch(`/api/payments/orders/${encodeURIComponent(orderId)}/sync`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ orderAccessToken: token }),
        });
      } else {
        result = await apiFetch(`/api/orders/${encodeURIComponent(orderId)}`, { headers });
      }

      if (result?.order) {
        const prevKitchen = activeOrder?.id === result.order.id
          ? normalizeTrackingStep(activeOrder.kitchenStatus || activeOrder.status)
          : '';
        const prevPay = activeOrder?.id === result.order.id
          ? String(activeOrder.paymentStatus || '').toLowerCase()
          : '';
        const pendingBefore = getPendingAttempt();
        activeOrder = result.order;
        const nextKitchen = normalizeTrackingStep(result.order.kitchenStatus || result.order.status);
        const nextPay = String(result.order.paymentStatus || '').toLowerCase();
        if (nextPay === 'paid' && prevPay !== 'paid') {
          notifyCustomerOrderEvent(result.order, { event: 'payment_completed' });
        }
        if (prevKitchen && prevKitchen !== nextKitchen) {
          notifyCustomerOrderEvent(result.order, { event: 'status' });
        }
        if (result.order.paymentStatus === 'paid') {
          savePendingAttempt(null);
          if (result.user) onUserUpdated?.(result.user);
          if (cartItems.length > 0 && (!pendingBefore || pendingBefore.orderId === result.order.id)) {
            cartItems = [];
            persistCart();
            renderCartItems();
            renderSummary();
          }
          onOrderCompleted?.(result.order);
          if (statusEl) {
            statusEl.textContent = `Order ${result.order.id} paid & confirmed!${result.order.customerPhone ? ` Updates linked to ${result.order.customerPhone}.` : ''} Payment ID: ${result.order.razorpayPaymentId || result.order.paymentReference}.`;
            statusEl.className = 'form-status success';
          }
        } else if (result.message && !silent && statusEl) {
          statusEl.textContent = result.message;
          statusEl.className = result.order.paymentStatus === 'failed' ? 'form-status error' : 'form-status info';
        }
        renderTrackingOrder(activeOrder);
      }
      return result?.order || null;
    } catch (err) {
      if (!silent && statusEl) {
        statusEl.textContent = err.message;
        statusEl.className = 'form-status error';
      }
      return null;
    }
  }

  function startOrderPolling(orderId) {
    if (pollTimer) window.clearInterval(pollTimer);
    pollTimer = window.setInterval(() => {
      if (!activeOrder || activeOrder.id !== orderId) return;
      const kitchenDone = ['completed', 'cancelled'].includes(normalizeTrackingStep(activeOrder.kitchenStatus || activeOrder.status));
      const paymentPending = activeOrder.paymentMethod === 'razorpay' && activeOrder.paymentStatus === 'pending';
      if (!kitchenDone || paymentPending) {
        loadOrderById(orderId, { refreshPayment: paymentPending, silent: true });
      }
    }, 4000);
  }

  orderTypeSelect?.addEventListener('change', () => {
    const isDelivery = orderTypeSelect.value === 'delivery';
    if (addressGroup) addressGroup.hidden = !isDelivery;
    refreshQuoteAndRender();
  });

  paymentMethodSelect?.addEventListener('change', () => {
    updatePaymentUi();
  });

  applyPromoBtn?.addEventListener('click', () => {
    refreshQuoteAndRender();
  });

  redeemPointsCheckbox?.addEventListener('change', () => {
    refreshQuoteAndRender();
  });

  closeBtn?.addEventListener('click', closeDrawer);

  async function submitRazorpayCheckout() {
    if (!paymentConfig.configured) {
      await loadPaymentConfig();
      if (!paymentConfig.configured) {
        if (statusEl) {
          statusEl.textContent = paymentConfig.message || 'Payment setup incomplete';
          statusEl.className = 'form-status error';
        }
        return;
      }
    }

    const { channel } = resolveSelectedPaymentChannel();
    const idempotencyKey = getOrRotateIdempotencyKey();
    if (statusEl) {
      statusEl.textContent = 'Validating order and creating Razorpay session...';
      statusEl.className = 'form-status info';
    }

    const createResult = await apiFetch('/api/payments/create-order', {
      method: 'POST',
      body: JSON.stringify({
        items: cartItems.map((c) => ({
          id: c.id,
          quantity: c.quantity,
          pricingMode: c.pricingMode === 'combo' ? 'combo' : 'individual',
          ...(c.customisations ? { customisations: c.customisations } : {}),
        })),
        orderType: orderTypeSelect?.value || 'delivery',
        tableNumber: (orderTypeSelect?.value || 'delivery') === 'dine_in' ? activeTableNumber : '',
        customerName: nameInput?.value || '',
        customerPhone: phoneInput?.value || '',
        paymentChannel: channel,
        deliveryAddress: addressInput?.value || '',
        notes: notesInput?.value || '',
        promoCode: promoInput?.value || '',
        redeemPoints: redeemPointsCheckbox?.checked ? (getUser()?.loyaltyPoints || 0) : 0,
        idempotencyKey,
      }),
    });

    const { order, orderAccessToken, checkoutOptions } = createResult;
    saveOrderToken(order.id, orderAccessToken);
    savePendingAttempt({
      orderId: order.id,
      razorpayOrderId: checkoutOptions.order_id,
      orderAccessToken,
    });
    activeOrder = order;
    renderTrackingOrder(activeOrder);

    const RazorpayConstructor = await loadRazorpayCheckoutScript();
    let paymentHandled = false;

    const normalizedContact = normalizeIndianContact(checkoutOptions.prefill?.contact || phoneInput?.value || '');
    const rzp = new RazorpayConstructor({
      key: checkoutOptions.key,
      amount: checkoutOptions.amount,
      currency: checkoutOptions.currency || 'INR',
      name: checkoutOptions.name || 'Pier 25',
      description: checkoutOptions.description || `Order ${order.id}`,
      order_id: checkoutOptions.order_id,
      prefill: {
        ...(checkoutOptions.prefill || {}),
        ...(normalizedContact ? { contact: normalizedContact } : {}),
        ...(channel === 'card' || channel === 'netbanking' ? { method: channel } : {}),
      },
      retry: { enabled: true, max_count: 3 },
      notes: checkoutOptions.notes || { internalOrderId: order.id, paymentChannel: channel },
      theme: { color: '#1b3b2b' },
      handler: async (response) => {
        paymentHandled = true;
        if (statusEl) {
          statusEl.textContent = 'Verifying payment signature & Razorpay capture status...';
          statusEl.className = 'form-status info';
        }
        try {
          const verifyRes = await apiFetch('/api/payments/verify', {
            method: 'POST',
            headers: { 'x-order-access-token': orderAccessToken },
            body: JSON.stringify({
              orderId: order.id,
              orderAccessToken,
              razorpayOrderId: response.razorpay_order_id,
              razorpayPaymentId: response.razorpay_payment_id,
              razorpaySignature: response.razorpay_signature,
            }),
          });

          if (verifyRes.status === 'paid' && verifyRes.verified) {
            savePendingAttempt(null);
            invalidateAttemptKey();
            cartItems = [];
            persistCart();
            activeOrder = verifyRes.order;
            if (verifyRes.user) onUserUpdated?.(verifyRes.user);
            onOrderCompleted?.(verifyRes.order);
            notifyCustomerOrderEvent(verifyRes.order, { event: 'payment_completed' });

            const paidPhone = verifyRes.order.payerPhone || verifyRes.order.customerPhone || '';
            const paidMethodLabel = verifyRes.order.paymentInstrument || 'Online Payment';
            if (statusEl) {
              statusEl.textContent = `Order ${verifyRes.order.id} paid via ${paidMethodLabel}!${paidPhone ? ` Notification sent to ${paidPhone} & Owner Studio.` : ' Owner Studio notified.'} Payment ID: ${verifyRes.order.razorpayPaymentId}.`;
              statusEl.className = 'form-status success';
            }
            renderCartItems();
            renderSummary();
            renderTrackingOrder(activeOrder);
            startOrderPolling(activeOrder.id);
          } else if (verifyRes.status === 'pending') {
            activeOrder = verifyRes.order;
            if (statusEl) {
              statusEl.textContent = verifyRes.message || 'Verifying payment';
              statusEl.className = 'form-status info';
            }
            renderTrackingOrder(activeOrder);
            startOrderPolling(activeOrder.id);
          } else {
            invalidateAttemptKey();
            activeOrder = verifyRes.order;
            renderTrackingOrder(activeOrder);
            if (statusEl) {
              statusEl.textContent = verifyRes.message || 'Payment could not be confirmed. Your basket is still available.';
              statusEl.className = 'form-status error';
            }
          }
        } catch (verifyErr) {
          if (statusEl) {
            statusEl.textContent = `Verifying payment: ${verifyErr.message}. Use "Check Latest Payment Status" below to confirm.`;
            statusEl.className = 'form-status info';
          }
          renderTrackingOrder(activeOrder);
          startOrderPolling(order.id);
        } finally {
          isSubmittingPayment = false;
          updatePaymentUi();
        }
      },
      modal: {
        ondismiss: async () => {
          if (paymentHandled) return;
          try {
            const res = await apiFetch(`/api/payments/orders/${encodeURIComponent(order.id)}/failure`, {
              method: 'POST',
              headers: { 'x-order-access-token': orderAccessToken },
              body: JSON.stringify({
                gatewayStatus: 'dismissed',
                reason: 'Customer cancelled Razorpay Checkout before completing payment.',
                orderAccessToken,
              }),
            });
            if (res?.order) {
              activeOrder = res.order;
              renderTrackingOrder(activeOrder);
            }
          } catch {
            // Non-blocking cleanup
          }
          if (statusEl) {
            statusEl.textContent = 'Checkout cancelled — your basket items are still saved below.';
            statusEl.className = 'form-status info';
          }
          isSubmittingPayment = false;
          updatePaymentUi();
        },
      },
    });

    rzp.on('payment.failed', async (failResp) => {
      paymentHandled = true;
      const errDesc =
        failResp?.error?.description ||
        failResp?.error?.reason ||
        'Payment failed at Razorpay. Please retry or use another payment method.';
      const rzpPayId = failResp?.error?.metadata?.payment_id || '';
      try {
        const res = await apiFetch(`/api/payments/orders/${encodeURIComponent(order.id)}/failure`, {
          method: 'POST',
          headers: { 'x-order-access-token': orderAccessToken },
          body: JSON.stringify({
            gatewayStatus: 'failed',
            reason: errDesc,
            razorpayPaymentId: rzpPayId,
            orderAccessToken,
          }),
        });
        if (res?.order) {
          activeOrder = res.order;
          renderTrackingOrder(activeOrder);
        }
      } catch {
        // Ignore logging error
      }
      invalidateAttemptKey();
      if (statusEl) {
        statusEl.textContent = `Payment failed: ${errDesc} Your basket is preserved for retry.`;
        statusEl.className = 'form-status error';
      }
      isSubmittingPayment = false;
      updatePaymentUi();
    });

    rzp.open();
  }

  async function submitCodCheckout() {
    if (statusEl) {
      statusEl.textContent = 'Submitting Pay on Delivery / Table order...';
      statusEl.className = 'form-status info';
    }
    const result = await apiFetch('/api/orders/checkout', {
      method: 'POST',
      body: JSON.stringify({
        items: cartItems.map((c) => ({
          id: c.id,
          quantity: c.quantity,
          pricingMode: c.pricingMode === 'combo' ? 'combo' : 'individual',
          ...(c.customisations ? { customisations: c.customisations } : {}),
        })),
        orderType: orderTypeSelect?.value || 'delivery',
        tableNumber: (orderTypeSelect?.value || 'delivery') === 'dine_in' ? activeTableNumber : '',
        customerName: nameInput?.value || '',
        customerPhone: phoneInput?.value || '',
        deliveryAddress: addressInput?.value || '',
        notes: notesInput?.value || '',
        promoCode: promoInput?.value || '',
        redeemPoints: redeemPointsCheckbox?.checked ? (getUser()?.loyaltyPoints || 0) : 0,
        payment: { method: 'cash_on_delivery' },
      }),
    });

    if (result.orderAccessToken) {
      saveOrderToken(result.order.id, result.orderAccessToken);
    }
    savePendingAttempt(null);
    invalidateAttemptKey();
    cartItems = [];
    persistCart();
    activeOrder = result.order;
    if (result.user) onUserUpdated?.(result.user);
    onOrderCompleted?.(result.order);
    notifyCustomerOrderEvent(result.order, { event: 'order_placed' });

    if (statusEl) {
      statusEl.textContent = `Order ${result.order.id} placed (Pay on Delivery / Table).${result.order.customerPhone ? ` Updates linked to ${result.order.customerPhone}.` : ''} Kitchen is awaiting acceptance.`;
      statusEl.className = 'form-status success';
    }
    renderCartItems();
    renderSummary();
    renderTrackingOrder(activeOrder);
    startOrderPolling(activeOrder.id);
    isSubmittingPayment = false;
    updatePaymentUi();
  }

  checkoutForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (isSubmittingPayment) return;
    const rawDigits = String(phoneInput?.value || '').replace(/\D+/g, '');
    if (rawDigits.length < 7) {
      if (statusEl) {
        statusEl.textContent = 'Please enter a valid customer phone number for payment and order notifications.';
        statusEl.className = 'form-status error';
      }
      phoneInput?.focus();
      return;
    }
    if (getBrowserNotificationPermission() === 'default') {
      requestBrowserNotificationPermission().catch(() => {});
    }
    isSubmittingPayment = true;
    updatePaymentUi();

    const { method } = resolveSelectedPaymentChannel();
    try {
      if (method === 'razorpay') {
        await submitRazorpayCheckout();
      } else {
        await submitCodCheckout();
      }
    } catch (err) {
      isSubmittingPayment = false;
      updatePaymentUi();
      if (statusEl) {
        statusEl.textContent = err.message || 'Unable to start checkout.';
        statusEl.className = 'form-status error';
      }
    }
  });

  trackingLookupForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    const id = trackingLookupInput?.value.trim();
    if (id) loadOrderById(id, { refreshPayment: true });
  });

  function syncOnMobileAppReturn() {
    if (document.visibilityState && document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now - lastMobileReturnSyncAt < 3000) return;
    const pending = getPendingAttempt();
    const targetOrderId =
      pending?.orderId ||
      (activeOrder?.paymentMethod === 'razorpay' && activeOrder?.paymentStatus === 'pending' ? activeOrder.id : '');
    if (!targetOrderId) return;
    lastMobileReturnSyncAt = now;
    loadOrderById(targetOrderId, { refreshPayment: true, silent: true });
  }

  document.addEventListener('visibilitychange', syncOnMobileAppReturn);
  window.addEventListener('focus', syncOnMobileAppReturn);

  persistCart();
  loadPaymentConfig();

  return {
    addDish(dish, qty = 1, customisations = null, pricingMode = 'individual') {
      const useCombo = pricingMode === 'combo' && getComboItemPrice(dish) !== null;
      const effectiveMode = useCombo ? 'combo' : 'individual';
      if (getEffectiveItemPrice(dish, effectiveMode) === null) {
        if (statusEl) {
          statusEl.textContent = `Price for "${dish.name}" is set by the owner before online ordering.`;
          statusEl.className = 'form-status info';
        }
        return false;
      }
      cartItems = addItemToCart(cartItems, dish, qty, customisations, effectiveMode);
      persistCart();
      refreshQuoteAndRender();
      return true;
    },
    openDrawer,
    closeDrawer,
    openReceipt: openPaymentReceiptModal,
    verifyOrderById(orderId) {
      if (!orderId) return Promise.resolve(null);
      openDrawer();
      return loadOrderById(orderId, { refreshPayment: true });
    },
    trackOrder(order) {
      activeOrder = order;
      openDrawer();
      renderTrackingOrder(order);
      if (order?.id) {
        startOrderPolling(order.id);
      }
      if (order?.paymentMethod === 'razorpay' && order?.paymentStatus === 'pending') {
        loadOrderById(order.id, { refreshPayment: true, silent: true });
      }
    },
    syncTrackedOrder(updatedOrderOrList) {
      if (!activeOrder?.id || !updatedOrderOrList) return;
      const incoming = Array.isArray(updatedOrderOrList)
        ? updatedOrderOrList.find((o) => o?.id === activeOrder.id)
        : updatedOrderOrList?.id === activeOrder.id
          ? updatedOrderOrList
          : null;
      if (!incoming) return;
      const prevKitchen = normalizeTrackingStep(activeOrder.kitchenStatus || activeOrder.status);
      const prevPay = String(activeOrder.paymentStatus || '').toLowerCase();
      activeOrder = { ...activeOrder, ...incoming };
      const nextKitchen = normalizeTrackingStep(activeOrder.kitchenStatus || activeOrder.status);
      const nextPay = String(activeOrder.paymentStatus || '').toLowerCase();
      if (nextPay === 'paid' && prevPay !== 'paid') {
        notifyCustomerOrderEvent(activeOrder, { event: 'payment_completed' });
      }
      if (nextKitchen && nextKitchen !== prevKitchen) {
        notifyCustomerOrderEvent(activeOrder, { event: 'status' });
      }
      renderTrackingOrder(activeOrder);
    },
    setTableNumber(tableLabel, { preferDineIn = true } = {}) {
      activeTableNumber = String(tableLabel || '').trim().slice(0, 24);
      if (activeTableNumber && preferDineIn && orderTypeSelect) {
        orderTypeSelect.value = 'dine_in';
        if (addressGroup) addressGroup.hidden = true;
      }
      syncTableBannerUi();
      refreshQuoteAndRender();
    },
    getTableNumber() {
      return activeTableNumber;
    },
    getCartCount() {
      return getCartTotalCount(cartItems);
    },
  };
}
