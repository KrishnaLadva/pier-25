import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OWNER_EMAIL, RestaurantStore, computeAnalyticsSnapshot } from './backend-store.mjs';
import {
  generateSecureWebhookSecret,
  getRazorpayConfig,
  toPublicPaymentConfig,
  verifyWebhookRequestSignature,
} from './razorpay-service.mjs';
import {
  createAppServer,
  ensureRazorpayWebhookSecret,
  getServerPaymentConfig,
  loadDotEnvFile,
} from './server.mjs';

function signCheckout(orderId, paymentId, keySecret) {
  return createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');
}

function signWebhook(rawBody, webhookSecret) {
  return createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
}

const TEST_ENV = {
  RAZORPAY_KEY_ID: 'rzp_test_pier25demo01',
  RAZORPAY_KEY_SECRET: 'rzp_test_secret_pier25_987654',
  RAZORPAY_WEBHOOK_SECRET: 'whsec_test_pier25_123456',
  RAZORPAY_ENABLE_LIVE: 'false',
};

function createFakeGatewaySdk() {
  let seq = 1;
  const gatewayOrders = new Map();
  const gatewayPayments = new Map();
  const refunds = new Map();

  const client = {
    createCalls: 0,
    fetchCalls: 0,
    refundCalls: 0,
    orders: {
      async create(payload) {
        client.createCalls += 1;
        const id = `order_test_${String(seq++).padStart(4, '0')}`;
        const record = {
          id,
          amount: payload.amount,
          amount_paid: 0,
          currency: payload.currency || 'INR',
          receipt: payload.receipt,
          notes: payload.notes || {},
          status: 'created',
        };
        gatewayOrders.set(id, record);
        return record;
      },
      async fetchPayments(orderId) {
        const items = [...gatewayPayments.values()].filter((p) => p.order_id === orderId);
        return { entity: 'collection', count: items.length, items };
      },
    },
    payments: {
      async fetch(paymentId) {
        client.fetchCalls += 1;
        const p = gatewayPayments.get(paymentId);
        if (!p) {
          throw new Error(`Payment ${paymentId} not found in gateway`);
        }
        return { ...p };
      },
      async refund(paymentId, params = {}) {
        client.refundCalls += 1;
        const p = gatewayPayments.get(paymentId);
        if (!p) throw new Error('Payment not found');
        p.status = 'refunded';
        const refund = {
          id: `rfnd_test_${String(seq++).padStart(4, '0')}`,
          payment_id: paymentId,
          amount: params.amount || p.amount,
          currency: p.currency || 'INR',
          status: 'processed',
          notes: params.notes || {},
        };
        refunds.set(refund.id, refund);
        return refund;
      },
    },
    seedPayment(payment) {
      gatewayPayments.set(payment.id, { ...payment });
      const ord = gatewayOrders.get(payment.order_id);
      if (ord && payment.status === 'captured') {
        ord.status = 'paid';
        ord.amount_paid = payment.amount;
      }
      return gatewayPayments.get(payment.id);
    },
  };

  return client;
}

async function startTestServer({ store, configOverride = null, sdkClient = null }) {
  const getConfig = () => configOverride ?? getRazorpayConfig(TEST_ENV);
  const server = createAppServer({ store, getConfig, sdkClient });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function apiJson(baseUrl, path, { method = 'GET', body, headers = {} } = {}) {
  const rawBody = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(rawBody !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: rawBody,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

test('Scenario 12 & Live Guard: missing credentials return "Payment setup incomplete" and block rzp_live_* unless enabled', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pier25-rzp-missing-'));
  try {
    const store = await new RestaurantStore(join(dir, 'store.json')).init();

    // Missing keys -> 503 + "Payment setup incomplete"
    const missingCfg = getRazorpayConfig({});
    assert.equal(missingCfg.configured, false);
    assert.equal(missingCfg.message, 'Payment setup incomplete');

    // Non-Razorpay key string -> clear prefix error starting with "Payment setup incomplete"
    const badPrefixCfg = getRazorpayConfig({
      RAZORPAY_KEY_ID: 'krishna_pier@25',
      RAZORPAY_KEY_SECRET: '2509',
    });
    assert.equal(badPrefixCfg.configured, false);
    assert.equal(badPrefixCfg.keyId, '');
    assert.equal(badPrefixCfg.keySecret, '');
    assert.match(
      badPrefixCfg.message,
      /^Payment setup incomplete: RAZORPAY_KEY_ID must start with rzp_test_ or rzp_live_/
    );

    // Placeholder keys are rejected even with rzp_test_ prefix
    const placeholderCfg = getRazorpayConfig({
      RAZORPAY_KEY_ID: 'rzp_test_xxxxxxxxxxxxxx',
      RAZORPAY_KEY_SECRET: 'your_razorpay_test_key_secret',
    });
    assert.equal(placeholderCfg.configured, false);
    assert.equal(placeholderCfg.keyId, '');
    assert.equal(placeholderCfg.keySecret, '');

    // Surrounding whitespace on RAZORPAY_KEY_ID is trimmed before checking rzp_test_
    const trimmedCfg = getRazorpayConfig({
      RAZORPAY_KEY_ID: '  rzp_test_trimmed01  ',
      RAZORPAY_KEY_SECRET: '  secret_trimmed_01  ',
    });
    assert.equal(trimmedCfg.configured, true);
    assert.equal(trimmedCfg.mode, 'test');
    assert.equal(trimmedCfg.keyId, 'rzp_test_trimmed01');
    assert.equal(trimmedCfg.keySecret, 'secret_trimmed_01');

    // .env file loader populates missing env vars without overwriting existing process env vars
    const envPath = join(dir, '.env');
    await writeFile(
      envPath,
      '# comment\nRAZORPAY_KEY_ID="rzp_test_fromfile"\nRAZORPAY_KEY_SECRET=secret_fromfile\nPORT=4000\n',
      'utf8'
    );
    const targetEnv = { PORT: '3000', RAZORPAY_KEY_ID: '   ' };
    const loaded = await loadDotEnvFile(envPath, targetEnv);
    assert.equal(loaded, true);
    assert.equal(targetEnv.RAZORPAY_KEY_ID, 'rzp_test_fromfile');
    assert.equal(targetEnv.RAZORPAY_KEY_SECRET, 'secret_fromfile');
    assert.equal(targetEnv.PORT, '3000');

    // Auto-generates and stores a secure 32-character RAZORPAY_WEBHOOK_SECRET when unset
    const generatedA = generateSecureWebhookSecret();
    const generatedB = generateSecureWebhookSecret();
    assert.equal(generatedA.length, 32);
    assert.equal(generatedB.length, 32);
    assert.notEqual(generatedA, generatedB);

    const ensured = await ensureRazorpayWebhookSecret({ envFilePath: envPath, targetEnv });
    assert.equal(ensured.generated, true);
    assert.equal(targetEnv.RAZORPAY_WEBHOOK_SECRET.length, 32);
    const updatedEnvFile = await readFile(envPath, 'utf8');
    assert.match(updatedEnvFile, new RegExp(`^RAZORPAY_WEBHOOK_SECRET=${targetEnv.RAZORPAY_WEBHOOK_SECRET}$`, 'm'));
    assert.equal(
      verifyWebhookRequestSignature({
        rawBody: '{"event":"payment.captured"}',
        signature: signWebhook('{"event":"payment.captured"}', targetEnv.RAZORPAY_WEBHOOK_SECRET),
        webhookSecret: targetEnv.RAZORPAY_WEBHOOK_SECRET,
      }),
      true
    );
    const preserved = await ensureRazorpayWebhookSecret({ envFilePath: envPath, targetEnv });
    assert.equal(preserved.generated, false);
    assert.equal(preserved.source, 'existing');

    const serverCfg = getServerPaymentConfig(targetEnv);
    assert.equal(serverCfg.webhookConfigured, true);
    assert.equal(serverCfg.webhookSecret, targetEnv.RAZORPAY_WEBHOOK_SECRET);
    assert.equal(Object.keys(serverCfg).includes('webhookSecret'), false);
    assert.equal(JSON.stringify(serverCfg).includes(targetEnv.RAZORPAY_WEBHOOK_SECRET), false);

    // Weak/placeholder values like "process.env" or short strings are replaced with a 32-char secret
    const weakEnv = { RAZORPAY_WEBHOOK_SECRET: 'process.env' };
    const replacedWeak = await ensureRazorpayWebhookSecret({ envFilePath: envPath, targetEnv: weakEnv });
    assert.equal(replacedWeak.generated, true);
    assert.equal(weakEnv.RAZORPAY_WEBHOOK_SECRET.length, 32);
    assert.notEqual(weakEnv.RAZORPAY_WEBHOOK_SECRET, 'process.env');

    // Public config never leaks secrets
    const pubTest = toPublicPaymentConfig(getRazorpayConfig(TEST_ENV));
    assert.equal(pubTest.configured, true);
    assert.equal(pubTest.mode, 'test');
    assert.equal(pubTest.keyId, TEST_ENV.RAZORPAY_KEY_ID);
    assert.equal('keySecret' in pubTest, false);
    assert.equal('webhookSecret' in pubTest, false);

    // Live keys blocked unless RAZORPAY_ENABLE_LIVE is exact lowercase "true"
    const liveBlockedCfg = getRazorpayConfig({
      RAZORPAY_KEY_ID: 'rzp_live_blocked999',
      RAZORPAY_KEY_SECRET: 'live_secret',
      RAZORPAY_ENABLE_LIVE: 'TRUE',
    });
    assert.equal(liveBlockedCfg.configured, false);
    assert.equal(liveBlockedCfg.liveBlocked, true);
    assert.equal(liveBlockedCfg.mode, 'live');
    assert.equal(liveBlockedCfg.keyId, '');
    assert.equal(liveBlockedCfg.keySecret, '');

    // Live keys allowed only when RAZORPAY_ENABLE_LIVE === "true"
    const liveEnabledCfg = getRazorpayConfig({
      RAZORPAY_KEY_ID: 'rzp_live_active999',
      RAZORPAY_KEY_SECRET: 'live_secret',
      RAZORPAY_ENABLE_LIVE: 'true',
    });
    assert.equal(liveEnabledCfg.configured, true);
    assert.equal(liveEnabledCfg.mode, 'live');

    const srv = await startTestServer({ store, configOverride: missingCfg });
    try {
      const cfgRes = await apiJson(srv.baseUrl, '/api/payments/config');
      assert.equal(cfgRes.status, 200);
      assert.equal(cfgRes.data.configured, false);
      assert.equal(cfgRes.data.message, 'Payment setup incomplete');

      const createRes = await apiJson(srv.baseUrl, '/api/payments/create-order', {
        method: 'POST',
        body: {
          items: [{ id: 'smoky-paneer-sizzler', quantity: 1 }],
          orderType: 'pickup',
          customerName: 'Guest Test',
        },
      });
      assert.equal(createRes.status, 503);
      assert.equal(createRes.data.error, 'Payment setup incomplete');
      assert.equal(store.data.orders.length, 0);
    } finally {
      await srv.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Scenarios 1, 3, 4, 5 & Ownership/RBAC: captured payment succeeds once, rejects invalid signature/tampering/mismatched order', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pier25-rzp-flow-'));
  try {
    const store = await new RestaurantStore(join(dir, 'store.json')).init();
    const sdk = createFakeGatewaySdk();
    const srv = await startTestServer({ store, sdkClient: sdk });

    try {
      const regCust = await apiJson(srv.baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { displayName: 'Asha Mehta', email: 'asha@example.com', password: 'password123' },
      });
      assert.equal(regCust.status, 201);
      const custToken = regCust.data.sessionToken;
      const initialPoints = regCust.data.user.loyaltyPoints;

      const regOther = await apiJson(srv.baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { displayName: 'Other User', email: 'other@example.com', password: 'password123' },
      });
      const otherToken = regOther.data.sessionToken;

      const regOwner = await apiJson(srv.baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { displayName: 'Krishna Owner', email: OWNER_EMAIL, password: 'ownerpassword' },
      });
      const ownerToken = regOwner.data.sessionToken;

      // Scenario 4 (server-side total calculation): ignore client-supplied bogus total/price
      const createRes = await apiJson(srv.baseUrl, '/api/payments/create-order', {
        method: 'POST',
        headers: { Authorization: `Bearer ${custToken}` },
        body: {
          items: [{ id: 'smoky-paneer-sizzler', quantity: 2, price: 1 }], // real price is ₹489 each => ₹978
          total: 1, // tampered client total must be ignored
          amountPaise: 100, // tampered client amount must be ignored
          orderType: 'pickup',
          customerName: 'Asha Mehta',
          idempotencyKey: 'idem-asha-1',
        },
      });
      assert.equal(createRes.status, 201);
      const createdOrder = createRes.data.order;
      const rzpOrderId = createRes.data.razorpayOrder.id;
      const orderAccessToken = createRes.data.orderAccessToken;

      // 978 + 5% tax (48.90) = 1026.90 => 102690 paise
      assert.equal(createdOrder.amountPaise, 102690);
      assert.equal(createdOrder.paymentStatus, 'pending');
      assert.equal(createdOrder.kitchenStatus, 'awaiting_acceptance');
      assert.equal(createdOrder.mode, 'test');

      // Non-owner / different customer blocked from reading/verifying order
      const unauthStatus = await apiJson(srv.baseUrl, `/api/orders/${createdOrder.id}`, {
        headers: { Authorization: `Bearer ${otherToken}` },
      });
      assert.equal(unauthStatus.status, 403);

      // Owner cannot advance kitchen status while Razorpay payment is still pending
      const earlyAccept = await apiJson(srv.baseUrl, `/api/owner/orders/${createdOrder.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: { status: 'accepted' },
      });
      assert.equal(earlyAccept.status, 400);
      assert.match(earlyAccept.data.error, /unpaid Razorpay order/i);

      // Scenario 3: Invalid signature rejected cleanly
      const payId = 'pay_test_captured_1';
      sdk.seedPayment({
        id: payId,
        order_id: rzpOrderId,
        amount: 102690,
        currency: 'INR',
        status: 'captured',
      });
      const badSigRes = await apiJson(srv.baseUrl, '/api/payments/verify', {
        method: 'POST',
        headers: { Authorization: `Bearer ${custToken}` },
        body: {
          orderId: createdOrder.id,
          razorpayOrderId: rzpOrderId,
          razorpayPaymentId: payId,
          razorpaySignature: '0000bad0000sig',
          orderAccessToken,
        },
      });
      assert.equal(badSigRes.status, 400);
      assert.match(badSigRes.data.error, /Invalid payment signature/i);
      assert.equal(store.data.orders.find((o) => o.id === createdOrder.id).paymentStatus, 'pending');

      // Scenario 5: Payment belonging to a different Razorpay order rejected cleanly
      const otherPayId = 'pay_test_other_order';
      sdk.seedPayment({
        id: otherPayId,
        order_id: 'order_unrelated_999',
        amount: 102690,
        currency: 'INR',
        status: 'captured',
      });
      const mismatchRes = await apiJson(srv.baseUrl, '/api/payments/verify', {
        method: 'POST',
        headers: { Authorization: `Bearer ${custToken}` },
        body: {
          orderId: createdOrder.id,
          razorpayOrderId: rzpOrderId,
          razorpayPaymentId: otherPayId,
          razorpaySignature: signCheckout(rzpOrderId, otherPayId, TEST_ENV.RAZORPAY_KEY_SECRET),
        },
      });
      assert.equal(mismatchRes.status, 400);
      assert.match(mismatchRes.data.error, /different order/i);

      // Scenario 4b: Gateway amount mismatch rejected
      const tamperedAmtPayId = 'pay_test_underpaid';
      sdk.seedPayment({
        id: tamperedAmtPayId,
        order_id: rzpOrderId,
        amount: 100, // underpaid ₹1 vs ₹1026.90
        currency: 'INR',
        status: 'captured',
      });
      const amtMismatchRes = await apiJson(srv.baseUrl, '/api/payments/verify', {
        method: 'POST',
        headers: { Authorization: `Bearer ${custToken}` },
        body: {
          orderId: createdOrder.id,
          razorpayOrderId: rzpOrderId,
          razorpayPaymentId: tamperedAmtPayId,
          razorpaySignature: signCheckout(rzpOrderId, tamperedAmtPayId, TEST_ENV.RAZORPAY_KEY_SECRET),
        },
      });
      assert.equal(amtMismatchRes.status, 400);
      assert.match(amtMismatchRes.data.error, /amount does not match/i);

      // Scenario 1: Valid signature + captured payment -> order paid, loyalty awarded once, payment record persisted
      const validVerify = await apiJson(srv.baseUrl, '/api/payments/verify', {
        method: 'POST',
        headers: { Authorization: `Bearer ${custToken}` },
        body: {
          orderId: createdOrder.id,
          razorpayOrderId: rzpOrderId,
          razorpayPaymentId: payId,
          razorpaySignature: signCheckout(rzpOrderId, payId, TEST_ENV.RAZORPAY_KEY_SECRET),
        },
      });
      assert.equal(validVerify.status, 200);
      assert.equal(validVerify.data.status, 'paid');
      assert.equal(validVerify.data.order.paymentStatus, 'paid');
      assert.equal(validVerify.data.order.razorpayPaymentId, payId);
      assert.equal(validVerify.data.order.kitchenStatus, 'awaiting_acceptance');
      assert.ok(validVerify.data.order.paidAt);

      const pointsAfterFirstVerify = validVerify.data.user.loyaltyPoints;
      assert.equal(pointsAfterFirstVerify, initialPoints + createdOrder.pointsEarned);

      // Re-verifying does not double-award loyalty points
      const repeatVerify = await apiJson(srv.baseUrl, '/api/payments/verify', {
        method: 'POST',
        headers: { Authorization: `Bearer ${custToken}` },
        body: {
          orderId: createdOrder.id,
          razorpayOrderId: rzpOrderId,
          razorpayPaymentId: payId,
          razorpaySignature: signCheckout(rzpOrderId, payId, TEST_ENV.RAZORPAY_KEY_SECRET),
        },
      });
      assert.equal(repeatVerify.status, 200);
      assert.equal(repeatVerify.data.user.loyaltyPoints, pointsAfterFirstVerify);

      // Owner views payment records & analytics & advances kitchen status
      const ownerPayments = await apiJson(srv.baseUrl, '/api/owner/payments', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      assert.equal(ownerPayments.status, 200);
      assert.equal(ownerPayments.data.paymentRecords.length, 1);
      assert.equal(ownerPayments.data.paymentRecords[0].razorpayOrderId, rzpOrderId);
      assert.equal(ownerPayments.data.paymentRecords[0].razorpayPaymentId, payId);
      assert.equal(ownerPayments.data.paymentRecords[0].amountPaise, 102690);
      assert.equal(ownerPayments.data.paymentRecords[0].mode, 'test');

      const custForbiddenPayments = await apiJson(srv.baseUrl, '/api/owner/payments', {
        headers: { Authorization: `Bearer ${custToken}` },
      });
      assert.equal(custForbiddenPayments.status, 403);

      const analytics = computeAnalyticsSnapshot(store.data);
      assert.equal(analytics.totalRevenue, 1026.9);

      const acceptRes = await apiJson(srv.baseUrl, `/api/owner/orders/${createdOrder.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: { status: 'preparing' },
      });
      assert.equal(acceptRes.status, 200);
      assert.equal(acceptRes.data.order.kitchenStatus, 'preparing');
      assert.equal(acceptRes.data.order.paymentStatus, 'paid');
    } finally {
      await srv.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Scenarios 2, 6 & 11: double-click idempotency, cart change invalidation, cancel/failure handling, and unavailable items', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pier25-rzp-idem-'));
  try {
    const store = await new RestaurantStore(join(dir, 'store.json')).init();
    const sdk = createFakeGatewaySdk();
    const srv = await startTestServer({ store, sdkClient: sdk });

    try {
      const regOwner = await apiJson(srv.baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { displayName: 'Krishna Owner', email: OWNER_EMAIL, password: 'ownerpassword' },
      });
      const ownerToken = regOwner.data.sessionToken;

      // Scenario 6: Double-click on Pay (concurrent calls with identical idempotencyKey) creates ONE order
      const payload = {
        items: [{ id: 'crispy-masala-dosa', quantity: 1 }],
        orderType: 'pickup',
        customerName: 'Vikram Guest',
        idempotencyKey: 'idem-double-click',
      };
      const [r1, r2] = await Promise.all([
        apiJson(srv.baseUrl, '/api/payments/create-order', { method: 'POST', body: payload }),
        apiJson(srv.baseUrl, '/api/payments/create-order', { method: 'POST', body: payload }),
      ]);
      assert.equal(r1.data.order.id, r2.data.order.id);
      assert.equal(r1.data.razorpayOrder.id, r2.data.razorpayOrder.id);
      assert.equal(sdk.createCalls, 1);
      assert.equal(store.data.orders.length, 1);

      // Changing cart items creates a NEW validated order even with same idempotencyKey
      const modifiedRes = await apiJson(srv.baseUrl, '/api/payments/create-order', {
        method: 'POST',
        body: {
          ...payload,
          items: [{ id: 'crispy-masala-dosa', quantity: 2 }],
        },
      });
      assert.equal(modifiedRes.status, 201);
      assert.equal(modifiedRes.data.reused, false);
      assert.notEqual(modifiedRes.data.order.id, r1.data.order.id);
      assert.equal(store.data.orders.length, 2);

      // Scenario 2: Dismiss preserves pending, Failure marks failed
      const dismissRes = await apiJson(srv.baseUrl, `/api/payments/orders/${r1.data.order.id}/failure`, {
        method: 'POST',
        body: {
          gatewayStatus: 'dismissed',
          reason: 'Customer closed modal',
          orderAccessToken: r1.data.orderAccessToken,
        },
      });
      assert.equal(dismissRes.status, 200);
      assert.equal(dismissRes.data.order.paymentStatus, 'pending');

      const failRes = await apiJson(srv.baseUrl, `/api/payments/orders/${r1.data.order.id}/failure`, {
        method: 'POST',
        body: {
          gatewayStatus: 'failed',
          reason: 'BAD_REQUEST_ERROR: Card declined',
          razorpayPaymentId: 'pay_failed_01',
          orderAccessToken: r1.data.orderAccessToken,
        },
      });
      assert.equal(failRes.status, 200);
      assert.equal(failRes.data.order.paymentStatus, 'failed');

      // Scenario 11a: Unavailable item blocked before checkout
      await store.upsertMenuItem({ available: false }, 'crispy-masala-dosa');
      const unavailCreate = await apiJson(srv.baseUrl, '/api/payments/create-order', {
        method: 'POST',
        body: {
          items: [{ id: 'crispy-masala-dosa', quantity: 1 }],
          orderType: 'pickup',
          customerName: 'Vikram Guest',
        },
      });
      assert.equal(unavailCreate.status, 400);
      assert.match(unavailCreate.data.error, /currently unavailable/i);

      // Scenario 11b: Order created while available, dish becomes unavailable before payment capture -> needsStaffReview
      const order2 = modifiedRes.data.order;
      const pay2Id = 'pay_captured_unavail_after';
      sdk.seedPayment({
        id: pay2Id,
        order_id: order2.razorpayOrderId,
        amount: order2.amountPaise,
        currency: 'INR',
        status: 'captured',
      });
      const verify2 = await apiJson(srv.baseUrl, '/api/payments/verify', {
        method: 'POST',
        body: {
          orderId: order2.id,
          razorpayOrderId: order2.razorpayOrderId,
          razorpayPaymentId: pay2Id,
          razorpaySignature: signCheckout(order2.razorpayOrderId, pay2Id, TEST_ENV.RAZORPAY_KEY_SECRET),
          orderAccessToken: modifiedRes.data.orderAccessToken,
        },
      });
      assert.equal(verify2.status, 200);
      assert.equal(verify2.data.order.paymentStatus, 'paid');
      assert.equal(verify2.data.order.needsStaffReview, true);
      assert.match(verify2.data.order.staffReviewReason, /Do not substitute without guest approval/i);

      // Owner cannot move kitchen status forward while needsStaffReview is true
      const blockedMove = await apiJson(srv.baseUrl, `/api/owner/orders/${order2.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: { status: 'accepted' },
      });
      assert.equal(blockedMove.status, 400);
      assert.match(blockedMove.data.error, /Resolve staff review/i);

      // Owner can refund instead (sets refund_pending / refunded + cancels kitchen)
      const refundRes = await apiJson(srv.baseUrl, `/api/owner/orders/${order2.id}/refund`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: { reason: 'Item out of stock after payment' },
      });
      assert.equal(refundRes.status, 200);
      assert.equal(refundRes.data.order.paymentStatus, 'refunded');
      assert.equal(refundRes.data.order.kitchenStatus, 'cancelled');
    } finally {
      await srv.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Scenarios 7, 8, 9, 10 & 13: authorized/pending, network sync recovery, webhook dedup, closed browser, and out-of-order protection', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pier25-rzp-webhook-'));
  try {
    const store = await new RestaurantStore(join(dir, 'store.json')).init();
    const sdk = createFakeGatewaySdk();
    const srv = await startTestServer({ store, sdkClient: sdk });

    try {
      const regCust = await apiJson(srv.baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { displayName: 'Neha Guest', email: 'neha@example.com', password: 'password123' },
      });
      const custToken = regCust.data.sessionToken;
      const startPoints = regCust.data.user.loyaltyPoints;

      // Create Order A for authorized-then-captured + network sync test
      const resA = await apiJson(srv.baseUrl, '/api/payments/create-order', {
        method: 'POST',
        headers: { Authorization: `Bearer ${custToken}` },
        body: {
          items: [{ id: 'crispy-masala-dosa', quantity: 1 }],
          orderType: 'pickup',
          customerName: 'Neha Guest',
        },
      });
      const orderA = resA.data.order;

      // Scenario 13: Payment is only `authorized` (NOT captured) -> returns HTTP 202 "Verifying payment", NOT paid
      const payAuthId = 'pay_auth_only_1';
      sdk.seedPayment({
        id: payAuthId,
        order_id: orderA.razorpayOrderId,
        amount: orderA.amountPaise,
        currency: 'INR',
        status: 'authorized',
      });
      const authVerify = await apiJson(srv.baseUrl, '/api/payments/verify', {
        method: 'POST',
        headers: { Authorization: `Bearer ${custToken}` },
        body: {
          orderId: orderA.id,
          razorpayOrderId: orderA.razorpayOrderId,
          razorpayPaymentId: payAuthId,
          razorpaySignature: signCheckout(orderA.razorpayOrderId, payAuthId, TEST_ENV.RAZORPAY_KEY_SECRET),
        },
      });
      assert.equal(authVerify.status, 202);
      assert.equal(authVerify.data.status, 'pending');
      assert.match(authVerify.data.message, /Verifying payment/i);
      assert.equal(store.findUserById(regCust.data.user.uid).loyaltyPoints, startPoints);

      // Scenario 9: Network drop after checkout -> payment later becomes captured -> /sync recovers it cleanly
      sdk.seedPayment({
        id: payAuthId,
        order_id: orderA.razorpayOrderId,
        amount: orderA.amountPaise,
        currency: 'INR',
        status: 'captured',
      });
      const syncRes = await apiJson(srv.baseUrl, `/api/payments/orders/${orderA.id}/sync`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${custToken}` },
      });
      assert.equal(syncRes.status, 200);
      assert.equal(syncRes.data.order.paymentStatus, 'paid');
      assert.equal(syncRes.data.user.loyaltyPoints, startPoints + orderA.pointsEarned);

      // Scenario 8: Browser closed before /verify on Order B -> Webhook finalizes order
      const resB = await apiJson(srv.baseUrl, '/api/payments/create-order', {
        method: 'POST',
        headers: { Authorization: `Bearer ${custToken}` },
        body: {
          items: [{ id: 'smoky-paneer-sizzler', quantity: 1 }],
          orderType: 'pickup',
          customerName: 'Neha Guest',
        },
      });
      const orderB = resB.data.order;
      const pointsBeforeB = store.findUserById(regCust.data.user.uid).loyaltyPoints;

      // Missing or invalid x-razorpay-signature must be rejected (400) before mutating order state
      const missingSigHook = await apiJson(srv.baseUrl, '/api/webhooks/razorpay', {
        method: 'POST',
        headers: { 'x-razorpay-event-id': 'evt_missing_sig' },
        body: JSON.stringify({
          event: 'payment.captured',
          payload: { payment: { entity: { id: 'pay_nosig', order_id: orderB.razorpayOrderId, amount: orderB.amountPaise, currency: 'INR', status: 'captured' } } },
        }),
      });
      assert.equal(missingSigHook.status, 400);
      assert.equal(store.data.orders.find((o) => o.id === orderB.id).paymentStatus, 'pending');

      const invalidHook = await apiJson(srv.baseUrl, '/api/webhooks/razorpay', {
        method: 'POST',
        headers: { 'x-razorpay-signature': 'wrong_webhook_sig', 'x-razorpay-event-id': 'evt_bad_1' },
        body: JSON.stringify({ event: 'payment.captured', payload: {} }),
      });
      assert.equal(invalidHook.status, 400);
      assert.equal(store.data.orders.find((o) => o.id === orderB.id).paymentStatus, 'pending');

      // Valid raw-body payment.captured webhook marks Order B paid & awards loyalty once
      const rawCapBody = JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_webhook_b1',
              order_id: orderB.razorpayOrderId,
              amount: orderB.amountPaise,
              currency: 'INR',
              status: 'captured',
              notes: { internalOrderId: orderB.id },
            },
          },
        },
      });
      const hook1 = await apiJson(srv.baseUrl, '/api/webhooks/razorpay', {
        method: 'POST',
        headers: {
          'x-razorpay-signature': signWebhook(rawCapBody, TEST_ENV.RAZORPAY_WEBHOOK_SECRET),
          'x-razorpay-event-id': 'evt_cap_b1',
        },
        body: rawCapBody,
      });
      assert.equal(hook1.status, 200);
      assert.equal(hook1.data.duplicate, false);
      assert.equal(hook1.data.action, 'marked_paid');
      assert.equal(store.data.orders.find((o) => o.id === orderB.id).paymentStatus, 'paid');
      assert.equal(store.findUserById(regCust.data.user.uid).loyaltyPoints, pointsBeforeB + orderB.pointsEarned);

      // Scenario 7: Repeated webhook delivery (same x-razorpay-event-id) is ignored idempotently
      const hookDup = await apiJson(srv.baseUrl, '/api/webhooks/razorpay', {
        method: 'POST',
        headers: {
          'x-razorpay-signature': signWebhook(rawCapBody, TEST_ENV.RAZORPAY_WEBHOOK_SECRET),
          'x-razorpay-event-id': 'evt_cap_b1',
        },
        body: rawCapBody,
      });
      assert.equal(hookDup.status, 200);
      assert.equal(hookDup.data.duplicate, true);
      assert.equal(hookDup.data.action, 'ignored_duplicate');
      assert.equal(store.findUserById(regCust.data.user.uid).loyaltyPoints, pointsBeforeB + orderB.pointsEarned);

      // Scenario 10: Out-of-order delayed payment.failed event MUST NOT overwrite paid Order B
      const rawFailLate = JSON.stringify({
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: 'pay_failed_late',
              order_id: orderB.razorpayOrderId,
              amount: orderB.amountPaise,
              currency: 'INR',
              status: 'failed',
              error_description: 'Late timeout notification',
            },
          },
        },
      });
      const hookLateFail = await apiJson(srv.baseUrl, '/api/webhooks/razorpay', {
        method: 'POST',
        headers: {
          'x-razorpay-signature': signWebhook(rawFailLate, TEST_ENV.RAZORPAY_WEBHOOK_SECRET),
          'x-razorpay-event-id': 'evt_late_fail_b1',
        },
        body: rawFailLate,
      });
      assert.equal(hookLateFail.status, 200);
      assert.equal(hookLateFail.data.action, 'ignored_already_paid');
      assert.equal(store.data.orders.find((o) => o.id === orderB.id).paymentStatus, 'paid');

      // Scenario 10b: order.paid webhook finalizes Order C even if payment.failed arrived earlier
      const resC = await apiJson(srv.baseUrl, '/api/payments/create-order', {
        method: 'POST',
        headers: { Authorization: `Bearer ${custToken}` },
        body: {
          items: [{ id: 'chilled-sparkling-cola', quantity: 2 }],
          orderType: 'pickup',
          customerName: 'Neha Guest',
        },
      });
      const orderC = resC.data.order;
      const failFirstBody = JSON.stringify({
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: 'pay_c_attempt1',
              order_id: orderC.razorpayOrderId,
              amount: orderC.amountPaise,
              currency: 'INR',
              status: 'failed',
            },
          },
        },
      });
      await apiJson(srv.baseUrl, '/api/webhooks/razorpay', {
        method: 'POST',
        headers: {
          'x-razorpay-signature': signWebhook(failFirstBody, TEST_ENV.RAZORPAY_WEBHOOK_SECRET),
          'x-razorpay-event-id': 'evt_c_fail1',
        },
        body: failFirstBody,
      });
      assert.equal(store.data.orders.find((o) => o.id === orderC.id).paymentStatus, 'failed');

      const orderPaidBody = JSON.stringify({
        event: 'order.paid',
        payload: {
          order: {
            entity: {
              id: orderC.razorpayOrderId,
              amount: orderC.amountPaise,
              amount_paid: orderC.amountPaise,
              currency: 'INR',
              status: 'paid',
              notes: { internalOrderId: orderC.id },
            },
          },
          payment: {
            entity: {
              id: 'pay_c_success2',
              order_id: orderC.razorpayOrderId,
              amount: orderC.amountPaise,
              currency: 'INR',
              status: 'captured',
            },
          },
        },
      });
      const hookOrderPaid = await apiJson(srv.baseUrl, '/api/webhooks/razorpay', {
        method: 'POST',
        headers: {
          'x-razorpay-signature': signWebhook(orderPaidBody, TEST_ENV.RAZORPAY_WEBHOOK_SECRET),
          'x-razorpay-event-id': 'evt_c_paid2',
        },
        body: orderPaidBody,
      });
      assert.equal(hookOrderPaid.status, 200);
      assert.equal(hookOrderPaid.data.action, 'marked_paid');
      assert.equal(store.data.orders.find((o) => o.id === orderC.id).paymentStatus, 'paid');
    } finally {
      await srv.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
