import {
  STORAGE_KEY,
  createBookingRecord,
  formatTime12h,
  getTodayDateString,
  parseStoredBookings,
  removeBookingById,
  validateBooking,
} from './booking.js';
import {
  clampSlideIndex,
  getMaxSlideIndex,
  getNextSlideIndex,
  getPrevSlideIndex,
  getTrackOffsetPercent,
  getVisibleCardsCount,
} from './slider.js';
import { mountPier25Scene3D } from './scene-3d.js';
import { mountCourtyardPavilion3D, mountRoasteryOrrery3D } from './scene-3d-extra.js';
import { SCENE_SLIDES, getSceneSlide, stepSlideCursor } from './scene-3d-logic.js';
import {
  acknowledgeQrScanEventInFirestore,
  cancelReservationInFirestore,
  deleteInventoryItemFromFirestore,
  deleteMenuItemFromFirestore,
  ensureUserDocumentsInFirestore,
  getFirebaseAuthUser,
  loadUserDataFromFirestore,
  releaseTableSessionFromFirestore,
  signInWithGooglePopup,
  signOutFirebase,
  subscribeFirebaseAuth,
  subscribeOwnerOrderNotifications,
  subscribeOwnerQrScanNotifications,
  subscribeUserFirestoreData,
  syncEliteGuestToFirestore,
  syncInventoryItemToFirestore,
  syncMenuItemToFirestore,
  syncOrderToFirestore,
  syncQrScanEventToFirestore,
  syncReservationToFirestore,
  syncReviewToFirestore,
  syncTableSessionToFirestore,
  syncUserProfileToFirestore,
  updateOrderStatusInFirestore,
} from './firebase-client.js';
import { formatFirebaseAuthError, mergeUserProfileFromFirestore } from './auth-sync.js';
import {
  createCartController,
  formatINR,
  formatKitchenStatusLabel,
  formatPaymentStatusLabel,
  getComboItemPrice,
  getEffectiveItemPrice,
} from './cart-checkout.js';
import { createAiConciergeController } from './ai-concierge.js';
import { createOwnerDashboardController } from './owner-dashboard.js';
import {
  computeDailySpecialSavingsPct,
  formatDailySpecialRemaining,
  isDailySpecialActive,
} from './daily-specials.js';
import { PUBLIC_SITE_URL, buildTableMenuUrl, parseTableQueryFromSearch, sanitizeMenuOrigin } from './qr-tools.js';
import lottie from 'lottie-web/build/player/lottie_light';
import { getCafeAromaLottieData, getHeroSparklesLottieData } from './lottie-animations.js';
import {
  DEFAULT_DISH_STORIES,
  DEFAULT_MEAL_PLANNER_SETTINGS,
  DEFAULT_OCCASIONS,
  isStoryPublished,
  planTableMeal,
  resolveDishStories,
  resolveOccasionsWithMenu,
} from './meal-planner.js';
import {
  ALLERGY_SAFETY_NOTICE,
  AVOID_PREFERENCE_NOTE,
  COMPARE_MAX_ITEMS,
  COMPARE_MIN_ITEMS,
  buildFactualDishComparison,
  clearCompareSelection,
  pruneCompareSelectionAgainstMenu,
  removeCompareSelection,
  toggleCompareSelection,
} from './dish-compare.js';

let currentUser = null;
let menuItems = [];
let siteSettings = {};
let reviewsList = [];
let activeCategory = 'All';
let activePricingMode = 'individual';
let activeAiMatchedIds = null;
let compareDishIds = [];
let compareTrayNotice = '';
let compareModalAlert = '';
let compareAiState = { status: 'idle', data: null, error: '', code: '' };
let lastFocusedBeforeCompare = null;
let experiencesData = {
  mealPlannerSettings: { ...DEFAULT_MEAL_PLANNER_SETTINGS },
  occasions: [...DEFAULT_OCCASIONS],
  dishStories: DEFAULT_DISH_STORIES.filter(isStoryPublished),
};
let openOccasionDetailSlug = null;
let planBudgetMode = 'total';
let latestMealPlan = null;
let planFormUserEdited = false;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const OPTIMIZED_DIMENSIONS = {
  'community-dining': { width: 960, height: 717, fallbackExt: 'jpg', smWidth: 520, lgWidth: 960 },
  'chef-avatar': { width: 256, height: 256, fallbackExt: 'jpg', smWidth: 160, lgWidth: 256 },
  'chef-main': { width: 800, height: 737, fallbackExt: 'jpg', smWidth: 480, lgWidth: 800 },
  'pillar-ai': { width: 220, height: 166, fallbackExt: 'png', smWidth: 140, lgWidth: 220, hasAlpha: true },
  'pillar-ingredients': { width: 220, height: 218, fallbackExt: 'png', smWidth: 140, lgWidth: 220, hasAlpha: true },
  'pillar-rewards': { width: 220, height: 142, fallbackExt: 'png', smWidth: 140, lgWidth: 220, hasAlpha: true },
};

function renderOptimizedPictureHtml(imageUrl, alt, options = {}) {
  const safeUrl = String(imageUrl || '').trim();
  const safeAlt = escapeHtml(alt);
  const loading = options.eager ? 'eager' : 'lazy';
  const fetchAttr = options.eager ? ' fetchpriority="high"' : '';
  const sizes = escapeHtml(options.sizes || '(max-width: 600px) 92vw, 300px');
  const match = safeUrl.match(/^\/src\/assets\/optimized\/([a-z0-9-]+)\.(avif|webp|jpg|jpeg|png)$/i);

  if (!match) {
    return `<img src="${escapeHtml(safeUrl)}" alt="${safeAlt}" loading="${loading}" decoding="async">`;
  }

  const stem = match[1];
  const dims = OPTIMIZED_DIMENSIONS[stem] || { width: 800, height: 597, fallbackExt: 'jpg', smWidth: 480, lgWidth: 800 };
  const base = `/src/assets/optimized/${stem}`;
  const avifSource = dims.hasAlpha
    ? ''
    : `<source type="image/avif" srcset="${base}-sm.avif ${dims.smWidth}w, ${base}.avif ${dims.lgWidth}w" sizes="${sizes}">\n      `;
  return `
    <picture>
      ${avifSource}<source type="image/webp" srcset="${base}-sm.webp ${dims.smWidth}w, ${base}.webp ${dims.lgWidth}w" sizes="${sizes}">
      <img src="${base}.${dims.fallbackExt}" alt="${safeAlt}" width="${dims.width}" height="${dims.height}" loading="${loading}"${fetchAttr} decoding="async">
    </picture>
  `;
}

function getEffectiveModeForDish(dish, pricingMode = activePricingMode) {
  return pricingMode === 'combo' && getComboItemPrice(dish) !== null ? 'combo' : 'individual';
}

function getPriceMarkup(dish, pricingMode = 'individual') {
  const effectiveMode = getEffectiveModeForDish(dish, pricingMode);
  if (effectiveMode === 'combo') {
    const comboPrice = getComboItemPrice(dish);
    const individual = getEffectiveItemPrice(dish, 'individual');
    const comboCaption = dish.comboLabel ? escapeHtml(dish.comboLabel) : 'Meal Combo Pairing';
    return `
      <span class="price-combo-wrap">
        <span class="price-combo-offer tabular-nums">${formatINR(comboPrice)}</span>
        <span class="price-combo-tag">Combo</span>
        ${individual !== null && comboPrice !== individual ? `<span class="price-strike tabular-nums">${formatINR(individual)}</span>` : ''}
      </span>
      <span class="price-combo-caption">${comboCaption}</span>
    `;
  }

  if (isDailySpecialActive(dish)) {
    const remaining = formatDailySpecialRemaining(dish);
    return `
      <span class="price-offer price-special-offer tabular-nums">${formatINR(dish.dailySpecialPrice)}</span>
      <span class="price-strike tabular-nums">${formatINR(dish.price)}</span>
      <span class="price-special-window tabular-nums">24h Special${remaining ? ` · ${escapeHtml(remaining)}` : ''}</span>
    `;
  }

  const effective = getEffectiveItemPrice(dish, 'individual');
  if (effective === null) {
    return '<span class="price-pending-label">Price Set by Owner</span>';
  }
  if (dish.discountPrice && Number(dish.discountPrice) > 0 && Number(dish.discountPrice) < Number(dish.price)) {
    return `<span class="price-offer tabular-nums">${formatINR(dish.discountPrice)}</span> <span class="price-strike tabular-nums">${formatINR(dish.price)}</span>`;
  }
  return `<span class="price-regular tabular-nums">${formatINR(effective)}</span>`;
}

function renderMenuOverlayBadges(dish) {
  const badges = [];
  if (isDailySpecialActive(dish)) {
    const pct = computeDailySpecialSavingsPct(dish);
    badges.push(`<span class="menu-overlay-badge badge-daily-special">Daily Special${pct > 0 ? ` · ${pct}% Off` : ''}</span>`);
  }
  if (dish.isBestseller || dish.isPopular) {
    badges.push('<span class="menu-overlay-badge badge-bestseller">Bestseller</span>');
  }
  if (dish.isNewArrival || dish.isNew) {
    badges.push('<span class="menu-overlay-badge badge-new">New</span>');
  }
  if (dish.isRecommended) {
    badges.push('<span class="menu-overlay-badge badge-recommended">Recommended</span>');
  }
  if (badges.length === 0) return '';
  return `<div class="menu-card-badges" aria-hidden="true">${badges.join('')}</div>`;
}

function getDietaryMarkHtml(dish) {
  const isNonVeg = dish?.dietaryType === 'non-veg';
  const label = isNonVeg ? 'Non-Veg' : 'Veg';
  return `<span class="dietary-mark ${isNonVeg ? 'is-nonveg' : 'is-veg'}" title="${label}" aria-label="${label}"><span></span></span>`;
}

function getHighlightMeta(dish) {
  const flags = [];
  if (isDailySpecialActive(dish)) {
    const remaining = formatDailySpecialRemaining(dish);
    flags.push(remaining ? `24h Daily Special (${remaining})` : '24h Daily Special');
  }
  if (dish.isBestseller || dish.isPopular) flags.push('Bestseller');
  if (dish.isNewArrival || dish.isNew) flags.push('New Arrival');
  if (dish.isRecommended) flags.push('Recommended');
  if (dish.stockStatus === 'low_stock') flags.push('Limited Batch');
  if (dish.available === false || dish.stockStatus === 'out_of_stock') flags.push('Unavailable');
  return flags;
}

function isOrderable(dish, pricingMode = 'individual') {
  return (
    getEffectiveItemPrice(dish, pricingMode) !== null &&
    dish.available !== false &&
    dish.stockStatus !== 'out_of_stock'
  );
}

const SESSION_TOKEN_KEY = 'pier25_session_token';

function getStoredSessionToken() {
  try {
    return window.localStorage.getItem(SESSION_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

function setStoredSessionToken(token) {
  try {
    if (token) {
      window.localStorage.setItem(SESSION_TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

async function apiFetch(url, options = {}) {
  const token = getStoredSessionToken();
  const response = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
    ...options,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && token && !url.startsWith('/api/auth/')) {
      setStoredSessionToken('');
    }
    const err = new Error(payload?.error || `Request failed (${response.status})`);
    err.status = response.status;
    err.code = payload?.code || '';
    throw err;
  }
  return payload;
}

// Header Search & Mobile Navigation
const searchicon1 = document.querySelector('#searchicon1');
const search1 = document.querySelector('#searchinput1');
if (searchicon1 && search1) {
  searchicon1.addEventListener('click', () => {
    search1.style.display = 'flex';
    searchicon1.style.display = 'none';
  });
}

const searchicon2 = document.querySelector('#searchicon2');
const search2 = document.querySelector('#searchinput2');
if (searchicon2 && search2) {
  searchicon2.addEventListener('click', () => {
    search2.style.display = 'flex';
    searchicon2.style.display = 'none';
  });
}

const bar = document.querySelector('.fa-bars');
const cross = document.querySelector('#hdcross');
const headerbar = document.querySelector('.headerbar');

function closeMobileNav() {
  if (!headerbar || !cross) return;
  cross.style.display = 'none';
  headerbar.style.right = '-100%';
}

if (bar && cross && headerbar) {
  bar.addEventListener('click', () => {
    setTimeout(() => {
      cross.style.display = 'block';
    }, 180);
    headerbar.style.right = '0%';
  });
  cross.addEventListener('click', closeMobileNav);
}

// Desktop "Experiences" Navigation Dropdown
const navExpDropdown = document.querySelector('#nav-experiences-dropdown');
const navExpBtn = document.querySelector('#nav-experiences-btn');
const navExpMenu = document.querySelector('#nav-experiences-menu');

function setExperiencesDropdownOpen(isOpen) {
  if (!navExpBtn || !navExpMenu) return;
  navExpBtn.setAttribute('aria-expanded', String(Boolean(isOpen)));
  navExpMenu.hidden = !isOpen;
}

navExpBtn?.addEventListener('click', (event) => {
  event.stopPropagation();
  const isCurrentlyOpen = navExpBtn.getAttribute('aria-expanded') === 'true';
  setExperiencesDropdownOpen(!isCurrentlyOpen);
});

navExpMenu?.querySelectorAll('a[href^="#"]').forEach((link) => {
  link.addEventListener('click', (event) => {
    const targetId = link.getAttribute('href');
    setExperiencesDropdownOpen(false);
    if (targetId && targetId.length > 1) {
      const targetEl = document.querySelector(targetId);
      if (targetEl) {
        event.preventDefault();
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (window.history?.replaceState) {
          window.history.replaceState(null, '', targetId);
        }
      }
    }
  });
});

document.addEventListener('click', (event) => {
  if (navExpDropdown && !navExpDropdown.contains(event.target)) {
    setExperiencesDropdownOpen(false);
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    setExperiencesDropdownOpen(false);
    if (dishModal && !dishModal.hidden) {
      dishModal.hidden = true;
      return;
    }
    if (compareModalEl && !compareModalEl.hidden) {
      closeCompareModal();
    }
  }
});

// Cart, AI Concierge, and Owner Controllers
const cartController = createCartController({
  apiFetch,
  getUser: () => currentUser,
  onUserUpdated: (updated) => {
    currentUser = updated;
    updateAuthHeaderUI();
  },
  onOrderCompleted: (order) => {
    syncOrderToFirestore(order).catch(() => {});
    if (currentUser) loadProfileOrders();
    loadEliteGuestsLeaderboard();
    ownerController.refreshTableNotifications?.();
  },
  onCartChanged: (count) => {
    document.querySelectorAll('[data-cart-count]').forEach((el) => {
      el.textContent = String(count);
    });
  },
  getSettings: () => siteSettings,
  getMenuItems: () => menuItems,
});

function generateUniqueQrScanId() {
  return `SCAN-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

const aiController = createAiConciergeController({
  apiFetch,
  getMenuItems: () => menuItems,
  getSessionToken: getStoredSessionToken,
  onOpenDish: (dishId) => {
    aiController.closeDrawer();
    openDishModal(dishId);
  },
  onAddToCart: (dish, quantity = 1, selectedCustomisations = null) => {
    if (cartController.addDish(dish, quantity, selectedCustomisations || undefined)) {
      aiController.closeDrawer();
      cartController.openDrawer();
    } else {
      aiController.closeDrawer();
      openDishModal(dish.id);
    }
  },
  onCompareDishes: (ids) => {
    openComparisonWithIds(ids);
  },
  onTableQrScanned: async (parsed) => {
    const scanId = generateUniqueQrScanId();
    const res = await apiFetch('/api/tables/qr-scan', {
      method: 'POST',
      body: JSON.stringify({
        scanId,
        qrCodeId: parsed.qrCodeId || '',
        qrPayload: parsed.raw || '',
        tableLabel: parsed.tableLabel,
        guestName: currentUser?.displayName || 'Walk-In QR Guest',
        source: 'qr_scanner',
      }),
    });
    if (res?.session) {
      syncTableSessionToFirestore(res.session).catch(() => {});
    }
    if (res?.scanEvent) {
      syncQrScanEventToFirestore(res.scanEvent).catch(() => {});
    }
    ownerController.refreshTableNotifications?.();
    const nextUrl = buildTableMenuUrl({
      origin: sanitizeMenuOrigin(siteSettings?.publicSiteUrl || window.location?.origin || PUBLIC_SITE_URL),
      tableLabel: parsed.tableLabel,
      qrCodeId: res?.mapping?.qrCodeId || parsed.qrCodeId || '',
      orderType: 'dine_in',
      sectionHash: '#interactive-menu',
    });
    try {
      const parsedUrl = new URL(nextUrl);
      window.history?.replaceState({}, '', `${parsedUrl.pathname}${parsedUrl.search}${parsedUrl.hash}`);
      applyTableSessionFromUrl(parsedUrl.search, parsedUrl.hash, {
        scrollToMenu: false,
        registerCheckIn: false,
      });
    } catch {
      cartController.setTableNumber(parsed.tableLabel);
      aiController.setActiveTableSeat(parsed.tableLabel);
    }
    return res;
  },
});

const ownerController = createOwnerDashboardController({
  apiFetch,
  getMenuItems: () => menuItems,
  onMenuMutated: async () => {
    await loadMenuCatalog();
  },
  onMenuSyncToFirestore: async (item) => {
    await syncMenuItemToFirestore(item);
  },
  onMenuDeleteFromFirestore: async (itemId) => {
    await deleteMenuItemFromFirestore(itemId);
  },
  onInventorySyncToFirestore: async (item) => {
    await syncInventoryItemToFirestore(item);
  },
  onInventoryDeleteFromFirestore: async (itemId) => {
    await deleteInventoryItemFromFirestore(itemId);
  },
  onReservationsMutated: async () => {
    await loadReservations();
  },
  onExperiencesMutated: async () => {
    await loadExperiences();
  },
  onTableSessionSyncToFirestore: async (session) => {
    await syncTableSessionToFirestore(session);
  },
  onTableReleaseFromFirestore: async (tableId) => {
    await releaseTableSessionFromFirestore(tableId);
  },
  onAcknowledgeQrScanToFirestore: async (scanId) => {
    await acknowledgeQrScanEventInFirestore(scanId);
  },
  onOrderMutated: (updatedOrder) => {
    cartController.syncTrackedOrder?.(updatedOrder);
    if (currentUser) loadProfileOrders();
  },
  onOrderStatusSyncToFirestore: async (orderId, nextStatus) => {
    await updateOrderStatusInFirestore(orderId, nextStatus);
  },
  onOpenTablePreview: (url) => {
    try {
      const parsed = new URL(url, window.location.origin);
      window.history.replaceState({}, '', `${parsed.pathname}${parsed.search}${parsed.hash}`);
      applyTableSessionFromUrl(parsed.search, parsed.hash, { scrollToMenu: true, registerCheckIn: true });
    } catch {
      document.querySelector('#interactive-menu')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  },
  onRequireOwnerAuth: () => {
    currentUser = null;
    setStoredSessionToken('');
    updateAuthHeaderUI();
    openAuthModal({ ownerPrompt: true });
  },
});

document.querySelector('#open-cart-btn')?.addEventListener('click', () => {
  aiController.closeDrawer();
  cartController.openDrawer();
});
document.querySelector('#open-cart-mb')?.addEventListener('click', () => {
  closeMobileNav();
  aiController.closeDrawer();
  cartController.openDrawer();
});
document.querySelector('#open-ai-btn')?.addEventListener('click', () => {
  cartController.closeDrawer();
  aiController.openDrawer('chat');
});
document.querySelector('#open-ai-mb')?.addEventListener('click', () => {
  closeMobileNav();
  cartController.closeDrawer();
  aiController.openDrawer('chat');
});
document.querySelector('#hero-ai-btn')?.addEventListener('click', () => {
  cartController.closeDrawer();
  aiController.openDrawer('chat');
});
document.querySelector('#open-visual-search-btn')?.addEventListener('click', () => {
  cartController.closeDrawer();
  aiController.openDrawer('visual');
});
document.querySelector('#drawer-backdrop')?.addEventListener('click', () => {
  cartController.closeDrawer();
  aiController.closeDrawer();
});

// Dish Detail Modal with Customisation Options & INR Pricing
const dishModal = document.querySelector('#dish-modal');
const dishModalContent = document.querySelector('#dish-modal-content');
document.querySelector('#close-dish-modal')?.addEventListener('click', () => {
  if (dishModal) dishModal.hidden = true;
});

function openDishModal(dishId) {
  const dish = menuItems.find((m) => m.id === dishId);
  if (!dish || !dishModal || !dishModalContent) return;

  const itemMode = getEffectiveModeForDish(dish, activePricingMode);
  const canOrder = isOrderable(dish, itemMode);
  const effectivePrice = getEffectiveItemPrice(dish, itemMode);
  const customGroups = Array.isArray(dish.customisationOptions) ? dish.customisationOptions : [];
  const highlights = getHighlightMeta(dish);

  dishModalContent.innerHTML = `
    <div class="dish-detail-grid">
      ${renderOptimizedPictureHtml(dish.imageUrl, dish.name, { eager: true, sizes: '(max-width: 600px) 88vw, 320px' })}
      <div class="dish-detail-info">
        <p class="eyebrow">
          ${getDietaryMarkHtml(dish)}
          ${escapeHtml(dish.category)}${dish.subcategory ? ` · ${escapeHtml(dish.subcategory)}` : ''} · ${dish.prepMinutes || 10} mins · ${dish.calories || 250} kcal
        </p>
        <h3 id="dish-modal-title">${escapeHtml(dish.name)}</h3>
        <div class="dish-detail-price">${getPriceMarkup(dish, itemMode)}</div>
        <p>${escapeHtml(dish.description)}</p>
        <p class="menu-card-tags">
          ${[...new Set([...highlights, ...(dish.dietaryTags || [])])].map(escapeHtml).join(' · ') || 'House Favorite'} · ${dish.rating || 4.8}★
        </p>
        <h4>Ingredients</h4>
        <ul class="ingredients-list">
          ${(dish.ingredients || ['Chef Signature Spices']).map((ing) => `<li>${escapeHtml(ing)}</li>`).join('')}
        </ul>
        ${
          customGroups.length > 0
            ? `<div class="customisation-box">
                <h4>Customise Your Order</h4>
                ${customGroups
                  .map(
                    (group, gIdx) => `
                  <div class="customisation-group">
                    <span class="customisation-label">${escapeHtml(group.name)}</span>
                    <div class="customisation-choices">
                      ${(group.choices || [])
                        .map(
                          (choice, cIdx) => `
                        <label class="custom-choice-chip">
                          <input type="radio" name="dish-cust-${gIdx}" value="${escapeHtml(choice)}" data-cust-group="${escapeHtml(group.name)}" ${cIdx === 0 ? 'checked' : ''}>
                          <span>${escapeHtml(choice)}</span>
                        </label>`
                        )
                        .join('')}
                    </div>
                  </div>`
                  )
                  .join('')}
              </div>`
            : ''
        }
        <div class="hero-actions">
          <button type="button" class="btn-forest" id="modal-add-to-cart" ${canOrder ? '' : 'disabled'}>
            ${
              dish.available === false || dish.stockStatus === 'out_of_stock'
                ? 'Currently Unavailable'
                : effectivePrice === null
                  ? 'Price Set by Owner'
                  : itemMode === 'combo'
                    ? `Add Combo · ${formatINR(effectivePrice)}`
                    : `Add to Order · ${formatINR(effectivePrice)}`
            }
          </button>
          <button type="button" class="btn-outline-sm" id="modal-ask-ai">Ask AI Pairing</button>
        </div>
      </div>
    </div>
  `;

  dishModalContent.querySelector('#modal-add-to-cart')?.addEventListener('click', () => {
    const selectedCustomisations = {};
    dishModalContent.querySelectorAll('input[data-cust-group]:checked').forEach((input) => {
      const gName = input.getAttribute('data-cust-group');
      if (gName) selectedCustomisations[gName] = input.value;
    });
    const added = cartController.addDish(
      dish,
      1,
      Object.keys(selectedCustomisations).length > 0 ? selectedCustomisations : null,
      itemMode
    );
    if (added) {
      dishModal.hidden = true;
      aiController.closeDrawer();
      cartController.openDrawer();
    }
  });

  dishModalContent.querySelector('#modal-ask-ai')?.addEventListener('click', () => {
    dishModal.hidden = true;
    cartController.closeDrawer();
    aiController.openDrawer('chat');
  });

  dishModal.hidden = false;
}

// Curated Coffee, Croissants & Bakery Collection Sections (9 Customer Website Sections)
const cafeNavEl = document.querySelector('#cafe-section-nav');
const cafeSectionsEl = document.querySelector('#coffee-croissant-sections');

const CAFE_SECTION_SPECS = [
  {
    id: 'sec-bestselling-coffees',
    title: 'Bestselling Coffees',
    subtitle: 'Signature espresso & cold coffee favorites loved by Pier 25 guests',
    match: (m) => m.category === 'Coffee' && (m.isBestseller || m.isPopular),
  },
  {
    id: 'sec-hot-coffee',
    title: 'Hot Coffee',
    subtitle: 'Single-origin espresso extractions and velvety micro-foam classics',
    match: (m) => (m.category === 'Coffee' || m.category === 'Beverages') && m.showcaseSection === 'Hot Coffee',
  },
  {
    id: 'sec-cold-coffee',
    title: 'Cold Coffee',
    subtitle: '18-hour slow-steeped cold brew, Vietnamese phin brew, and iced pours',
    match: (m) => m.category === 'Coffee' && m.showcaseSection === 'Cold Coffee',
  },
  {
    id: 'sec-speciality-coffee',
    title: 'Speciality Coffee',
    subtitle: 'House-crafted caramel, Madagascar vanilla, Piedmont hazelnut & Spanish lattes',
    match: (m) => m.category === 'Coffee' && m.showcaseSection === 'Speciality Coffee',
  },
  {
    id: 'sec-classic-croissants',
    title: 'Classic Croissants',
    subtitle: '27-layer European cultured butter viennoiserie baked golden daily',
    match: (m) => m.category === 'Croissants' && m.showcaseSection === 'Classic Croissants',
  },
  {
    id: 'sec-chocolate-nut-croissants',
    title: 'Chocolate & Nut Croissants',
    subtitle: '70% Belgian couverture chocolate, roasted almond, pistachio & Nutella folds',
    match: (m) => m.category === 'Croissants' && m.showcaseSection === 'Chocolate & Nut Croissants',
  },
  {
    id: 'sec-fruit-croissants',
    title: 'Fruit Croissants',
    subtitle: 'Fresh Mahabaleshwar strawberry diplomat & wild blueberry compote pastries',
    match: (m) => m.category === 'Croissants' && m.showcaseSection === 'Fruit Croissants',
  },
  {
    id: 'sec-savory-croissants',
    title: 'Savory Croissants',
    subtitle: 'Aged cheddar, roasted garlic butter, cream cheese, chicken & mushroom croissants',
    match: (m) => m.category === 'Croissants' && m.showcaseSection === 'Savory Croissants',
  },
  {
    id: 'sec-bakery-desserts',
    title: 'Bakery & Desserts',
    subtitle: 'Small-batch muffins, cinnamon rolls, fudge brownies, cheesecake, tiramisu & danishes',
    match: (m) => m.category === 'Bakery & Desserts' || m.showcaseSection === 'Bakery & Desserts',
  },
];

function buildCompareButtonHtml(dish) {
  const isSelected = compareDishIds.includes(dish.id);
  const label = isSelected ? 'Compared ✓' : 'Compare';
  const ariaLabel = isSelected
    ? `Remove ${dish.name} from comparison`
    : `Compare ${dish.name}`;
  return `<button type="button" class="btn-outline-sm btn-compare-sm${isSelected ? ' is-compared' : ''}" data-compare-dish="${escapeHtml(dish.id)}" aria-pressed="${String(isSelected)}" aria-label="${escapeHtml(ariaLabel)}"><i class="fa-solid fa-scale-balanced" aria-hidden="true"></i> <span>${label}</span></button>`;
}

function createShowcaseCard(dish) {
  const card = document.createElement('article');
  const unavailable = dish.available === false || dish.stockStatus === 'out_of_stock';
  const canOrder = isOrderable(dish);
  const hasCustom = Array.isArray(dish.customisationOptions) && dish.customisationOptions.length > 0;
  const highlights = getHighlightMeta(dish);

  card.className = `cafe-item-card${unavailable ? ' is-unavailable' : ''}`;
  card.innerHTML = `
    <div class="cafe-card-media" data-open-dish="${escapeHtml(dish.id)}">
      ${renderOptimizedPictureHtml(dish.imageUrl, dish.name, { sizes: '(max-width: 600px) 92vw, 280px' })}
    </div>
    <div class="cafe-card-body">
      <div class="cafe-card-meta">
        ${getDietaryMarkHtml(dish)}
        <span>${escapeHtml(dish.subcategory || dish.category)}</span>
        <span>· ${dish.prepMinutes || 5}m</span>
        ${highlights.length ? `<span class="cafe-card-highlight">· ${escapeHtml(highlights[0])}</span>` : ''}
      </div>
      <h4 data-open-dish="${escapeHtml(dish.id)}">${escapeHtml(dish.name)}</h4>
      <p class="cafe-card-desc">${escapeHtml(dish.description)}</p>
      <p class="cafe-card-ing">${escapeHtml((dish.ingredients || []).slice(0, 3).join(' · '))}</p>
      <div class="cafe-card-foot">
        <div class="cafe-card-price">${getPriceMarkup(dish, 'individual')}</div>
        <div class="cafe-card-actions">
          ${buildCompareButtonHtml(dish)}
          <button type="button" class="btn-outline-sm" data-open-dish="${escapeHtml(dish.id)}">${hasCustom ? 'Customise' : 'Details'}</button>
          ${
            canOrder
              ? `<button type="button" class="btn-gold-sm" data-add-dish="${escapeHtml(dish.id)}">+ Add</button>`
              : ''
          }
        </div>
      </div>
    </div>
  `;

  card.querySelectorAll('[data-open-dish]').forEach((el) => {
    el.addEventListener('click', () => openDishModal(dish.id));
  });

  card.querySelector('[data-compare-dish]')?.addEventListener('click', () => {
    handleToggleCompareDish(dish.id);
  });

  card.querySelector('[data-add-dish]')?.addEventListener('click', () => {
    if (cartController.addDish(dish, 1, null, 'individual')) {
      cartController.openDrawer();
    }
  });

  return card;
}

function renderCafeShowcaseSections() {
  if (!cafeSectionsEl || !cafeNavEl) return;
  cafeNavEl.innerHTML = '';
  cafeSectionsEl.innerHTML = '';

  const populated = CAFE_SECTION_SPECS.map((spec) => ({
    ...spec,
    items: menuItems.filter(spec.match),
  })).filter((sec) => sec.items.length > 0);

  for (const sec of populated) {
    const navLink = document.createElement('a');
    navLink.href = `#${sec.id}`;
    navLink.className = 'cafe-nav-link';
    navLink.textContent = sec.title;
    cafeNavEl.appendChild(navLink);

    const block = document.createElement('section');
    block.className = 'cafe-sub-section';
    block.id = sec.id;
    block.innerHTML = `
      <div class="cafe-sub-head">
        <div>
          <h3>${escapeHtml(sec.title)}</h3>
          <p>${escapeHtml(sec.subtitle)}</p>
        </div>
        <span class="cafe-count tabular-nums">${sec.items.length} ${sec.items.length === 1 ? 'item' : 'items'}</span>
      </div>
      <div class="cafe-cards-grid"></div>
    `;

    const grid = block.querySelector('.cafe-cards-grid');
    for (const item of sec.items) {
      grid.appendChild(createShowcaseCard(item));
    }
    cafeSectionsEl.appendChild(block);
  }
}

// Interactive Menu Catalog & Filters (Unified Food Items)
const tableSessionBannerEl = document.querySelector('#table-session-banner');
const dailySpecialsShowcaseEl = document.querySelector('#daily-specials-showcase');
const categoryTabsEl = document.querySelector('#menu-category-tabs');
const subcategoryFilterEl = document.querySelector('#menu-subcategory-filter');
const vegFilterEl = document.querySelector('#menu-veg-filter');
const highlightFilterEl = document.querySelector('#menu-highlight-filter');
const menuGridEl = document.querySelector('#menu-catalog-grid');
const searchInputEl = document.querySelector('#menu-search-input');
const dietaryFilterEl = document.querySelector('#menu-dietary-filter');
const sortSelectEl = document.querySelector('#menu-sort-select');
const aiSearchBannerEl = document.querySelector('#ai-search-banner');

function applyTableSessionFromUrl(
  searchStr = window.location.search,
  hashStr = window.location.hash,
  { scrollToMenu = false, registerCheckIn = true } = {}
) {
  const parsed = parseTableQueryFromSearch(searchStr, hashStr);
  if (parsed.hasTable) {
    cartController.setTableNumber(parsed.tableLabel);
    aiController.setActiveTableSeat(parsed.tableLabel);
    if (registerCheckIn) {
      let scanId = '';
      try {
        const key = `p25_qr_scan_${parsed.tableId || parsed.tableLabel}`;
        scanId = window.sessionStorage?.getItem(key) || generateUniqueQrScanId();
        window.sessionStorage?.setItem(key, scanId);
      } catch {
        scanId = generateUniqueQrScanId();
      }
      apiFetch('/api/tables/qr-scan', {
        method: 'POST',
        body: JSON.stringify({
          scanId,
          qrCodeId: parsed.qrCodeId || '',
          qrPayload: searchStr,
          tableLabel: parsed.tableLabel,
          guestName: currentUser?.displayName || 'Walk-In QR Guest',
          source: 'qr_link',
        }),
      })
        .then((res) => {
          if (res?.session) syncTableSessionToFirestore(res.session).catch(() => {});
          if (res?.scanEvent) syncQrScanEventToFirestore(res.scanEvent).catch(() => {});
          ownerController.refreshTableNotifications?.();
        })
        .catch(() => {});
    }
    if (tableSessionBannerEl) {
      tableSessionBannerEl.hidden = false;
      tableSessionBannerEl.innerHTML = `
        <div class="table-session-copy">
          <span class="table-session-tag"><i class="fa-solid fa-qrcode"></i> QR Table Order</span>
          <strong>Serving ${escapeHtml(parsed.tableLabel)} · Dine-In Express Ordering</strong>
          <span>Your checkout is pre-configured for direct table service at Pier 25.</span>
        </div>
        <div class="table-session-actions">
          <button type="button" class="btn-gold-sm" id="table-banner-cart-btn">View Table Basket</button>
          <button type="button" class="btn-outline-sm" id="clear-table-session-btn">Switch Mode</button>
        </div>
      `;
      tableSessionBannerEl.querySelector('#table-banner-cart-btn')?.addEventListener('click', () => {
        cartController.openDrawer();
      });
      tableSessionBannerEl.querySelector('#clear-table-session-btn')?.addEventListener('click', () => {
        cartController.setTableNumber('');
        aiController.setActiveTableSeat('');
        tableSessionBannerEl.hidden = true;
        tableSessionBannerEl.innerHTML = '';
        if (window.history?.replaceState) {
          window.history.replaceState({}, '', `${window.location.pathname}${window.location.hash || ''}`);
        }
      });
    }
    if (scrollToMenu) {
      document.querySelector('#interactive-menu')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  } else {
    aiController.setActiveTableSeat('');
    if (tableSessionBannerEl) {
      tableSessionBannerEl.hidden = true;
      tableSessionBannerEl.innerHTML = '';
    }
  }
  return parsed;
}

function renderDailySpecialsShowcase() {
  if (!dailySpecialsShowcaseEl) return;
  const activeSpecials = menuItems.filter((m) => isDailySpecialActive(m) && m.available !== false);
  if (activeSpecials.length === 0) {
    dailySpecialsShowcaseEl.hidden = true;
    dailySpecialsShowcaseEl.innerHTML = '';
    return;
  }

  dailySpecialsShowcaseEl.hidden = false;
  dailySpecialsShowcaseEl.innerHTML = `
    <div class="daily-specials-head">
      <div>
        <p class="eyebrow">24-Hour Chef Window · Limited Time Offers</p>
        <h3>Today&rsquo;s <span>Daily Specials</span></h3>
      </div>
      <span class="daily-specials-sub tabular-nums">${activeSpecials.length} ${activeSpecials.length === 1 ? 'dish' : 'dishes'} featuring 24h promotional pricing</span>
    </div>
    <div class="daily-specials-grid"></div>
  `;

  const gridEl = dailySpecialsShowcaseEl.querySelector('.daily-specials-grid');
  for (const dish of activeSpecials) {
    const remaining = formatDailySpecialRemaining(dish) || 'Limited 24h';
    const pct = computeDailySpecialSavingsPct(dish);
    const canOrder = isOrderable(dish, 'individual');
    const card = document.createElement('article');
    card.className = 'daily-special-card';
    card.innerHTML = `
      <div class="daily-special-media" data-open-dish="${escapeHtml(dish.id)}">
        ${renderOptimizedPictureHtml(dish.imageUrl, dish.name, { sizes: '(max-width: 600px) 90vw, 240px' })}
        <span class="menu-overlay-badge badge-daily-special tabular-nums">${pct}% Off · ${escapeHtml(remaining)}</span>
      </div>
      <div class="daily-special-body">
        <div class="cafe-card-meta">
          ${getDietaryMarkHtml(dish)}
          <span>${escapeHtml(dish.category)}</span>
          <span>· ${dish.prepMinutes || 10}m</span>
        </div>
        <h4 data-open-dish="${escapeHtml(dish.id)}">${escapeHtml(dish.name)}</h4>
        <p>${escapeHtml(dish.description)}</p>
        <div class="daily-special-foot">
          <div class="daily-special-prices">
            <span class="price-offer price-special-offer tabular-nums">${formatINR(dish.dailySpecialPrice)}</span>
            <span class="price-strike tabular-nums">${formatINR(dish.price)}</span>
          </div>
          <div class="daily-special-actions">
            ${buildCompareButtonHtml(dish)}
            <button type="button" class="btn-outline-sm" data-open-dish="${escapeHtml(dish.id)}">Details</button>
            ${canOrder ? `<button type="button" class="btn-forest btn-sm-inline" data-add-special="${escapeHtml(dish.id)}">+ Add</button>` : ''}
          </div>
        </div>
      </div>
    `;
    card.querySelectorAll('[data-open-dish]').forEach((el) => {
      el.addEventListener('click', () => openDishModal(dish.id));
    });
    card.querySelector('[data-compare-dish]')?.addEventListener('click', () => {
      handleToggleCompareDish(dish.id);
    });
    card.querySelector('[data-add-special]')?.addEventListener('click', () => {
      if (cartController.addDish(dish, 1, null, 'individual')) {
        cartController.openDrawer();
      }
    });
    gridEl.appendChild(card);
  }
}

function renderCategoryTabs() {
  if (!categoryTabsEl) return;
  const preferredOrder = ['All', 'Coffee', 'Croissants', 'Bakery & Desserts'];
  const allCats = [...new Set(menuItems.map((m) => m.category))];
  const orderedCats = [
    ...preferredOrder.filter((c) => c === 'All' || allCats.includes(c)),
    ...allCats.filter((c) => !preferredOrder.includes(c)),
  ];

  categoryTabsEl.innerHTML = '';
  for (const cat of orderedCats) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = cat === activeCategory ? 'cat-tab-btn active' : 'cat-tab-btn';
    btn.textContent = cat;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(cat === activeCategory));
    btn.addEventListener('click', () => {
      activeCategory = cat;
      renderCategoryTabs();
      populateSubcategoryFilter();
      renderMenuCatalog();
    });
    categoryTabsEl.appendChild(btn);
  }
}

function populateSubcategoryFilter() {
  if (!subcategoryFilterEl) return;
  const currentVal = subcategoryFilterEl.value;
  const pool = activeCategory === 'All' ? menuItems : menuItems.filter((m) => m.category === activeCategory);
  const subs = [...new Set(pool.map((m) => m.subcategory).filter(Boolean))];
  subcategoryFilterEl.innerHTML = '<option value="all">All Subcategories</option>';
  for (const sub of subs) {
    const opt = document.createElement('option');
    opt.value = sub;
    opt.textContent = sub;
    subcategoryFilterEl.appendChild(opt);
  }
  subcategoryFilterEl.value = subs.includes(currentVal) ? currentVal : 'all';
}

const pricingModeBtns = document.querySelectorAll('[data-pricing-mode]');
pricingModeBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const nextMode = btn.getAttribute('data-pricing-mode') === 'combo' ? 'combo' : 'individual';
    if (nextMode === activePricingMode) return;
    activePricingMode = nextMode;
    pricingModeBtns.forEach((b) => {
      const isSelected = b.getAttribute('data-pricing-mode') === activePricingMode;
      b.classList.toggle('active', isSelected);
      b.setAttribute('aria-pressed', String(isSelected));
    });
    renderMenuCatalog();
    if (compareModalEl && !compareModalEl.hidden) {
      compareAiState = { status: 'idle', data: null, error: '', code: '' };
      renderCompareModal();
    }
  });
});

function renderMenuCatalog() {
  if (!menuGridEl) return;
  const q = (searchInputEl?.value || '').trim().toLowerCase();
  const subcat = subcategoryFilterEl?.value || 'all';
  const vegType = vegFilterEl?.value || 'all';
  const highlight = highlightFilterEl?.value || 'all';
  const dietary = dietaryFilterEl?.value || 'all';
  const sortBy = sortSelectEl?.value || 'featured';

  let list = [...menuItems];
  if (activeAiMatchedIds) {
    const set = new Set(activeAiMatchedIds);
    list = list.filter((m) => set.has(m.id));
  }
  if (activeCategory !== 'All') {
    list = list.filter((m) => m.category === activeCategory);
  }
  if (subcat !== 'all') {
    list = list.filter((m) => m.subcategory === subcat);
  }
  if (vegType !== 'all') {
    list = list.filter((m) => (m.dietaryType === 'non-veg' ? 'non-veg' : 'veg') === vegType);
  }
  if (highlight === 'daily-special') {
    list = list.filter((m) => isDailySpecialActive(m));
  } else if (highlight === 'bestseller') {
    list = list.filter((m) => m.isBestseller || m.isPopular);
  } else if (highlight === 'new') {
    list = list.filter((m) => m.isNewArrival || m.isNew);
  } else if (highlight === 'recommended') {
    list = list.filter((m) => m.isRecommended);
  }
  if (dietary !== 'all') {
    list = list.filter((m) => (m.dietaryTags || []).includes(dietary));
  }
  if (q && !activeAiMatchedIds) {
    list = list.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        (m.subcategory || '').toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        (m.ingredients || []).some((ing) => ing.toLowerCase().includes(q))
    );
  }

  if (sortBy === 'price-asc') {
    list.sort(
      (a, b) =>
        (getEffectiveItemPrice(a, getEffectiveModeForDish(a, activePricingMode)) ?? Infinity) -
        (getEffectiveItemPrice(b, getEffectiveModeForDish(b, activePricingMode)) ?? Infinity)
    );
  } else if (sortBy === 'price-desc') {
    list.sort(
      (a, b) =>
        (getEffectiveItemPrice(b, getEffectiveModeForDish(b, activePricingMode)) ?? -1) -
        (getEffectiveItemPrice(a, getEffectiveModeForDish(a, activePricingMode)) ?? -1)
    );
  } else if (sortBy === 'prep-asc') {
    list.sort((a, b) => (a.prepMinutes || 15) - (b.prepMinutes || 15));
  }

  menuGridEl.innerHTML = '';
  if (list.length === 0) {
    menuGridEl.innerHTML = `<div class="empty-state"><p>No dishes match these filters. Try clearing your search or asking the AI Food Concierge.</p></div>`;
    return;
  }

  for (const dish of list) {
    const itemMode = getEffectiveModeForDish(dish, activePricingMode);
    const canOrder = isOrderable(dish, itemMode);
    const unavailable = dish.available === false || dish.stockStatus === 'out_of_stock';
    const highlights = getHighlightMeta(dish);
    const card = document.createElement('article');
    card.className = `menu-card${unavailable ? ' is-unavailable' : ''}`;
    card.innerHTML = `
      <div class="menu-card-media" data-open-dish="${escapeHtml(dish.id)}">
        ${renderOptimizedPictureHtml(dish.imageUrl, dish.name, { sizes: '(max-width: 600px) 92vw, 280px' })}
        ${renderMenuOverlayBadges(dish)}
      </div>
      <div class="menu-card-body">
        <div class="menu-card-meta">
          ${getDietaryMarkHtml(dish)}
          <span>${escapeHtml(dish.subcategory || dish.category)}</span>
          <span>· ${dish.prepMinutes || 10}m</span>
          <span>· ${dish.rating || 4.8}★</span>
        </div>
        <h3 data-open-dish="${escapeHtml(dish.id)}">${escapeHtml(dish.name)}</h3>
        <p class="menu-card-desc">${escapeHtml(dish.description)}</p>
        <p class="menu-card-tags">${[...new Set([...highlights, ...(dish.dietaryTags || [])])].map(escapeHtml).join(' · ') || 'House Special'}</p>
        <div class="menu-card-footer">
          <div class="menu-card-price">${getPriceMarkup(dish, itemMode)}</div>
          <div class="menu-card-actions">
            ${buildCompareButtonHtml(dish)}
            <button type="button" class="btn-outline-sm" data-open-dish="${escapeHtml(dish.id)}">Details</button>
            ${
              canOrder
                ? `<button type="button" class="btn-gold-sm" data-add-dish="${escapeHtml(dish.id)}">${itemMode === 'combo' ? '+ Combo' : '+ Add'}</button>`
                : ''
            }
          </div>
        </div>
      </div>
    `;
    card.querySelectorAll('[data-open-dish]').forEach((el) => {
      el.addEventListener('click', () => openDishModal(dish.id));
    });
    card.querySelector('[data-compare-dish]')?.addEventListener('click', () => {
      handleToggleCompareDish(dish.id);
    });
    card.querySelector('[data-add-dish]')?.addEventListener('click', () => {
      if (cartController.addDish(dish, 1, null, itemMode)) {
        cartController.openDrawer();
      }
    });
    menuGridEl.appendChild(card);
  }
}

function syncStaticShowcasePrices() {
  const byId = new Map(menuItems.map((m) => [m.id, m]));
  document.querySelectorAll('[data-dish-id]').forEach((el) => {
    const dish = byId.get(el.getAttribute('data-dish-id'));
    if (!dish) return;
    const priceEl = el.querySelector('.item-price, .fav-price, .new-food-price');
    if (priceEl) priceEl.innerHTML = getPriceMarkup(dish, 'individual');
  });
}

async function loadMenuCatalog() {
  try {
    const res = await apiFetch('/api/menu');
    menuItems = res.items || [];
    siteSettings = res.settings || {};
    const pruned = pruneCompareSelectionAgainstMenu(compareDishIds, menuItems);
    if (pruned.removedIds.length > 0) {
      compareDishIds = pruned.ids;
      compareAiState = { status: 'idle', data: null, error: '', code: '' };
      compareTrayNotice = 'A previously selected dish is no longer on the menu and was removed from your comparison.';
      compareModalAlert = compareTrayNotice;
    }
    renderCafeShowcaseSections();
    renderDailySpecialsShowcase();
    renderCategoryTabs();
    populateSubcategoryFilter();
    renderMenuCatalog();
    syncStaticShowcasePrices();
    syncCompareCardButtons();
    renderCompareTray();
    if (compareModalEl && !compareModalEl.hidden) {
      renderCompareModal();
    }
    populateReviewDishes();
    renderOccasionsSection();
    renderDishStoriesSection();
    if (latestMealPlan) runMealPlan({ silentScroll: true });
  } catch {
    menuItems = [];
  }
}

// ============================================================================
// Help Me Choose: Dish Comparison Tray, Factual Comparison & AI Explanation
// ============================================================================
const compareTrayEl = document.querySelector('#compare-tray');
const compareTrayCountEl = document.querySelector('#compare-tray-count');
const compareTrayChipsEl = document.querySelector('#compare-tray-chips');
const compareTrayMsgEl = document.querySelector('#compare-tray-message');
const compareTrayClearBtn = document.querySelector('#compare-tray-clear');
const compareTrayOpenBtn = document.querySelector('#compare-tray-open');

const compareModalEl = document.querySelector('#compare-modal');
const compareModalTitleEl = document.querySelector('#compare-modal-title');
const compareCloseBtn = document.querySelector('#close-compare-modal');
const compareModalAlertEl = document.querySelector('#compare-modal-alert');
const compareDishesGridEl = document.querySelector('#compare-dishes-grid');
const compareCheckoutRulesEl = document.querySelector('#compare-checkout-rules');
const compareModalClearBtn = document.querySelector('#compare-modal-clear-btn');
const comparePrefFormEl = document.querySelector('#compare-preferences-form');
const comparePrefBudgetEl = document.querySelector('#compare-pref-budget');
const comparePrefSpiceEl = document.querySelector('#compare-pref-spice');
const comparePrefAvoidEl = document.querySelector('#compare-pref-avoid');
const comparePrefQuestionEl = document.querySelector('#compare-pref-question');
const compareAiSubmitBtn = document.querySelector('#compare-ai-submit-btn');
const compareAiOutputEl = document.querySelector('#compare-ai-output');

function syncCompareCardButtons() {
  const selectedSet = new Set(compareDishIds);
  const byId = new Map(menuItems.map((m) => [m.id, m]));
  document.querySelectorAll('[data-compare-dish]').forEach((btn) => {
    const id = btn.getAttribute('data-compare-dish');
    if (!id) return;
    const isSelected = selectedSet.has(id);
    const dish = byId.get(id);
    btn.classList.toggle('is-compared', isSelected);
    btn.setAttribute('aria-pressed', String(isSelected));
    btn.setAttribute(
      'aria-label',
      isSelected
        ? `Remove ${dish?.name || 'dish'} from comparison`
        : `Compare ${dish?.name || 'dish'}`
    );
    const labelEl = btn.querySelector('span');
    if (labelEl) {
      labelEl.textContent = isSelected ? 'Compared ✓' : 'Compare';
    }
  });
}

function renderCompareTray() {
  if (!compareTrayEl) return;
  if (compareDishIds.length === 0) {
    compareTrayEl.hidden = true;
    document.body.classList.remove('has-compare-tray');
    if (compareTrayChipsEl) compareTrayChipsEl.innerHTML = '';
    if (compareTrayMsgEl) {
      compareTrayMsgEl.textContent = '';
      compareTrayMsgEl.classList.remove('is-warning');
    }
    return;
  }

  compareTrayEl.hidden = false;
  document.body.classList.add('has-compare-tray');

  if (compareTrayCountEl) {
    compareTrayCountEl.textContent = `${compareDishIds.length}/${COMPARE_MAX_ITEMS} selected`;
  }

  const byId = new Map(menuItems.map((m) => [m.id, m]));
  if (compareTrayChipsEl) {
    compareTrayChipsEl.innerHTML = '';
    for (const id of compareDishIds) {
      const dish = byId.get(id);
      const chip = document.createElement('span');
      chip.className = 'compare-tray-chip';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'compare-tray-chip-name';
      nameSpan.textContent = dish?.name || id;

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'compare-tray-chip-rm';
      rmBtn.setAttribute('aria-label', `Remove ${dish?.name || 'dish'} from comparison`);
      rmBtn.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
      rmBtn.addEventListener('click', () => handleRemoveCompareDish(id));

      chip.append(nameSpan, rmBtn);
      compareTrayChipsEl.appendChild(chip);
    }
  }

  const isWarning = Boolean(compareTrayNotice);
  if (compareTrayMsgEl) {
    compareTrayMsgEl.classList.toggle('is-warning', isWarning);
    if (compareTrayNotice) {
      compareTrayMsgEl.textContent = compareTrayNotice;
    } else if (compareDishIds.length < COMPARE_MIN_ITEMS) {
      compareTrayMsgEl.textContent = 'Select 1 more dish to compare side by side.';
    } else {
      compareTrayMsgEl.textContent = `Ready to compare ${compareDishIds.length} dishes.`;
    }
  }

  if (compareTrayOpenBtn) {
    const canCompare = compareDishIds.length >= COMPARE_MIN_ITEMS;
    compareTrayOpenBtn.disabled = !canCompare;
    compareTrayOpenBtn.textContent = canCompare
      ? `Compare (${compareDishIds.length})`
      : 'Compare Dishes';
  }
}

function renderCompareAiOutput() {
  if (!compareAiOutputEl) return;
  compareAiOutputEl.innerHTML = '';

  const hasEnough = compareDishIds.length >= COMPARE_MIN_ITEMS;
  if (!hasEnough) {
    const note = document.createElement('p');
    note.className = 'compare-ai-placeholder';
    note.textContent = 'Select at least 2 dishes to ask for an AI comparison explanation.';
    compareAiOutputEl.appendChild(note);
    return;
  }

  if (compareAiState.status === 'idle') {
    const hint = document.createElement('p');
    hint.className = 'compare-ai-placeholder';
    hint.textContent =
      'Click "Help Me Choose" above to get a short preference-based explanation grounded in the verified menu data.';
    compareAiOutputEl.appendChild(hint);
    return;
  }

  if (compareAiState.status === 'loading') {
    const box = document.createElement('div');
    box.className = 'compare-ai-status-card is-loading';
    const spinner = document.createElement('i');
    spinner.className = 'fa-solid fa-spinner fa-spin';
    spinner.setAttribute('aria-hidden', 'true');
    const txt = document.createElement('span');
    txt.textContent = 'Reviewing live Pier 25 menu details against your preferences...';
    box.append(spinner, txt);
    compareAiOutputEl.appendChild(box);
    return;
  }

  if (compareAiState.status === 'error') {
    const errBox = document.createElement('div');
    errBox.className = 'compare-ai-status-card is-error';
    const textWrap = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent =
      compareAiState.code === 'AI_UNAVAILABLE'
        ? 'AI Comparison Temporarily Unavailable'
        : compareAiState.code === 'AI_TIMEOUT'
          ? 'Comparison Request Timed Out'
          : compareAiState.code === 'RATE_LIMITED'
            ? 'Too Many Requests'
            : 'Could Not Complete AI Comparison';
    const msg = document.createElement('p');
    msg.textContent = compareAiState.error || 'Please review the factual comparison above or retry shortly.';
    textWrap.append(title, msg);

    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.id = 'compare-ai-retry-btn';
    retryBtn.className = 'btn-outline-sm';
    retryBtn.textContent = 'Retry';
    retryBtn.addEventListener('click', () => {
      submitCompareAiRequest();
    });

    errBox.append(textWrap, retryBtn);
    compareAiOutputEl.appendChild(errBox);
    return;
  }

  const ai = compareAiState.data;
  if (!ai) return;

  const card = document.createElement('article');
  card.className = 'compare-ai-result-card';

  const head = document.createElement('div');
  head.className = 'compare-ai-result-head';
  const headingTitle = document.createElement('h4');
  headingTitle.textContent = 'Based on your preferences & Pier 25 menu';
  head.appendChild(headingTitle);

  const summaryP = document.createElement('p');
  summaryP.className = 'compare-ai-summary';
  summaryP.textContent = ai.summary;
  card.append(head, summaryP);

  const matchedDish = ai.bestFitDishId
    ? menuItems.find((m) => m.id === ai.bestFitDishId)
    : null;

  if (matchedDish && isOrderable(matchedDish, getEffectiveModeForDish(matchedDish, activePricingMode))) {
    const fitBox = document.createElement('div');
    fitBox.className = 'compare-ai-fit-box';

    const fitCopy = document.createElement('div');
    const fitBadge = document.createElement('span');
    fitBadge.className = 'compare-ai-fit-label';
    fitBadge.textContent = 'Possible Best Fit';
    const fitName = document.createElement('strong');
    fitName.textContent = matchedDish.name;
    const fitReason = document.createElement('p');
    fitReason.textContent = ai.bestFitReason || 'Appears to align closest with your stated preferences.';
    fitCopy.append(fitBadge, fitName, fitReason);

    const fitBtn = document.createElement('button');
    fitBtn.type = 'button';
    fitBtn.className = 'btn-gold-sm';
    fitBtn.textContent = 'View Dish';
    fitBtn.addEventListener('click', () => {
      openDishModal(matchedDish.id);
    });

    fitBox.append(fitCopy, fitBtn);
    card.appendChild(fitBox);
  } else if (ai.noFitReason) {
    const noFitBox = document.createElement('div');
    noFitBox.className = 'compare-ai-nofit-box';
    const noFitTitle = document.createElement('strong');
    noFitTitle.textContent = 'No exact match found';
    const noFitCopy = document.createElement('p');
    noFitCopy.textContent = ai.noFitReason;
    noFitBox.append(noFitTitle, noFitCopy);
    card.appendChild(noFitBox);
  }

  const sections = [
    { heading: 'Main Differences', items: ai.keyDifferences || [] },
    { heading: 'Trade-Offs to Consider', items: ai.tradeOffs || [] },
    { heading: 'Confirm With Restaurant Staff', items: ai.missingInfoToConfirm || [] },
  ];

  const colsGrid = document.createElement('div');
  colsGrid.className = 'compare-ai-bullets-grid';
  for (const sec of sections) {
    if (!sec.items.length) continue;
    const col = document.createElement('div');
    col.className = 'compare-ai-bullet-col';
    const h5 = document.createElement('h5');
    h5.textContent = sec.heading;
    const ul = document.createElement('ul');
    for (const itemText of sec.items) {
      const li = document.createElement('li');
      li.textContent = itemText;
      ul.appendChild(li);
    }
    col.append(h5, ul);
    colsGrid.appendChild(col);
  }
  if (colsGrid.childNodes.length > 0) {
    card.appendChild(colsGrid);
  }

  const safetyP = document.createElement('p');
  safetyP.className = 'compare-ai-safety-note';
  safetyP.textContent = ai.safetyNotice || ALLERGY_SAFETY_NOTICE;
  card.appendChild(safetyP);

  compareAiOutputEl.appendChild(card);
}

function renderCompareModal() {
  if (!compareModalEl || !compareDishesGridEl) return;

  if (compareModalAlertEl) {
    if (compareModalAlert) {
      compareModalAlertEl.hidden = false;
      compareModalAlertEl.textContent = compareModalAlert;
    } else if (compareDishIds.length < COMPARE_MIN_ITEMS) {
      compareModalAlertEl.hidden = false;
      compareModalAlertEl.textContent =
        compareDishIds.length === 0
          ? 'Your comparison selection is cleared. Pick 2 or 3 dishes from the menu to compare.'
          : 'Select at least 1 more dish from the menu to compare side by side.';
    } else {
      compareModalAlertEl.hidden = true;
      compareModalAlertEl.textContent = '';
    }
  }

  const comparison = buildFactualDishComparison(menuItems, compareDishIds, {
    pricingMode: activePricingMode,
    settings: siteSettings,
  });

  if (compareCheckoutRulesEl) {
    compareCheckoutRulesEl.textContent = comparison.checkoutRules.summaryText;
  }

  if (compareAiSubmitBtn) {
    compareAiSubmitBtn.disabled =
      comparison.dishes.length < COMPARE_MIN_ITEMS || compareAiState.status === 'loading';
  }

  compareDishesGridEl.innerHTML = '';
  compareDishesGridEl.setAttribute('data-compare-count', String(comparison.dishes.length));

  for (const dish of comparison.dishes) {
    const liveDish = menuItems.find((m) => m.id === dish.id);
    const card = document.createElement('article');
    card.className = `compare-dish-card${dish.orderable ? '' : ' is-unavailable'}`;
    card.setAttribute('data-compare-card', dish.id);

    const mediaWrap = document.createElement('div');
    mediaWrap.className = 'compare-dish-media';
    const img = document.createElement('img');
    img.src = dish.imageUrl || '';
    img.alt = dish.name;
    img.loading = 'eager';
    img.decoding = 'async';
    const imgFallback = document.createElement('div');
    imgFallback.className = 'compare-photo-fallback';
    imgFallback.hidden = Boolean(dish.imageUrl);
    imgFallback.textContent = 'Photo unavailable';
    img.addEventListener('error', () => {
      img.hidden = true;
      imgFallback.hidden = false;
    });
    if (!dish.imageUrl) img.hidden = true;

    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'compare-card-remove';
    rmBtn.setAttribute('aria-label', `Remove ${dish.name} from comparison`);
    rmBtn.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i> Remove';
    rmBtn.addEventListener('click', () => handleRemoveCompareDish(dish.id));

    mediaWrap.append(img, imgFallback, rmBtn);

    const body = document.createElement('div');
    body.className = 'compare-dish-body';

    const topRow = document.createElement('div');
    topRow.className = 'compare-dish-top';
    const availBadge = document.createElement('span');
    availBadge.className = `compare-avail-badge ${
      dish.isSoldOut || dish.isPricePending
        ? 'is-soldout'
        : dish.isLimitedStock
          ? 'is-limited'
          : 'is-available'
    }`;
    availBadge.textContent = dish.availabilityLabel;

    const dietSpan = document.createElement('span');
    dietSpan.className = 'compare-diet-label';
    dietSpan.innerHTML = `${getDietaryMarkHtml({ dietaryType: dish.dietaryType })} <span>${escapeHtml(dish.dietaryTypeLabel)}</span>`;
    topRow.append(dietSpan, availBadge);

    const title = document.createElement('h3');
    title.className = 'compare-dish-name';
    title.textContent = dish.name;

    const priceRow = document.createElement('div');
    priceRow.className = 'compare-dish-price tabular-nums';
    if (liveDish) {
      priceRow.innerHTML = getPriceMarkup(liveDish, dish.pricingMode);
    } else {
      priceRow.textContent = dish.priceDisplay;
    }

    const desc = document.createElement('p');
    desc.className = 'compare-dish-desc';
    desc.textContent = dish.description;

    const specsDl = document.createElement('dl');
    specsDl.className = 'compare-specs-list';
    const specs = [
      { label: 'Classification', value: dish.dietaryTypeLabel, provided: Boolean(dish.dietaryType) },
      { label: 'Ingredients', value: dish.ingredientsText, provided: dish.ingredientsProvided },
      { label: 'Spice Level', value: dish.spiceLevel, provided: dish.spiceLevelProvided },
      { label: 'Portion / Serving', value: dish.servingGuidance, provided: dish.servingGuidanceProvided },
      { label: 'Dietary & Tags', value: dish.dietaryTagsText, provided: dish.dietaryTagsProvided },
      { label: 'Allergens', value: dish.allergenInfo, provided: dish.allergenInfoProvided },
    ];
    for (const sp of specs) {
      const row = document.createElement('div');
      row.className = 'compare-spec-row';
      const dt = document.createElement('dt');
      dt.textContent = sp.label;
      const dd = document.createElement('dd');
      dd.className = sp.provided ? '' : 'is-unprovided';
      dd.textContent = sp.value;
      row.append(dt, dd);
      specsDl.appendChild(row);
    }

    body.append(topRow, title, priceRow, desc, specsDl);

    if (dish.hasCustomisations && dish.orderable) {
      const custWrap = document.createElement('div');
      custWrap.className = 'compare-cust-box';
      const custHeading = document.createElement('span');
      custHeading.className = 'compare-cust-title';
      custHeading.textContent = 'Required Customisations';
      custWrap.appendChild(custHeading);

      for (const group of dish.customisationGroups) {
        const label = document.createElement('label');
        label.className = 'compare-cust-field';
        const labelText = document.createElement('span');
        labelText.textContent = group.name;
        const select = document.createElement('select');
        select.setAttribute('data-compare-cust-group', group.name);
        for (const choice of group.choices) {
          const opt = document.createElement('option');
          opt.value = choice;
          opt.textContent = choice;
          select.appendChild(opt);
        }
        label.append(labelText, select);
        custWrap.appendChild(label);
      }
      body.appendChild(custWrap);
    }

    const actions = document.createElement('div');
    actions.className = 'compare-dish-actions';

    const viewBtn = document.createElement('button');
    viewBtn.type = 'button';
    viewBtn.className = 'btn-outline-sm';
    viewBtn.textContent = 'View Details';
    viewBtn.addEventListener('click', () => openDishModal(dish.id));
    actions.appendChild(viewBtn);

    if (dish.hasCustomisations) {
      const custBtn = document.createElement('button');
      custBtn.type = 'button';
      custBtn.className = 'btn-outline-sm';
      custBtn.textContent = 'Customise';
      custBtn.addEventListener('click', () => openDishModal(dish.id));
      actions.appendChild(custBtn);
    }

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn-gold-sm';
    addBtn.disabled = !dish.orderable || !liveDish;
    addBtn.textContent = dish.isSoldOut
      ? 'Sold Out'
      : dish.isPricePending
        ? 'Price Pending'
        : dish.pricingMode === 'combo'
          ? 'Add Combo'
          : 'Add to Cart';

    addBtn.addEventListener('click', () => {
      if (!liveDish || !dish.orderable) return;
      const selectedCustomisations = {};
      card.querySelectorAll('select[data-compare-cust-group]').forEach((sel) => {
        const gName = sel.getAttribute('data-compare-cust-group');
        if (gName && sel.value) selectedCustomisations[gName] = sel.value;
      });
      const added = cartController.addDish(
        liveDish,
        1,
        Object.keys(selectedCustomisations).length > 0 ? selectedCustomisations : null,
        dish.pricingMode
      );
      if (added) {
        if (compareModalEl) compareModalEl.hidden = true;
        document.body.classList.remove('is-compare-modal-open');
        cartController.openDrawer();
      }
    });

    actions.appendChild(addBtn);
    body.appendChild(actions);
    card.append(mediaWrap, body);
    compareDishesGridEl.appendChild(card);
  }

  renderCompareAiOutput();
}

function openCompareModal(triggerEl = null) {
  if (!compareModalEl || compareDishIds.length < COMPARE_MIN_ITEMS) return;
  lastFocusedBeforeCompare = triggerEl || document.activeElement;
  compareModalAlert = '';
  compareModalEl.hidden = false;
  document.body.classList.add('is-compare-modal-open');
  renderCompareModal();
  if (compareModalTitleEl) {
    compareModalTitleEl.focus({ preventScroll: true });
  } else {
    compareCloseBtn?.focus({ preventScroll: true });
  }
}

function openComparisonWithIds(ids = [], triggerEl = null) {
  const pruned = pruneCompareSelectionAgainstMenu(ids, menuItems);
  if (pruned.ids.length < COMPARE_MIN_ITEMS) return false;
  compareDishIds = pruned.ids.slice(0, 3);
  compareTrayNotice = '';
  compareModalAlert = '';
  compareAiState = { status: 'idle', data: null, error: '', code: '' };
  syncCompareCardButtons();
  renderCompareTray();
  aiController.closeDrawer();
  openCompareModal(triggerEl);
  return true;
}

function closeCompareModal() {
  if (!compareModalEl || compareModalEl.hidden) return;
  compareModalEl.hidden = true;
  document.body.classList.remove('is-compare-modal-open');
  if (lastFocusedBeforeCompare && typeof lastFocusedBeforeCompare.focus === 'function' && lastFocusedBeforeCompare.isConnected) {
    lastFocusedBeforeCompare.focus({ preventScroll: true });
  }
  lastFocusedBeforeCompare = null;
}

function handleToggleCompareDish(dishId) {
  const result = toggleCompareSelection(compareDishIds, dishId);
  compareDishIds = result.ids;
  if (result.action === 'limit_reached') {
    compareTrayNotice = result.message;
  } else {
    compareTrayNotice = '';
    compareModalAlert = '';
    compareAiState = { status: 'idle', data: null, error: '', code: '' };
  }
  syncCompareCardButtons();
  renderCompareTray();
  if (compareModalEl && !compareModalEl.hidden) {
    renderCompareModal();
  }
}

function handleRemoveCompareDish(dishId) {
  compareDishIds = removeCompareSelection(compareDishIds, dishId);
  compareTrayNotice = '';
  compareModalAlert = '';
  compareAiState = { status: 'idle', data: null, error: '', code: '' };
  syncCompareCardButtons();
  renderCompareTray();
  if (compareModalEl && !compareModalEl.hidden) {
    renderCompareModal();
  }
}

function handleClearCompareSelection() {
  compareDishIds = clearCompareSelection();
  compareTrayNotice = '';
  compareModalAlert = '';
  compareAiState = { status: 'idle', data: null, error: '', code: '' };
  syncCompareCardButtons();
  renderCompareTray();
  if (compareModalEl && !compareModalEl.hidden) {
    closeCompareModal();
  }
}

async function submitCompareAiRequest() {
  if (compareDishIds.length < COMPARE_MIN_ITEMS) {
    compareAiState = {
      status: 'error',
      data: null,
      code: 'INVALID_SELECTION',
      error: 'Please select 2 or 3 dishes to compare before asking the AI helper.',
    };
    renderCompareAiOutput();
    return;
  }

  const rawBudget = String(comparePrefBudgetEl?.value || '').trim();
  if (rawBudget) {
    const parsedBudget = Number(rawBudget);
    if (!Number.isFinite(parsedBudget) || parsedBudget <= 0 || parsedBudget > 100000) {
      compareAiState = {
        status: 'error',
        data: null,
        code: 'INVALID_PREFERENCES',
        error: 'Enter a positive budget per dish in ₹ (up to ₹1,00,000), or leave budget blank.',
      };
      renderCompareAiOutput();
      return;
    }
  }

  compareAiState = { status: 'loading', data: null, error: '', code: '' };
  if (compareAiSubmitBtn) compareAiSubmitBtn.disabled = true;
  renderCompareAiOutput();

  try {
    const payload = await apiFetch('/api/ai/compare', {
      method: 'POST',
      body: JSON.stringify({
        itemIds: compareDishIds,
        pricingMode: activePricingMode,
        preferences: {
          budgetPerDishINR: rawBudget ? Number(rawBudget) : null,
          preferredSpice: comparePrefSpiceEl?.value || 'any',
          avoidIngredients: String(comparePrefAvoidEl?.value || '').trim(),
          question: String(comparePrefQuestionEl?.value || '').trim(),
        },
      }),
    });

    compareAiState = {
      status: 'success',
      data: payload.aiAnalysis || null,
      error: '',
      code: '',
    };
  } catch (err) {
    if (err?.code === 'DISH_NOT_FOUND') {
      const pruned = pruneCompareSelectionAgainstMenu(compareDishIds, menuItems);
      if (pruned.removedIds.length > 0) {
        compareDishIds = pruned.ids;
        syncCompareCardButtons();
        renderCompareTray();
      }
      compareModalAlert = err.message;
    }
    compareAiState = {
      status: 'error',
      data: null,
      error: err?.message || 'Unable to generate AI comparison explanation right now.',
      code: err?.code || 'REQUEST_FAILED',
    };
  } finally {
    if (compareAiSubmitBtn) {
      compareAiSubmitBtn.disabled = compareDishIds.length < COMPARE_MIN_ITEMS;
    }
    if (compareModalEl && !compareModalEl.hidden) {
      renderCompareModal();
    } else {
      renderCompareAiOutput();
    }
  }
}

compareTrayOpenBtn?.addEventListener('click', () => openCompareModal(compareTrayOpenBtn));
compareTrayClearBtn?.addEventListener('click', handleClearCompareSelection);
compareModalClearBtn?.addEventListener('click', handleClearCompareSelection);
compareCloseBtn?.addEventListener('click', closeCompareModal);
compareModalEl?.addEventListener('click', (event) => {
  if (event.target === compareModalEl) {
    closeCompareModal();
  }
});
compareModalEl?.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab' || compareModalEl.hidden) return;
  const focusable = [...compareModalEl.querySelectorAll(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
  )].filter((el) => el.offsetParent !== null);
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});
comparePrefFormEl?.addEventListener('submit', (event) => {
  event.preventDefault();
  submitCompareAiRequest();
});

// ============================================================================
// Pier 25 Experiences: Choose Your Occasion, Plan My Table, Dish Stories
// ============================================================================
const occasionsGridEl = document.querySelector('#occasions-grid');
const occasionDetailEl = document.querySelector('#occasion-detail-panel');
const planTableForm = document.querySelector('#plan-table-form');
const planGroupSizeEl = document.querySelector('#plan-group-size');
const planOccasionSelectEl = document.querySelector('#plan-occasion');
const planBudgetEl = document.querySelector('#plan-budget');
const planDietaryEl = document.querySelector('#plan-dietary');
const planBudgetModeBtns = document.querySelectorAll('[data-budget-mode]');
const planStatusEl = document.querySelector('#plan-table-status');
const planResultsEl = document.querySelector('#plan-table-results');
const dishStoriesGridEl = document.querySelector('#dish-stories-grid');

function setPlanBudgetMode(mode) {
  planBudgetMode = mode === 'per_person' ? 'per_person' : 'total';
  planBudgetModeBtns.forEach((btn) => {
    const isSelected = btn.getAttribute('data-budget-mode') === planBudgetMode;
    btn.classList.toggle('active', isSelected);
    btn.setAttribute('aria-pressed', String(isSelected));
  });
}

planBudgetModeBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    planFormUserEdited = true;
    setPlanBudgetMode(btn.getAttribute('data-budget-mode'));
    runMealPlan();
  });
});

function syncPlanFormBoundsAndOptions() {
  const cfg = experiencesData.mealPlannerSettings || DEFAULT_MEAL_PLANNER_SETTINGS;
  if (planGroupSizeEl) {
    planGroupSizeEl.min = String(cfg.minGroupSize || 1);
    planGroupSizeEl.max = String(cfg.maxGroupSize || 20);
    if (!planFormUserEdited) {
      planGroupSizeEl.value = String(cfg.defaultGroupSize || 2);
    }
  }
  if (planBudgetEl) {
    planBudgetEl.min = String(cfg.minBudget || 150);
    planBudgetEl.max = String(cfg.maxBudget || 25000);
    if (!planFormUserEdited) {
      planBudgetEl.value = String(cfg.defaultBudget || 900);
    }
  }
  if (planOccasionSelectEl) {
    const prev = planOccasionSelectEl.value;
    const occasions = experiencesData.occasions || [];
    planOccasionSelectEl.innerHTML = occasions
      .map((occ) => `<option value="${escapeHtml(occ.slug)}">${escapeHtml(occ.title)}</option>`)
      .join('');
    if (occasions.some((o) => o.slug === prev)) {
      planOccasionSelectEl.value = prev;
    }
  }
}

function renderOccasionDetailPanel() {
  if (!occasionDetailEl) return;
  if (!openOccasionDetailSlug) {
    occasionDetailEl.hidden = true;
    occasionDetailEl.innerHTML = '';
    return;
  }

  const occasions = resolveOccasionsWithMenu(experiencesData.occasions || [], menuItems);
  const occ = occasions.find((o) => o.slug === openOccasionDetailSlug || o.id === openOccasionDetailSlug);
  if (!occ) {
    occasionDetailEl.hidden = true;
    occasionDetailEl.innerHTML = '';
    return;
  }

  const dishesHtml = (occ.dishes || [])
    .map((d) => {
      const liveDish = menuItems.find((m) => m.id === d.id);
      const priceMarkup = liveDish
        ? getPriceMarkup(liveDish, 'individual')
        : d.effectivePrice
          ? `<span class="price-regular tabular-nums">${formatINR(d.effectivePrice)}</span>`
          : '<span class="price-pending-label">Price Pending</span>';
      const canAdd = liveDish ? isOrderable(liveDish, 'individual') : Boolean(d.effectivePrice && d.available);
      return `
        <div class="occasion-dish-chip">
          <div class="occasion-dish-info">
            <div class="occasion-dish-name-row">
              ${getDietaryMarkHtml(d)}
              <strong>${escapeHtml(d.name)}</strong>
            </div>
            <div class="occasion-dish-price">${priceMarkup}</div>
          </div>
          <div class="occasion-dish-actions">
            <button type="button" class="btn-outline-sm" data-occ-view-dish="${escapeHtml(d.id)}">View</button>
            ${
              canAdd
                ? `<button type="button" class="btn-gold-sm" data-occ-add-dish="${escapeHtml(d.id)}">+ Add</button>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  occasionDetailEl.hidden = false;
  occasionDetailEl.innerHTML = `
    <div class="occasion-detail-card">
      <div class="occasion-detail-media">
        <img src="${escapeHtml(occ.imageUrl)}" alt="${escapeHtml(occ.title)} dining setting at Pier 25" loading="lazy" decoding="async">
      </div>
      <div class="occasion-detail-body">
        <div class="occasion-detail-top">
          <div>
            <p class="eyebrow">${escapeHtml(occ.seatingZone || 'Courtyard & Main Dining')}</p>
            <h3>${escapeHtml(occ.title)}</h3>
            <p class="occasion-detail-tagline">${escapeHtml(occ.tagline)}</p>
          </div>
          <button type="button" class="modal-close" id="close-occasion-detail-btn" aria-label="Close ${escapeHtml(occ.title)} details">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <p class="occasion-detail-copy">${escapeHtml(occ.detailDescription || occ.summary)}</p>

        <div class="occasion-detail-specs">
          <div class="occasion-spec-box">
            <span>Ideal Group</span>
            <strong class="tabular-nums">${occ.recommendedGroupSize} Guests</strong>
          </div>
          <div class="occasion-spec-box">
            <span>Suggested Budget</span>
            <strong class="tabular-nums">${formatINR(occ.suggestedBudget)}</strong>
          </div>
          <div class="occasion-spec-box">
            <span>Recommended Window</span>
            <strong>${escapeHtml(occ.bestTime || 'All Day')}</strong>
          </div>
        </div>

        <div class="occasion-dishes-block">
          <h4>Curated Menu Highlights</h4>
          <div class="occasion-dishes-grid">
            ${dishesHtml || '<p class="muted-empty">Dishes curated live from our seasonal menu.</p>'}
          </div>
        </div>

        <div class="occasion-detail-actions">
          <button type="button" class="btn-forest" id="occ-plan-meal-btn">
            <i class="fa-solid fa-table-list" aria-hidden="true"></i> Plan This Meal
          </button>
          <button type="button" class="white-btn" id="occ-book-enquire-btn">
            <i class="fa-solid fa-calendar-check" aria-hidden="true"></i> Book / Enquire for ${occ.recommendedGroupSize} Guests
          </button>
        </div>
      </div>
    </div>
  `;

  occasionDetailEl.querySelector('#close-occasion-detail-btn')?.addEventListener('click', () => {
    openOccasionDetailSlug = null;
    renderOccasionsSection();
  });

  occasionDetailEl.querySelectorAll('[data-occ-view-dish]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dishId = btn.getAttribute('data-occ-view-dish');
      if (dishId) openDishModal(dishId);
    });
  });

  occasionDetailEl.querySelectorAll('[data-occ-add-dish]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dishId = btn.getAttribute('data-occ-add-dish');
      const dish = menuItems.find((m) => m.id === dishId);
      if (dish && cartController.addDish(dish, 1, null, 'individual')) {
        cartController.openDrawer();
      }
    });
  });

  occasionDetailEl.querySelector('#occ-plan-meal-btn')?.addEventListener('click', () => {
    planFormUserEdited = true;
    if (planOccasionSelectEl) planOccasionSelectEl.value = occ.slug;
    if (planGroupSizeEl) planGroupSizeEl.value = String(occ.recommendedGroupSize || 2);
    if (planBudgetEl) planBudgetEl.value = String(occ.suggestedBudget || 900);
    setPlanBudgetMode('total');
    document.querySelector('#plan-my-table')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    runMealPlan();
  });

  occasionDetailEl.querySelector('#occ-book-enquire-btn')?.addEventListener('click', () => {
    const partyEl = document.querySelector('#booking-party-size');
    const nameEl = document.querySelector('#booking-name');
    if (partyEl) partyEl.value = String(occ.recommendedGroupSize || 2);
    document.querySelector('#book-table')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (nameEl) {
      setTimeout(() => nameEl.focus({ preventScroll: true }), 260);
    }
  });
}

function renderOccasionsSection() {
  if (!occasionsGridEl) return;
  const occasions = resolveOccasionsWithMenu(experiencesData.occasions || [], menuItems);
  occasionsGridEl.innerHTML = '';

  if (occasions.length === 0) {
    occasionsGridEl.innerHTML = '<p class="muted-empty">Occasions are being updated by Pier 25 culinary team.</p>';
    renderOccasionDetailPanel();
    return;
  }

  for (const occ of occasions) {
    const isActive = openOccasionDetailSlug === occ.slug || openOccasionDetailSlug === occ.id;
    const card = document.createElement('article');
    card.className = `occasion-card${isActive ? ' is-selected' : ''}`;
    card.setAttribute('data-occasion-slug', occ.slug);
    card.innerHTML = `
      <div class="occasion-card-media">
        <img src="${escapeHtml(occ.imageUrl)}" alt="${escapeHtml(occ.title)} at Pier 25" loading="lazy" decoding="async">
        <span class="occasion-card-tag tabular-nums">${occ.recommendedGroupSize} Guests · ~${formatINR(occ.suggestedBudget)}</span>
      </div>
      <div class="occasion-card-body">
        <p class="occasion-card-eyebrow">${escapeHtml(occ.seatingZone || 'Pier 25 Courtyard')}</p>
        <h3>${escapeHtml(occ.title)}</h3>
        <p class="occasion-card-tagline">${escapeHtml(occ.tagline)}</p>
        <p class="occasion-card-summary">${escapeHtml(occ.summary)}</p>
        <div class="occasion-card-foot">
          <span class="occasion-dish-count tabular-nums">${(occ.dishes || []).length} curated pairings</span>
          <button
            type="button"
            class="${isActive ? 'btn-forest btn-sm-inline' : 'btn-gold-sm'}"
            data-select-occasion="${escapeHtml(occ.slug)}"
            aria-expanded="${String(isActive)}"
          >
            ${isActive ? 'Viewing Details' : 'Explore Occasion'}
          </button>
        </div>
      </div>
    `;

    card.querySelector('[data-select-occasion]')?.addEventListener('click', () => {
      openOccasionDetailSlug = isActive ? null : occ.slug;
      renderOccasionsSection();
      if (openOccasionDetailSlug && occasionDetailEl) {
        occasionDetailEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });

    occasionsGridEl.appendChild(card);
  }

  renderOccasionDetailPanel();
}

function renderMealPlanResults(plan) {
  if (!planResultsEl) return;

  if (!plan || !plan.ok) {
    planResultsEl.innerHTML = `
      <div class="plan-empty-notice">
        <i class="fa-solid fa-circle-info" aria-hidden="true"></i>
        <div>
          <strong>Adjust Plan Parameters</strong>
          <p>${escapeHtml(plan?.error || 'Enter a valid group size and ₹ budget to generate recommendations.')}</p>
        </div>
      </div>
    `;
    return;
  }

  const totals = plan.totals;
  const rowsHtml = plan.items
    .map((item) => {
      const liveDish = menuItems.find((m) => m.id === item.id);
      const canAdd = liveDish ? isOrderable(liveDish, 'individual') : true;
      return `
        <li class="plan-dish-row">
          <img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)}" class="plan-dish-thumb" loading="lazy" decoding="async">
          <div class="plan-dish-meta">
            <div class="plan-dish-title-row">
              ${getDietaryMarkHtml(item)}
              <strong>${escapeHtml(item.name)}</strong>
              ${item.isDailySpecialActive ? '<span class="plan-special-pill">24h Special</span>' : ''}
            </div>
            <small>${escapeHtml(item.reason || item.category)} · ${item.quantity} × ${formatINR(item.unitPrice)}</small>
          </div>
          <div class="plan-dish-right">
            <strong class="tabular-nums">${formatINR(item.lineTotal)}</strong>
            <div class="plan-dish-btns">
              <button type="button" class="btn-outline-sm" data-plan-view-dish="${escapeHtml(item.id)}" aria-label="View ${escapeHtml(item.name)}">Details</button>
              ${
                canAdd
                  ? `<button type="button" class="btn-gold-sm" data-plan-add-dish="${escapeHtml(item.id)}" data-plan-qty="${item.quantity}">+ Add</button>`
                  : ''
              }
            </div>
          </div>
        </li>
      `;
    })
    .join('');

  planResultsEl.innerHTML = `
    <div class="plan-results-header">
      <div>
        <p class="eyebrow">${escapeHtml(plan.occasion?.seatingZone || 'Courtyard & Main Dining')}</p>
        <h3>${escapeHtml(plan.occasion?.title || 'Custom Table Plan')} · ${plan.input.groupSize} ${plan.input.groupSize === 1 ? 'Guest' : 'Guests'}</h3>
      </div>
      <span class="plan-dietary-pill">${escapeHtml(plan.input.dietary)}</span>
    </div>

    <div class="plan-budget-summary">
      <div class="plan-budget-numbers">
        <div>
          <span>Estimated Table Subtotal</span>
          <strong class="tabular-nums">${formatINR(totals.subtotal)}</strong>
        </div>
        <div>
          <span>Budget Cap (${plan.input.budgetMode === 'per_person' ? `${formatINR(plan.input.enteredBudget)}/guest` : 'Total'})</span>
          <strong class="tabular-nums">${formatINR(totals.totalBudget)}</strong>
        </div>
        <div>
          <span>Per Guest Average</span>
          <strong class="tabular-nums">${formatINR(totals.perGuestCost)}</strong>
        </div>
        <div>
          <span>Within Budget Margin</span>
          <strong class="tabular-nums is-saved">${formatINR(totals.remainingBudget)} left</strong>
        </div>
      </div>
      <div class="plan-meter-track" aria-label="Budget utilization ${totals.utilizationPct}%">
        <div class="plan-meter-fill" style="width:${totals.utilizationPct}%"></div>
      </div>
    </div>

    <ul class="plan-dishes-list">
      ${rowsHtml}
    </ul>

    <div class="plan-results-footer">
      <p class="plan-tax-note">${escapeHtml(totals.taxRateNote || 'Prices exclude 5% GST where applicable')}</p>
      <button type="button" class="btn-forest" id="plan-add-all-btn">
        <i class="fa-solid fa-bag-shopping" aria-hidden="true"></i>
        Add Complete Table Plan to Cart (${totals.totalServings} items · ${formatINR(totals.subtotal)})
      </button>
    </div>
  `;

  planResultsEl.querySelectorAll('[data-plan-view-dish]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-plan-view-dish');
      if (id) openDishModal(id);
    });
  });

  planResultsEl.querySelectorAll('[data-plan-add-dish]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-plan-add-dish');
      const dish = menuItems.find((m) => m.id === id);
      if (dish && cartController.addDish(dish, 1, null, 'individual')) {
        cartController.openDrawer();
      }
    });
  });

  planResultsEl.querySelector('#plan-add-all-btn')?.addEventListener('click', () => {
    let addedCount = 0;
    for (const item of plan.items) {
      const dish = menuItems.find((m) => m.id === item.id);
      if (dish && cartController.addDish(dish, item.quantity, null, 'individual')) {
        addedCount += item.quantity;
      }
    }
    if (addedCount > 0) {
      if (planStatusEl) {
        planStatusEl.textContent = `Added ${addedCount} recommended servings to your cart.`;
        planStatusEl.className = 'form-status success';
      }
      cartController.openDrawer();
    } else if (planStatusEl) {
      planStatusEl.textContent = 'Selected dishes are currently unavailable for ordering.';
      planStatusEl.className = 'form-status error';
    }
  });
}

async function runMealPlan() {
  if (!planResultsEl) return;
  const cfg = experiencesData.mealPlannerSettings || DEFAULT_MEAL_PLANNER_SETTINGS;
  if (!cfg.enabled) {
    renderMealPlanResults({
      ok: false,
      error: 'Table meal planning is temporarily paused by the restaurant owner.',
    });
    return;
  }

  const groupSize = Number(planGroupSizeEl?.value || cfg.defaultGroupSize || 2);
  const budget = Number(planBudgetEl?.value || cfg.defaultBudget || 900);
  const dietary = planDietaryEl?.value || 'All';
  const occasionSlug = planOccasionSelectEl?.value || 'coffee-catchup';

  if (planStatusEl) {
    planStatusEl.textContent = '';
    planStatusEl.className = 'form-status';
  }

  try {
    const response = await fetch('/api/meal-planner/recommend', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        groupSize,
        budget,
        budgetMode: planBudgetMode,
        dietary,
        occasionSlug,
      }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      latestMealPlan = null;
      if (planStatusEl) {
        planStatusEl.textContent = payload?.error || 'Could not compute table plan.';
        planStatusEl.className = 'form-status error';
      }
      renderMealPlanResults({ ok: false, error: payload?.error || 'Could not compute table plan.' });
      return;
    }
    latestMealPlan = payload;
    renderMealPlanResults(payload);
  } catch {
    const localPlan = planTableMeal({
      menuItems,
      groupSize,
      budget,
      budgetMode: planBudgetMode,
      dietary,
      occasionSlug,
      occasions: experiencesData.occasions || DEFAULT_OCCASIONS,
      settings: cfg,
    });
    latestMealPlan = localPlan;
    renderMealPlanResults(localPlan);
  }
}

planTableForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  planFormUserEdited = true;
  runMealPlan();
});

[planGroupSizeEl, planOccasionSelectEl, planBudgetEl, planDietaryEl].forEach((input) => {
  input?.addEventListener('change', () => {
    planFormUserEdited = true;
    runMealPlan();
  });
});

function renderDishStoriesSection() {
  if (!dishStoriesGridEl) return;
  const approvedStories = resolveDishStories(
    (experiencesData.dishStories || []).filter(isStoryPublished),
    menuItems,
    { includeDrafts: false }
  );

  dishStoriesGridEl.innerHTML = '';
  if (approvedStories.length === 0) {
    dishStoriesGridEl.innerHTML = '<p class="dish-stories-empty">Approved culinary stories will appear here as our kitchen publishes them.</p>';
    return;
  }

  for (const story of approvedStories) {
    const liveDish = menuItems.find((m) => m.id === story.dishId);
    const priceMarkup = liveDish
      ? getPriceMarkup(liveDish, 'individual')
      : story.livePrice
        ? `<span class="price-regular tabular-nums">${formatINR(story.livePrice)}</span>`
        : '<span class="price-pending-label">Price Set by Owner</span>';

    const card = document.createElement('article');
    card.className = 'dish-story-card';
    card.setAttribute('data-story-id', story.id);
    card.innerHTML = `
      <div class="dish-story-media">
        <img src="${escapeHtml(story.imageUrl)}" alt="${escapeHtml(story.dishName || story.headline)} photographed at Pier 25" loading="lazy" decoding="async">
        ${story.isDailySpecialActive ? '<span class="dish-story-badge">24h Daily Special</span>' : ''}
      </div>
      <div class="dish-story-body">
        <p class="dish-story-subtitle">${escapeHtml(story.subtitle || 'Kitchen Chronicle')}</p>
        <h3>${escapeHtml(story.headline)}</h3>
        <p class="dish-story-text">${escapeHtml(story.story)}</p>
        ${story.provenance ? `<p class="dish-story-provenance"><i class="fa-solid fa-seedling" aria-hidden="true"></i> ${escapeHtml(story.provenance)}</p>` : ''}
        <div class="dish-story-foot">
          <div class="dish-story-dish-meta">
            <span class="dish-story-dish-label">${getDietaryMarkHtml({ dietaryType: story.dishDietaryType })} ${escapeHtml(story.dishName || story.dishId)}</span>
            <div class="dish-story-price">${priceMarkup}</div>
          </div>
          <button type="button" class="btn-forest btn-sm-inline" data-story-view-dish="${escapeHtml(story.dishId)}">
            View Dish
          </button>
        </div>
      </div>
    `;

    card.querySelector('[data-story-view-dish]')?.addEventListener('click', () => {
      if (story.dishId) openDishModal(story.dishId);
    });

    dishStoriesGridEl.appendChild(card);
  }
}

async function loadExperiences() {
  try {
    const res = await apiFetch('/api/experiences');
    experiencesData = {
      mealPlannerSettings: res?.mealPlannerSettings || { ...DEFAULT_MEAL_PLANNER_SETTINGS },
      occasions: Array.isArray(res?.occasions) ? res.occasions : [...DEFAULT_OCCASIONS],
      dishStories: Array.isArray(res?.dishStories) ? res.dishStories.filter(isStoryPublished) : [],
    };
  } catch {
    experiencesData = {
      mealPlannerSettings: { ...DEFAULT_MEAL_PLANNER_SETTINGS },
      occasions: resolveOccasionsWithMenu(DEFAULT_OCCASIONS, menuItems),
      dishStories: resolveDishStories(DEFAULT_DISH_STORIES, menuItems, { includeDrafts: false }),
    };
  }
  syncPlanFormBoundsAndOptions();
  renderOccasionsSection();
  renderDishStoriesSection();
  await runMealPlan();
}

searchInputEl?.addEventListener('input', () => {
  activeAiMatchedIds = null;
  if (aiSearchBannerEl) aiSearchBannerEl.hidden = true;
  renderMenuCatalog();
});

subcategoryFilterEl?.addEventListener('change', renderMenuCatalog);
vegFilterEl?.addEventListener('change', renderMenuCatalog);
highlightFilterEl?.addEventListener('change', renderMenuCatalog);
dietaryFilterEl?.addEventListener('change', renderMenuCatalog);
sortSelectEl?.addEventListener('change', renderMenuCatalog);

document.querySelector('#ai-search-btn')?.addEventListener('click', async () => {
  const query = searchInputEl?.value.trim();
  if (!query || !aiSearchBannerEl) return;
  aiSearchBannerEl.hidden = false;
  aiSearchBannerEl.textContent = 'Searching menu semantically with Gemini AI...';
  try {
    const res = await apiFetch('/api/ai/search', {
      method: 'POST',
      body: JSON.stringify({ query }),
    });
    activeAiMatchedIds = res.matchedIds || [];
    aiSearchBannerEl.innerHTML = `
      <span><strong>AI Search:</strong> ${escapeHtml(res.summary)}</span>
      <button type="button" class="btn-outline-sm" id="clear-ai-search">Clear AI Filter</button>
    `;
    aiSearchBannerEl.querySelector('#clear-ai-search')?.addEventListener('click', () => {
      activeAiMatchedIds = null;
      aiSearchBannerEl.hidden = true;
      renderMenuCatalog();
    });
    renderMenuCatalog();
  } catch (err) {
    aiSearchBannerEl.textContent = err.message;
  }
});

// Wire header quick search bars to interactive menu search
function jumpToMenuSearch(val) {
  if (!searchInputEl) return;
  searchInputEl.value = val;
  activeAiMatchedIds = null;
  renderMenuCatalog();
  document.querySelector('#interactive-menu')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
document.querySelector('#desktop-header-search-btn')?.addEventListener('click', () => {
  jumpToMenuSearch(document.querySelector('#desktop-header-search')?.value || '');
});
document.querySelector('#mobile-header-search-btn')?.addEventListener('click', () => {
  closeMobileNav();
  jumpToMenuSearch(document.querySelector('#mobile-header-search')?.value || '');
});

// Wire Popular Cards, Spotlight Cards & Slider Add buttons
document.querySelectorAll('.main-slide3 .fav-food .item').forEach((card) => {
  const dishId = card.getAttribute('data-dish-id');
  card.addEventListener('click', () => dishId && openDishModal(dishId));
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (dishId) openDishModal(dishId);
    }
  });
});

document.querySelectorAll('.food-items .item [data-quick-dish]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const id = btn.getAttribute('data-quick-dish');
    if (id && menuItems.some((m) => m.id === id)) openDishModal(id);
    else document.querySelector('#interactive-menu')?.scrollIntoView({ behavior: 'smooth' });
  });
});

document.querySelectorAll('.slider-add-btn').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const id = btn.getAttribute('data-add-dish');
    const dish = menuItems.find((m) => m.id === id);
    if (dish && cartController.addDish(dish, 1)) {
      cartController.openDrawer();
    } else if (dish) {
      openDishModal(dish.id);
    }
  });
});

// Customer Reviews & Loyalty
const reviewsContainer = document.querySelector('#reviews-list');
const reviewDishSelect = document.querySelector('#review-dish');
const reviewForm = document.querySelector('#review-form');
const reviewStatus = document.querySelector('#review-status');

function populateReviewDishes() {
  if (!reviewDishSelect) return;
  const current = reviewDishSelect.value;
  reviewDishSelect.innerHTML = '<option value="">Overall Dining Experience</option>';
  for (const m of menuItems) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.name;
    reviewDishSelect.appendChild(opt);
  }
  reviewDishSelect.value = current;
}

function renderReviews() {
  if (!reviewsContainer) return;
  reviewsContainer.innerHTML = '';
  for (const rev of reviewsList.slice(0, 6)) {
    const card = document.createElement('div');
    card.className = 'review-card';
    card.innerHTML = `
      <div class="review-card-head">
        <strong>${escapeHtml(rev.authorName)}</strong>
        <span class="review-stars tabular-nums">${'★'.repeat(rev.rating)} (${rev.rating}/5)</span>
      </div>
      <p>${escapeHtml(rev.comment)}</p>
    `;
    reviewsContainer.appendChild(card);
  }
}

async function loadReviews() {
  try {
    const res = await apiFetch('/api/reviews');
    reviewsList = res.reviews || [];
    renderReviews();
  } catch {
    reviewsList = [];
  }
}

reviewForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!currentUser) {
    openAuthModal();
    if (reviewStatus) reviewStatus.textContent = 'Please sign in first to post a verified review.';
    return;
  }
  try {
    const res = await apiFetch('/api/reviews', {
      method: 'POST',
      body: JSON.stringify({
        rating: Number(document.querySelector('#review-rating')?.value || 5),
        dishId: reviewDishSelect?.value || '',
        comment: document.querySelector('#review-comment')?.value || '',
      }),
    });
    if (res.user) {
      currentUser = res.user;
      updateAuthHeaderUI();
    }
    syncReviewToFirestore(res.review).catch(() => {});
    document.querySelector('#review-comment').value = '';
    if (reviewStatus) reviewStatus.textContent = 'Thank you! +15 loyalty points added.';
    await Promise.all([loadReviews(), loadEliteGuestsLeaderboard()]);
  } catch (err) {
    if (reviewStatus) reviewStatus.textContent = err.message;
  }
});

// Elite Guests Homepage Leaderboard (Fetched from CRM Database)
const eliteTotalMembersEl = document.querySelector('#elite-total-members');
const eliteTotalPointsEl = document.querySelector('#elite-total-points');
const eliteStatusEl = document.querySelector('#elite-guests-status');
const elitePodiumEl = document.querySelector('#elite-guests-podium');
const eliteListEl = document.querySelector('#elite-guests-list');
const eliteUserTitleEl = document.querySelector('#elite-user-bar-title');
const eliteUserCopyEl = document.querySelector('#elite-user-bar-copy');
const eliteCtaBtn = document.querySelector('#elite-guests-cta-btn');
let latestEliteGuests = [];

function updateEliteUserBar() {
  if (!eliteUserTitleEl || !eliteUserCopyEl || !eliteCtaBtn) return;
  if (!currentUser) {
    eliteUserTitleEl.textContent = 'Join the Pier 25 Loyalty Circle';
    eliteUserCopyEl.textContent = 'Earn 50 welcome points on signup, 10% back in points on every order, and +15 bonus points per verified review.';
    eliteCtaBtn.textContent = 'Sign In to Earn Points';
    return;
  }
  const earned = Number(currentUser.totalLoyaltyEarned ?? currentUser.loyaltyPoints ?? 0);
  const avail = Number(currentUser.loyaltyPoints || 0);
  const match = latestEliteGuests.find((g) => g.uid === currentUser.uid);
  if (currentUser.role === 'owner') {
    eliteUserTitleEl.textContent = `Welcome, ${currentUser.displayName} (Owner Studio)`;
    eliteUserCopyEl.textContent = 'Only guests who opt in appear on the public board by nickname or initials.';
    eliteCtaBtn.textContent = 'Open CRM in Owner Studio';
    return;
  }
  const visibilityCopy = currentUser.leaderboardOptIn
    ? (match ? `Visible as "${match.publicLabel || match.displayName}" (#${match.rank})` : 'Opted into public board')
    : 'Private mode (enable leaderboard opt-in in Account to appear by alias or initials)';
  eliteUserTitleEl.textContent = `${currentUser.displayName} · ${earned.toLocaleString('en-IN')} pts earned (${avail.toLocaleString('en-IN')} redeemable)`;
  eliteUserCopyEl.textContent = `${visibilityCopy} · Redeem points for instant checkout savings anytime.`;
  eliteCtaBtn.textContent = 'Order & Earn Points';
}

function renderEliteGuestsLeaderboard(payload) {
  const guests = Array.isArray(payload?.guests) ? payload.guests : [];
  latestEliteGuests = guests;
  if (eliteTotalMembersEl) {
    eliteTotalMembersEl.textContent = Number(payload?.totalMembers || 0).toLocaleString('en-IN');
  }
  if (eliteTotalPointsEl) {
    eliteTotalPointsEl.textContent = Number(payload?.totalPointsAwarded || 0).toLocaleString('en-IN');
  }

  if (!elitePodiumEl || !eliteListEl) return;
  elitePodiumEl.innerHTML = '';
  eliteListEl.innerHTML = '';

  if (guests.length === 0) {
    if (eliteStatusEl) {
      eliteStatusEl.hidden = false;
      eliteStatusEl.textContent = 'No guests have opted into the public leaderboard yet. Opt in from your Account profile with a nickname or initials.';
    }
    updateEliteUserBar();
    return;
  }

  if (eliteStatusEl) {
    eliteStatusEl.hidden = true;
    eliteStatusEl.textContent = '';
  }

  const podiumGuests = guests.slice(0, 3);
  const remainingGuests = guests.slice(3);

  for (const guest of podiumGuests) {
    const isCurrent = Boolean(currentUser && guest.uid === currentUser.uid);
    const label = guest.publicLabel || guest.displayName || 'Guest';
    const card = document.createElement('article');
    card.className = `elite-podium-card rank-${guest.rank}${isCurrent ? ' is-current-guest' : ''}`;
    card.innerHTML = `
      <div class="elite-card-top">
        <span class="elite-rank-num tabular-nums">#${String(guest.rank).padStart(2, '0')}</span>
        <span class="elite-tier-label">${escapeHtml(guest.tier || 'Club Guest')}</span>
      </div>
      <div class="elite-guest-identity">
        <div class="elite-avatar" aria-hidden="true">${escapeHtml(guest.initials || 'G')}</div>
        <div>
          <h3>${escapeHtml(label)}${isCurrent ? ' <small class="elite-you-tag">(You)</small>' : ''}</h3>
          <p class="elite-guest-pref">Opt-In Loyalty Member</p>
        </div>
      </div>
      <div class="elite-card-metrics">
        <div>
          <span>Tier Status</span>
          <strong>${escapeHtml(guest.tier || 'Club Guest')}</strong>
        </div>
        <div>
          <span>Total Earned</span>
          <strong class="tabular-nums">${Number(guest.totalLoyaltyEarned || 0).toLocaleString('en-IN')} pts</strong>
        </div>
      </div>
    `;
    elitePodiumEl.appendChild(card);
  }

  if (remainingGuests.length > 0) {
    const listCard = document.createElement('div');
    listCard.className = 'elite-list-panel';
    listCard.innerHTML = `
      <div class="elite-list-head">
        <span>Rank &amp; Guest</span>
        <span>Tier</span>
        <span>Total Loyalty Earned</span>
      </div>
    `;
    for (const guest of remainingGuests) {
      const isCurrent = Boolean(currentUser && guest.uid === currentUser.uid);
      const label = guest.publicLabel || guest.displayName || 'Guest';
      const row = document.createElement('div');
      row.className = `elite-list-row${isCurrent ? ' is-current-guest' : ''}`;
      row.innerHTML = `
        <div class="elite-list-guest">
          <span class="elite-rank-inline tabular-nums">#${String(guest.rank).padStart(2, '0')}</span>
          <div class="elite-avatar-sm" aria-hidden="true">${escapeHtml(guest.initials || 'G')}</div>
          <div>
            <strong>${escapeHtml(label)}${isCurrent ? ' <small class="elite-you-tag">(You)</small>' : ''}</strong>
            <small>Public Alias</small>
          </div>
        </div>
        <div class="elite-list-tier">${escapeHtml(guest.tier || 'Club Guest')}</div>
        <div class="elite-list-points tabular-nums">${Number(guest.totalLoyaltyEarned || 0).toLocaleString('en-IN')} pts</div>
      `;
      listCard.appendChild(row);
    }
    eliteListEl.appendChild(listCard);
  }

  updateEliteUserBar();
}

async function loadEliteGuestsLeaderboard() {
  if (eliteStatusEl && latestEliteGuests.length === 0) {
    eliteStatusEl.hidden = false;
    eliteStatusEl.textContent = 'Loading Elite Guests standings from CRM...';
  }
  try {
    const res = await apiFetch('/api/crm/elite-guests?limit=6');
    renderEliteGuestsLeaderboard(res);
    if (currentUser?.role === 'owner' && Array.isArray(res?.guests)) {
      for (const guest of res.guests) {
        syncEliteGuestToFirestore(guest).catch(() => {});
      }
    }
  } catch (err) {
    if (eliteStatusEl) {
      eliteStatusEl.hidden = false;
      eliteStatusEl.textContent = err?.message || 'Unable to load Elite Guests standings right now.';
    }
  }
}

document.querySelector('#elite-refresh-btn')?.addEventListener('click', () => {
  loadEliteGuestsLeaderboard();
});

eliteCtaBtn?.addEventListener('click', () => {
  if (!currentUser) {
    openAuthModal();
    return;
  }
  if (currentUser.role === 'owner') {
    ownerController.openModal('crm');
    return;
  }
  document.querySelector('#interactive-menu')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

// Table Reservations (#book-table preserved + backend synced)
const bookingSection = document.querySelector('#book-table');
const bookingForm = document.querySelector('#booking-form');
const nameInput = document.querySelector('#booking-name');
const dateInput = document.querySelector('#booking-date');
const timeInput = document.querySelector('#booking-time');
const partySizeInput = document.querySelector('#booking-party-size');
const confirmationBox = document.querySelector('#booking-confirmation');
const bookingListWrapper = document.querySelector('#booking-list-wrapper');
const bookingList = document.querySelector('#booking-list');

const fieldMap = {
  name: { input: nameInput, errorEl: document.querySelector('#error-name') },
  date: { input: dateInput, errorEl: document.querySelector('#error-date') },
  time: { input: timeInput, errorEl: document.querySelector('#error-time') },
  partySize: { input: partySizeInput, errorEl: document.querySelector('#error-partySize') },
};

let bookings = [];

function loadBookingsFromStorage() {
  try {
    return parseStoredBookings(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

function saveBookingsToStorage(nextBookings) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextBookings));
  } catch {
    // Ignore storage errors
  }
}

async function loadReservations() {
  const local = loadBookingsFromStorage();
  if (!currentUser) {
    bookings = local;
    renderBookingsList();
    return;
  }
  try {
    const res = await apiFetch('/api/reservations/mine');
    const serverRes = (res.reservations || []).filter((r) => r.status !== 'cancelled');
    const mergedMap = new Map(serverRes.map((r) => [r.id, r]));
    for (const b of local) {
      if (!mergedMap.has(b.id)) mergedMap.set(b.id, b);
    }
    bookings = [...mergedMap.values()];
  } catch {
    bookings = local;
  }
  renderBookingsList();
}

function setFieldErrors(errors, { shakeInvalid = false } = {}) {
  for (const [key, { input, errorEl }] of Object.entries(fieldMap)) {
    const message = errors[key] || '';
    if (errorEl) errorEl.textContent = message;
    if (input) {
      input.classList.remove('input-shake');
      if (message) {
        input.setAttribute('aria-invalid', 'true');
        if (shakeInvalid) {
          void input.offsetWidth;
          input.classList.add('input-shake');
        }
      } else {
        input.removeAttribute('aria-invalid');
      }
    }
  }
}

function renderBookingsList() {
  if (!bookingList || !bookingListWrapper) return;
  bookingList.innerHTML = '';

  if (bookings.length === 0) {
    bookingListWrapper.hidden = true;
    return;
  }

  bookingListWrapper.hidden = false;
  for (const booking of bookings) {
    const item = document.createElement('li');
    item.className = 'booking-item';
    const summary = document.createElement('span');
    summary.textContent = `${booking.name} — ${booking.date} at ${formatTime12h(booking.time)} (${booking.partySize} ${booking.partySize === 1 ? 'guest' : 'guests'}) [${booking.id}]`;

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'booking-item-cancel';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.setAttribute('aria-label', `Cancel reservation for ${booking.name} on ${booking.date}`);
    cancelBtn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/reservations/${encodeURIComponent(booking.id)}/cancel`, { method: 'PATCH' });
      } catch {
        // Local-only fallback if server record is already removed
      }
      cancelReservationInFirestore(booking.id).catch(() => {});
      bookings = removeBookingById(bookings, booking.id);
      saveBookingsToStorage(bookings);
      renderBookingsList();
    });

    item.append(summary, cancelBtn);
    bookingList.appendChild(item);
  }
}

function showConfirmation(booking) {
  if (!confirmationBox) return;
  confirmationBox.hidden = false;
  confirmationBox.innerHTML = '';

  const title = document.createElement('strong');
  title.textContent = `Table Reserved! (${booking.id}) `;
  const details = document.createElement('span');
  details.textContent = `We look forward to welcoming ${booking.name} for a party of ${booking.partySize} on ${booking.date} at ${formatTime12h(booking.time)}.`;
  confirmationBox.append(title, details);
}

if (dateInput) {
  dateInput.min = getTodayDateString();
}

for (const [, { input, errorEl }] of Object.entries(fieldMap)) {
  if (!input) continue;
  input.addEventListener('input', () => {
    if (errorEl) errorEl.textContent = '';
    input.removeAttribute('aria-invalid');
    input.classList.remove('input-shake');
  });
  input.addEventListener('animationend', () => {
    input.classList.remove('input-shake');
  });
}

bookingForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const result = validateBooking({
    name: nameInput ? nameInput.value : '',
    date: dateInput ? dateInput.value : '',
    time: timeInput ? timeInput.value : '',
    partySize: partySizeInput ? partySizeInput.value : '',
  });

  if (!result.valid) {
    setFieldErrors(result.errors, { shakeInvalid: true });
    if (confirmationBox) confirmationBox.hidden = true;
    const firstInvalidKey = Object.keys(result.errors)[0];
    if (firstInvalidKey && fieldMap[firstInvalidKey]?.input) {
      fieldMap[firstInvalidKey].input.focus();
    }
    return;
  }

  setFieldErrors({});
  let record;
  try {
    const res = await apiFetch('/api/reservations', {
      method: 'POST',
      body: JSON.stringify(result.normalized),
    });
    record = res.reservation;
    syncReservationToFirestore(record).catch(() => {});
  } catch {
    record = createBookingRecord(result.normalized);
  }

  bookings = [record, ...bookings];
  saveBookingsToStorage(bookings);
  renderBookingsList();
  showConfirmation(record);
  bookingForm.reset();
});

document.querySelectorAll('a[href="#book-table"], #hero-book-btn').forEach((link) => {
  link.addEventListener('click', (event) => {
    if (!bookingSection) return;
    event.preventDefault();
    closeMobileNav();
    bookingSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (nameInput) setTimeout(() => nameInput.focus({ preventScroll: true }), 250);
  });
});

document.querySelectorAll('#nav-order-link, #mobile-order-link, #hero-order-btn').forEach((trigger) => {
  trigger.addEventListener('click', (event) => {
    event.preventDefault();
    closeMobileNav();
    const cartCountEl = document.querySelector('[data-cart-count]');
    const cartCount = Number(cartCountEl?.textContent || 0);
    if (cartCount > 0) {
      cartController.openDrawer();
      return;
    }
    document.querySelector('#interactive-menu')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
});

document.querySelectorAll('.headerbar .nav a:not([href="#book-table"])').forEach((link) => {
  link.addEventListener('click', closeMobileNav);
});

// Newsletter Form
document.querySelector('#newsletter-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const emailEl = document.querySelector('#newsletter-email');
  const statusEl = document.querySelector('#newsletter-status');
  try {
    await apiFetch('/api/newsletter', {
      method: 'POST',
      body: JSON.stringify({ email: emailEl?.value || '' }),
    });
    if (statusEl) statusEl.textContent = 'Subscribed to Pier 25 seasonal dining updates!';
    if (emailEl) emailEl.value = '';
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message;
  }
});

// Guest Event / Dietary Enquiry with Automated AI Concierge Response
const enquiryForm = document.querySelector('#enquiry-form');
const enquiryStatusEl = document.querySelector('#enquiry-status');
const enquiryResponseBox = document.querySelector('#enquiry-response-box');
const enquirySubmitBtn = document.querySelector('#enquiry-submit-btn');

enquiryForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (enquirySubmitBtn) enquirySubmitBtn.disabled = true;
  if (enquiryStatusEl) {
    enquiryStatusEl.textContent = 'Submitting enquiry and preparing automated concierge guidance...';
    enquiryStatusEl.className = 'form-status info';
  }
  try {
    const res = await apiFetch('/api/enquiries', {
      method: 'POST',
      body: JSON.stringify({
        name: document.querySelector('#enquiry-name')?.value || currentUser?.displayName || '',
        email: document.querySelector('#enquiry-email')?.value || currentUser?.email || '',
        topic: document.querySelector('#enquiry-topic')?.value || 'Private Dining & Celebrations',
        partySize: document.querySelector('#enquiry-party-size')?.value || null,
        message: document.querySelector('#enquiry-message')?.value || '',
      }),
    });
    const enq = res?.enquiry;
    const ai = enq?.aiResponse;
    if (enquiryStatusEl) {
      enquiryStatusEl.textContent = `Enquiry ${enq?.id || ''} received!`;
      enquiryStatusEl.className = 'form-status success';
    }
    if (enquiryResponseBox) {
      enquiryResponseBox.hidden = false;
      if (ai) {
        const optsHtml = Array.isArray(ai.recommendedOptions) && ai.recommendedOptions.length
          ? `<ul>${ai.recommendedOptions.map((opt) => `<li>${escapeHtml(opt)}</li>`).join('')}</ul>`
          : '';
        enquiryResponseBox.innerHTML = `
          <div class="ai-insight-box">
            <strong><i class="fa-solid fa-wand-magic-sparkles"></i> Instant Pier 25 Concierge Reply (${escapeHtml(enq.id)})</strong>
            <p>${escapeHtml(ai.acknowledgement || '')}</p>
            ${optsHtml}
            <p><small>${escapeHtml(ai.nextSteps || '')}</small></p>
          </div>
        `;
      } else {
        enquiryResponseBox.innerHTML = `
          <div class="ai-insight-box">
            <strong>Enquiry Logged (${escapeHtml(enq?.id || '')})</strong>
            <p>Our Pier 25 host team has received your request and will reply to ${escapeHtml(enq?.email || '')} shortly.</p>
          </div>
        `;
      }
    }
    enquiryForm.reset();
  } catch (err) {
    if (enquiryStatusEl) {
      enquiryStatusEl.textContent = err.message || 'Unable to submit enquiry.';
      enquiryStatusEl.className = 'form-status error';
    }
  } finally {
    if (enquirySubmitBtn) enquirySubmitBtn.disabled = false;
  }
});

// Auth, Customer Profile & Owner Studio Entry
const authModal = document.querySelector('#auth-modal');
const authGuestView = document.querySelector('#auth-guest-view');
const authProfileView = document.querySelector('#auth-profile-view');
const authForm = document.querySelector('#auth-form');
const authNameWrap = document.querySelector('#auth-name-wrap');
const authSubmitBtn = document.querySelector('#auth-submit-btn');
const authStatusEl = document.querySelector('#auth-status');
const headerUserLabel = document.querySelector('#header-user-label');
const navOwnerWrap = document.querySelector('#nav-owner-wrap');
const mobileNavOwnerWrap = document.querySelector('#mobile-nav-owner-wrap');
const profileOwnerBtn = document.querySelector('#profile-open-owner-btn');

const profileAuthBadgeEl = document.querySelector('#profile-auth-provider-badge');
const profileOwnerNoticeEl = document.querySelector('#profile-owner-notice');
const profileOwnerNoticeTextEl = document.querySelector('#profile-owner-notice-text');
const profileSwitchOwnerBtn = document.querySelector('#profile-switch-owner-btn');
const googleSignInBtn = document.querySelector('#google-signin-btn');

let authMode = 'login';
let unsubscribeUserFirestore = null;
let unsubscribeOwnerQrScans = null;
let unsubscribeOwnerOrders = null;
let firebaseSyncUid = null;
let firestoreOrdersCache = [];

function detachUserFirestoreListeners() {
  if (typeof unsubscribeUserFirestore === 'function') {
    try {
      unsubscribeUserFirestore();
    } catch {
      // Ignore listener teardown errors
    }
  }
  if (typeof unsubscribeOwnerQrScans === 'function') {
    try {
      unsubscribeOwnerQrScans();
    } catch {
      // Ignore listener teardown errors
    }
  }
  if (typeof unsubscribeOwnerOrders === 'function') {
    try {
      unsubscribeOwnerOrders();
    } catch {
      // Ignore listener teardown errors
    }
  }
  unsubscribeUserFirestore = null;
  unsubscribeOwnerQrScans = null;
  unsubscribeOwnerOrders = null;
  firebaseSyncUid = null;
  firestoreOrdersCache = [];
}

function isFirebaseUserVerified(fbUser) {
  if (!fbUser?.uid) return false;
  if (fbUser.emailVerified) return true;
  return Array.isArray(fbUser.providerData) && fbUser.providerData.some((p) => p.providerId === 'google.com');
}

function isCurrentUserFirebaseVerified() {
  const fbUser = getFirebaseAuthUser();
  if (!isFirebaseUserVerified(fbUser) || !currentUser?.email) return false;
  return String(fbUser.email || '').toLowerCase() === String(currentUser.email || '').toLowerCase();
}

function renderProfileProviderBadge() {
  if (!profileAuthBadgeEl) return;
  if (!currentUser) {
    profileAuthBadgeEl.hidden = true;
    profileAuthBadgeEl.innerHTML = '';
    return;
  }
  profileAuthBadgeEl.hidden = false;
  if (isCurrentUserFirebaseVerified()) {
    profileAuthBadgeEl.className = 'auth-provider-badge is-cloud';
    profileAuthBadgeEl.innerHTML = '<i class="fa-solid fa-circle-check" aria-hidden="true"></i> Google Verified · Cloud Firestore Synced';
  } else {
    profileAuthBadgeEl.className = 'auth-provider-badge';
    profileAuthBadgeEl.innerHTML = '<i class="fa-solid fa-envelope" aria-hidden="true"></i> Email Session Account';
  }
}

function updateAuthHeaderUI() {
  const isOwner = currentUser?.role === 'owner';
  if (headerUserLabel) {
    headerUserLabel.textContent = currentUser ? currentUser.displayName.split(' ')[0] : 'Sign In';
  }
  if (navOwnerWrap) navOwnerWrap.hidden = !isOwner;
  if (mobileNavOwnerWrap) mobileNavOwnerWrap.hidden = !isOwner;
  if (profileOwnerBtn) profileOwnerBtn.hidden = !isOwner;
  renderProfileProviderBadge();
}

function renderProfileIdentitySummary({ syncInputs = false } = {}) {
  if (!currentUser) return;
  const nameEl = document.querySelector('#profile-display-name');
  const emailRoleEl = document.querySelector('#profile-email-role');
  const loyaltyEl = document.querySelector('#profile-loyalty-pts');
  if (nameEl) nameEl.textContent = currentUser.displayName;
  if (emailRoleEl) {
    emailRoleEl.textContent = `${currentUser.email} · ${currentUser.role === 'owner' ? 'Restaurant Owner' : 'Guest Member'}`;
  }
  if (loyaltyEl) loyaltyEl.textContent = `${currentUser.loyaltyPoints || 0} pts`;
  renderProfileProviderBadge();
  if (syncInputs) {
    const profName = document.querySelector('#prof-name');
    const profPhone = document.querySelector('#prof-phone');
    const profDietary = document.querySelector('#prof-dietary');
    const profAddress = document.querySelector('#prof-address');
    const profOptIn = document.querySelector('#prof-leaderboard-optin');
    const profAlias = document.querySelector('#prof-leaderboard-alias');
    if (profName) profName.value = currentUser.displayName || '';
    if (profPhone) profPhone.value = currentUser.phone || '';
    if (profDietary) profDietary.value = currentUser.dietaryPreferences || '';
    if (profAddress) profAddress.value = currentUser.address || '';
    if (profOptIn) profOptIn.checked = Boolean(currentUser.leaderboardOptIn);
    if (profAlias) profAlias.value = currentUser.leaderboardAlias || '';
  }
}

function openAuthModal({ ownerPrompt = false } = {}) {
  if (!authModal) return;
  authModal.hidden = false;
  if (currentUser) {
    authGuestView.hidden = true;
    authProfileView.hidden = false;
    if (profileOwnerNoticeEl) {
      const showOwnerSwitch = ownerPrompt && currentUser.role !== 'owner';
      profileOwnerNoticeEl.hidden = !showOwnerSwitch;
      if (showOwnerSwitch && profileOwnerNoticeTextEl) {
        profileOwnerNoticeTextEl.textContent = `Signed in as ${currentUser.email} (${currentUser.role === 'owner' ? 'Owner' : 'Guest'}). Owner Studio requires krishnaladva25@gmail.com.`;
      }
    }
    renderProfileIdentitySummary({ syncInputs: true });
    loadProfileOrders();
  } else {
    authGuestView.hidden = false;
    authProfileView.hidden = true;
    if (profileOwnerNoticeEl) profileOwnerNoticeEl.hidden = true;
    if (ownerPrompt && authStatusEl) {
      authStatusEl.textContent = 'Sign in with Google using krishnaladva25@gmail.com to open Owner Studio.';
      authStatusEl.className = 'form-status info';
    }
  }
}

function renderProfileOrderListItems(orders = []) {
  const listEl = document.querySelector('#profile-orders-list');
  if (!listEl || !currentUser) return;
  if (orders.length === 0) {
    listEl.innerHTML = '<p class="muted-empty">No past orders yet. Start an order from the menu!</p>';
    return;
  }
  listEl.innerHTML = '';
  for (const o of orders) {
    const row = document.createElement('div');
    row.className = 'profile-order-row';
    const payStatus = String(o.paymentStatus || 'pending').toLowerCase();
    const rawKitchen = String(o.kitchenStatus || o.status || 'awaiting_acceptance').toLowerCase();
    const kitchenStatus = rawKitchen === 'confirmed' ? 'awaiting_acceptance' : rawKitchen === 'out_for_delivery' ? 'ready' : rawKitchen;
    const payLabel = formatPaymentStatusLabel(payStatus);
    const kitchenLabel = formatKitchenStatusLabel(kitchenStatus);
    const modeTag = o.mode === 'test' ? ' · Test' : o.mode === 'live' ? ' · Live' : '';
    const refText = o.razorpayPaymentId || o.razorpayOrderId || o.paymentReference || '';
    const instrumentTag = o.paymentInstrument ? ` · ${o.paymentInstrument}` : '';
    const phoneTag = o.payerPhone || o.customerPhone ? ` · Paid From: ${o.payerPhone || o.customerPhone}` : '';
    row.innerHTML = `
      <div>
        <div class="profile-order-title-line">
          <strong>${escapeHtml(o.id)}</strong>
          <span class="pay-pill pay-${escapeHtml(payStatus)}">Payment: ${escapeHtml(payLabel)}</span>
          <span class="kitchen-pill kitchen-${escapeHtml(kitchenStatus)}">Kitchen: ${escapeHtml(kitchenLabel)}</span>
        </div>
        <div class="tracking-meta">${Number(o.itemCount || 1)} items · ${formatINR(o.total || 0)}${escapeHtml(instrumentTag)}${escapeHtml(modeTag)}${escapeHtml(phoneTag)}${refText ? ` · ${escapeHtml(refText)}` : ''}</div>
        ${o.needsStaffReview ? `<div class="profile-order-alert">Staff Review: ${escapeHtml(o.staffReviewReason || 'Awaiting team confirmation')}</div>` : ''}
      </div>
      <div class="profile-order-btns">
        <button type="button" class="btn-outline-sm" data-profile-track>${o.paymentMethod === 'razorpay' && payStatus === 'pending' ? 'Verify' : 'Track'}</button>
        <button type="button" class="btn-outline-sm" data-profile-receipt>Receipt</button>
      </div>
    `;
    row.querySelector('[data-profile-track]')?.addEventListener('click', () => {
      authModal.hidden = true;
      cartController.trackOrder(o);
    });
    row.querySelector('[data-profile-receipt]')?.addEventListener('click', () => {
      cartController.openReceipt(o);
    });
    listEl.appendChild(row);
  }
}

function renderProfileReservationListItems(reservations = []) {
  const listEl = document.querySelector('#profile-reservations-list');
  if (!listEl || !currentUser) return;
  if (reservations.length === 0) {
    listEl.innerHTML = '<p class="muted-empty">No table reservations recorded yet.</p>';
    return;
  }
  listEl.innerHTML = '';
  for (const r of reservations) {
    const row = document.createElement('div');
    row.className = 'profile-order-row';
    const status = String(r.status || 'confirmed').toLowerCase();
    row.innerHTML = `
      <div>
        <div class="profile-order-title-line">
          <strong>${escapeHtml(r.id || 'Reservation')}</strong>
          <span class="kitchen-pill kitchen-${status === 'cancelled' ? 'cancelled' : 'completed'}">${escapeHtml(status)}</span>
        </div>
        <div class="tracking-meta">${escapeHtml(r.date || '')} at ${escapeHtml(formatTime12h(r.time || '19:00'))} · ${Number(r.partySize || 2)} guests${r.tableLabel ? ` · ${escapeHtml(r.tableLabel)}` : ''}</div>
      </div>
      ${
        status === 'confirmed'
          ? '<button type="button" class="btn-outline-sm" data-profile-cancel-res>Cancel</button>'
          : ''
      }
    `;
    row.querySelector('[data-profile-cancel-res]')?.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/reservations/${encodeURIComponent(r.id)}/cancel`, { method: 'PATCH' });
      } catch {
        // Fallback if already cancelled
      }
      cancelReservationInFirestore(r.id).catch(() => {});
      bookings = removeBookingById(bookings, r.id);
      saveBookingsToStorage(bookings);
      renderBookingsList();
      loadProfileOrders();
    });
    listEl.appendChild(row);
  }
}

function mergeOrdersById(primaryOrders = [], secondaryOrders = []) {
  const map = new Map();
  for (const o of secondaryOrders) {
    if (o?.id) map.set(o.id, o);
  }
  for (const o of primaryOrders) {
    if (o?.id) map.set(o.id, o);
  }
  return [...map.values()].sort((a, b) => {
    const tA = Date.parse(a.updatedAt?.toDate ? a.updatedAt.toDate().toISOString() : a.updatedAt || a.createdAt || 0) || 0;
    const tB = Date.parse(b.updatedAt?.toDate ? b.updatedAt.toDate().toISOString() : b.updatedAt || b.createdAt || 0) || 0;
    return tB - tA;
  });
}

async function loadProfileOrders() {
  const listEl = document.querySelector('#profile-orders-list');
  const resListEl = document.querySelector('#profile-reservations-list');
  if (!currentUser) return;
  if (listEl) {
    try {
      const res = await apiFetch('/api/orders/mine');
      const merged = mergeOrdersById(res.orders || [], firestoreOrdersCache);
      renderProfileOrderListItems(merged);
    } catch {
      renderProfileOrderListItems(firestoreOrdersCache);
    }
  }
  if (resListEl) {
    try {
      const res = await apiFetch('/api/reservations/mine');
      renderProfileReservationListItems(res.reservations || bookings || []);
    } catch {
      renderProfileReservationListItems(bookings || []);
    }
  }
}

async function hydrateFromFirebaseUser(firebaseUser, { syncBackendSession = true } = {}) {
  if (!isFirebaseUserVerified(firebaseUser)) {
    detachUserFirestoreListeners();
    return false;
  }

  let sessionSynced = false;
  if (
    syncBackendSession &&
    (!currentUser ||
      !getStoredSessionToken() ||
      String(currentUser.email || '').toLowerCase() !== String(firebaseUser.email || '').toLowerCase())
  ) {
    try {
      const idToken = await firebaseUser.getIdToken();
      const res = await apiFetch('/api/auth/firebase', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });
      if (res?.sessionToken) {
        setStoredSessionToken(res.sessionToken);
      }
      if (res?.user) {
        currentUser = res.user;
        sessionSynced = true;
      }
    } catch {
      // Keep Firebase auth state even if backend token sync fails transiently
    }
  }

  try {
    let { publicData, privateData } = await loadUserDataFromFirestore(firebaseUser);
    if (!publicData || !privateData) {
      const ensured = await ensureUserDocumentsInFirestore(firebaseUser);
      publicData = publicData || ensured.publicData;
      privateData = privateData || ensured.privateData;
    }

    if (currentUser) {
      const merged = mergeUserProfileFromFirestore(currentUser, publicData, privateData);
      const needsServerSync =
        (privateData?.phone && !currentUser.phone) ||
        (privateData?.address && !currentUser.address) ||
        (privateData?.dietaryPreferences && !currentUser.dietaryPreferences) ||
        (typeof publicData?.leaderboardOptIn === 'boolean' && publicData.leaderboardOptIn !== Boolean(currentUser.leaderboardOptIn)) ||
        (publicData?.leaderboardAlias && !currentUser.leaderboardAlias);
      const needsFirestoreMirror =
        (currentUser.phone && !privateData?.phone) ||
        (currentUser.address && !privateData?.address) ||
        (currentUser.dietaryPreferences && !privateData?.dietaryPreferences);

      currentUser = merged;
      if (needsServerSync) {
        try {
          const updated = await apiFetch('/api/profile', {
            method: 'PUT',
            body: JSON.stringify({
              displayName: merged.displayName,
              phone: merged.phone,
              address: merged.address,
              dietaryPreferences: merged.dietaryPreferences,
              leaderboardOptIn: Boolean(merged.leaderboardOptIn),
              leaderboardAlias: merged.leaderboardAlias || '',
            }),
          });
          if (updated?.user) {
            currentUser = mergeUserProfileFromFirestore(updated.user, publicData, privateData);
          }
        } catch {
          // Ignore backend mirror failure
        }
      } else if (needsFirestoreMirror) {
        syncUserProfileToFirestore(merged).catch(() => {});
      }
    }
  } catch {
    // Structured Firestore errors are already logged in handleFirestoreError
  }

  updateAuthHeaderUI();
  updateEliteUserBar();

  if (firebaseSyncUid !== firebaseUser.uid) {
    detachUserFirestoreListeners();
    firebaseSyncUid = firebaseUser.uid;
    try {
      unsubscribeUserFirestore = subscribeUserFirestoreData(firebaseUser, {
        onProfile: ({ publicData, privateData }) => {
          if (!currentUser) return;
          currentUser = mergeUserProfileFromFirestore(currentUser, publicData, privateData);
          updateAuthHeaderUI();
          updateEliteUserBar();
          if (authModal && !authModal.hidden && authProfileView && !authProfileView.hidden) {
            renderProfileIdentitySummary({ syncInputs: false });
          }
        },
        onOrders: (fsOrders) => {
          firestoreOrdersCache = Array.isArray(fsOrders) ? fsOrders : [];
          cartController.syncTrackedOrder?.(firestoreOrdersCache);
          if (authModal && !authModal.hidden && currentUser) {
            loadProfileOrders();
          }
        },
        onReservations: (fsReservations) => {
          const list = Array.isArray(fsReservations) ? fsReservations : [];
          const cancelledIds = new Set(list.filter((r) => r.status === 'cancelled').map((r) => r.id));
          const activeFs = list.filter((r) => r.status !== 'cancelled');
          const mergedMap = new Map();
          for (const b of bookings) {
            if (b?.id && !cancelledIds.has(b.id)) {
              mergedMap.set(b.id, b);
            }
          }
          for (const r of activeFs) {
            if (r?.id) mergedMap.set(r.id, r);
          }
          bookings = [...mergedMap.values()];
          saveBookingsToStorage(bookings);
          renderBookingsList();
        },
      });
      if (currentUser?.role === 'owner') {
        unsubscribeOwnerQrScans = subscribeOwnerQrScanNotifications((events) => {
          ownerController.pushLiveQrScanEvents?.(events);
        });
        unsubscribeOwnerOrders = subscribeOwnerOrderNotifications((orders) => {
          ownerController.pushLiveOrders?.(orders);
        });
      }
    } catch {
      // Ignore if Firestore rules block snapshot subscription
    }
  }

  return sessionSynced;
}

document.querySelector('#user-lap')?.addEventListener('click', openAuthModal);
document.querySelector('#user-mb')?.addEventListener('click', () => {
  closeMobileNav();
  openAuthModal();
});
document.querySelector('#close-auth-modal')?.addEventListener('click', () => {
  if (authModal) authModal.hidden = true;
});

document.querySelectorAll('[data-auth-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    authMode = btn.getAttribute('data-auth-mode');
    document.querySelectorAll('[data-auth-mode]').forEach((b) => b.classList.toggle('active', b === btn));
    if (authNameWrap) authNameWrap.hidden = authMode !== 'register';
    if (authSubmitBtn) authSubmitBtn.textContent = authMode === 'register' ? 'Create Account' : 'Sign In';
    if (authStatusEl) authStatusEl.textContent = '';
  });
});

authForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const enteredEmail = String(document.querySelector('#auth-email')?.value || '').trim().toLowerCase();
  if (authStatusEl) {
    authStatusEl.textContent = authMode === 'register' ? 'Creating account...' : 'Signing in...';
    authStatusEl.className = 'form-status info';
  }
  try {
    const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
    const res = await apiFetch(endpoint, {
      method: 'POST',
      body: JSON.stringify({
        displayName: document.querySelector('#auth-name')?.value || '',
        email: enteredEmail,
        password: document.querySelector('#auth-password')?.value || '',
      }),
    });
    if (res?.sessionToken) setStoredSessionToken(res.sessionToken);
    detachUserFirestoreListeners();
    await signOutFirebase();
    currentUser = res.user;
    updateAuthHeaderUI();
    await Promise.all([loadReservations(), loadEliteGuestsLeaderboard()]);
    if (authStatusEl) authStatusEl.textContent = '';
    openAuthModal();
  } catch (err) {
    if (authStatusEl) {
      const isOwnerEmail = enteredEmail === 'krishnaladva25@gmail.com';
      authStatusEl.textContent = isOwnerEmail
        ? `${err.message} For Owner Studio access, click "Continue with Google (Firebase Auth)" above with krishnaladva25@gmail.com.`
        : err.message;
      authStatusEl.className = 'form-status error';
    }
  }
});

googleSignInBtn?.addEventListener('click', async () => {
  googleSignInBtn.disabled = true;
  if (authStatusEl) {
    authStatusEl.textContent = 'Connecting with Google...';
    authStatusEl.className = 'form-status info';
  }
  try {
    const { firebaseUser, idToken } = await signInWithGooglePopup();
    const res = await apiFetch('/api/auth/firebase', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    });
    if (res?.sessionToken) setStoredSessionToken(res.sessionToken);
    currentUser = res.user;
    await hydrateFromFirebaseUser(firebaseUser, { syncBackendSession: false });
    updateAuthHeaderUI();
    await Promise.all([loadReservations(), loadEliteGuestsLeaderboard()]);
    if (authStatusEl) authStatusEl.textContent = '';
    openAuthModal();
  } catch (err) {
    if (authStatusEl) {
      authStatusEl.textContent = formatFirebaseAuthError(err);
      authStatusEl.className = 'form-status error';
    }
  } finally {
    googleSignInBtn.disabled = false;
  }
});

document.querySelector('#profile-update-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const status = document.querySelector('#profile-save-status');
  const nextProfile = {
    displayName: document.querySelector('#prof-name').value,
    phone: document.querySelector('#prof-phone').value,
    dietaryPreferences: document.querySelector('#prof-dietary').value,
    address: document.querySelector('#prof-address').value,
    leaderboardOptIn: Boolean(document.querySelector('#prof-leaderboard-optin')?.checked),
    leaderboardAlias: String(document.querySelector('#prof-leaderboard-alias')?.value || '').trim().slice(0, 32),
  };
  try {
    const res = await apiFetch('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(nextProfile),
    });
    currentUser = res.user;
    let syncedCloud = false;
    if (isCurrentUserFirebaseVerified()) {
      await syncUserProfileToFirestore({
        ...currentUser,
        ...nextProfile,
      });
      syncedCloud = true;
    }
    updateAuthHeaderUI();
    renderProfileIdentitySummary({ syncInputs: false });
    loadEliteGuestsLeaderboard();
    if (status) {
      status.textContent = syncedCloud ? 'Saved & synced to Cloud Firestore!' : 'Saved!';
    }
  } catch (err) {
    if (status) status.textContent = err.message;
  }
});

async function performSignOut({ ownerPrompt = false } = {}) {
  detachUserFirestoreListeners();
  setStoredSessionToken('');
  await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
  await signOutFirebase();
  currentUser = null;
  updateAuthHeaderUI();
  await Promise.all([loadReservations(), loadEliteGuestsLeaderboard()]);
  openAuthModal({ ownerPrompt });
}

document.querySelector('#profile-logout-btn')?.addEventListener('click', () => {
  performSignOut({ ownerPrompt: false });
});

profileSwitchOwnerBtn?.addEventListener('click', async () => {
  await performSignOut({ ownerPrompt: true });
  googleSignInBtn?.focus();
});

function handleOpenOwnerStudio() {
  if (currentUser?.role === 'owner') {
    if (authModal) authModal.hidden = true;
    ownerController.openModal('overview');
  } else {
    openAuthModal({ ownerPrompt: true });
  }
}

document.querySelector('#open-owner-nav-btn')?.addEventListener('click', handleOpenOwnerStudio);
document.querySelector('#mobile-owner-nav-btn')?.addEventListener('click', () => {
  closeMobileNav();
  handleOpenOwnerStudio();
});
document.querySelector('#profile-open-owner-btn')?.addEventListener('click', handleOpenOwnerStudio);
document.querySelector('#footer-owner-link')?.addEventListener('click', handleOpenOwnerStudio);

// New Food Items Slider (Preserved Behavior)
const newFoodSection = document.querySelector('#new-food-items');
const newFoodTrack = document.querySelector('#new-food-track');
const newFoodPrevBtn = document.querySelector('#new-food-prev');
const newFoodNextBtn = document.querySelector('#new-food-next');
const newFoodToggleBtn = document.querySelector('#new-food-toggle');
const newFoodDots = document.querySelector('#new-food-dots');

if (newFoodSection && newFoodTrack) {
  const slides = newFoodTrack.querySelectorAll('.new-food-slide');
  const totalSlides = slides.length;
  let currentSlideIndex = 0;
  let isPaused = false;
  let isHoveredOrFocused = false;
  let autoSlideTimer = null;

  function renderDots(maxIndex) {
    if (!newFoodDots) return;
    newFoodDots.innerHTML = '';
    for (let i = 0; i <= maxIndex; i += 1) {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = i === currentSlideIndex ? 'slider-dot active' : 'slider-dot';
      dot.setAttribute('role', 'tab');
      dot.setAttribute('aria-selected', i === currentSlideIndex ? 'true' : 'false');
      dot.setAttribute('aria-label', `Go to slide ${i + 1}`);
      dot.addEventListener('click', () => goToSlide(i));
      newFoodDots.appendChild(dot);
    }
  }

  function updateSliderPosition() {
    const visibleCount = getVisibleCardsCount(window.innerWidth);
    const maxIndex = getMaxSlideIndex(totalSlides, visibleCount);
    currentSlideIndex = clampSlideIndex(currentSlideIndex, maxIndex);
    newFoodTrack.style.setProperty('--visible-cards', String(visibleCount));
    const offsetPercent = getTrackOffsetPercent(currentSlideIndex, visibleCount);
    newFoodTrack.style.transform = `translateX(-${offsetPercent}%)`;
    renderDots(maxIndex);
  }

  function goToSlide(index) {
    const visibleCount = getVisibleCardsCount(window.innerWidth);
    const maxIndex = getMaxSlideIndex(totalSlides, visibleCount);
    currentSlideIndex = clampSlideIndex(index, maxIndex);
    updateSliderPosition();
  }

  function stepNext() {
    const visibleCount = getVisibleCardsCount(window.innerWidth);
    const maxIndex = getMaxSlideIndex(totalSlides, visibleCount);
    currentSlideIndex = getNextSlideIndex(currentSlideIndex, maxIndex);
    updateSliderPosition();
  }

  function stepPrev() {
    const visibleCount = getVisibleCardsCount(window.innerWidth);
    const maxIndex = getMaxSlideIndex(totalSlides, visibleCount);
    currentSlideIndex = getPrevSlideIndex(currentSlideIndex, maxIndex);
    updateSliderPosition();
  }

  function stopAutoSlide() {
    if (autoSlideTimer !== null) {
      window.clearInterval(autoSlideTimer);
      autoSlideTimer = null;
    }
  }

  function startAutoSlide() {
    stopAutoSlide();
    if (isPaused || isHoveredOrFocused) return;
    autoSlideTimer = window.setInterval(stepNext, 3500);
  }

  newFoodNextBtn?.addEventListener('click', () => {
    stepNext();
    startAutoSlide();
  });

  newFoodPrevBtn?.addEventListener('click', () => {
    stepPrev();
    startAutoSlide();
  });

  newFoodToggleBtn?.addEventListener('click', () => {
    isPaused = !isPaused;
    newFoodToggleBtn.setAttribute('aria-pressed', String(isPaused));
    newFoodToggleBtn.setAttribute('aria-label', isPaused ? 'Resume auto slide' : 'Pause auto slide');
    const icon = newFoodToggleBtn.querySelector('i');
    if (icon) icon.className = isPaused ? 'fa-solid fa-play' : 'fa-solid fa-pause';
    if (isPaused) stopAutoSlide();
    else startAutoSlide();
  });

  newFoodSection.addEventListener('mouseenter', () => {
    isHoveredOrFocused = true;
    stopAutoSlide();
  });

  newFoodSection.addEventListener('mouseleave', () => {
    isHoveredOrFocused = false;
    startAutoSlide();
  });

  window.addEventListener('resize', updateSliderPosition);
  updateSliderPosition();
  startAutoSlide();
}

// Lightweight Lottie vector animations & reduced-motion-safe scroll reveals
function initVisualAnimations() {
  const reducedMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const prefersReducedMotion = Boolean(reducedMotionQuery?.matches);

  const lottieSlots = [
    { el: document.querySelector('#hero-lottie-sparkle'), data: getHeroSparklesLottieData },
    { el: document.querySelector('#cafe-lottie-aroma'), data: getCafeAromaLottieData },
  ];

  const activeInstances = [];
  for (const slot of lottieSlots) {
    if (!slot.el) continue;
    try {
      const anim = lottie.loadAnimation({
        container: slot.el,
        renderer: 'svg',
        loop: !prefersReducedMotion,
        autoplay: !prefersReducedMotion,
        animationData: slot.data(),
      });
      if (prefersReducedMotion) {
        anim.goToAndStop(30, true);
      }
      activeInstances.push(anim);
    } catch {
      // Non-critical visual accent fallback
    }
  }

  reducedMotionQuery?.addEventListener?.('change', (evt) => {
    for (const anim of activeInstances) {
      if (evt.matches) {
        anim.pause();
      } else {
        anim.loop = true;
        anim.play();
      }
    }
  });

  const revealTargets = document.querySelectorAll('.reveal-on-scroll');
  if (!revealTargets.length) return;

  if (prefersReducedMotion || typeof window.IntersectionObserver !== 'function') {
    revealTargets.forEach((el) => el.classList.add('is-revealed'));
    return;
  }

  const revealElementAndAncestors = (target) => {
    if (!target) return;
    if (target.classList?.contains('reveal-on-scroll')) {
      target.classList.add('is-revealed');
    }
    target.querySelectorAll?.('.reveal-on-scroll').forEach((child) => child.classList.add('is-revealed'));
  };

  if (window.location.hash && window.location.hash.length > 1) {
    try {
      revealElementAndAncestors(document.querySelector(window.location.hash));
    } catch {
      // ignore invalid hash selectors
    }
  }

  document.addEventListener('click', (event) => {
    const anchor = event.target.closest?.('a[href^="#"]');
    const href = anchor?.getAttribute('href');
    if (href && href.length > 1) {
      try {
        revealElementAndAncestors(document.querySelector(href));
      } catch {
        // ignore invalid selectors
      }
    }
  });

  window.addEventListener('hashchange', () => {
    if (window.location.hash && window.location.hash.length > 1) {
      try {
        revealElementAndAncestors(document.querySelector(window.location.hash));
      } catch {
        // ignore invalid selectors
      }
    }
  });

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-revealed');
          observer.unobserve(entry.target);
        }
      }
    },
    { threshold: 0, rootMargin: '120px 0px 120px 0px' }
  );

  revealTargets.forEach((el) => observer.observe(el));
}

// Interactive Three.js 3D Culinary Scene Slide
function initScene3DSlide() {
  const section = document.querySelector('#pier25-3d-slide');
  const mountEl = document.querySelector('#scene-3d-canvas-mount');
  if (!section || !mountEl) return;

  const eyebrowEl = document.querySelector('#scene-3d-eyebrow');
  const titleEl = document.querySelector('#scene-3d-title');
  const subtitleEl = document.querySelector('#scene-3d-subtitle');
  const partCaptionEl = document.querySelector('#scene-3d-part-caption');
  const dockWrap = document.querySelector('#scene-3d-dock-wrap');
  const dockToggleBtn = document.querySelector('#scene-3d-dock-toggle');
  const prevBtn = document.querySelector('#scene-3d-prev');
  const nextBtn = document.querySelector('#scene-3d-next');
  const explodeInput = document.querySelector('#scene-3d-explode');
  const autoRotateBtn = document.querySelector('#scene-3d-autorotate');
  const orderBtn = document.querySelector('#scene-3d-order-btn');
  const slideBtns = Array.from(document.querySelectorAll('[data-scene-slide]'));
  const camBtns = Array.from(document.querySelectorAll('[data-cam-preset]'));

  let activeSlideMeta = getSceneSlide(0);
  let dockOpen = true;
  let autoRotateEnabled = true;

  function syncSlideHud(meta) {
    activeSlideMeta = meta;
    if (eyebrowEl) {
      eyebrowEl.textContent = `${meta.eyebrow} · Slide ${meta.index + 1} of ${SCENE_SLIDES.length}`;
    }
    if (titleEl) titleEl.textContent = meta.title;
    if (subtitleEl) subtitleEl.textContent = meta.subtitle;
    if (orderBtn) orderBtn.textContent = `Order · ₹${meta.priceInr}`;

    slideBtns.forEach((btn) => {
      const idx = Number(btn.getAttribute('data-scene-slide'));
      const active = idx === meta.index;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  let controller = null;
  try {
    controller = mountPier25Scene3D({
      mountEl,
      statusEl: section,
      partCaptionEl,
      onSlideChange: syncSlideHud,
    });
    window.__pier25Scene3D = controller;
  } catch (err) {
    if (partCaptionEl) {
      partCaptionEl.textContent = '3D viewport unavailable in this browser context.';
    }
    console.warn('3D scene mount skipped:', err?.message || err);
    return;
  }

  function setDockOpen(nextOpen) {
    dockOpen = Boolean(nextOpen);
    section.dataset.dockOpen = String(dockOpen);
    dockWrap?.classList.toggle('is-collapsed', !dockOpen);
    if (dockToggleBtn) {
      dockToggleBtn.setAttribute('aria-expanded', String(dockOpen));
      const icon = dockToggleBtn.querySelector('i');
      const label = dockToggleBtn.querySelector('span');
      if (icon) icon.className = dockOpen ? 'fa-solid fa-chevron-down' : 'fa-solid fa-chevron-up';
      if (label) label.textContent = dockOpen ? 'Hide Controls' : 'Show Controls';
    }
  }

  dockToggleBtn?.addEventListener('click', () => setDockOpen(!dockOpen));

  prevBtn?.addEventListener('click', () => {
    const nextIdx = stepSlideCursor(controller.getActiveSlideIndex(), -1);
    controller.setSlide(nextIdx);
  });

  nextBtn?.addEventListener('click', () => {
    const nextIdx = stepSlideCursor(controller.getActiveSlideIndex(), 1);
    controller.setSlide(nextIdx);
  });

  slideBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-scene-slide'));
      controller.setSlide(idx);
    });
  });

  camBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.getAttribute('data-cam-preset') || 'hero';
      camBtns.forEach((b) => {
        const isCurrent = b === btn;
        b.classList.toggle('is-active', isCurrent);
        b.setAttribute('aria-pressed', String(isCurrent));
      });
      controller.setCameraPreset(preset);
    });
  });

  explodeInput?.addEventListener('input', () => {
    const normalized = Number(explodeInput.value) / 100;
    controller.setExplode(normalized);
  });

  autoRotateBtn?.addEventListener('click', () => {
    autoRotateEnabled = !autoRotateEnabled;
    autoRotateBtn.classList.toggle('is-active', autoRotateEnabled);
    autoRotateBtn.setAttribute('aria-pressed', String(autoRotateEnabled));
    controller.setAutoRotate(autoRotateEnabled);
  });

  orderBtn?.addEventListener('click', () => {
    const targetName = String(activeSlideMeta.dishName || '').toLowerCase();
    const dish =
      menuItems.find((m) => m.id === activeSlideMeta.dishId) ||
      menuItems.find((m) => String(m.name || '').toLowerCase() === targetName) ||
      menuItems.find((m) => String(m.name || '').toLowerCase().includes(targetName));
    if (dish && cartController.addDish(dish, 1, null, 'individual')) {
      cartController.openDrawer();
    } else if (dish) {
      openDishModal(dish.id);
    } else if (partCaptionEl) {
      partCaptionEl.textContent = `${activeSlideMeta.dishName} is featured on our live menu`;
    }
  });

  window.addEventListener('keydown', (event) => {
    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) {
      return;
    }
    const r = section.getBoundingClientRect();
    const inViewport = r.bottom > 100 && r.top < window.innerHeight - 100;
    if (!inViewport) return;

    if (event.key === 'h' || event.key === 'H') {
      setDockOpen(!dockOpen);
    } else if (event.key === 'ArrowRight') {
      controller.setSlide(stepSlideCursor(controller.getActiveSlideIndex(), 1));
    } else if (event.key === 'ArrowLeft') {
      controller.setSlide(stepSlideCursor(controller.getActiveSlideIndex(), -1));
    }
  });

  const params = new URLSearchParams(window.location.search || '');
  const targetSceneParam = params.get('scene');
  if (params.get('autostart') === '1' && !targetSceneParam) {
    window.requestAnimationFrame(() => {
      const top = Math.max(0, section.getBoundingClientRect().top + window.scrollY - 76);
      window.scrollTo({ top, behavior: 'auto' });
      controller.requestRender?.();
    });
  }
  return controller;
}

function bindCollapsingDock(sectionEl, wrapEl, toggleBtn) {
  let open = true;
  const setOpen = (next) => {
    open = Boolean(next);
    if (sectionEl) sectionEl.dataset.dockOpen = String(open);
    wrapEl?.classList.toggle('is-collapsed', !open);
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', String(open));
      const icon = toggleBtn.querySelector('i');
      const label = toggleBtn.querySelector('span');
      if (icon) icon.className = open ? 'fa-solid fa-chevron-down' : 'fa-solid fa-chevron-up';
      if (label) label.textContent = open ? 'Hide Controls' : 'Show Controls';
    }
  };
  toggleBtn?.addEventListener('click', () => setOpen(!open));
  window.addEventListener('keydown', (event) => {
    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) return;
    if (event.key !== 'h' && event.key !== 'H') return;
    const r = sectionEl?.getBoundingClientRect();
    if (r && r.bottom > 100 && r.top < window.innerHeight - 100) {
      setOpen(!open);
    }
  });
}

function initRoastery3DShowcase() {
  const section = document.querySelector('#roastery-3d-showcase');
  const mountEl = document.querySelector('#roastery-3d-canvas-mount');
  if (!section || !mountEl) return null;

  const eyebrowEl = document.querySelector('#roastery-3d-eyebrow');
  const titleEl = document.querySelector('#roastery-3d-title');
  const subtitleEl = document.querySelector('#roastery-3d-subtitle');
  const captionEl = document.querySelector('#roastery-3d-caption');
  const moodBtns = Array.from(document.querySelectorAll('[data-roastery-mood]'));
  const pourBtn = document.querySelector('#roastery-pour-toggle');
  const orbitBtn = document.querySelector('#roastery-orbit-toggle');

  let controller = null;
  try {
    controller = mountRoasteryOrrery3D({
      mountEl,
      statusEl: section,
      captionEl,
      onMoodChange: (mood) => {
        if (eyebrowEl) eyebrowEl.textContent = mood.eyebrow;
        if (titleEl) titleEl.textContent = mood.title;
        if (subtitleEl) subtitleEl.textContent = mood.subtitle;
        moodBtns.forEach((btn) => {
          const active = btn.getAttribute('data-roastery-mood') === mood.id;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-pressed', String(active));
        });
      },
    });
  } catch (err) {
    console.warn('Roastery 3D showcase skipped:', err?.message || err);
    return null;
  }

  bindCollapsingDock(
    section,
    document.querySelector('#roastery-3d-dock-wrap'),
    document.querySelector('#roastery-3d-dock-toggle'),
  );

  moodBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      controller?.setMood(btn.getAttribute('data-roastery-mood'));
    });
  });

  let pourOn = true;
  pourBtn?.addEventListener('click', () => {
    pourOn = !pourOn;
    pourBtn.classList.toggle('is-active', pourOn);
    pourBtn.setAttribute('aria-pressed', String(pourOn));
    controller?.setPourActive(pourOn);
  });

  let orbitOn = true;
  orbitBtn?.addEventListener('click', () => {
    orbitOn = !orbitOn;
    orbitBtn.classList.toggle('is-active', orbitOn);
    orbitBtn.setAttribute('aria-pressed', String(orbitOn));
    controller?.setAutoOrbit(orbitOn);
  });

  const params = new URLSearchParams(window.location.search || '');
  if (params.get('scene') === 'roastery') {
    window.requestAnimationFrame(() => {
      const top = Math.max(0, section.getBoundingClientRect().top + window.scrollY - 76);
      window.scrollTo({ top, behavior: 'auto' });
      controller?.forceVisibleRender?.();
    });
  }
  return controller;
}

function initCourtyardPavilion3D() {
  const section = document.querySelector('#courtyard-3d-pavilion');
  const mountEl = document.querySelector('#pavilion-3d-canvas-mount');
  if (!section || !mountEl) return null;

  const eyebrowEl = document.querySelector('#pavilion-3d-eyebrow');
  const titleEl = document.querySelector('#pavilion-3d-title');
  const subtitleEl = document.querySelector('#pavilion-3d-subtitle');
  const captionEl = document.querySelector('#pavilion-3d-caption');
  const zoneBtns = Array.from(document.querySelectorAll('[data-pavilion-zone]'));
  const atmoBtns = Array.from(document.querySelectorAll('[data-pavilion-atmo]'));
  const reserveBtn = document.querySelector('#pavilion-3d-reserve-btn');

  let controller = null;
  try {
    controller = mountCourtyardPavilion3D({
      mountEl,
      statusEl: section,
      captionEl,
      onZoneChange: (zone) => {
        if (eyebrowEl) eyebrowEl.textContent = zone.eyebrow;
        if (titleEl) titleEl.textContent = zone.title;
        if (subtitleEl) subtitleEl.textContent = zone.subtitle;
        zoneBtns.forEach((btn) => {
          const active = btn.getAttribute('data-pavilion-zone') === zone.id;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-pressed', String(active));
        });
      },
    });
  } catch (err) {
    console.warn('Courtyard 3D pavilion skipped:', err?.message || err);
    return null;
  }

  bindCollapsingDock(
    section,
    document.querySelector('#pavilion-3d-dock-wrap'),
    document.querySelector('#pavilion-3d-dock-toggle'),
  );

  zoneBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      controller?.setZone(btn.getAttribute('data-pavilion-zone'));
    });
  });

  atmoBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const atmo = btn.getAttribute('data-pavilion-atmo') || 'twilight';
      atmoBtns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      controller?.setAtmosphere(atmo);
    });
  });

  reserveBtn?.addEventListener('click', () => {
    const activeZone = controller?.getActiveZone?.();
    const partyInput = document.querySelector('#booking-party-size');
    const nameInput = document.querySelector('#booking-name');
    if (partyInput && activeZone) {
      partyInput.value = String(activeZone.guestsDefault);
      partyInput.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (captionEl && activeZone) {
      captionEl.textContent = `Selected ${activeZone.label} (${activeZone.guestsDefault} guests) for reservation below`;
    }
    document.querySelector('#book-table')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => nameInput?.focus(), 350);
  });

  const params = new URLSearchParams(window.location.search || '');
  if (params.get('scene') === 'pavilion') {
    window.requestAnimationFrame(() => {
      const top = Math.max(0, section.getBoundingClientRect().top + window.scrollY - 76);
      window.scrollTo({ top, behavior: 'auto' });
      controller?.forceVisibleRender?.();
    });
  }
  return controller;
}

// Boot Application State
async function bootstrap() {
  initVisualAnimations();
  const culinaryScene = initScene3DSlide();
  const roasteryScene = initRoastery3DShowcase();
  const pavilionScene = initCourtyardPavilion3D();
  window.__pier25Scenes = { culinary: culinaryScene, roastery: roasteryScene, pavilion: pavilionScene };
  const initialTableState = applyTableSessionFromUrl(window.location.search, window.location.hash, { scrollToMenu: false });
  try {
    const authRes = await apiFetch('/api/auth/me');
    currentUser = authRes.user || null;
    if (!currentUser && getStoredSessionToken()) {
      setStoredSessionToken('');
    }
  } catch {
    currentUser = null;
    setStoredSessionToken('');
  }
  updateAuthHeaderUI();
  await Promise.all([loadMenuCatalog(), loadReviews(), loadReservations(), loadEliteGuestsLeaderboard()]);
  await loadExperiences();

  const bootParams = new URLSearchParams(window.location.search || '');
  const targetScene = bootParams.get('scene');
  const scrollTargetEl =
    targetScene === 'roastery'
      ? document.querySelector('#roastery-3d-showcase')
      : targetScene === 'pavilion'
        ? document.querySelector('#courtyard-3d-pavilion')
        : bootParams.get('autostart') === '1'
          ? document.querySelector('#pier25-3d-slide')
          : null;
  if (scrollTargetEl) {
    window.requestAnimationFrame(() => {
      const top = Math.max(0, scrollTargetEl.getBoundingClientRect().top + window.scrollY - 76);
      window.scrollTo({ top, behavior: 'auto' });
      if (targetScene === 'roastery') roasteryScene?.forceVisibleRender?.();
      else if (targetScene === 'pavilion') pavilionScene?.forceVisibleRender?.();
      else culinaryScene?.requestRender?.();
    });
  }

  subscribeFirebaseAuth(async (firebaseUser) => {
    if (isFirebaseUserVerified(firebaseUser)) {
      const sessionChanged = await hydrateFromFirebaseUser(firebaseUser, { syncBackendSession: true });
      if (sessionChanged) {
        await Promise.all([loadReservations(), loadEliteGuestsLeaderboard()]);
        if (authModal && !authModal.hidden) {
          openAuthModal();
        }
      }
    } else {
      detachUserFirestoreListeners();
      renderProfileProviderBadge();
    }
  });

  const returnOrderId = new URLSearchParams(window.location.search || '').get('orderId');
  if (returnOrderId) {
    cartController.verifyOrderById(returnOrderId);
  } else if (initialTableState?.hasTable && initialTableState?.openMenu) {
    document.querySelector('#interactive-menu')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

bootstrap();
