import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';

import {
  MAX_FOOD_PHOTO_BYTES,
  PHOTO_SAFETY_DISCLAIMER,
  validateAndEnrichFoodPhotoMatches,
  validateBase64ImagePayload,
  validatePhotoFileMeta,
} from './food-photo-matching.js';
import {
  MULTI_TOPIC_OVERLAP_NOTE,
  REDACTED_EMAIL_PLACEHOLDER,
  REDACTED_NAME_PLACEHOLDER,
  REDACTED_ORDER_REF_PLACEHOLDER,
  REDACTED_PHONE_PLACEHOLDER,
  REVIEW_MAX_MODEL_CHARS,
  REVIEW_MINIMISATION_LIMITS,
  buildMinimalReviewsForAnalysis,
  computeWhatGuestsAreSayingSummary,
  extractBatchReviewerMetadata,
  isSeededDemoReview,
  prepareReviewTextForModel,
  validateOwnerTopicCorrection,
  validateTopicAnalysisOutput,
} from './review-topics.js';
import { OWNER_EMAIL, RestaurantStore, signSessionToken } from './backend-store.mjs';
import { createAiRateLimiter, handleApiRequest } from './server.mjs';

function createValidJpegBase64(extraBytes = 32) {
  const buf = Buffer.alloc(16 + extraBytes, 0x11);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xe0;
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

function createValidPngBase64(extraBytes = 32) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const buf = Buffer.concat([sig, Buffer.alloc(extraBytes, 0x22)]);
  return `data:image/png;base64,${buf.toString('base64')}`;
}

function createValidWebpBase64(extraBytes = 32) {
  const buf = Buffer.alloc(16 + extraBytes, 0x33);
  buf.write('RIFF', 0, 'ascii');
  buf.write('WEBP', 8, 'ascii');
  return `data:image/webp;base64,${buf.toString('base64')}`;
}

function createMockRequest({ method = 'GET', url = '/', body = null, headers = {} } = {}) {
  const raw = body === null ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  const stream = Readable.from(raw ? [Buffer.from(raw, 'utf8')] : []);
  stream.method = method;
  stream.url = url;
  stream.headers = Object.fromEntries(
    Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v])
  );
  stream.socket = { remoteAddress: '127.0.0.1', encrypted: false };
  return stream;
}

function createMockResponse() {
  let statusCode = 200;
  let headers = {};
  const chunks = [];
  return {
    writeHead(code, hdrs = {}) {
      statusCode = code;
      headers = { ...hdrs };
    },
    end(data) {
      if (data) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)));
    },
    readJson() {
      const text = Buffer.concat(chunks).toString('utf8');
      return { statusCode, headers, data: text ? JSON.parse(text) : null };
    },
  };
}

async function withTempStore(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'pier25-ai-test-'));
  try {
    const store = await new RestaurantStore(join(dir, 'store.json')).init();
    await fn(store, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('validatePhotoFileMeta accepts JPEG/PNG/WebP under 5 MB and rejects invalid files', () => {
  assert.equal(validatePhotoFileMeta({ mimeType: 'image/jpeg', byteLength: 1024, fileName: 'dish.jpg' }).valid, true);
  assert.equal(validatePhotoFileMeta({ mimeType: 'image/png', byteLength: 2048, fileName: 'dish.png' }).valid, true);
  assert.equal(validatePhotoFileMeta({ mimeType: 'image/webp', byteLength: 4096, fileName: 'dish.webp' }).valid, true);

  const gif = validatePhotoFileMeta({ mimeType: 'image/gif', byteLength: 1024, fileName: 'anim.gif' });
  assert.equal(gif.valid, false);
  assert.match(gif.error, /Unsupported file type/i);

  const tooBig = validatePhotoFileMeta({ mimeType: 'image/jpeg', byteLength: MAX_FOOD_PHOTO_BYTES + 1, fileName: 'huge.jpg' });
  assert.equal(tooBig.valid, false);
  assert.match(tooBig.error, /too large/i);
});

test('validateBase64ImagePayload checks magic bytes, MIME-vs-magic mismatch, and exact decoded 5 MB upload limits', () => {
  const jpeg = validateBase64ImagePayload(createValidJpegBase64());
  assert.equal(jpeg.mimeType, 'image/jpeg');

  const png = validateBase64ImagePayload(createValidPngBase64());
  assert.equal(png.mimeType, 'image/png');

  const webp = validateBase64ImagePayload(createValidWebpBase64());
  assert.equal(webp.mimeType, 'image/webp');

  // Spoofed JPEG header with plain text bytes
  const spoofed = `data:image/jpeg;base64,${Buffer.from('not-actually-a-jpeg-image-payload').toString('base64')}`;
  assert.throws(() => validateBase64ImagePayload(spoofed), /do not match a valid JPEG/i);

  // Genuine MIME-vs-magic mismatch: PNG header declared, JPEG magic bytes sent (and WebP vs PNG)
  const validJpegBody = createValidJpegBase64().split(',')[1];
  assert.throws(
    () => validateBase64ImagePayload(`data:image/png;base64,${validJpegBody}`),
    (err) => err.statusCode === 400 && /does not match actual file contents/i.test(err.message)
  );
  const validPngRawBody = createValidPngBase64().split(',')[1];
  assert.throws(
    () => validateBase64ImagePayload(validPngRawBody, 'image/webp'),
    (err) => err.statusCode === 400 && /does not match actual file contents/i.test(err.message)
  );

  // Exact decoded 5 MB limit (5,242,880 bytes allowed; 5,242,881 bytes rejected with 413)
  const exactMaxBuf = Buffer.alloc(MAX_FOOD_PHOTO_BYTES, 0xaa);
  exactMaxBuf[0] = 0xff;
  exactMaxBuf[1] = 0xd8;
  exactMaxBuf[2] = 0xff;
  exactMaxBuf[3] = 0xe0;
  const exactOk = validateBase64ImagePayload(exactMaxBuf.toString('base64'), 'image/jpeg');
  assert.equal(exactOk.byteLength, MAX_FOOD_PHOTO_BYTES);

  const overByOneBuf = Buffer.alloc(MAX_FOOD_PHOTO_BYTES + 1, 0xaa);
  overByOneBuf[0] = 0xff;
  overByOneBuf[1] = 0xd8;
  overByOneBuf[2] = 0xff;
  overByOneBuf[3] = 0xe0;
  assert.throws(
    () => validateBase64ImagePayload(overByOneBuf.toString('base64'), 'image/jpeg'),
    (err) => err.statusCode === 413
  );
});

test('validateAndEnrichFoodPhotoMatches rejects unknown IDs, caps at 3, handles sold-out & non-food, and avoids confidence %', () => {
  const mockMenu = [
    { id: 'd1', name: 'Espresso', category: 'Coffee', price: 160, available: true, stockStatus: 'in_stock', dietaryType: 'veg', dietaryTags: ['Signature'] },
    { id: 'd2', name: 'Butter Croissant', category: 'Croissants', price: 185, available: false, stockStatus: 'out_of_stock', dietaryType: 'veg' },
    { id: 'd3', name: 'Almond Croissant', category: 'Croissants', price: 245, available: true, stockStatus: 'low_stock', dietaryType: 'veg' },
    { id: 'd4', name: 'Cappuccino', category: 'Coffee', price: 195, available: true, stockStatus: 'in_stock', dietaryType: 'veg' },
  ];

  const matched = validateAndEnrichFoodPhotoMatches(
    {
      imageStatus: 'food',
      likelyCategories: ['Coffee', 'Croissants'],
      visualSummary: 'Dark coffee cup beside a flaky pastry.',
      noMatchReason: '',
      matches: [
        { itemId: 'invented-fake-id', reason: 'Should be dropped' },
        { itemId: 'd1', reason: 'Dark espresso crema appearance' },
        { itemId: 'd2', reason: 'Crescent laminated pastry shape' },
        { itemId: 'd3', reason: 'Flaky viennoiserie crust' },
        { itemId: 'd4', reason: 'Fourth item should be trimmed by 3-card cap' },
      ],
    },
    mockMenu
  );

  assert.equal(matched.status, 'matched');
  assert.equal(matched.matches.length, 3);
  assert.deepEqual(matched.matches.map((m) => m.itemId), ['d1', 'd2', 'd3']);
  assert.equal(matched.matches[0].effectivePrice, 160);
  assert.equal(matched.matches[0].isOrderable, true);
  assert.equal(matched.matches[1].available, false);
  assert.equal(matched.matches[1].isOrderable, false);
  assert.equal(matched.matches[1].availabilityLabel, 'Sold Out');
  assert.equal(matched.matches[2].availabilityLabel, 'Limited Batch');
  assert.equal(matched.hasSoldOutMatches, true);
  assert.equal(matched.disclaimer, PHOTO_SAFETY_DISCLAIMER);
  assert.equal(matched.retained, false);

  const nonFood = validateAndEnrichFoodPhotoMatches(
    {
      imageStatus: 'non_food',
      likelyCategories: [],
      visualSummary: 'Receipt paper on a wooden desk.',
      noMatchReason: 'Photo does not show food or drinks.',
      matches: [{ itemId: 'd1', reason: 'Ignored because non_food' }],
    },
    mockMenu
  );
  assert.equal(nonFood.status, 'non_food');
  assert.equal(nonFood.matches.length, 0);

  const soldOutOnly = validateAndEnrichFoodPhotoMatches(
    {
      imageStatus: 'food',
      likelyCategories: ['Croissants'],
      visualSummary: 'Flaky croissant.',
      noMatchReason: '',
      matches: [{ itemId: 'd2', reason: 'Butter croissant match' }],
    },
    mockMenu
  );
  assert.equal(soldOutOnly.status, 'sold_out_only');
  assert.equal(soldOutOnly.allMatchesSoldOut, true);
});

test('review-topics strips PII, rejects unknown IDs, preserves mixed/sarcasm, and computes overlapping counts in code', () => {
  const rawReviews = [
    {
      id: 'rev-1',
      userId: 'seed-guest-1',
      authorName: 'Ananya Verma',
      email: 'ananya@example.com',
      rating: 5,
      comment: 'Paneer sizzler was delicious, though slightly pricey for the portion.',
      dishId: 'smoky-paneer-sizzler',
      createdAt: '2026-11-10T18:30:00.000Z',
    },
    {
      id: 'rev-live-2',
      userId: 'user-99',
      authorName: 'Karan Mehta',
      phone: '+91 98250 99999',
      rating: 2,
      comment: 'Oh great, only waited 45 minutes for lukewarm coffee and torn delivery box.',
      createdAt: '2026-11-20T12:00:00.000Z',
    },
  ];

  assert.equal(isSeededDemoReview(rawReviews[0]), true);
  assert.equal(isSeededDemoReview(rawReviews[1]), false);

  const minimal = buildMinimalReviewsForAnalysis(rawReviews);
  assert.deepEqual(minimal, [
    { id: 'rev-1', text: 'Paneer sizzler was delicious, though slightly pricey for the portion.' },
    { id: 'rev-live-2', text: 'Oh great, only waited 45 minutes for lukewarm coffee and torn delivery box.' },
  ]);
  for (const row of minimal) {
    assert.deepEqual(Object.keys(row), ['id', 'text']);
  }

  // Reject unknown ID from model
  assert.throws(
    () =>
      validateTopicAnalysisOutput(
        {
          classifications: [
            {
              reviewId: 'fabricated-rev-999',
              topics: ['food'],
              sentiment: 'positive',
              evidence: ['delicious'],
            },
          ],
        },
        minimal
      ),
    (err) => err.statusCode === 502 && /unknown review ID/i.test(err.message)
  );

  // Valid multi-topic + sarcasm classification
  const validated = validateTopicAnalysisOutput(
    {
      classifications: [
        {
          reviewId: 'rev-1',
          topics: ['food', 'price_portions'],
          sentiment: 'mixed',
          evidence: ['Paneer sizzler was delicious', 'slightly pricey for the portion'],
          toneNote: 'Praised taste, noted price/portion concern.',
        },
        {
          reviewId: 'rev-live-2',
          topics: ['food', 'service', 'delivery_packaging'],
          sentiment: 'negative',
          evidence: ['waited 45 minutes', 'lukewarm coffee', 'torn delivery box'],
          toneNote: 'Sarcastic ("Oh great") praising irony masks negative delivery/coffee wait.',
        },
      ],
    },
    minimal
  );

  const summary = computeWhatGuestsAreSayingSummary({
    reviews: rawReviews,
    aiAnalysesById: validated.classificationsById,
    correctionsById: {},
  });

  assert.equal(summary.analysedCount, 2);
  assert.equal(summary.demoCount, 1);
  assert.equal(summary.liveGuestCount, 1);
  assert.equal(summary.isSmallSample, true);
  assert.equal(summary.overlapExplanation, MULTI_TOPIC_OVERLAP_NOTE);

  const byTopic = Object.fromEntries(summary.topicBreakdown.map((t) => [t.key, t]));
  assert.equal(byTopic.food.count, 2);
  assert.equal(byTopic.food.percentage, 100);
  assert.equal(byTopic.price_portions.count, 1);
  assert.equal(byTopic.price_portions.percentage, 50);
  assert.equal(byTopic.service.count, 1);
  assert.equal(byTopic.delivery_packaging.count, 1);

  const totalPct = summary.topicBreakdown.reduce((sum, t) => sum + t.percentage, 0);
  assert.ok(totalPct > 100, 'Multi-topic overlap percentages can exceed 100%');
});

test('POST /api/ai/visual-search handles success, sold-out, non-food, invalid MIME, 413, 429, 503, 504 without retaining photos', async () => {
  await withTempStore(async (store, dir) => {
    const paneerDish = store.data.menuItems.find((m) => m.id === 'smoky-paneer-sizzler');
    assert.ok(paneerDish);

    // 1. Success path with verified match
    let req = createMockRequest({
      method: 'POST',
      url: '/api/ai/visual-search',
      body: { imageBase64: createValidJpegBase64(), mimeType: 'image/jpeg' },
    });
    let res = createMockResponse();
    await handleApiRequest(req, res, '/api/ai/visual-search', {
      store,
      aiConfigured: true,
      aiService: {
        async recognizeFoodImage() {
          return {
            imageStatus: 'food',
            likelyCategories: ['Chef Specials'],
            visualSummary: 'Sizzling cottage cheese platter with charred vegetables.',
            noMatchReason: '',
            matches: [
              { itemId: 'smoky-paneer-sizzler', reason: 'Charred paneer sizzler presentation' },
              { itemId: 'non-existent-id', reason: 'Must be filtered out' },
            ],
          };
        },
      },
    });
    let out = res.readJson();
    assert.equal(out.statusCode, 200);
    assert.equal(out.data.status, 'matched');
    assert.equal(out.data.matches.length, 1);
    assert.equal(out.data.matches[0].itemId, 'smoky-paneer-sizzler');
    assert.equal(out.data.matches[0].effectivePrice, paneerDish.price);
    assert.equal(out.data.retained, false);
    assert.equal('confidence' in out.data.matches[0], false);

    // Ensure no image artifacts written to temp directory
    const dirFiles = await readdir(dir);
    assert.deepEqual(dirFiles, ['store.json']);

    // 2. Non-food path
    req = createMockRequest({
      method: 'POST',
      url: '/api/ai/visual-search',
      body: { imageBase64: createValidPngBase64(), mimeType: 'image/png' },
    });
    res = createMockResponse();
    await handleApiRequest(req, res, '/api/ai/visual-search', {
      store,
      aiConfigured: true,
      aiService: {
        async recognizeFoodImage() {
          return {
            imageStatus: 'non_food',
            likelyCategories: [],
            visualSummary: 'Blank invoice or document.',
            noMatchReason: 'This photo does not appear to contain food or drinks.',
            matches: [],
          };
        },
      },
    });
    out = res.readJson();
    assert.equal(out.statusCode, 200);
    assert.equal(out.data.status, 'non_food');
    assert.equal(out.data.matches.length, 0);

    // 3. Invalid MIME / corrupt bytes -> 400
    req = createMockRequest({
      method: 'POST',
      url: '/api/ai/visual-search',
      body: { imageBase64: 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==' },
    });
    res = createMockResponse();
    await handleApiRequest(req, res, '/api/ai/visual-search', { store, aiConfigured: true });
    out = res.readJson();
    assert.equal(out.statusCode, 400);

    // 4. Missing AI configuration -> honest 503
    req = createMockRequest({
      method: 'POST',
      url: '/api/ai/visual-search',
      body: { imageBase64: createValidWebpBase64() },
    });
    res = createMockResponse();
    await handleApiRequest(req, res, '/api/ai/visual-search', {
      store,
      env: {},
    });
    out = res.readJson();
    assert.equal(out.statusCode, 503);
    assert.equal(out.data.code, 'AI_UNAVAILABLE');

    // 5. Timeout -> 504
    req = createMockRequest({
      method: 'POST',
      url: '/api/ai/visual-search',
      body: { imageBase64: createValidJpegBase64() },
    });
    res = createMockResponse();
    await handleApiRequest(req, res, '/api/ai/visual-search', {
      store,
      aiConfigured: true,
      aiService: {
        async recognizeFoodImage() {
          const err = new Error('AI analysis timed out.');
          err.statusCode = 504;
          throw err;
        },
      },
    });
    out = res.readJson();
    assert.equal(out.statusCode, 504);

    // 6. Rate limiting -> 429
    const strictLimiter = createAiRateLimiter({ limits: { visual_search: 1, review_topics: 1 } });
    req = createMockRequest({
      method: 'POST',
      url: '/api/ai/visual-search',
      body: { imageBase64: createValidJpegBase64() },
    });
    res = createMockResponse();
    await handleApiRequest(req, res, '/api/ai/visual-search', {
      store,
      aiConfigured: true,
      rateLimiter: strictLimiter,
      aiService: {
        async recognizeFoodImage() {
          return { imageStatus: 'unclear', likelyCategories: [], visualSummary: 'Blurry.', noMatchReason: 'Too blurry.', matches: [] };
        },
      },
    });
    assert.equal(res.readJson().statusCode, 200);

    req = createMockRequest({
      method: 'POST',
      url: '/api/ai/visual-search',
      body: { imageBase64: createValidJpegBase64() },
    });
    res = createMockResponse();
    await handleApiRequest(req, res, '/api/ai/visual-search', {
      store,
      aiConfigured: true,
      rateLimiter: strictLimiter,
    });
    out = res.readJson();
    assert.equal(out.statusCode, 429);
    assert.ok(out.headers['Retry-After']);
  });
});

test('Owner review topic routes enforce owner auth, exclude PII, compute counts, reject unknown IDs, and isolate corrections', async () => {
  await withTempStore(async (store) => {
    const guest = await store.registerUser({
      email: 'guest.reviews@example.com',
      password: 'Password123!',
      displayName: 'Guest Tester',
    });
    const guestLoginRes = createMockResponse();
    await handleApiRequest(
      createMockRequest({
        method: 'POST',
        url: '/api/auth/login',
        body: { email: guest.email, password: 'Password123!' },
      }),
      guestLoginRes,
      '/api/auth/login',
      { store }
    );
    const guestToken = guestLoginRes.readJson().data.sessionToken;

    const ownerUser = await store.upsertFirebaseUser({
      uid: 'owner-test-uid',
      email: OWNER_EMAIL,
      displayName: 'Krishna Owner',
      emailVerified: true,
    });
    // Use existing login helper pattern via /api/auth/login after setting password or register owner via store:
    const ownerStored = store.findUserById(ownerUser.uid);
    assert.equal(ownerStored.role, 'owner');
    const ownerRegisterRes = createMockResponse();
    await handleApiRequest(
      createMockRequest({
        method: 'POST',
        url: '/api/auth/register',
        body: { email: 'second@example.com', password: 'Password123!', displayName: 'Second' },
      }),
      ownerRegisterRes,
      '/api/auth/register',
      { store }
    );
    // Elevate test owner token via firebase verify bypass? Easier: generate token directly with signSessionToken or set password hash; let's use signSessionToken!
    const { signSessionToken } = await import('./backend-store.mjs');
    const ownerToken = signSessionToken(
      { uid: ownerUser.uid, role: 'owner', exp: Date.now() + 3600_000 },
      store.getSessionSecret()
    );

    // 1. Unauthenticated (401) & non-owner customer (403) rejected on all new routes
    for (const [method, url] of [
      ['GET', '/api/owner/reviews/topics'],
      ['POST', '/api/owner/reviews/topic-analysis'],
      ['PUT', '/api/owner/reviews/rev-1/topic-correction'],
      ['DELETE', '/api/owner/reviews/rev-1/topic-correction'],
    ]) {
      const unauthRes = createMockResponse();
      await handleApiRequest(createMockRequest({ method, url }), unauthRes, url, { store });
      assert.equal(unauthRes.readJson().statusCode, 401);

      const nonOwnerRes = createMockResponse();
      await handleApiRequest(
        createMockRequest({ method, url, headers: { Authorization: `Bearer ${guestToken}` } }),
        nonOwnerRes,
        url,
        { store }
      );
      assert.equal(nonOwnerRes.readJson().statusCode, 403);
    }

    // Add a live guest review alongside seeded demo reviews
    const addedReview = await store.addReview({
      user: store.findUserById(guest.uid),
      authorName: 'Private Guest Name',
      rating: 3,
      comment: 'Yeah right, "lightning fast" service took 50 minutes, but the tiramisu was heavenly.',
      dishId: 'bakery-tiramisu',
    });

    // 2. Missing AI config returns 503 cleanly
    const unavailRes = createMockResponse();
    await handleApiRequest(
      createMockRequest({
        method: 'POST',
        url: '/api/owner/reviews/topic-analysis',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: {},
      }),
      unavailRes,
      '/api/owner/reviews/topic-analysis',
      { store, env: {} }
    );
    assert.equal(unavailRes.readJson().statusCode, 503);

    // 3. Reject unknown review ID returned from model (502)
    const badModelRes = createMockResponse();
    await handleApiRequest(
      createMockRequest({
        method: 'POST',
        url: '/api/owner/reviews/topic-analysis',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: {},
      }),
      badModelRes,
      '/api/owner/reviews/topic-analysis',
      {
        store,
        aiConfigured: true,
        aiService: {
          async analyzeReviewTopics() {
            return {
              classifications: [
                { reviewId: 'does-not-exist', topics: ['food'], sentiment: 'positive', evidence: ['ok'] },
              ],
            };
          },
        },
      }
    );
    assert.equal(badModelRes.readJson().statusCode, 502);

    // 4. Successful owner analysis verifies minimal PII-free payload and computes overlapping counts
    let capturedReviewsArg = null;
    const analysisRes = createMockResponse();
    await handleApiRequest(
      createMockRequest({
        method: 'POST',
        url: '/api/owner/reviews/topic-analysis',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: {},
      }),
      analysisRes,
      '/api/owner/reviews/topic-analysis',
      {
        store,
        aiConfigured: true,
        aiService: {
          async analyzeReviewTopics({ reviews }) {
            capturedReviewsArg = reviews;
            return {
              classifications: reviews.map((r) => {
                if (r.id === addedReview.id) {
                  return {
                    reviewId: r.id,
                    topics: ['service', 'food'],
                    sentiment: 'mixed',
                    evidence: ['service took 50 minutes', 'tiramisu was heavenly'],
                    toneNote: 'Sarcastic praise ("lightning fast") about slow service alongside genuine dessert praise.',
                  };
                }
                if (r.id === 'rev-3') {
                  return {
                    reviewId: r.id,
                    topics: ['food', 'delivery_packaging'],
                    sentiment: 'mixed',
                    evidence: ['Loved the Korean Spicy Duo', 'delivery packaging had extra lime wedges'],
                    toneNote: 'Positive food, mild delivery packaging wish.',
                  };
                }
                return {
                  reviewId: r.id,
                  topics: ['food'],
                  sentiment: 'positive',
                  evidence: [r.text.slice(0, 40)],
                };
              }),
            };
          },
        },
      }
    );
    const analysisOut = analysisRes.readJson();
    assert.equal(analysisOut.statusCode, 200);
    assert.ok(Array.isArray(capturedReviewsArg));
    for (const item of capturedReviewsArg) {
      assert.deepEqual(Object.keys(item), ['id', 'text']);
      assert.equal(item.text.includes('Private Guest Name'), false);
    }
    const sum = analysisOut.data.summary;
    assert.equal(sum.analysedCount, 4);
    assert.equal(sum.demoCount, 3);
    assert.equal(sum.liveGuestCount, 1);

    // 5. Owner correction stored separately without mutating source review
    const origComment = store.data.reviews.find((r) => r.id === addedReview.id).comment;
    const corrRes = createMockResponse();
    await handleApiRequest(
      createMockRequest({
        method: 'PUT',
        url: `/api/owner/reviews/${addedReview.id}/topic-correction`,
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: {
          topics: ['service', 'food', 'atmosphere'],
          sentiment: 'negative',
          note: 'Wait time overshadowed dessert.',
        },
      }),
      corrRes,
      `/api/owner/reviews/${addedReview.id}/topic-correction`,
      { store }
    );
    const corrOut = corrRes.readJson();
    assert.equal(corrOut.statusCode, 200);
    assert.equal(corrOut.data.summary.correctedCount, 1);
    const updatedItem = corrOut.data.summary.items.find((i) => i.reviewId === addedReview.id);
    assert.equal(updatedItem.coverageStatus, 'corrected');
    assert.equal(updatedItem.effective.sentiment, 'negative');
    assert.equal(store.data.reviews.find((r) => r.id === addedReview.id).comment, origComment);

    // 6. Empty date filter does not call AI and reports isEmpty
    const emptyFilterRes = createMockResponse();
    await handleApiRequest(
      createMockRequest({
        method: 'POST',
        url: '/api/owner/reviews/topic-analysis',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: { dateFrom: '2099-01-01', dateTo: '2099-01-31' },
      }),
      emptyFilterRes,
      '/api/owner/reviews/topic-analysis',
      {
        store,
        aiConfigured: true,
        aiService: {
          async analyzeReviewTopics() {
            throw new Error('Should not be called on empty review range');
          },
        },
      }
    );
    const emptyOut = emptyFilterRes.readJson();
    assert.equal(emptyOut.statusCode, 200);
    assert.equal(emptyOut.data.summary.isEmpty, true);
    assert.equal(emptyOut.data.analysedInRun, 0);

    // 7. Revert owner correction via DELETE
    const delRes = createMockResponse();
    await handleApiRequest(
      createMockRequest({
        method: 'DELETE',
        url: `/api/owner/reviews/${addedReview.id}/topic-correction`,
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
      delRes,
      `/api/owner/reviews/${addedReview.id}/topic-correction`,
      { store }
    );
    const delOut = delRes.readJson();
    assert.equal(delOut.statusCode, 200);
    assert.equal(delOut.data.summary.correctedCount, 0);
  });
});

test('review PII redaction runs before truncation, preserves canonical review & normal phrases, validates redacted evidence, and rejects fabricated or leaky outputs', async () => {
  assert.match(REVIEW_MINIMISATION_LIMITS, /data minimisation/i);

  const syntheticComment =
    'Priya Sharma here — loved the Smoky Paneer Sizzler (₹489) and 27-layer butter croissant! ' +
    'Waited 45 minutes when we tried to order 2 coffees, please check order #44512 / ORD-9A2F1C ' +
    'and reach me at priya.sharma+vip@example.com or +91 98250 11402 for seating updates.';

  const tailPadding = ' '.repeat(0) + 'Courtyard music was lovely. '.repeat(22);
  const longBoundaryComment =
    `${tailPadding}Smoky Paneer Sizzler arrived warm — email trailing.guest@example.org or call 9825011402.`;
  assert.ok(longBoundaryComment.length > REVIEW_MAX_MODEL_CHARS);

  const syntheticReviews = [
    {
      id: 'rev-pii-1',
      userId: 'user-priya',
      authorName: 'Priya Sharma',
      email: 'priya.sharma+vip@example.com',
      phone: '+91 98250 11402',
      rating: 4,
      comment: syntheticComment,
      createdAt: '2026-11-28T10:00:00.000Z',
    },
    {
      id: 'rev-pii-long',
      userId: 'user-tail',
      authorName: 'Rohan',
      rating: 5,
      comment: longBoundaryComment,
      createdAt: '2026-11-28T11:00:00.000Z',
    },
  ];
  const originalSnapshot = JSON.stringify(syntheticReviews);

  const usersById = new Map([
    [
      'user-priya',
      { uid: 'user-priya', displayName: 'Priya Sharma', email: 'priya.sharma+vip@example.com', phone: '+91 98250 11402' },
    ],
  ]);

  const outbound = buildMinimalReviewsForAnalysis(syntheticReviews, { usersById });
  const knownMetadata = extractBatchReviewerMetadata(syntheticReviews, { usersById });

  // Original array and review text remain byte-for-byte unchanged
  assert.equal(JSON.stringify(syntheticReviews), originalSnapshot);
  assert.equal(syntheticReviews[0].comment, syntheticComment);

  assert.equal(outbound.length, 2);
  for (const row of outbound) {
    assert.deepEqual(Object.keys(row), ['id', 'text']);
  }

  const cleanText = outbound[0].text;
  assert.equal(cleanText.includes('Priya Sharma'), false);
  assert.equal(cleanText.includes('priya.sharma+vip@example.com'), false);
  assert.equal(cleanText.includes('98250'), false);
  assert.equal(cleanText.includes('44512'), false);
  assert.equal(cleanText.includes('ORD-9A2F1C'), false);
  assert.ok(cleanText.includes(REDACTED_NAME_PLACEHOLDER));
  assert.ok(cleanText.includes(REDACTED_EMAIL_PLACEHOLDER));
  assert.ok(cleanText.includes(REDACTED_PHONE_PLACEHOLDER));
  assert.ok(cleanText.includes(REDACTED_ORDER_REF_PLACEHOLDER));

  // Normal hospitality dishes, prices, durations, and quantities survive intact
  assert.ok(cleanText.includes('Smoky Paneer Sizzler (₹489)'));
  assert.ok(cleanText.includes('27-layer butter croissant'));
  assert.ok(cleanText.includes('Waited 45 minutes'));
  assert.ok(cleanText.includes('order 2 coffees'));

  // Long review is redacted BEFORE truncating to 500 chars (no truncated partial email at tail)
  assert.ok(outbound[1].text.length <= REVIEW_MAX_MODEL_CHARS);
  assert.equal(outbound[1].text.includes('trailing.guest'), false);
  assert.equal(outbound[1].text.includes('9825011402'), false);

  // Redacted verbatim evidence validates and computes signature from canonical review
  const validModelRes = validateTopicAnalysisOutput(
    {
      classifications: [
        {
          reviewId: 'rev-pii-1',
          topics: ['food', 'service', 'delivery_packaging'],
          sentiment: 'mixed',
          evidence: [
            'loved the Smoky Paneer Sizzler (₹489)',
            `reach me at ${REDACTED_EMAIL_PLACEHOLDER} or ${REDACTED_PHONE_PLACEHOLDER}`,
          ],
          toneNote: 'Guest praised food and noted slow coffee wait with contact request.',
        },
        {
          reviewId: 'rev-pii-long',
          topics: ['food', 'atmosphere'],
          sentiment: 'positive',
          evidence: ['Courtyard music was lovely'],
          toneNote: 'Positive atmosphere and sizzler feedback.',
        },
      ],
    },
    outbound,
    { canonicalReviews: syntheticReviews, knownMetadata }
  );
  assert.equal(validModelRes.analysedIds.length, 2);

  // Summary using untouched canonical reviews recognizes analysis as up to date & keeps raw comment for owner
  const summary = computeWhatGuestsAreSayingSummary({
    reviews: syntheticReviews,
    aiAnalysesById: validModelRes.classificationsById,
  });
  assert.equal(summary.analysedCount, 2);
  assert.equal(summary.items[0].coverageStatus, 'analysed');
  assert.equal(summary.items[0].comment, syntheticComment);

  // Fabricated evidence fails (502)
  assert.throws(
    () =>
      validateTopicAnalysisOutput(
        {
          classifications: [
            {
              reviewId: 'rev-pii-1',
              topics: ['food'],
              sentiment: 'positive',
              evidence: ['Completely invented quote never written by guest'],
            },
          ],
        },
        outbound,
        { canonicalReviews: syntheticReviews, knownMetadata }
      ),
    (err) => err.statusCode === 502 && /fabricated|unverified/i.test(err.message)
  );

  // Evidence containing unredacted email fails verbatim check against redacted payload (502)
  assert.throws(
    () =>
      validateTopicAnalysisOutput(
        {
          classifications: [
            {
              reviewId: 'rev-pii-1',
              topics: ['food'],
              sentiment: 'mixed',
              evidence: ['priya.sharma+vip@example.com'],
            },
          ],
        },
        outbound,
        { canonicalReviews: syntheticReviews, knownMetadata }
      ),
    (err) => err.statusCode === 502
  );

  // AI toneNote trying to reintroduce known guest personal info or raw phone/email fails (502)
  assert.throws(
    () =>
      validateTopicAnalysisOutput(
        {
          classifications: [
            {
              reviewId: 'rev-pii-1',
              topics: ['food'],
              sentiment: 'mixed',
              evidence: ['loved the Smoky Paneer Sizzler'],
              toneNote: 'Priya Sharma asked for a callback at +91 98250 11402.',
            },
          ],
        },
        outbound,
        { canonicalReviews: syntheticReviews, knownMetadata }
      ),
    (err) => err.statusCode === 502 && /disallowed personal or contact details/i.test(err.message)
  );

  // Non-overlapping word boundary sanity check: short name "Ann" does not redact "annual"
  const preparedBoundary = prepareReviewTextForModel('Our annual anniversary espresso was stellar.', {
    names: ['Ann'],
  });
  assert.equal(preparedBoundary, 'Our annual anniversary espresso was stellar.');

  // End-to-end server route test confirming outbound payload is redacted and store canonical review stays intact
  await withTempStore(async (store) => {
    const guest = await store.registerUser({
      email: 'kiran.patel@example.com',
      password: 'Password123!',
      displayName: 'Kiran Patel',
    });
    const guestRecord = store.findUserById(guest.uid);
    guestRecord.phone = '+91 98980 12345';

    const piiReviewComment =
      'Great Crispy Masala Dosa! Order ORD-77BC12 arrived fast. Contact Kiran Patel at kiran.patel@example.com or 9898012345.';
    const addedPiiReview = await store.addReview({
      user: guestRecord,
      authorName: 'Kiran Patel',
      rating: 5,
      comment: piiReviewComment,
      dishId: 'crispy-masala-dosa',
    });

    const ownerUser = await store.upsertFirebaseUser({
      uid: 'owner-pii-test',
      email: OWNER_EMAIL,
      displayName: 'Krishna Owner',
      emailVerified: true,
    });
    const ownerToken = signSessionToken(
      { uid: ownerUser.uid, role: 'owner', exp: Date.now() + 3600_000 },
      store.getSessionSecret()
    );

    let receivedOutbound = null;
    const postRes = createMockResponse();
    await handleApiRequest(
      createMockRequest({
        method: 'POST',
        url: '/api/owner/reviews/topic-analysis',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: {},
      }),
      postRes,
      '/api/owner/reviews/topic-analysis',
      {
        store,
        aiConfigured: true,
        aiService: {
          async analyzeReviewTopics({ reviews }) {
            receivedOutbound = reviews;
            return {
              classifications: reviews.map((r) => ({
                reviewId: r.id,
                topics: ['food', 'delivery_packaging'],
                sentiment: 'positive',
                evidence: [
                  r.id === addedPiiReview.id ? 'Great Crispy Masala Dosa!' : r.text.slice(0, 35),
                ],
                toneNote: 'Positive dish feedback.',
              })),
            };
          },
        },
      }
    );

    const out = postRes.readJson();
    assert.equal(out.statusCode, 200);
    const sentRow = receivedOutbound.find((r) => r.id === addedPiiReview.id);
    assert.ok(sentRow);
    assert.deepEqual(Object.keys(sentRow), ['id', 'text']);
    assert.equal(sentRow.text.includes('Kiran Patel'), false);
    assert.equal(sentRow.text.includes('kiran.patel@example.com'), false);
    assert.equal(sentRow.text.includes('9898012345'), false);
    assert.equal(sentRow.text.includes('ORD-77BC12'), false);
    assert.ok(sentRow.text.includes(REDACTED_NAME_PLACEHOLDER));
    assert.ok(sentRow.text.includes(REDACTED_EMAIL_PLACEHOLDER));
    assert.ok(sentRow.text.includes(REDACTED_PHONE_PLACEHOLDER));
    assert.ok(sentRow.text.includes(REDACTED_ORDER_REF_PLACEHOLDER));

    // Canonical review in store is untouched and displayed as analysed in owner summary
    const storedCanonical = store.data.reviews.find((r) => r.id === addedPiiReview.id);
    assert.equal(storedCanonical.comment, piiReviewComment);
    const summaryRow = out.data.summary.items.find((i) => i.reviewId === addedPiiReview.id);
    assert.equal(summaryRow.coverageStatus, 'analysed');
    assert.equal(summaryRow.comment, piiReviewComment);
  });
});
