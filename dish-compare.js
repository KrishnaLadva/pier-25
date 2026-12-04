import { formatINR, getComboItemPrice, getEffectiveItemPrice } from './cart-checkout.js';
import { isDailySpecialActive } from './daily-specials.js';

export const COMPARE_MIN_ITEMS = 2;
export const COMPARE_MAX_ITEMS = 3;
export const COMPARE_QUESTION_MAX_CHARS = 160;
export const COMPARE_AVOID_MAX_CHARS = 120;
export const COMPARE_MAX_BUDGET_INR = 100000;

export const ALLOWED_SPICE_PREFERENCES = Object.freeze(['any', 'mild', 'medium', 'spicy']);
export const NOT_PROVIDED_TEXT = 'Not provided — ask our team';
export const ALLERGY_SAFETY_NOTICE =
  'For allergies or strict dietary requirements, please confirm ingredients and cross-contact precautions with restaurant staff.';
export const AVOID_PREFERENCE_NOTE =
  'Preference filter only — not an allergy or cross-contact safety guarantee.';

export function sanitizeCompareText(value = '', maxLength = 200) {
  const cleaned = String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.slice(0, maxLength);
}

export function normalizeCompareIds(ids = []) {
  if (!Array.isArray(ids)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of ids) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function addCompareSelection(currentIds = [], dishId = '') {
  const cleanId = typeof dishId === 'string' ? dishId.trim() : '';
  const cleanIds = normalizeCompareIds(currentIds);
  if (!cleanId) {
    return {
      ids: cleanIds,
      changed: false,
      action: 'invalid',
      code: 'INVALID_ID',
      message: 'Please select a valid menu dish to compare.',
    };
  }
  if (cleanIds.includes(cleanId)) {
    return {
      ids: cleanIds,
      changed: false,
      action: 'duplicate',
      code: 'DUPLICATE',
      message: 'This dish is already in your comparison selection.',
    };
  }
  if (cleanIds.length >= COMPARE_MAX_ITEMS) {
    return {
      ids: cleanIds,
      changed: false,
      action: 'limit_reached',
      code: 'LIMIT_REACHED',
      message: 'You can compare up to 3 dishes at a time. Remove one dish before adding a fourth.',
    };
  }
  return {
    ids: [...cleanIds, cleanId],
    changed: true,
    action: 'added',
    code: 'ADDED',
    message: '',
  };
}

export function toggleCompareSelection(currentIds = [], dishId = '') {
  const cleanId = typeof dishId === 'string' ? dishId.trim() : '';
  const cleanIds = normalizeCompareIds(currentIds);
  if (!cleanId) {
    return {
      ids: cleanIds,
      changed: false,
      action: 'invalid',
      code: 'INVALID_ID',
      message: 'Please select a valid menu dish to compare.',
    };
  }
  if (cleanIds.includes(cleanId)) {
    return {
      ids: cleanIds.filter((id) => id !== cleanId),
      changed: true,
      action: 'removed',
      code: 'REMOVED',
      message: '',
    };
  }
  return addCompareSelection(cleanIds, cleanId);
}

export function removeCompareSelection(currentIds = [], dishId = '') {
  const cleanId = typeof dishId === 'string' ? dishId.trim() : '';
  return normalizeCompareIds(currentIds).filter((id) => id !== cleanId);
}

export function clearCompareSelection() {
  return [];
}

export function pruneCompareSelectionAgainstMenu(currentIds = [], menuItems = []) {
  const menuSet = new Set((Array.isArray(menuItems) ? menuItems : []).map((m) => m?.id).filter(Boolean));
  const cleanIds = normalizeCompareIds(currentIds);
  const kept = [];
  const removedIds = [];
  for (const id of cleanIds) {
    if (menuSet.has(id)) {
      kept.push(id);
    } else {
      removedIds.push(id);
    }
  }
  return { ids: kept, removedIds };
}

export function getVerifiedSpiceLevel(dish) {
  const raw = sanitizeCompareText(dish?.spiceLevel || '', 60);
  if (raw) {
    return { provided: true, value: raw };
  }
  return { provided: false, value: NOT_PROVIDED_TEXT };
}

export function getVerifiedServingGuidance(dish) {
  const raw = sanitizeCompareText(
    dish?.servingGuidance || dish?.portionSize || dish?.servingSize || '',
    80
  );
  if (raw) {
    return { provided: true, value: raw };
  }
  return { provided: false, value: NOT_PROVIDED_TEXT };
}

export function getVerifiedAllergenInfo(dish) {
  if (Array.isArray(dish?.allergens)) {
    const clean = dish.allergens.map((a) => sanitizeCompareText(a, 40)).filter(Boolean);
    if (clean.length > 0) {
      return { provided: true, value: clean.join(', ') };
    }
  }
  const str = sanitizeCompareText(dish?.allergenInfo || (typeof dish?.allergens === 'string' ? dish.allergens : ''), 140);
  if (str) {
    return { provided: true, value: str };
  }
  return { provided: false, value: NOT_PROVIDED_TEXT };
}

export function getVerifiedIngredients(dish) {
  const items = Array.isArray(dish?.ingredients)
    ? dish.ingredients.map((ing) => sanitizeCompareText(ing, 60)).filter(Boolean)
    : [];
  return {
    provided: items.length > 0,
    items,
    displayText: items.length > 0 ? items.join(', ') : NOT_PROVIDED_TEXT,
  };
}

export function getVerifiedDietaryTags(dish) {
  const tags = Array.isArray(dish?.dietaryTags)
    ? dish.dietaryTags.map((t) => sanitizeCompareText(t, 40)).filter(Boolean)
    : [];
  return {
    provided: tags.length > 0,
    tags,
    displayText: tags.length > 0 ? tags.join(' · ') : NOT_PROVIDED_TEXT,
  };
}

export function buildCheckoutChargesSummary(settings = {}) {
  const taxRate = Number.isFinite(Number(settings?.taxRate)) ? Number(settings.taxRate) : 0.05;
  const taxPct = Math.round(taxRate * 10000) / 100;
  const deliveryFee = Number.isFinite(Number(settings?.deliveryFee)) ? Number(settings.deliveryFee) : 40;
  const freeDeliveryThreshold = Number.isFinite(Number(settings?.freeDeliveryThreshold))
    ? Number(settings.freeDeliveryThreshold)
    : 499;
  const currency = settings?.currency || 'INR';
  const summaryText = `Prices are in INR (₹) and exclude ${taxPct}% GST. Delivery is ${formatINR(deliveryFee)} below ${formatINR(freeDeliveryThreshold)} (Free at ${formatINR(freeDeliveryThreshold)}+); Pickup and Dine-In have zero delivery fee.`;
  return {
    currency,
    taxRate,
    taxPct,
    deliveryFee,
    freeDeliveryThreshold,
    summaryText,
  };
}

export function buildFactualDishComparison(
  menuItems = [],
  selectedIds = [],
  { pricingMode = 'individual', settings = {}, nowMs = Date.now() } = {}
) {
  const byId = new Map((Array.isArray(menuItems) ? menuItems : []).map((m) => [m.id, m]));
  const cleanIds = normalizeCompareIds(selectedIds).slice(0, COMPARE_MAX_ITEMS);
  const dishes = [];
  const missingIds = [];

  for (const id of cleanIds) {
    const dish = byId.get(id);
    if (!dish) {
      missingIds.push(id);
      continue;
    }

    const supportsCombo = getComboItemPrice(dish) !== null;
    const effectiveMode = pricingMode === 'combo' && supportsCombo ? 'combo' : 'individual';
    const effectivePriceINR = getEffectiveItemPrice(dish, effectiveMode, nowMs);
    const regularPriceINR = Number.isFinite(Number(dish.price)) && Number(dish.price) > 0 ? Number(dish.price) : null;
    const dailySpecialActive = effectiveMode === 'individual' && isDailySpecialActive(dish, nowMs);
    const isSoldOut = dish.available === false || dish.stockStatus === 'out_of_stock';
    const isLimitedStock = !isSoldOut && dish.stockStatus === 'low_stock';
    const isPricePending = effectivePriceINR === null;
    const orderable = !isSoldOut && !isPricePending;

    const availabilityLabel = isSoldOut
      ? 'Sold Out'
      : isPricePending
        ? 'Unavailable (Price Pending)'
        : isLimitedStock
          ? 'Available (Limited Batch)'
          : 'Available';

    const ingredientsInfo = getVerifiedIngredients(dish);
    const spiceInfo = getVerifiedSpiceLevel(dish);
    const servingInfo = getVerifiedServingGuidance(dish);
    const allergenInfo = getVerifiedAllergenInfo(dish);
    const dietaryTagsInfo = getVerifiedDietaryTags(dish);

    const customisationGroups = Array.isArray(dish.customisationOptions)
      ? dish.customisationOptions
          .map((g) => ({
            name: sanitizeCompareText(g?.name || '', 50),
            choices: Array.isArray(g?.choices)
              ? g.choices.map((c) => sanitizeCompareText(c, 50)).filter(Boolean)
              : [],
          }))
          .filter((g) => g.name && g.choices.length > 0)
      : [];

    const missingFields = [];
    if (!ingredientsInfo.provided) missingFields.push('ingredients');
    if (!spiceInfo.provided) missingFields.push('spice level');
    if (!servingInfo.provided) missingFields.push('portion / serving guidance');
    if (!allergenInfo.provided) missingFields.push('allergen details');

    const dietaryType =
      dish.dietaryType === 'non-veg'
        ? 'non-veg'
        : dish.dietaryType === 'veg'
          ? 'veg'
          : '';

    dishes.push({
      id: dish.id,
      name: sanitizeCompareText(dish.name || '', 120) || 'Menu Dish',
      description: sanitizeCompareText(dish.description || '', 320) || NOT_PROVIDED_TEXT,
      category: sanitizeCompareText(dish.category || '', 60),
      subcategory: sanitizeCompareText(dish.subcategory || '', 60),
      imageUrl: typeof dish.imageUrl === 'string' ? dish.imageUrl.trim() : '',
      pricingMode: effectiveMode,
      supportsCombo,
      comboLabel: effectiveMode === 'combo' ? sanitizeCompareText(dish.comboLabel || 'Meal Combo Pairing', 80) : '',
      effectivePriceINR,
      regularPriceINR,
      priceDisplay: effectivePriceINR !== null ? formatINR(effectivePriceINR) : 'Price Set by Owner',
      isDailySpecial: dailySpecialActive,
      isSoldOut,
      isLimitedStock,
      isPricePending,
      orderable,
      availabilityLabel,
      dietaryType,
      dietaryTypeLabel:
        dietaryType === 'non-veg'
          ? 'Non-Vegetarian'
          : dietaryType === 'veg'
            ? 'Vegetarian'
            : NOT_PROVIDED_TEXT,
      ingredients: ingredientsInfo.items,
      ingredientsText: ingredientsInfo.displayText,
      ingredientsProvided: ingredientsInfo.provided,
      spiceLevel: spiceInfo.value,
      spiceLevelProvided: spiceInfo.provided,
      servingGuidance: servingInfo.value,
      servingGuidanceProvided: servingInfo.provided,
      dietaryTags: dietaryTagsInfo.tags,
      dietaryTagsText: dietaryTagsInfo.displayText,
      dietaryTagsProvided: dietaryTagsInfo.provided,
      allergenInfo: allergenInfo.value,
      allergenInfoProvided: allergenInfo.provided,
      hasCustomisations: customisationGroups.length > 0,
      customisationGroups,
      missingFields,
    });
  }

  return {
    dishes,
    missingIds,
    checkoutRules: buildCheckoutChargesSummary(settings),
    safetyNotice: ALLERGY_SAFETY_NOTICE,
  };
}

export function validateCompareRequestPayload(body, menuItems = []) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    const err = new Error('Comparison request payload must be a JSON object.');
    err.statusCode = 400;
    err.code = 'INVALID_SELECTION';
    throw err;
  }

  if (!Array.isArray(body.itemIds)) {
    const err = new Error('Please select 2 or 3 different dishes to compare.');
    err.statusCode = 400;
    err.code = 'INVALID_SELECTION';
    throw err;
  }

  const rawIds = body.itemIds.map((id) => (typeof id === 'string' ? id.trim() : ''));
  if (rawIds.some((id) => !id)) {
    const err = new Error('Selected dish IDs must be valid menu item identifiers.');
    err.statusCode = 400;
    err.code = 'INVALID_SELECTION';
    throw err;
  }

  const uniqueIds = [...new Set(rawIds)];
  if (uniqueIds.length !== rawIds.length) {
    const err = new Error('Please select distinct dishes without duplicates.');
    err.statusCode = 400;
    err.code = 'DUPLICATE_SELECTION';
    throw err;
  }

  if (uniqueIds.length < COMPARE_MIN_ITEMS || uniqueIds.length > COMPARE_MAX_ITEMS) {
    const err = new Error('Please choose 2 or 3 dishes to compare.');
    err.statusCode = 400;
    err.code = 'INVALID_SELECTION_COUNT';
    throw err;
  }

  const menuSet = new Set((Array.isArray(menuItems) ? menuItems : []).map((m) => m?.id).filter(Boolean));
  const missingIds = uniqueIds.filter((id) => !menuSet.has(id));
  if (missingIds.length > 0) {
    const err = new Error(
      'One or more selected dishes are no longer available on the menu. Please refresh your selection.'
    );
    err.statusCode = 400;
    err.code = 'DISH_NOT_FOUND';
    err.missingIds = missingIds;
    throw err;
  }

  const pricingMode = body.pricingMode === 'combo' ? 'combo' : 'individual';
  const rawPrefs = body.preferences && typeof body.preferences === 'object' && !Array.isArray(body.preferences)
    ? body.preferences
    : {};

  let budgetPerDishINR = null;
  if (rawPrefs.budgetPerDishINR !== undefined && rawPrefs.budgetPerDishINR !== null && String(rawPrefs.budgetPerDishINR).trim() !== '') {
    const numBudget = Number(rawPrefs.budgetPerDishINR);
    if (!Number.isFinite(numBudget) || numBudget <= 0 || numBudget > COMPARE_MAX_BUDGET_INR) {
      const err = new Error(`Budget per dish must be a positive ₹ amount up to ₹${COMPARE_MAX_BUDGET_INR.toLocaleString('en-IN')}.`);
      err.statusCode = 400;
      err.code = 'INVALID_PREFERENCES';
      throw err;
    }
    budgetPerDishINR = Math.round(numBudget * 100) / 100;
  }

  const rawSpice = String(rawPrefs.preferredSpice || 'any').trim().toLowerCase();
  if (!ALLOWED_SPICE_PREFERENCES.includes(rawSpice)) {
    const err = new Error('Preferred spice level must be one of: any, mild, medium, spicy.');
    err.statusCode = 400;
    err.code = 'INVALID_PREFERENCES';
    throw err;
  }

  const avoidIngredients = sanitizeCompareText(rawPrefs.avoidIngredients || '', COMPARE_AVOID_MAX_CHARS);
  const question = sanitizeCompareText(rawPrefs.question || '', COMPARE_QUESTION_MAX_CHARS);

  return {
    itemIds: uniqueIds,
    pricingMode,
    preferences: {
      budgetPerDishINR,
      preferredSpice: rawSpice,
      avoidIngredients,
      question,
    },
  };
}

export function validateCompareAiOutput(rawOutput, comparedDishes = []) {
  if (!rawOutput || typeof rawOutput !== 'object' || Array.isArray(rawOutput)) {
    const err = new Error('AI comparison response was empty or invalid.');
    err.statusCode = 502;
    err.code = 'AI_INVALID_OUTPUT';
    throw err;
  }

  const dishById = new Map((Array.isArray(comparedDishes) ? comparedDishes : []).map((d) => [d.id, d]));

  const summary = sanitizeCompareText(rawOutput.summary || '', 450);
  if (!summary) {
    const err = new Error('AI comparison response did not include a readable explanation.');
    err.statusCode = 502;
    err.code = 'AI_INVALID_OUTPUT';
    throw err;
  }

  let bestFitDishId = typeof rawOutput.bestFitDishId === 'string' ? rawOutput.bestFitDishId.trim() : '';
  let bestFitReason = sanitizeCompareText(rawOutput.bestFitReason || '', 280);
  let noFitReason = sanitizeCompareText(rawOutput.noFitReason || '', 280);

  if (bestFitDishId) {
    const matched = dishById.get(bestFitDishId);
    if (!matched) {
      // Never accept fabricated dish IDs outside the selected comparison
      bestFitDishId = '';
      bestFitReason = '';
      if (!noFitReason) {
        noFitReason = 'Based on your preferences and current menu data, please review the side-by-side comparison below.';
      }
    } else if (!matched.orderable) {
      // Never recommend an unavailable / sold-out / price-pending dish as ready to order
      bestFitDishId = '';
      bestFitReason = '';
      if (!noFitReason) {
        noFitReason = `${matched.name} is currently ${matched.availabilityLabel.toLowerCase()} and cannot be recommended to order right now.`;
      }
    }
  }

  const keyDifferences = Array.isArray(rawOutput.keyDifferences)
    ? rawOutput.keyDifferences.map((s) => sanitizeCompareText(s, 220)).filter(Boolean).slice(0, 5)
    : [];

  const tradeOffs = Array.isArray(rawOutput.tradeOffs)
    ? rawOutput.tradeOffs.map((s) => sanitizeCompareText(s, 220)).filter(Boolean).slice(0, 4)
    : [];

  const missingInfoToConfirm = Array.isArray(rawOutput.missingInfoToConfirm)
    ? rawOutput.missingInfoToConfirm.map((s) => sanitizeCompareText(s, 200)).filter(Boolean).slice(0, 5)
    : [];

  const anyMissingMetadata = comparedDishes.some((d) => Array.isArray(d.missingFields) && d.missingFields.length > 0);
  if (missingInfoToConfirm.length === 0 && anyMissingMetadata) {
    missingInfoToConfirm.push(
      'Verified spice level, portion size, and full allergen precautions are not listed on all menu cards — ask our team before ordering.'
    );
  }

  return {
    summary,
    bestFitDishId: bestFitDishId || null,
    bestFitReason,
    keyDifferences,
    tradeOffs,
    missingInfoToConfirm,
    noFitReason,
    safetyNotice: ALLERGY_SAFETY_NOTICE,
  };
}
