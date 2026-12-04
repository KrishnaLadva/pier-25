import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import {
  RestaurantStore,
  calculateCartTotals,
  computeAnalyticsSnapshot,
  signSessionToken,
  verifySessionToken,
} from './backend-store.mjs';
import {
  generateSecureWebhookSecret,
  getRazorpayConfig,
  toPublicPaymentConfig,
  verifyWebhookRequestSignature,
} from './razorpay-service.mjs';
import { buildLowStockNotifications, evaluateInventoryStock } from './inventory-alerts.js';
import {
  analyzeReviewSentiment,
  analyzeReviewTopics,
  askBusinessAssistant,
  chatWithConcierge,
  compareDishesWithAi,
  forecastDemand,
  generateEnquiryResponse,
  generateMenuDescription,
  generatePromoContent,
  getPersonalizedRecommendations,
  isAiConfigured,
  recognizeFoodImage,
  semanticFoodSearch,
} from './ai-service.mjs';
import {
  ALLERGY_SAFETY_NOTICE,
  buildFactualDishComparison,
  validateCompareAiOutput,
  validateCompareRequestPayload,
} from './dish-compare.js';
import {
  validateAndEnrichFoodPhotoMatches,
  validateBase64ImagePayload,
} from './food-photo-matching.js';
import {
  buildMinimalReviewsForAnalysis,
  extractBatchReviewerMetadata,
  filterReviewsByDateRange,
  validateTopicAnalysisOutput,
} from './review-topics.js';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { isSqlConfigured } from './src/db/index.ts';
import { getOrCreateUser } from './src/db/users.ts';
import {
  deleteInventoryItemSql,
  deleteMenuItemSql,
  deleteReviewSql,
  deleteReviewTopicCorrectionSql,
  ensureInitialSqlSeed,
  upsertInventoryItemSql,
  upsertMenuItemSql,
  upsertOrderSql,
  upsertReservationSql,
  upsertReviewSql,
  upsertReviewTopicAnalysisSql,
  upsertReviewTopicCorrectionSql,
} from './src/db/repository.ts';
import { attachLiveVoiceWebSocketServer } from './live-voice.mjs';
import {
  getConfiguredDefaultVoice,
  getConfiguredLiveModelId,
  getLiveAudioSupportedLanguages,
  getLiveVoiceCopy,
  validateLiveLanguage,
} from './live-voice-helpers.js';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.webm': 'video/webm',
};

const COOKIE_NAME = 'krazzy_session';
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_VISUAL_SEARCH_BODY_BYTES = Math.ceil(7.5 * 1024 * 1024);
const MAX_TOPIC_ACTION_BODY_BYTES = 256 * 1024;
const UPLOADS_DIR = resolve(process.cwd(), 'uploads');

export function createAiRateLimiter({
  windowMs = 60_000,
  limits = {
    visual_search: 12,
    review_topics: 8,
    live_voice: 10,
    dish_compare: 10,
  },
} = {}) {
  const buckets = new Map();
  return {
    consume(clientKey = 'local', scope = 'visual_search', now = Date.now()) {
      const limit = Number(limits[scope] || 10);
      const mapKey = `${scope}:${clientKey}`;
      const existing = buckets.get(mapKey) || [];
      const fresh = existing.filter((ts) => now - ts < windowMs);
      if (fresh.length >= limit) {
        const retryAfterSeconds = Math.max(1, Math.ceil((fresh[0] + windowMs - now) / 1000));
        buckets.set(mapKey, fresh);
        return { allowed: false, retryAfterSeconds, remaining: 0 };
      }
      fresh.push(now);
      buckets.set(mapKey, fresh);
      return { allowed: true, retryAfterSeconds: 0, remaining: Math.max(0, limit - fresh.length) };
    },
  };
}

const defaultAiRateLimiter = createAiRateLimiter();

let firebaseApiKey = '';
try {
  const rawConfig = await readFile(new URL('./firebase-applet-config.json', import.meta.url), 'utf8');
  firebaseApiKey = JSON.parse(rawConfig).apiKey || '';
} catch {
  firebaseApiKey = '';
}

let defaultStorePromise = null;
async function getDefaultStore() {
  if (!defaultStorePromise) {
    defaultStorePromise = new RestaurantStore().init();
  }
  return defaultStorePromise;
}

let serverWebhookSecret = '';

function isWeakOrPlaceholderWebhookSecret(value = '') {
  const clean = String(value || '').trim();
  if (!clean || clean.length < 16) return true;
  const lower = clean.toLowerCase();
  return (
    lower === 'process.env' ||
    lower.includes('replace_me') ||
    lower.includes('placeholder') ||
    lower.startsWith('your_')
  );
}

export function getServerPaymentConfig(env = process.env) {
  const base = getRazorpayConfig(env);
  const resolvedWebhookSecret =
    !isWeakOrPlaceholderWebhookSecret(base.webhookSecret)
      ? base.webhookSecret
      : serverWebhookSecret || base.webhookSecret;
  const cfg = {
    configured: base.configured,
    webhookConfigured: Boolean(resolvedWebhookSecret),
    keyId: base.keyId,
    mode: base.mode,
    liveBlocked: base.liveBlocked,
    currency: base.currency,
    message: base.message,
  };
  Object.defineProperty(cfg, 'keySecret', {
    value: base.keySecret,
    enumerable: false,
    configurable: false,
  });
  Object.defineProperty(cfg, 'webhookSecret', {
    value: resolvedWebhookSecret,
    enumerable: false,
    configurable: false,
  });
  return Object.freeze(cfg);
}

function sendJson(response, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  response.end(body);
}

function parseCookies(cookieHeader = '') {
  const out = {};
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function isHttpsRequest(request) {
  const proto = String(request?.headers?.['x-forwarded-proto'] || '').toLowerCase();
  return proto.includes('https') || Boolean(request?.socket?.encrypted);
}

function createUserSessionToken(user, store) {
  return signSessionToken(
    {
      uid: user.uid,
      role: user.role,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    },
    store.getSessionSecret()
  );
}

function buildSessionCookie(user, request, store) {
  const token = createUserSessionToken(user, store);
  const crossSite = isHttpsRequest(request) ? '; SameSite=None; Secure; Partitioned' : '; SameSite=Lax';
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly${crossSite}; Max-Age=${7 * 24 * 60 * 60}`;
}

function clearSessionCookie(request) {
  const crossSite = isHttpsRequest(request) ? '; SameSite=None; Secure; Partitioned' : '; SameSite=Lax';
  return `${COOKIE_NAME}=; Path=/; HttpOnly${crossSite}; Max-Age=0`;
}

function getAuthenticatedUser(request, store) {
  const authHeader = String(request.headers.authorization || '');
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const cookies = parseCookies(request.headers.cookie);
  const token = bearerToken || cookies[COOKIE_NAME];
  if (!token) return null;
  const payload = verifySessionToken(token, store.getSessionSecret());
  if (!payload?.uid) return null;
  const user = store.findUserById(payload.uid);
  return user ? store.sanitizeUser(user) : null;
}

function getOrderAccessToken(request, body = null) {
  const headerToken = String(request.headers['x-order-access-token'] || '').trim();
  if (headerToken) return headerToken;
  if (body?.orderAccessToken) return String(body.orderAccessToken).trim();
  const reqUrl = new URL(request.url || '/', 'http://localhost');
  return String(reqUrl.searchParams.get('token') || '').trim();
}

async function readRawBody(request, maxBytes = MAX_BODY_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > maxBytes) {
      const limitMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
      const err = new Error(`Request payload too large (max ${limitMb} MB).`);
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return chunks.length ? Buffer.concat(chunks).toString('utf8') : '';
}

async function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
  const text = await readRawBody(request, maxBytes);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error('Malformed JSON request body.');
    err.statusCode = 400;
    throw err;
  }
}

async function verifyFirebaseIdToken(idToken, request) {
  if (!idToken) {
    throw new Error('Firebase authentication token is required.');
  }
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    if (!decoded?.uid || !decoded?.email) {
      throw new Error('Firebase token is missing account email.');
    }
    const signInProvider = decoded.firebase?.sign_in_provider;
    return {
      uid: decoded.uid,
      email: decoded.email,
      displayName: decoded.name || decoded.email.split('@')[0],
      emailVerified: Boolean(decoded.email_verified || signInProvider === 'google.com'),
    };
  } catch (adminErr) {
    if (!firebaseApiKey) {
      throw new Error(adminErr?.message || 'Unable to verify Firebase session token.');
    }
    const refererHeader = request?.headers?.origin || request?.headers?.referer || '';
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(refererHeader ? { Referer: String(refererHeader) } : {}),
        },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) {
      const errPayload = await res.json().catch(() => ({}));
      const reason = errPayload?.error?.message || `HTTP ${res.status}`;
      throw new Error(`Unable to verify Firebase session token (${reason}).`);
    }
    const json = await res.json();
    const account = json?.users?.[0];
    if (!account?.localId || !account?.email) {
      throw new Error('Firebase account lookup returned no user.');
    }
    const hasGoogleProvider =
      Array.isArray(account.providerUserInfo) &&
      account.providerUserInfo.some((p) => p.providerId === 'google.com');
    return {
      uid: account.localId,
      email: account.email,
      displayName: account.displayName || account.email.split('@')[0],
      emailVerified: Boolean(account.emailVerified || hasGoogleProvider),
    };
  }
}

function requireAuth(user) {
  if (!user) {
    const err = new Error('Authentication required. Please sign in.');
    err.statusCode = 401;
    throw err;
  }
  return user;
}

function requireOwner(user) {
  requireAuth(user);
  if (user.role !== 'owner') {
    const err = new Error('Owner privileges required.');
    err.statusCode = 403;
    throw err;
  }
  return user;
}

export async function handleApiRequest(
  request,
  response,
  pathname,
  {
    store,
    getConfig = () => getServerPaymentConfig(process.env),
    sdkClient = null,
    aiClient = null,
    aiService = null,
    rateLimiter = defaultAiRateLimiter,
    env = process.env,
    aiConfigured = undefined,
  } = {}
) {
  const method = request.method;
  const aiReady =
    aiConfigured !== undefined
      ? Boolean(aiConfigured)
      : env !== process.env
        ? isAiConfigured(env)
        : Boolean(aiClient || aiService) || isAiConfigured(env);

  const sqlEnabled = isSqlConfigured(env);
  const runSqlSync = async (fn) => {
    if (!sqlEnabled) return;
    try {
      await ensureInitialSqlSeed(store.data);
      await fn();
    } catch (sqlErr) {
      console.error('Cloud SQL persistence sync warning:', sqlErr?.message || sqlErr);
    }
  };

  try {
    // Public Razorpay Webhook endpoint (raw body required BEFORE JSON parsing)
    if (method === 'POST' && pathname === '/api/webhooks/razorpay') {
      const rawBody = await readRawBody(request);
      const config = getConfig();
      if (!config?.webhookSecret) {
        return sendJson(response, 503, { error: 'Razorpay webhook secret is not configured.' });
      }
      const signature = String(request.headers['x-razorpay-signature'] || '').trim();
      if (!signature) {
        return sendJson(response, 400, { error: 'Missing x-razorpay-signature header.' });
      }
      const valid = verifyWebhookRequestSignature({
        rawBody,
        signature,
        webhookSecret: config.webhookSecret,
      });
      if (!valid) {
        return sendJson(response, 400, { error: 'Invalid Razorpay webhook signature.' });
      }
      let payload = {};
      try {
        payload = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        return sendJson(response, 400, { error: 'Malformed webhook JSON payload.' });
      }
      const eventId = String(request.headers['x-razorpay-event-id'] || payload?.id || '').trim();
      const result = await store.processRazorpayWebhookEvent({ eventId, payload });
      if (result.orderId) {
        const syncedOrder = (store.data.orders || []).find((o) => o.id === result.orderId);
        if (syncedOrder) {
          await runSqlSync(() => upsertOrderSql(syncedOrder));
        }
      }
      return sendJson(response, 200, {
        status: 'ok',
        duplicate: result.duplicate,
        action: result.action,
        orderId: result.orderId,
      });
    }

    const user = getAuthenticatedUser(request, store);

    // Public catalog & settings
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(response, 200, {
        ok: true,
        geminiConfigured: aiReady,
        aiConfigured: aiReady,
        liveVoiceModel: getConfiguredLiveModelId(env),
        liveVoiceDefaultVoice: getConfiguredDefaultVoice(env),
        liveVoiceAudioLanguages: getLiveAudioSupportedLanguages(env),
      });
    }

    if (method === 'GET' && pathname === '/api/menu') {
      await runSqlSync(async () => {});
      return sendJson(response, 200, {
        items: store.getMenuWithRatings(),
        settings: store.data.settings,
      });
    }

    if (method === 'GET' && pathname === '/api/experiences') {
      return sendJson(response, 200, store.getPublicExperiences());
    }

    if (method === 'GET' && pathname === '/api/occasions') {
      return sendJson(response, 200, { occasions: store.getPublicOccasions() });
    }

    if (method === 'GET' && pathname === '/api/dish-stories') {
      return sendJson(response, 200, { stories: store.getPublicDishStories() });
    }

    if (method === 'POST' && pathname === '/api/meal-planner/recommend') {
      const body = await readJsonBody(request);
      const plan = store.computeMealPlan(body);
      return sendJson(response, 200, plan);
    }

    if (method === 'GET' && pathname === '/api/reviews') {
      return sendJson(response, 200, { reviews: store.data.reviews });
    }

    if (method === 'GET' && pathname === '/api/crm/elite-guests') {
      const reqUrl = new URL(request.url || '/api/crm/elite-guests', 'http://localhost');
      const limitParam = reqUrl.searchParams.get('limit');
      return sendJson(
        response,
        200,
        store.getEliteGuestsLeaderboard({ limit: limitParam ? Number(limitParam) : 6 })
      );
    }

    if (method === 'POST' && pathname === '/api/newsletter') {
      const body = await readJsonBody(request);
      const res = await store.subscribeNewsletter(body.email);
      return sendJson(response, 201, res);
    }

    // Auth routes
    if (method === 'GET' && pathname === '/api/auth/me') {
      return sendJson(response, 200, { user });
    }

    if (method === 'POST' && pathname === '/api/auth/register') {
      const body = await readJsonBody(request);
      const created = await store.registerUser(body);
      await runSqlSync(() => getOrCreateUser({ ...created, authProvider: 'password' }));
      return sendJson(
        response,
        201,
        { user: created, sessionToken: createUserSessionToken(created, store) },
        { 'Set-Cookie': buildSessionCookie(created, request, store) }
      );
    }

    if (method === 'POST' && pathname === '/api/auth/login') {
      const body = await readJsonBody(request);
      const loggedIn = await store.loginUser(body);
      await runSqlSync(() => getOrCreateUser({ ...loggedIn, authProvider: 'password' }));
      return sendJson(
        response,
        200,
        { user: loggedIn, sessionToken: createUserSessionToken(loggedIn, store) },
        { 'Set-Cookie': buildSessionCookie(loggedIn, request, store) }
      );
    }

    if (method === 'POST' && pathname === '/api/auth/firebase') {
      const body = await readJsonBody(request);
      const verified = await verifyFirebaseIdToken(body.idToken, request);
      const synced = await store.upsertFirebaseUser(verified);
      await runSqlSync(() => getOrCreateUser({ ...synced, authProvider: 'firebase' }));
      return sendJson(
        response,
        200,
        { user: synced, sessionToken: createUserSessionToken(synced, store) },
        { 'Set-Cookie': buildSessionCookie(synced, request, store) }
      );
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      return sendJson(response, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie(request) });
    }

    if (method === 'PUT' && pathname === '/api/profile') {
      requireAuth(user);
      const body = await readJsonBody(request);
      const updated = await store.updateProfile(user.uid, body);
      await runSqlSync(() => getOrCreateUser({ ...updated }));
      return sendJson(response, 200, { user: updated });
    }

    // Razorpay Standard Checkout Payment Routes
    if (method === 'GET' && pathname === '/api/payments/config') {
      return sendJson(response, 200, toPublicPaymentConfig(getConfig()));
    }

    if (method === 'POST' && pathname === '/api/payments/create-order') {
      const body = await readJsonBody(request);
      const result = await store.createPendingRazorpayOrder({
        user,
        items: body.items,
        orderType: body.orderType || 'delivery',
        tableNumber: body.tableNumber || '',
        deliveryAddress: body.deliveryAddress,
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        paymentChannel: body.paymentChannel || 'online',
        notes: body.notes,
        promoCode: body.promoCode,
        redeemPoints: body.redeemPoints,
        idempotencyKey: body.idempotencyKey,
        config: getConfig(),
        sdkClient,
      });
      await runSqlSync(() => upsertOrderSql(result.order));
      return sendJson(response, result.reused ? 200 : 201, result);
    }

    if (method === 'POST' && pathname === '/api/payments/verify') {
      const body = await readJsonBody(request);
      const token = getOrderAccessToken(request, body);
      const result = await store.verifyRazorpayPayment({
        orderId: body.orderId,
        razorpayOrderId: body.razorpayOrderId,
        razorpayPaymentId: body.razorpayPaymentId,
        razorpaySignature: body.razorpaySignature,
        user,
        orderAccessToken: token,
        config: getConfig(),
        sdkClient,
      });
      if (result.order) {
        await runSqlSync(() => upsertOrderSql(result.order));
      }
      const statusCode =
        result.status === 'paid' || result.status === 'refunded'
          ? 200
          : result.status === 'failed'
            ? 402
            : 202;
      return sendJson(response, statusCode, result);
    }

    if (method === 'GET' && pathname.startsWith('/api/payments/orders/') && pathname.endsWith('/status')) {
      const orderId = decodeURIComponent(pathname.slice('/api/payments/orders/'.length, -'/status'.length));
      const reqUrl = new URL(request.url || '/', 'http://localhost');
      const refresh = reqUrl.searchParams.get('refresh') === '1';
      const token = getOrderAccessToken(request);
      const result = await store.syncOrderPaymentStatus({
        orderId,
        user,
        orderAccessToken: token,
        refresh,
        config: getConfig(),
        sdkClient,
      });
      if (result.refreshed && result.order) {
        await runSqlSync(() => upsertOrderSql(result.order));
      }
      return sendJson(response, 200, result);
    }

    if (method === 'POST' && pathname.startsWith('/api/payments/orders/') && pathname.endsWith('/sync')) {
      const orderId = decodeURIComponent(pathname.slice('/api/payments/orders/'.length, -'/sync'.length));
      const body = await readJsonBody(request);
      const token = getOrderAccessToken(request, body);
      const result = await store.syncOrderPaymentStatus({
        orderId,
        user,
        orderAccessToken: token,
        refresh: true,
        config: getConfig(),
        sdkClient,
      });
      if (result.refreshed && result.order) {
        await runSqlSync(() => upsertOrderSql(result.order));
      }
      return sendJson(response, 200, result);
    }

    if (method === 'POST' && pathname.startsWith('/api/payments/orders/') && pathname.endsWith('/notify-phone')) {
      const orderId = decodeURIComponent(pathname.slice('/api/payments/orders/'.length, -'/notify-phone'.length));
      const body = await readJsonBody(request);
      const token = getOrderAccessToken(request, body);
      const result = await store.resendOrderPaymentPhoneNotification(orderId, {
        user,
        orderAccessToken: token,
      });
      return sendJson(response, 200, result);
    }

    if (method === 'POST' && pathname.startsWith('/api/payments/orders/') && pathname.endsWith('/failure')) {
      const orderId = decodeURIComponent(pathname.slice('/api/payments/orders/'.length, -'/failure'.length));
      const body = await readJsonBody(request);
      const token = getOrderAccessToken(request, body);
      const result = await store.recordCheckoutAttemptFailure({
        orderId,
        reason: body.reason,
        gatewayStatus: body.gatewayStatus || 'failed',
        razorpayPaymentId: body.razorpayPaymentId,
        user,
        orderAccessToken: token,
      });
      if (result.order && !result.ignored) {
        await runSqlSync(() => upsertOrderSql(result.order));
      }
      return sendJson(response, 200, result);
    }

    // Customer Cart Quote & Orders (Cash on Delivery / Pay at Counter)
    if (method === 'POST' && pathname === '/api/orders/quote') {
      const body = await readJsonBody(request);
      const totals = calculateCartTotals(body.items, store.data.menuItems, {
        orderType: body.orderType || 'delivery',
        promoCode: body.promoCode || '',
        redeemPoints: body.redeemPoints || 0,
        availablePoints: user ? user.loyaltyPoints : 0,
        settings: store.data.settings,
      });
      return sendJson(response, 200, { totals });
    }

    if (method === 'POST' && pathname === '/api/orders/checkout') {
      const body = await readJsonBody(request);
      const result = await store.createOrder({
        user,
        items: body.items,
        orderType: body.orderType || 'delivery',
        tableNumber: body.tableNumber || '',
        deliveryAddress: body.deliveryAddress,
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        notes: body.notes,
        promoCode: body.promoCode,
        redeemPoints: body.redeemPoints,
        payment: body.payment,
      });
      await runSqlSync(() => upsertOrderSql(result.order));
      return sendJson(response, 201, result);
    }

    if (method === 'GET' && pathname === '/api/orders/mine') {
      requireAuth(user);
      const orders = store.data.orders.filter((o) => o.userId === user.uid);
      return sendJson(response, 200, { orders });
    }

    if (method === 'GET' && pathname.startsWith('/api/orders/')) {
      const orderId = decodeURIComponent(pathname.slice('/api/orders/'.length));
      const order = store.data.orders.find((o) => o.id === orderId);
      const token = getOrderAccessToken(request);
      store.assertOrderAccess(order, user, token);
      return sendJson(response, 200, { order });
    }

    if (method === 'PATCH' && pathname.startsWith('/api/orders/') && pathname.endsWith('/cancel')) {
      const orderId = decodeURIComponent(pathname.slice('/api/orders/'.length, -'/cancel'.length));
      const body = await readJsonBody(request);
      const token = getOrderAccessToken(request, body);
      const order = await store.updateOrderStatus(orderId, 'cancelled', user, token);
      await runSqlSync(() => upsertOrderSql(order));
      return sendJson(response, 200, { order });
    }

    // Table Reservations
    if (method === 'GET' && pathname === '/api/reservations/mine') {
      if (!user) return sendJson(response, 200, { reservations: [] });
      const reservations = store.data.reservations.filter((r) => r.userId === user.uid);
      return sendJson(response, 200, { reservations });
    }

    if (method === 'POST' && pathname === '/api/reservations') {
      const body = await readJsonBody(request);
      const reservation = await store.createReservation({
        user,
        name: body.name,
        date: body.date,
        time: body.time,
        partySize: body.partySize,
        notes: body.notes,
      });
      await runSqlSync(() => upsertReservationSql(reservation));
      return sendJson(response, 201, { reservation });
    }

    if (method === 'PATCH' && pathname.startsWith('/api/reservations/') && pathname.endsWith('/cancel')) {
      const resId = decodeURIComponent(pathname.slice('/api/reservations/'.length, -'/cancel'.length));
      const reservation = await store.updateReservationStatus(resId, 'cancelled', user);
      await runSqlSync(() => upsertReservationSql(reservation));
      return sendJson(response, 200, { reservation });
    }

    // QR Code Scan-to-Table Mapping & Check-In
    if (method === 'POST' && (pathname === '/api/tables/qr-scan' || pathname === '/api/tables/check-in')) {
      const body = await readJsonBody(request);
      const res = await store.mapQrScanToTable({
        scanId: body.scanId || '',
        qrCodeId: body.qrCodeId || body.qrId || '',
        qrPayload: body.qrPayload || body.raw || '',
        tableLabel: body.tableLabel || '',
        user,
        guestName: body.guestName || user?.displayName || 'Walk-In QR Guest',
        partySize: body.partySize,
        source: body.source === 'qr_link' ? 'qr_link' : 'qr_scanner',
      });
      return sendJson(response, 200, {
        scanEvent: res.scanEvent,
        mapping: res.mapping,
        tableId: res.tableId,
        isNewTableCheckIn: res.isNewTableCheckIn,
        deduplicated: res.deduplicated,
        notification: res.notification,
        session: res.session,
        floorPlanSummary: res.floorPlan.summary,
      });
    }

    // Reviews
    if (method === 'POST' && pathname === '/api/reviews') {
      requireAuth(user);
      const body = await readJsonBody(request);
      const review = await store.addReview({
        user,
        authorName: body.authorName || user.displayName,
        rating: body.rating,
        comment: body.comment,
        dishId: body.dishId,
      });
      await runSqlSync(() => upsertReviewSql(review));
      const updatedUser = store.sanitizeUser(store.findUserById(user.uid));
      return sendJson(response, 201, { review, user: updatedUser });
    }

    // Customer AI Features
    if (method === 'POST' && pathname === '/api/ai/concierge') {
      const body = await readJsonBody(request);
      const language = validateLiveLanguage(body.language || 'en');
      if (!body.message || typeof body.message !== 'string' || !body.message.trim()) {
        return sendJson(response, 400, { error: 'Please enter a message for the AI Food Concierge.' });
      }
      if (!aiReady) {
        return sendJson(response, 503, {
          error: getLiveVoiceCopy(language).serviceUnavailable,
          code: 'AI_UNAVAILABLE',
          language,
        });
      }
      const handler = aiService?.chatWithConcierge || chatWithConcierge;
      const result = await handler({
        message: body.message.trim().slice(0, 500),
        history: Array.isArray(body.history) ? body.history : [],
        menuItems: store.data.menuItems,
        userPreferences: user?.dietaryPreferences || '',
        language,
        settings: store.data.settings || {},
        aiClient,
      });
      return sendJson(response, 200, result);
    }

    if (method === 'POST' && pathname === '/api/ai/recommend') {
      const body = await readJsonBody(request);
      const pastOrders = user ? store.data.orders.filter((o) => o.userId === user.uid) : [];
      const recentDishNames = [...new Set(pastOrders.flatMap((o) => (o.items || []).map((i) => i.name)))].slice(0, 8);
      const result = await getPersonalizedRecommendations({
        preferences: body.preferences || user?.dietaryPreferences || '',
        dietaryTags: Array.isArray(body.dietaryTags) ? body.dietaryTags : [],
        budgetMax: body.budgetMax,
        recentDishNames,
        menuItems: store.data.menuItems,
      });
      return sendJson(response, 200, result);
    }

    if (method === 'POST' && pathname === '/api/ai/search') {
      const body = await readJsonBody(request);
      if (!body.query || typeof body.query !== 'string') {
        return sendJson(response, 400, { error: 'Search query is required.' });
      }
      const result = await semanticFoodSearch({
        query: body.query.slice(0, 240),
        menuItems: store.data.menuItems,
      });
      return sendJson(response, 200, result);
    }

    if (method === 'POST' && pathname === '/api/ai/visual-search') {
      const clientKey = user?.uid
        ? `user:${user.uid}`
        : `ip:${String(request.headers['x-forwarded-for'] || request.socket?.remoteAddress || 'local').split(',')[0].trim()}`;
      const rateCheck = rateLimiter.consume(clientKey, 'visual_search');
      if (!rateCheck.allowed) {
        return sendJson(
          response,
          429,
          {
            error: `Too many photo analysis requests. Please wait ${rateCheck.retryAfterSeconds}s and try again.`,
            code: 'RATE_LIMITED',
            retryAfterSeconds: rateCheck.retryAfterSeconds,
          },
          { 'Retry-After': String(rateCheck.retryAfterSeconds) }
        );
      }

      const body = await readJsonBody(request, MAX_VISUAL_SEARCH_BODY_BYTES);
      const validatedImage = validateBase64ImagePayload(body.imageBase64, body.mimeType);

      if (!aiReady) {
        return sendJson(response, 503, {
          error: 'Food photo matching is currently unavailable because Gemini AI is not configured on this server.',
          code: 'AI_UNAVAILABLE',
        });
      }

      const rawResult = aiService?.recognizeFoodImage
        ? await aiService.recognizeFoodImage({
            base64Data: validatedImage.base64Data,
            mimeType: validatedImage.mimeType,
            menuItems: store.data.menuItems,
            aiClient,
          })
        : await recognizeFoodImage({
            base64Data: validatedImage.base64Data,
            mimeType: validatedImage.mimeType,
            menuItems: store.data.menuItems,
            aiClient,
          });

      const enriched = validateAndEnrichFoodPhotoMatches(rawResult, store.data.menuItems);
      return sendJson(response, 200, {
        ...enriched,
        aiConfigured: true,
      });
    }

    if (method === 'POST' && pathname === '/api/ai/compare') {
      const body = await readJsonBody(request, MAX_TOPIC_ACTION_BODY_BYTES);
      const validated = validateCompareRequestPayload(body, store.data.menuItems);
      const comparison = buildFactualDishComparison(store.data.menuItems, validated.itemIds, {
        pricingMode: validated.pricingMode,
        settings: store.data.settings,
      });

      const clientKey = user?.uid
        ? `user:${user.uid}`
        : `ip:${String(request.headers['x-forwarded-for'] || request.socket?.remoteAddress || 'local').split(',')[0].trim()}`;
      const rateCheck = rateLimiter.consume(clientKey, 'dish_compare');
      if (!rateCheck.allowed) {
        return sendJson(
          response,
          429,
          {
            error: `Too many comparison requests. Please wait ${rateCheck.retryAfterSeconds}s and try again.`,
            code: 'RATE_LIMITED',
            retryAfterSeconds: rateCheck.retryAfterSeconds,
          },
          { 'Retry-After': String(rateCheck.retryAfterSeconds) }
        );
      }

      if (!aiReady) {
        return sendJson(response, 503, {
          error:
            'AI comparison helper is temporarily unavailable because Gemini AI is not configured on this server. Your side-by-side factual comparison remains available.',
          code: 'AI_UNAVAILABLE',
        });
      }

      const rawAi = aiService?.compareDishesWithAi
        ? await aiService.compareDishesWithAi({
            comparedDishes: comparison.dishes,
            preferences: validated.preferences,
            checkoutRules: comparison.checkoutRules,
            aiClient,
          })
        : await compareDishesWithAi({
            comparedDishes: comparison.dishes,
            preferences: validated.preferences,
            checkoutRules: comparison.checkoutRules,
            aiClient,
          });

      const aiAnalysis = validateCompareAiOutput(rawAi, comparison.dishes);
      return sendJson(response, 200, {
        comparison,
        aiAnalysis,
        safetyNotice: ALLERGY_SAFETY_NOTICE,
        aiConfigured: true,
      });
    }

    // Protected Owner Dashboard Routes
    if (pathname.startsWith('/api/owner/') || [
      '/api/ai/menu-description',
      '/api/ai/sentiment',
      '/api/ai/promo',
      '/api/ai/business-assistant',
      '/api/ai/forecast',
    ].includes(pathname)) {
      requireOwner(user);
    }

    if (method === 'GET' && pathname === '/api/owner/overview') {
      return sendJson(response, 200, {
        analytics: computeAnalyticsSnapshot(store.data),
        orders: store.data.orders,
        paymentRecords: store.data.paymentRecords || [],
        paymentConfig: toPublicPaymentConfig(getConfig()),
        reservations: store.data.reservations,
        floorPlan: store.getFloorPlanState(),
        tableNotificationsSummary: store.getTableCheckInNotifications(),
        orderNotificationsSummary: store.getOrderNotifications(),
        qrTableMappings: store.getQrTableMappings(),
        inventory: store.data.inventory,
        inventoryAlertSummary: buildLowStockNotifications(store.data.inventory),
        customers: store.getCustomersCRM(),
        loyaltyAnalytics: store.getLoyaltyAnalytics(),
        reviews: store.data.reviews,
        whatGuestsAreSaying: store.getWhatGuestsAreSaying(),
        aiConfigured: aiReady,
        staff: store.data.staff,
        settings: store.data.settings,
        mealPlannerSettings: store.getMealPlannerConfig(),
        occasions: store.getPublicOccasions(),
        dishStories: store.getOwnerDishStories(),
      });
    }

    if (method === 'GET' && pathname === '/api/owner/table-notifications') {
      return sendJson(response, 200, {
        ...store.getTableCheckInNotifications(),
        orderNotificationsSummary: store.getOrderNotifications(),
        recentOrders: (store.data.orders || []).slice(0, 25),
        floorPlan: store.getFloorPlanState(),
        qrTableMappings: store.getQrTableMappings(),
        recentQrScans: (store.data.qrScanEvents || []).slice(0, 20),
      });
    }

    if (method === 'GET' && pathname === '/api/owner/order-notifications') {
      return sendJson(response, 200, {
        ...store.getOrderNotifications(),
        recentOrders: (store.data.orders || []).slice(0, 25),
      });
    }

    if (method === 'POST' && pathname === '/api/owner/order-notifications/acknowledge-all') {
      const res = await store.acknowledgeAllOrderNotifications();
      return sendJson(response, 200, res);
    }

    if (
      method === 'POST' &&
      pathname.startsWith('/api/owner/order-notifications/') &&
      pathname.endsWith('/acknowledge')
    ) {
      const notifId = decodeURIComponent(
        pathname.slice('/api/owner/order-notifications/'.length, -'/acknowledge'.length)
      );
      const res = await store.acknowledgeOrderNotification(notifId);
      return sendJson(response, 200, res);
    }

    if (method === 'POST' && pathname === '/api/owner/table-notifications/acknowledge-all') {
      const res = await store.acknowledgeAllTableCheckInNotifications();
      return sendJson(response, 200, res);
    }

    if (
      method === 'POST' &&
      pathname.startsWith('/api/owner/table-notifications/') &&
      pathname.endsWith('/acknowledge')
    ) {
      const notifId = decodeURIComponent(
        pathname.slice('/api/owner/table-notifications/'.length, -'/acknowledge'.length)
      );
      const res = await store.acknowledgeTableCheckInNotification(notifId);
      return sendJson(response, 200, res);
    }

    if (method === 'POST' && pathname === '/api/owner/qr-mappings') {
      const body = await readJsonBody(request);
      const mapping = await store.upsertQrTableMapping({
        qrCodeId: body.qrCodeId || '',
        tableLabel: body.tableLabel || '',
      });
      return sendJson(response, 200, {
        mapping,
        qrTableMappings: store.getQrTableMappings(),
      });
    }

    if (method === 'GET' && pathname === '/api/owner/payments') {
      return sendJson(response, 200, {
        paymentRecords: store.data.paymentRecords || [],
        paymentConfig: toPublicPaymentConfig(getConfig()),
      });
    }

    if (method === 'GET' && pathname === '/api/owner/loyalty-analytics') {
      const reqUrl = new URL(request.url || '/api/owner/loyalty-analytics', 'http://localhost');
      const range = ['30d', '90d', 'all'].includes(reqUrl.searchParams.get('range'))
        ? reqUrl.searchParams.get('range')
        : 'all';
      const segmentBy = ['tier', 'neighborhood', 'preference'].includes(reqUrl.searchParams.get('segmentBy'))
        ? reqUrl.searchParams.get('segmentBy')
        : 'tier';
      return sendJson(response, 200, store.getLoyaltyAnalytics({ range, segmentBy }));
    }

    if (method === 'GET' && pathname === '/api/owner/floor-plan') {
      return sendJson(response, 200, store.getFloorPlanState());
    }

    if (method === 'POST' && pathname === '/api/owner/tables/check-in') {
      const body = await readJsonBody(request);
      const res = await store.checkInTable({
        tableLabel: body.tableLabel,
        guestName: body.guestName || 'Walk-In Guest',
        partySize: body.partySize,
        source: 'owner_manual',
      });
      return sendJson(response, 200, res);
    }

    if (method === 'POST' && pathname.startsWith('/api/owner/tables/') && pathname.endsWith('/release')) {
      const tableId = decodeURIComponent(pathname.slice('/api/owner/tables/'.length, -'/release'.length));
      const res = await store.releaseTable(tableId);
      return sendJson(response, 200, res);
    }

    if (method === 'POST' && pathname === '/api/owner/upload-image') {
      const body = await readJsonBody(request);
      const rawData = String(body.imageBase64 || '');
      const match = rawData.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
      if (!match) {
        return sendJson(response, 400, { error: 'Upload must be a PNG, JPG, or WEBP image.' });
      }
      const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
      const buffer = Buffer.from(match[2], 'base64');
      if (buffer.length > 5 * 1024 * 1024) {
        return sendJson(response, 400, { error: 'Image must be smaller than 5 MB.' });
      }
      await mkdir(UPLOADS_DIR, { recursive: true });
      const filename = `dish-${Date.now()}-${randomBytes(3).toString('hex')}.${ext}`;
      await writeFile(resolve(UPLOADS_DIR, filename), buffer);
      return sendJson(response, 201, { imageUrl: `uploads/${filename}` });
    }

    if (method === 'POST' && pathname === '/api/owner/menu') {
      const body = await readJsonBody(request);
      const item = await store.upsertMenuItem(body);
      await runSqlSync(() => upsertMenuItemSql(item));
      return sendJson(response, 201, { item });
    }

    if (method === 'PATCH' && pathname.startsWith('/api/owner/menu/') && pathname.endsWith('/daily-special')) {
      const itemId = decodeURIComponent(pathname.slice('/api/owner/menu/'.length, -'/daily-special'.length));
      const body = await readJsonBody(request);
      const item = await store.setDailySpecial(itemId, {
        enabled: Boolean(body.enabled),
        dailySpecialPrice: body.dailySpecialPrice,
        durationHours: body.durationHours || 24,
      });
      await runSqlSync(() => upsertMenuItemSql(item));
      return sendJson(response, 200, { item });
    }

    if (method === 'PUT' && pathname.startsWith('/api/owner/menu/')) {
      const itemId = decodeURIComponent(pathname.slice('/api/owner/menu/'.length));
      const body = await readJsonBody(request);
      const item = await store.upsertMenuItem(body, itemId);
      await runSqlSync(() => upsertMenuItemSql(item));
      return sendJson(response, 200, { item });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/owner/menu/')) {
      const itemId = decodeURIComponent(pathname.slice('/api/owner/menu/'.length));
      const res = await store.deleteMenuItem(itemId);
      await runSqlSync(() => deleteMenuItemSql(itemId));
      return sendJson(response, 200, res);
    }

    if (method === 'POST' && pathname.startsWith('/api/owner/orders/') && pathname.endsWith('/refund')) {
      const orderId = decodeURIComponent(pathname.slice('/api/owner/orders/'.length, -'/refund'.length));
      const body = await readJsonBody(request);
      const res = await store.refundOrderPayment({
        orderId,
        reason: body.reason,
        actor: user,
        config: getConfig(),
        sdkClient,
      });
      if (res.order) await runSqlSync(() => upsertOrderSql(res.order));
      return sendJson(response, 200, res);
    }

    if (method === 'POST' && pathname.startsWith('/api/owner/orders/') && pathname.endsWith('/mark-paid')) {
      const orderId = decodeURIComponent(pathname.slice('/api/owner/orders/'.length, -'/mark-paid'.length));
      const order = await store.markCodOrderPaid(orderId, user);
      await runSqlSync(() => upsertOrderSql(order));
      return sendJson(response, 200, {
        order,
        orderNotificationsSummary: store.getOrderNotifications(),
      });
    }

    if (method === 'PATCH' && pathname.startsWith('/api/owner/orders/') && pathname.endsWith('/staff-review')) {
      const orderId = decodeURIComponent(pathname.slice('/api/owner/orders/'.length, -'/staff-review'.length));
      const body = await readJsonBody(request);
      const order = await store.resolveStaffReview(orderId, body, user);
      await runSqlSync(() => upsertOrderSql(order));
      return sendJson(response, 200, { order });
    }

    if (method === 'PATCH' && pathname.startsWith('/api/owner/orders/')) {
      const orderId = decodeURIComponent(pathname.slice('/api/owner/orders/'.length));
      const body = await readJsonBody(request);
      const order = await store.updateOrderStatus(orderId, body.status, user);
      await runSqlSync(() => upsertOrderSql(order));
      return sendJson(response, 200, {
        order,
        orderNotificationsSummary: store.getOrderNotifications(),
      });
    }

    if (method === 'PATCH' && pathname.startsWith('/api/owner/reservations/')) {
      const resId = decodeURIComponent(pathname.slice('/api/owner/reservations/'.length));
      const body = await readJsonBody(request);
      const reservation = await store.updateReservationStatus(resId, body.status, user, {
        tableLabel: body.tableLabel,
      });
      await runSqlSync(() => upsertReservationSql(reservation));
      return sendJson(response, 200, { reservation, floorPlan: store.getFloorPlanState() });
    }

    if (method === 'GET' && pathname === '/api/owner/inventory/alerts') {
      return sendJson(response, 200, buildLowStockNotifications(store.data.inventory));
    }

    if (method === 'POST' && pathname === '/api/owner/inventory') {
      const body = await readJsonBody(request);
      const item = await store.upsertInventoryItem(body);
      await runSqlSync(() => upsertInventoryItemSql(item));
      return sendJson(response, 201, {
        item,
        evaluation: evaluateInventoryStock(item),
        alertSummary: buildLowStockNotifications(store.data.inventory),
      });
    }

    if (method === 'POST' && pathname.startsWith('/api/owner/inventory/') && pathname.endsWith('/restock')) {
      const invId = decodeURIComponent(pathname.slice('/api/owner/inventory/'.length, -'/restock'.length));
      const body = await readJsonBody(request);
      const result = await store.restockInventoryItem(invId, body?.quantity);
      if (result.item) await runSqlSync(() => upsertInventoryItemSql(result.item));
      return sendJson(response, 200, result);
    }

    if (method === 'POST' && pathname.startsWith('/api/owner/inventory/') && pathname.endsWith('/acknowledge')) {
      const invId = decodeURIComponent(pathname.slice('/api/owner/inventory/'.length, -'/acknowledge'.length));
      const result = await store.acknowledgeInventoryAlert(invId);
      return sendJson(response, 200, result);
    }

    if (method === 'PUT' && pathname.startsWith('/api/owner/inventory/')) {
      const invId = decodeURIComponent(pathname.slice('/api/owner/inventory/'.length));
      const body = await readJsonBody(request);
      const item = await store.upsertInventoryItem(body, invId);
      await runSqlSync(() => upsertInventoryItemSql(item));
      return sendJson(response, 200, {
        item,
        evaluation: evaluateInventoryStock(item),
        alertSummary: buildLowStockNotifications(store.data.inventory),
      });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/owner/inventory/')) {
      const invId = decodeURIComponent(pathname.slice('/api/owner/inventory/'.length));
      const result = await store.deleteInventoryItem(invId);
      await runSqlSync(() => deleteInventoryItemSql(invId));
      return sendJson(response, 200, result);
    }

    if (method === 'GET' && pathname === '/api/owner/reviews/topics') {
      const reqUrl = new URL(request.url || '/api/owner/reviews/topics', 'http://localhost');
      const dateFrom = reqUrl.searchParams.get('dateFrom') || '';
      const dateTo = reqUrl.searchParams.get('dateTo') || '';
      return sendJson(response, 200, {
        summary: store.getWhatGuestsAreSaying({ dateFrom, dateTo }),
        aiConfigured: aiReady,
      });
    }

    if (method === 'POST' && pathname === '/api/owner/reviews/topic-analysis') {
      const clientKey = user?.uid ? `user:${user.uid}` : 'owner';
      const rateCheck = rateLimiter.consume(clientKey, 'review_topics');
      if (!rateCheck.allowed) {
        return sendJson(
          response,
          429,
          {
            error: `Too many review analysis requests. Please wait ${rateCheck.retryAfterSeconds}s and try again.`,
            code: 'RATE_LIMITED',
            retryAfterSeconds: rateCheck.retryAfterSeconds,
          },
          { 'Retry-After': String(rateCheck.retryAfterSeconds) }
        );
      }

      const body = await readJsonBody(request, MAX_TOPIC_ACTION_BODY_BYTES);
      const dateFrom = String(body.dateFrom || '').trim();
      const dateTo = String(body.dateTo || '').trim();
      const filteredReviews = filterReviewsByDateRange(store.data.reviews || [], { dateFrom, dateTo });
      const usersById = new Map(
        (store.data.users || []).map((u) => [String(u.uid || u.id || ''), u]).filter(([k]) => Boolean(k))
      );
      const minimalReviews = buildMinimalReviewsForAnalysis(filteredReviews, { usersById });
      const knownMetadata = extractBatchReviewerMetadata(filteredReviews, { usersById });

      if (minimalReviews.length === 0) {
        return sendJson(response, 200, {
          summary: store.getWhatGuestsAreSaying({ dateFrom, dateTo }),
          analysedInRun: 0,
          unanalysedInRun: 0,
          aiConfigured: aiReady,
          message: 'No guest reviews with text were found in this date range.',
        });
      }

      if (!aiReady) {
        return sendJson(response, 503, {
          error: 'Review topic detection is currently unavailable because Gemini AI is not configured on this server.',
          code: 'AI_UNAVAILABLE',
        });
      }

      const rawOutput = aiService?.analyzeReviewTopics
        ? await aiService.analyzeReviewTopics({ reviews: minimalReviews, aiClient })
        : await analyzeReviewTopics({ reviews: minimalReviews, aiClient });

      const validated = validateTopicAnalysisOutput(rawOutput, minimalReviews, {
        canonicalReviews: filteredReviews,
        knownMetadata,
      });
      const errorsById = {};
      for (const unanalysedId of validated.unanalysedIds) {
        errorsById[unanalysedId] = 'Not returned by AI classifier in the last run.';
      }

      await store.saveReviewTopicAnalysis({
        classificationsById: validated.classificationsById,
        errorsById,
      });
      await runSqlSync(async () => {
        for (const [revId, rec] of Object.entries(validated.classificationsById || {})) {
          await upsertReviewTopicAnalysisSql(revId, rec);
        }
      });

      return sendJson(response, 200, {
        summary: store.getWhatGuestsAreSaying({ dateFrom, dateTo }),
        analysedInRun: validated.analysedIds.length,
        unanalysedInRun: validated.unanalysedIds.length,
        aiConfigured: true,
      });
    }

    if (
      method === 'PUT' &&
      pathname.startsWith('/api/owner/reviews/') &&
      pathname.endsWith('/topic-correction')
    ) {
      const reviewId = decodeURIComponent(
        pathname.slice('/api/owner/reviews/'.length, -'/topic-correction'.length)
      );
      const body = await readJsonBody(request, MAX_TOPIC_ACTION_BODY_BYTES);
      const correction = await store.saveReviewTopicCorrection(reviewId, body, user);
      await runSqlSync(() => upsertReviewTopicCorrectionSql(reviewId, correction));
      return sendJson(response, 200, {
        correction,
        summary: store.getWhatGuestsAreSaying({
          dateFrom: String(body.dateFrom || '').trim(),
          dateTo: String(body.dateTo || '').trim(),
        }),
      });
    }

    if (
      method === 'DELETE' &&
      pathname.startsWith('/api/owner/reviews/') &&
      pathname.endsWith('/topic-correction')
    ) {
      const reviewId = decodeURIComponent(
        pathname.slice('/api/owner/reviews/'.length, -'/topic-correction'.length)
      );
      const reqUrl = new URL(request.url || pathname, 'http://localhost');
      const res = await store.clearReviewTopicCorrection(reviewId);
      await runSqlSync(() => deleteReviewTopicCorrectionSql(reviewId));
      return sendJson(response, 200, {
        ...res,
        summary: store.getWhatGuestsAreSaying({
          dateFrom: reqUrl.searchParams.get('dateFrom') || '',
          dateTo: reqUrl.searchParams.get('dateTo') || '',
        }),
      });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/owner/reviews/')) {
      const reviewId = decodeURIComponent(pathname.slice('/api/owner/reviews/'.length));
      const res = await store.deleteReview(reviewId, user);
      await runSqlSync(() => deleteReviewSql(reviewId));
      return sendJson(response, 200, res);
    }

    if (method === 'POST' && pathname === '/api/owner/staff') {
      const body = await readJsonBody(request);
      const member = await store.upsertStaffMember(body);
      return sendJson(response, 201, { member });
    }

    if (method === 'PUT' && pathname.startsWith('/api/owner/staff/')) {
      const staffId = decodeURIComponent(pathname.slice('/api/owner/staff/'.length));
      const body = await readJsonBody(request);
      const member = await store.upsertStaffMember(body, staffId);
      return sendJson(response, 200, { member });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/owner/staff/')) {
      const staffId = decodeURIComponent(pathname.slice('/api/owner/staff/'.length));
      const res = await store.deleteStaffMember(staffId);
      return sendJson(response, 200, res);
    }

    if (method === 'PUT' && pathname === '/api/owner/settings') {
      const body = await readJsonBody(request);
      const settings = await store.updateSettings(body);
      return sendJson(response, 200, { settings });
    }

    if (method === 'PUT' && pathname === '/api/owner/meal-planner-settings') {
      const body = await readJsonBody(request);
      const mealPlannerSettings = await store.updateMealPlannerSettings(body);
      return sendJson(response, 200, { mealPlannerSettings });
    }

    if (method === 'POST' && pathname === '/api/owner/occasions') {
      const body = await readJsonBody(request);
      const occasion = await store.upsertOccasion(body);
      return sendJson(response, 201, { occasion });
    }

    if (method === 'PUT' && pathname.startsWith('/api/owner/occasions/')) {
      const occId = decodeURIComponent(pathname.slice('/api/owner/occasions/'.length));
      const body = await readJsonBody(request);
      const occasion = await store.upsertOccasion(body, occId);
      return sendJson(response, 200, { occasion });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/owner/occasions/')) {
      const occId = decodeURIComponent(pathname.slice('/api/owner/occasions/'.length));
      const res = await store.deleteOccasion(occId);
      return sendJson(response, 200, res);
    }

    if (method === 'POST' && pathname === '/api/owner/dish-stories') {
      const body = await readJsonBody(request);
      const story = await store.upsertDishStory(body);
      return sendJson(response, 201, { story });
    }

    if (method === 'PUT' && pathname.startsWith('/api/owner/dish-stories/')) {
      const storyId = decodeURIComponent(pathname.slice('/api/owner/dish-stories/'.length));
      const body = await readJsonBody(request);
      const story = await store.upsertDishStory(body, storyId);
      return sendJson(response, 200, { story });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/owner/dish-stories/')) {
      const storyId = decodeURIComponent(pathname.slice('/api/owner/dish-stories/'.length));
      const res = await store.deleteDishStory(storyId);
      return sendJson(response, 200, res);
    }

    // Owner AI Routes
    if (method === 'POST' && pathname === '/api/ai/menu-description') {
      const body = await readJsonBody(request);
      const result = await generateMenuDescription(body);
      return sendJson(response, 200, result);
    }

    if (method === 'POST' && pathname === '/api/ai/sentiment') {
      const result = await analyzeReviewSentiment({ reviews: store.data.reviews });
      return sendJson(response, 200, result);
    }

    if (method === 'POST' && pathname === '/api/ai/promo') {
      const body = await readJsonBody(request);
      const result = await generatePromoContent(body);
      return sendJson(response, 200, result);
    }

    if (method === 'POST' && pathname === '/api/ai/business-assistant') {
      const body = await readJsonBody(request);
      if (!body.question) return sendJson(response, 400, { error: 'Question is required.' });
      const result = await askBusinessAssistant({
        question: String(body.question).slice(0, 500),
        analyticsSnapshot: {
          ...computeAnalyticsSnapshot(store.data),
          menuItems: store.data.menuItems.map((m) => ({ name: m.name, category: m.category, price: m.price, available: m.available })),
        },
      });
      return sendJson(response, 200, result);
    }

    if (method === 'POST' && pathname === '/api/ai/forecast') {
      const result = await forecastDemand({
        analyticsSnapshot: {
          ...computeAnalyticsSnapshot(store.data),
          inventory: store.data.inventory,
          recentReservations: store.data.reservations.slice(0, 15),
        },
      });
      return sendJson(response, 200, result);
    }

    if (method === 'POST' && pathname === '/api/enquiries') {
      const body = await readJsonBody(request);
      const actor = getAuthenticatedUser(request, store);
      let aiResponse = null;
      if (isAiConfigured() && body?.message && String(body.message).trim().length >= 10) {
        try {
          aiResponse = await generateEnquiryResponse({
            guestName: body.name || actor?.displayName || 'Guest',
            topic: body.topic || 'Private Dining & Celebrations',
            partySize: body.partySize ? Number(body.partySize) : null,
            preferredDate: body.preferredDate || '',
            message: body.message,
            menuItems: store.data.menuItems,
          });
        } catch {
          aiResponse = null;
        }
      }
      const enquiry = await store.createEnquiry({
        user: actor,
        name: body.name,
        email: body.email,
        phone: body.phone,
        topic: body.topic,
        partySize: body.partySize,
        preferredDate: body.preferredDate,
        message: body.message,
        aiResponse,
      });
      return sendJson(response, 201, { enquiry });
    }

    return sendJson(response, 404, { error: 'API endpoint not found.' });
  } catch (error) {
    const statusCode = error?.statusCode || error?.status || 400;
    return sendJson(response, statusCode, {
      error: error?.message || error?.error?.description || 'Request failed.',
      code: error?.code || undefined,
      errors: error?.errors || undefined,
    });
  }
}

export function createAppServer({
  store,
  getConfig = () => getServerPaymentConfig(process.env),
  sdkClient = null,
  aiClient = null,
  aiService = null,
  rateLimiter = defaultAiRateLimiter,
  env = process.env,
  aiConfigured = undefined,
} = {}) {
  const httpServer = createServer(async (request, response) => {
    let pathname;
    try {
      pathname = decodeURIComponent((request.url || '/').split('?')[0]);
    } catch {
      return response.writeHead(400).end('Bad request');
    }

    if (pathname.startsWith('/api/')) {
      const activeStore = store || (await getDefaultStore());
      return handleApiRequest(request, response, pathname, {
        store: activeStore,
        getConfig,
        sdkClient,
        aiClient,
        aiService,
        rateLimiter,
        env,
        aiConfigured,
      });
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    }

    // Uploaded dish images under /uploads/<filename>
    if (pathname.startsWith('/uploads/')) {
      const fileName = pathname.slice('/uploads/'.length);
      const type = types[extname(fileName).toLowerCase()];
      if (!/^[a-z0-9][a-z0-9._-]*$/i.test(fileName) || !type) {
        return response.writeHead(404).end('Not found');
      }
      try {
        const file = await readFile(resolve(UPLOADS_DIR, fileName));
        response.writeHead(200, { 'Content-Type': type });
        return response.end(request.method === 'HEAD' ? undefined : file);
      } catch {
        return response.writeHead(404).end('Not found');
      }
    }

    // Optimized AVIF / WebP / PNG / JPEG visual assets under /src/assets/optimized/<filename>
    if (pathname.startsWith('/src/assets/optimized/')) {
      const fileName = pathname.slice('/src/assets/optimized/'.length);
      const type = types[extname(fileName).toLowerCase()];
      if (!/^[a-z0-9][a-z0-9._-]*$/i.test(fileName) || !type) {
        return response.writeHead(404).end('Not found');
      }
      try {
        const file = await readFile(resolve(process.cwd(), 'src', 'assets', 'optimized', fileName));
        response.writeHead(200, {
          'Content-Type': type,
          'Cache-Control': 'public, max-age=604800',
        });
        return response.end(request.method === 'HEAD' ? undefined : file);
      } catch {
        return response.writeHead(404).end('Not found');
      }
    }

    // Generated culinary assets under /src/assets/images/<filename>
    if (pathname.startsWith('/src/assets/images/')) {
      const fileName = pathname.slice('/src/assets/images/'.length);
      const type = types[extname(fileName).toLowerCase()];
      if (!/^[a-z0-9][a-z0-9._-]*$/i.test(fileName) || !type) {
        return response.writeHead(404).end('Not found');
      }
      try {
        const file = await readFile(resolve(process.cwd(), 'src', 'assets', 'images', fileName));
        response.writeHead(200, { 'Content-Type': type });
        return response.end(request.method === 'HEAD' ? undefined : file);
      } catch {
        return response.writeHead(404).end('Not found');
      }
    }

    const name = pathname === '/' ? 'index.html' : pathname.slice(1);
    const type = types[extname(name).toLowerCase()];
    if (!/^[a-z0-9][a-z0-9 ._()-]*$/i.test(name) || !type) {
      return response.writeHead(404).end('Not found');
    }
    try {
      const file = await readFile(new URL(encodeURIComponent(name), import.meta.url));
      response.writeHead(200, { 'Content-Type': type });
      response.end(request.method === 'HEAD' ? undefined : file);
    } catch (error) {
      const missing = error.code === 'ENOENT' || error.code === 'EISDIR';
      if (!missing) console.error(error.message);
      response.writeHead(missing ? 404 : 500).end(missing ? 'Not found' : 'Server error');
    }
  });

  attachLiveVoiceWebSocketServer({
    httpServer,
    getStore: async () => store || (await getDefaultStore()),
    aiClient,
    rateLimiter,
    env,
    aiConfigured,
  });

  return httpServer;
}

export async function loadDotEnvFile(filePath = resolve(process.cwd(), '.env'), targetEnv = process.env) {
  let raw = '';
  try {
    raw = await readFile(filePath, 'utf8');
  } catch {
    return false;
  }
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const cleaned = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = cleaned.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = cleaned.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = cleaned.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else {
      const commentIdx = value.indexOf(' #');
      if (commentIdx !== -1) {
        value = value.slice(0, commentIdx).trim();
      }
    }
    if (!(key in targetEnv) || String(targetEnv[key] ?? '').trim() === '') {
      targetEnv[key] = value;
    }
  }
  return true;
}

export async function ensureRazorpayWebhookSecret({
  envFilePath = resolve(process.cwd(), '.env'),
  targetEnv = process.env,
} = {}) {
  const existing = String(targetEnv.RAZORPAY_WEBHOOK_SECRET ?? '').trim();
  if (!isWeakOrPlaceholderWebhookSecret(existing)) {
    serverWebhookSecret = existing;
    return { generated: false, source: 'existing' };
  }

  const secret = generateSecureWebhookSecret(32);
  serverWebhookSecret = secret;
  targetEnv.RAZORPAY_WEBHOOK_SECRET = secret;

  let content = '';
  try {
    content = await readFile(envFilePath, 'utf8');
  } catch {
    content = '';
  }

  const line = `RAZORPAY_WEBHOOK_SECRET=${secret}`;
  let updatedContent;
  if (/^\s*(?:export\s+)?RAZORPAY_WEBHOOK_SECRET\s*=.*$/m.test(content)) {
    updatedContent = content.replace(
      /^\s*(?:export\s+)?RAZORPAY_WEBHOOK_SECRET\s*=.*$/m,
      line
    );
  } else {
    const prefix = content && !content.endsWith('\n') ? `${content}\n` : content;
    updatedContent = `${prefix}${line}\n`;
  }

  try {
    await writeFile(envFilePath, updatedContent, { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Keep generated secret active in targetEnv if filesystem is read-only
  }
  return { generated: true, source: 'generated' };
}

const isEntryModule = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntryModule) {
  await loadDotEnvFile();
  await ensureRazorpayWebhookSecret();
  const port = Number(process.env.PORT || 3000);
  const store = await getDefaultStore();
  createAppServer({ store }).listen(port, '0.0.0.0', () =>
    console.log('Pier 25 server is listening on port', port)
  );
}
