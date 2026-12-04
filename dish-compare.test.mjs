import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';

import {
  ALLERGY_SAFETY_NOTICE,
  NOT_PROVIDED_TEXT,
  addCompareSelection,
  buildFactualDishComparison,
  clearCompareSelection,
  pruneCompareSelectionAgainstMenu,
  removeCompareSelection,
  toggleCompareSelection,
  validateCompareAiOutput,
  validateCompareRequestPayload,
} from './dish-compare.js';
import { RestaurantStore } from './backend-store.mjs';
import { createAiRateLimiter, handleApiRequest } from './server.mjs';

function createMockRequest({ method = 'POST', url = '/api/ai/compare', body = null, headers = {} } = {}) {
  const raw = body === null ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  const stream = Readable.from(raw ? [Buffer.from(raw, 'utf8')] : []);
  stream.method = method;
  stream.url = url;
  stream.headers = { 'content-type': 'application/json', ...headers };
  stream.socket = { remoteAddress: '127.0.0.1' };
  return stream;
}

function createMockResponse() {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    writeHead(status, hdrs = {}) {
      this.statusCode = status;
      this.headers = { ...this.headers, ...hdrs };
      return this;
    },
    end(chunk = '') {
      this.body = chunk ? String(chunk) : '';
      return this;
    },
    json() {
      return this.body ? JSON.parse(this.body) : {};
    },
  };
  return res;
}

const SAMPLE_MENU = [
  {
    id: 'dish-a',
    name: 'Classic Espresso',
    category: 'Coffee',
    subcategory: 'Hot Coffee',
    description: 'Double ristretto with velvety crema.',
    price: 180,
    discountPrice: null,
    comboPrice: 299,
    comboLabel: 'Espresso + Butter Croissant',
    dietaryType: 'veg',
    imageUrl: '/src/assets/optimized/hot-coffee.webp',
    ingredients: ['Single-origin Arabica beans', 'Filtered water'],
    dietaryTags: ['Vegetarian'],
    customisationOptions: [{ name: 'Strength', choices: ['House Balance', 'Extra Shot'] }],
    available: true,
    stockStatus: 'in_stock',
  },
  {
    id: 'dish-b',
    name: 'Smoky Paneer Sizzler',
    category: 'Mains',
    subcategory: 'Sizzlers',
    description: 'Char-grilled cottage cheese over noodles.',
    price: 489,
    discountPrice: 449,
    dietaryType: 'veg',
    spiceLevel: 'Medium Spicy',
    servingGuidance: 'Serves 1 generously',
    allergens: ['Dairy', 'Soy', 'Gluten'],
    imageUrl: '/src/assets/optimized/paneer-sizzler.webp',
    ingredients: ['Paneer', 'Hakka noodles', 'Bell peppers'],
    dietaryTags: ['Vegetarian', 'Spicy'],
    customisationOptions: [],
    available: true,
    stockStatus: 'in_stock',
  },
  {
    id: 'dish-c',
    name: 'Sold Out Croissant',
    category: 'Croissants',
    subcategory: 'Classic Croissants',
    description: 'Flaky French butter pastry.',
    price: 240,
    dietaryType: 'veg',
    imageUrl: '/src/assets/optimized/classic-croissant.webp',
    ingredients: ['Cultured butter', 'French flour'],
    dietaryTags: ['Vegetarian'],
    customisationOptions: [],
    available: false,
    stockStatus: 'out_of_stock',
  },
  {
    id: 'dish-d',
    name: 'Chef Seasonal Tart',
    category: 'Bakery & Desserts',
    subcategory: 'Tarts',
    description: 'Limited owner-priced seasonal bake.',
    price: null,
    dietaryType: 'non-veg',
    imageUrl: '/src/assets/optimized/bakery-desserts.webp',
    ingredients: [],
    dietaryTags: [],
    customisationOptions: [],
    available: true,
    stockStatus: 'in_stock',
  },
];

test('selection helpers enforce 3-item cap, duplicate prevention, removal, clear, and menu pruning', () => {
  let step = addCompareSelection([], 'dish-a');
  assert.deepEqual(step.ids, ['dish-a']);
  assert.equal(step.action, 'added');

  const dup = addCompareSelection(step.ids, 'dish-a');
  assert.equal(dup.changed, false);
  assert.equal(dup.code, 'DUPLICATE');
  assert.deepEqual(dup.ids, ['dish-a']);

  step = toggleCompareSelection(step.ids, 'dish-b');
  step = toggleCompareSelection(step.ids, 'dish-c');
  assert.deepEqual(step.ids, ['dish-a', 'dish-b', 'dish-c']);

  const fourth = toggleCompareSelection(step.ids, 'dish-d');
  assert.equal(fourth.changed, false);
  assert.equal(fourth.code, 'LIMIT_REACHED');
  assert.match(fourth.message, /up to 3 dishes/i);
  assert.deepEqual(fourth.ids, ['dish-a', 'dish-b', 'dish-c']);

  const toggledOff = toggleCompareSelection(fourth.ids, 'dish-b');
  assert.equal(toggledOff.action, 'removed');
  assert.deepEqual(toggledOff.ids, ['dish-a', 'dish-c']);

  const removed = removeCompareSelection(fourth.ids, 'dish-a');
  assert.deepEqual(removed, ['dish-b', 'dish-c']);

  const pruned = pruneCompareSelectionAgainstMenu(['dish-a', 'ghost-dish', 'dish-b'], SAMPLE_MENU);
  assert.deepEqual(pruned.ids, ['dish-a', 'dish-b']);
  assert.deepEqual(pruned.removedIds, ['ghost-dish']);

  assert.deepEqual(clearCompareSelection(), []);
});

test('buildFactualDishComparison preserves live prices, checkout rules, and does not fabricate missing metadata', () => {
  const result = buildFactualDishComparison(
    SAMPLE_MENU,
    ['dish-a', 'dish-b', 'dish-d'],
    {
      pricingMode: 'combo',
      settings: { taxRate: 0.05, deliveryFee: 40, freeDeliveryThreshold: 499, currency: 'INR' },
    }
  );

  assert.equal(result.dishes.length, 3);
  assert.equal(result.safetyNotice, ALLERGY_SAFETY_NOTICE);
  assert.match(result.checkoutRules.summaryText, /5% GST/i);
  assert.match(result.checkoutRules.summaryText, /₹40/i);
  assert.match(result.checkoutRules.summaryText, /₹499/i);

  const espresso = result.dishes[0];
  assert.equal(espresso.pricingMode, 'combo');
  assert.equal(espresso.effectivePriceINR, 299);
  assert.equal(espresso.orderable, true);
  assert.equal(espresso.hasCustomisations, true);
  assert.equal(espresso.spiceLevel, NOT_PROVIDED_TEXT);
  assert.equal(espresso.servingGuidance, NOT_PROVIDED_TEXT);
  assert.equal(espresso.allergenInfo, NOT_PROVIDED_TEXT);

  const paneer = result.dishes[1];
  assert.equal(paneer.pricingMode, 'individual');
  assert.equal(paneer.effectivePriceINR, 449);
  assert.equal(paneer.spiceLevel, 'Medium Spicy');
  assert.equal(paneer.servingGuidance, 'Serves 1 generously');
  assert.equal(paneer.allergenInfo, 'Dairy, Soy, Gluten');

  const tart = result.dishes[2];
  assert.equal(tart.effectivePriceINR, null);
  assert.equal(tart.orderable, false);
  assert.equal(tart.dietaryTypeLabel, 'Non-Vegetarian');
  assert.equal(tart.ingredientsText, NOT_PROVIDED_TEXT);
  assert.equal(tart.allergenInfo, NOT_PROVIDED_TEXT);
});

test('validateCompareRequestPayload rejects invalid counts, duplicates, unknown dishes, and invalid preferences', () => {
  assert.throws(
    () => validateCompareRequestPayload({ itemIds: ['dish-a'] }, SAMPLE_MENU),
    (err) => err.statusCode === 400 && err.code === 'INVALID_SELECTION_COUNT'
  );
  assert.throws(
    () => validateCompareRequestPayload({ itemIds: ['dish-a', 'dish-a'] }, SAMPLE_MENU),
    (err) => err.statusCode === 400 && err.code === 'DUPLICATE_SELECTION'
  );
  assert.throws(
    () => validateCompareRequestPayload({ itemIds: ['dish-a', 'missing-id'] }, SAMPLE_MENU),
    (err) => err.statusCode === 400 && err.code === 'DISH_NOT_FOUND'
  );
  assert.throws(
    () =>
      validateCompareRequestPayload(
        { itemIds: ['dish-a', 'dish-b'], preferences: { budgetPerDishINR: -50 } },
        SAMPLE_MENU
      ),
    (err) => err.statusCode === 400 && err.code === 'INVALID_PREFERENCES'
  );
  assert.throws(
    () =>
      validateCompareRequestPayload(
        { itemIds: ['dish-a', 'dish-b'], preferences: { preferredSpice: 'nuclear' } },
        SAMPLE_MENU
      ),
    (err) => err.statusCode === 400 && err.code === 'INVALID_PREFERENCES'
  );

  const ok = validateCompareRequestPayload(
    {
      itemIds: ['dish-a', 'dish-b'],
      pricingMode: 'individual',
      preferences: {
        budgetPerDishINR: 350,
        preferredSpice: 'mild',
        avoidIngredients: 'peanuts',
        question: 'Which is lighter for breakfast?',
      },
    },
    SAMPLE_MENU
  );
  assert.deepEqual(ok.itemIds, ['dish-a', 'dish-b']);
  assert.equal(ok.preferences.budgetPerDishINR, 350);
  assert.equal(ok.preferences.preferredSpice, 'mild');
});

test('validateCompareAiOutput rejects hallucinated dish IDs and sold-out recommendations', () => {
  const comparison = buildFactualDishComparison(SAMPLE_MENU, ['dish-a', 'dish-c']);

  const soldOutRec = validateCompareAiOutput(
    {
      summary: 'Comparing espresso and croissant.',
      bestFitDishId: 'dish-c',
      bestFitReason: 'Flaky pastry.',
      noFitReason: '',
      keyDifferences: ['Espresso is ₹180; croissant is sold out.'],
      tradeOffs: ['Croissant is unavailable right now.'],
      missingInfoToConfirm: [],
    },
    comparison.dishes
  );
  assert.equal(soldOutRec.bestFitDishId, null);
  assert.match(soldOutRec.noFitReason, /sold out/i);
  assert.equal(soldOutRec.safetyNotice, ALLERGY_SAFETY_NOTICE);

  const hallucinatedRec = validateCompareAiOutput(
    {
      summary: 'Comparing espresso and croissant.',
      bestFitDishId: 'invented-dish-99',
      bestFitReason: 'Great.',
      noFitReason: '',
      keyDifferences: [],
      tradeOffs: [],
      missingInfoToConfirm: [],
    },
    comparison.dishes
  );
  assert.equal(hallucinatedRec.bestFitDishId, null);
});

test('POST /api/ai/compare integrates live store menu, handles success, unavailable, timeout, removed dish, and rate limits', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pier25-compare-'));
  try {
    const store = new RestaurantStore(join(dir, 'store.json'));
    await store.init();
    const rateLimiter = createAiRateLimiter({ limits: { dish_compare: 2 } });

    const activeIds = store.data.menuItems.slice(0, 2).map((m) => m.id);
    let capturedArgs = null;

    // 1. Success path with optional preferences
    const req1 = createMockRequest({
      body: {
        itemIds: activeIds,
        preferences: {
          budgetPerDishINR: 500,
          preferredSpice: 'mild',
          avoidIngredients: 'nuts',
          question: 'Which is better for a light coffee break?',
        },
      },
    });
    const res1 = createMockResponse();
    await handleApiRequest(req1, res1, '/api/ai/compare', {
      store,
      aiConfigured: true,
      rateLimiter,
      aiService: {
        async compareDishesWithAi(args) {
          capturedArgs = args;
          return {
            summary: 'Based on your preferences, both are within your ₹500 budget.',
            bestFitDishId: activeIds[0],
            bestFitReason: 'Based on your preferences for a light coffee break, this is the lighter choice.',
            noFitReason: '',
            keyDifferences: ['Price and category differ cleanly across your two picks.'],
            tradeOffs: ['Portion guidance is not listed on the menu.'],
            missingInfoToConfirm: ['Confirm milk and allergen handling with restaurant staff.'],
          };
        },
      },
    });
    assert.equal(res1.statusCode, 200);
    const json1 = res1.json();
    assert.equal(json1.aiConfigured, true);
    assert.equal(json1.comparison.dishes.length, 2);
    assert.equal(json1.aiAnalysis.bestFitDishId, activeIds[0]);
    assert.equal(json1.safetyNotice, ALLERGY_SAFETY_NOTICE);
    assert.equal(capturedArgs.comparedDishes[0].id, activeIds[0]);
    assert.equal(capturedArgs.preferences.question, 'Which is better for a light coffee break?');

    // 2. Timeout (504)
    const reqTimeout = createMockRequest({ body: { itemIds: activeIds } });
    const resTimeout = createMockResponse();
    await handleApiRequest(reqTimeout, resTimeout, '/api/ai/compare', {
      store,
      aiConfigured: true,
      rateLimiter,
      aiService: {
        async compareDishesWithAi() {
          const err = new Error('AI analysis timed out.');
          err.statusCode = 504;
          err.code = 'AI_TIMEOUT';
          throw err;
        },
      },
    });
    assert.equal(resTimeout.statusCode, 504);
    assert.equal(resTimeout.json().code, 'AI_TIMEOUT');

    // 3. Rate limit (429 on 3rd valid request)
    const reqLimited = createMockRequest({ body: { itemIds: activeIds } });
    const resLimited = createMockResponse();
    await handleApiRequest(reqLimited, resLimited, '/api/ai/compare', {
      store,
      aiConfigured: true,
      rateLimiter,
      aiService: { async compareDishesWithAi() { return {}; } },
    });
    assert.equal(resLimited.statusCode, 429);
    assert.equal(resLimited.json().code, 'RATE_LIMITED');
    assert.ok(resLimited.headers['Retry-After']);

    // 4. AI unavailable (503)
    const reqUnavailable = createMockRequest({ body: { itemIds: activeIds } });
    const resUnavailable = createMockResponse();
    await handleApiRequest(reqUnavailable, resUnavailable, '/api/ai/compare', {
      store,
      aiConfigured: false,
      rateLimiter: createAiRateLimiter(),
    });
    assert.equal(resUnavailable.statusCode, 503);
    assert.equal(resUnavailable.json().code, 'AI_UNAVAILABLE');

    // 5. Removed or non-existent dish ID (400)
    const reqMissing = createMockRequest({ body: { itemIds: [activeIds[0], 'removed-dish-xyz'] } });
    const resMissing = createMockResponse();
    await handleApiRequest(reqMissing, resMissing, '/api/ai/compare', {
      store,
      aiConfigured: true,
      rateLimiter: createAiRateLimiter(),
    });
    assert.equal(resMissing.statusCode, 400);
    assert.equal(resMissing.json().code, 'DISH_NOT_FOUND');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
