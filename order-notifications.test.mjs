import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import { OWNER_EMAIL, RestaurantStore } from './backend-store.mjs';
import { getRazorpayConfig } from './razorpay-service.mjs';
import { createAppServer } from './server.mjs';
import {
  buildCustomerPaymentSmsText,
  dispatchPaymentPhoneNotification,
  extractPaymentDetails,
} from './payment-notifier.mjs';
import {
  ORDER_JOURNEY_STEPS,
  buildOrderAlertSignature,
  dispatchBrowserNotification,
  formatBrowserOrderAlertCopy,
  formatCustomerPaymentAlertCopy,
  getBrowserNotificationPermission,
  getNextOrderJourneyAction,
  normalizeOrderJourneyStatus,
} from './order-notifications.js';

function createFakeNotificationWindow(permission = 'granted') {
  const fired = [];
  function MockNotification(title, options = {}) {
    this.title = title;
    this.options = options;
    this.closed = false;
    this.close = () => {
      this.closed = true;
    };
    fired.push(this);
  }
  MockNotification.permission = permission;
  MockNotification.requestPermission = async () => permission;
  return {
    win: {
      Notification: MockNotification,
      focus: () => {},
    },
    fired,
  };
}

test('Order journey next-stage helper steps from awaiting_acceptance to completed cleanly', () => {
  assert.deepEqual(ORDER_JOURNEY_STEPS, [
    'awaiting_acceptance',
    'accepted',
    'preparing',
    'ready',
    'completed',
  ]);
  assert.equal(normalizeOrderJourneyStatus('confirmed'), 'awaiting_acceptance');
  assert.equal(normalizeOrderJourneyStatus('out_for_delivery'), 'ready');

  const awaiting = getNextOrderJourneyAction({
    id: 'ORD-1',
    kitchenStatus: 'awaiting_acceptance',
    paymentMethod: 'cash_on_delivery',
    paymentStatus: 'pending',
  });
  assert.equal(awaiting.nextStatus, 'accepted');
  assert.equal(awaiting.buttonLabel, 'Accept Order');
  assert.equal(awaiting.canAdvance, true);

  const unpaidRzp = getNextOrderJourneyAction({
    id: 'ORD-2',
    kitchenStatus: 'awaiting_acceptance',
    paymentMethod: 'razorpay',
    paymentStatus: 'pending',
  });
  assert.equal(unpaidRzp.nextStatus, 'accepted');
  assert.equal(unpaidRzp.canAdvance, false);
  assert.match(unpaidRzp.disabledReason, /Razorpay/i);

  const accepted = getNextOrderJourneyAction({ id: 'ORD-1', kitchenStatus: 'accepted', paymentMethod: 'razorpay', paymentStatus: 'paid' });
  assert.equal(accepted.nextStatus, 'preparing');
  assert.equal(accepted.buttonLabel, 'Start Preparing');
  assert.equal(accepted.canAdvance, true);

  const preparing = getNextOrderJourneyAction({ id: 'ORD-1', kitchenStatus: 'preparing', paymentMethod: 'razorpay', paymentStatus: 'paid' });
  assert.equal(preparing.nextStatus, 'ready');
  assert.equal(preparing.buttonLabel, 'Mark Ready');

  const ready = getNextOrderJourneyAction({ id: 'ORD-1', kitchenStatus: 'ready', paymentMethod: 'razorpay', paymentStatus: 'paid' });
  assert.equal(ready.nextStatus, 'completed');
  assert.equal(ready.buttonLabel, 'Complete Order');

  assert.equal(getNextOrderJourneyAction({ id: 'ORD-1', kitchenStatus: 'completed' }), null);
  assert.equal(getNextOrderJourneyAction({ id: 'ORD-1', kitchenStatus: 'cancelled' }), null);
});

test('Browser Notifications API wrapper formats order + phone copy and deduplicates alerts', () => {
  const { win, fired } = createFakeNotificationWindow('granted');
  assert.equal(getBrowserNotificationPermission(win), 'granted');

  const notif = {
    id: 'ord-notif-ORD-999-payment_completed',
    orderId: 'ORD-999',
    eventType: 'payment_completed',
    customerName: 'Aarav Shah',
    customerPhone: '+91 9825011223',
    total: 649,
    orderType: 'delivery',
    paymentStatus: 'paid',
    itemsSummary: '1× Smoky Paneer Sizzler',
  };
  const sig = buildOrderAlertSignature(notif);
  const copy = formatBrowserOrderAlertCopy(notif);
  assert.match(copy.title, /Payment Completed · ORD-999/);
  assert.match(copy.body, /\+91 9825011223/);
  assert.match(copy.body, /₹649/);

  const seen = new Set();
  const first = dispatchBrowserNotification({
    dedupeKey: sig,
    title: copy.title,
    body: copy.body,
    tag: copy.tag,
    seenKeys: seen,
    win,
  });
  const second = dispatchBrowserNotification({
    dedupeKey: sig,
    title: copy.title,
    body: copy.body,
    tag: copy.tag,
    seenKeys: seen,
    win,
  });

  assert.equal(first.dispatched, true);
  assert.equal(second.dispatched, false);
  assert.equal(second.reason, 'duplicate');
  assert.equal(fired.length, 1);

  const deniedEnv = createFakeNotificationWindow('denied');
  const blocked = dispatchBrowserNotification({
    dedupeKey: 'other',
    title: 'Blocked Test',
    body: 'Should not fire',
    win: deniedEnv.win,
  });
  assert.equal(blocked.dispatched, false);
  assert.equal(blocked.reason, 'permission_denied');
  assert.equal(deniedEnv.fired.length, 0);
});

test('RestaurantStore records owner notifications with phone on order placement, payment completion, and clears on status progression', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pier25-order-notif-'));
  try {
    const store = await new RestaurantStore(join(dir, 'store.json')).init();
    const customer = await store.registerUser({
      displayName: 'Kavya Nair',
      email: 'kavya@example.com',
      password: 'Password123',
    });
    const owner = await store.upsertFirebaseUser({
      uid: 'owner-uid-1',
      email: OWNER_EMAIL,
      displayName: 'Pier 25 Owner',
      emailVerified: true,
    });
    assert.equal(owner.role, 'owner');

    // 1. Place COD online order with phone number
    const codRes = await store.createOrder({
      user: customer,
      items: [{ id: 'coffee-cappuccino', quantity: 1 }],
      orderType: 'pickup',
      customerName: 'Kavya Nair',
      customerPhone: '+91 9876543210',
      payment: { method: 'cash_on_delivery' },
    });
    assert.equal(codRes.order.customerPhone, '+91 9876543210');
    assert.equal(codRes.user.phone, '+91 9876543210');

    let summary = store.getOrderNotifications();
    assert.equal(summary.unreadCount, 1);
    assert.equal(summary.unreadNotifications[0].orderId, codRes.order.id);
    assert.equal(summary.unreadNotifications[0].eventType, 'new_order');
    assert.equal(summary.unreadNotifications[0].customerPhone, '+91 9876543210');

    // 2. Owner progresses COD order immediately through full journey
    const accepted = await store.updateOrderStatus(codRes.order.id, 'accepted', owner);
    assert.equal(accepted.kitchenStatus, 'accepted');
    // Unread new_order notification should auto-acknowledge when accepted
    assert.equal(store.getOrderNotifications().unreadCount, 0);

    await store.updateOrderStatus(codRes.order.id, 'preparing', owner);
    await store.updateOrderStatus(codRes.order.id, 'ready', owner);
    const completed = await store.updateOrderStatus(codRes.order.id, 'completed', owner);
    assert.equal(completed.kitchenStatus, 'completed');

    // 3. Razorpay checkout order + payment completion triggers payment_completed notification with phone (including payment.contact fallback)
    let capturedAmount = 0;
    const fakeSdk = {
      orders: {
        create: async ({ amount, currency, receipt }) => {
          capturedAmount = amount;
          return {
            id: 'order_rzp_notif_01',
            amount,
            currency,
            receipt,
            status: 'created',
          };
        },
      },
      payments: {
        fetch: async (paymentId) => ({
          id: paymentId,
          order_id: 'order_rzp_notif_01',
          amount: capturedAmount,
          currency: 'INR',
          status: 'captured',
          captured: true,
          contact: '+91 9988776655',
        }),
      },
    };
    const rzpConfig = {
      configured: true,
      mode: 'test',
      keyId: 'rzp_test_mock_key',
      keySecret: 'rzp_test_mock_secret',
    };

    const guestCustomer = await store.registerUser({
      displayName: 'Rohan Desai',
      email: 'rohan@example.com',
      password: 'Password123',
    });

    const createdRzp = await store.createPendingRazorpayOrder({
      user: guestCustomer,
      items: [{ id: 'smoky-paneer-sizzler', quantity: 1 }],
      orderType: 'delivery',
      deliveryAddress: '14 Gulmohar Park, Ahmedabad',
      customerName: 'Rohan Desai',
      customerPhone: '', // intentionally empty so Razorpay payment.contact fallback is tested too
      config: rzpConfig,
      sdkClient: fakeSdk,
    });

    const signature = createHmac('sha256', rzpConfig.keySecret)
      .update('order_rzp_notif_01|pay_rzp_notif_01')
      .digest('hex');

    const verified = await store.verifyRazorpayPayment({
      orderId: createdRzp.order.id,
      razorpayOrderId: 'order_rzp_notif_01',
      razorpayPaymentId: 'pay_rzp_notif_01',
      razorpaySignature: signature,
      user: guestCustomer,
      config: rzpConfig,
      sdkClient: fakeSdk,
    });

    assert.equal(verified.status, 'paid');
    assert.equal(verified.order.customerPhone, '+91 9988776655');
    assert.equal(verified.user.phone, '+91 9988776655');

    summary = store.getOrderNotifications();
    assert.equal(summary.unreadCount, 1);
    const payNotif = summary.unreadNotifications[0];
    assert.equal(payNotif.eventType, 'payment_completed');
    assert.equal(payNotif.orderId, createdRzp.order.id);
    assert.equal(payNotif.customerPhone, '+91 9988776655');
    assert.equal(payNotif.paymentStatus, 'paid');

    // Explicit acknowledge works
    const ackRes = await store.acknowledgeOrderNotification(payNotif.id);
    assert.equal(ackRes.unreadCount, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Payment notifier extracts Card, Net-Banking, and UPI instruments with payer phone priority', () => {
  const cardDetails = extractPaymentDetails({
    payment: {
      method: 'card',
      contact: '9825011223',
      card: { network: 'Visa', type: 'credit', last4: '4242' },
    },
    order: { customerPhone: '+91 9000000001', paymentChannel: 'card' },
  });
  assert.equal(cardDetails.paymentChannel, 'card');
  assert.equal(cardDetails.paymentInstrument, 'Card (Visa · credit card · •••• 4242)');
  assert.equal(cardDetails.payerPhone, '+919825011223');
  assert.deepEqual(cardDetails.recipients, ['+919825011223', '+919000000001']);

  const netbankDetails = extractPaymentDetails({
    payment: {
      method: 'netbanking',
      bank: 'HDFC',
      contact: '+91 9898112233',
    },
    order: { customerPhone: '+91 9898112233', paymentChannel: 'netbanking' },
  });
  assert.equal(netbankDetails.paymentChannel, 'netbanking');
  assert.equal(netbankDetails.paymentInstrument, 'Net-Banking (HDFC)');
  assert.equal(netbankDetails.payerPhone, '+919898112233');
  assert.deepEqual(netbankDetails.recipients, ['+919898112233']);

  const upiFallback = extractPaymentDetails({
    payment: { method: 'upi', vpa: 'asha@okicici' },
    order: { customerPhone: '9876543210', paymentChannel: 'online' },
  });
  assert.equal(upiFallback.paymentChannel, 'upi');
  assert.equal(upiFallback.paymentInstrument, 'UPI (asha@okicici)');
  assert.equal(upiFallback.payerPhone, '+919876543210');

  const smsBody = buildCustomerPaymentSmsText({
    order: { id: 'ORD-555', total: 489, razorpayPaymentId: 'pay_card_1' },
    paymentInstrument: cardDetails.paymentInstrument,
    payerPhone: cardDetails.payerPhone,
  });
  assert.match(smsBody, /₹489/);
  assert.match(smsBody, /Card \(Visa · credit card · •••• 4242\)/);
  assert.match(smsBody, /\+919825011223/);
  assert.match(smsBody, /ORD-555/);

  const custAlert = formatCustomerPaymentAlertCopy({
    id: 'ORD-555',
    total: 489,
    paymentInstrument: 'Net-Banking (HDFC)',
    payerPhone: '+919898112233',
    razorpayPaymentId: 'pay_nb_1',
  });
  assert.match(custAlert.title, /Payment Confirmed · ORD-555/);
  assert.match(custAlert.body, /Net-Banking \(HDFC\)/);
  assert.match(custAlert.body, /Paid From: \+919898112233/);
  assert.match(custAlert.body, /Owner Studio notified/);

  const ownerAlert = formatBrowserOrderAlertCopy({
    id: 'n1',
    orderId: 'ORD-555',
    eventType: 'payment_completed',
    customerName: 'Neha',
    payerPhone: '+919898112233',
    paymentInstrument: 'Net-Banking (HDFC)',
    total: 489,
    orderType: 'delivery',
    paymentStatus: 'paid',
  });
  assert.match(ownerAlert.title, /Payment Completed \(Net-Banking \(HDFC\)\) · ORD-555/);
  assert.match(ownerAlert.body, /Paid From: \+919898112233/);
});

test('dispatchPaymentPhoneNotification supports Twilio SMS, public SMS webhook, SSRF guard, and browser fallback', async () => {
  const sampleOrder = {
    id: 'ORD-SMS-1',
    total: 750,
    amountPaise: 75000,
    currency: 'INR',
    customerPhone: '9825012345',
    razorpayPaymentId: 'pay_sms_01',
    paymentChannel: 'card',
  };
  const payment = {
    method: 'card',
    contact: '+919825012345',
    card: { network: 'MasterCard', type: 'debit', last4: '8888' },
  };

  // 1. Unconfigured SMS credentials -> honest browser_and_studio_sent status
  const fallbackRes = await dispatchPaymentPhoneNotification({ order: sampleOrder, payment, env: {} });
  assert.equal(fallbackRes.status, 'browser_and_studio_sent');
  assert.equal(fallbackRes.smsProviderConfigured, false);
  assert.equal(fallbackRes.customerSmsSent, false);
  assert.equal(fallbackRes.ownerStudioAlerted, true);
  assert.equal(fallbackRes.customerBrowserAlertEnabled, true);
  assert.equal(fallbackRes.payerPhone, '+919825012345');

  // 2. Twilio configured -> sends SMS to BOTH payer phone and OWNER_PHONE
  const twilioCalls = [];
  const twilioRes = await dispatchPaymentPhoneNotification({
    order: sampleOrder,
    payment,
    env: {
      TWILIO_ACCOUNT_SID: 'AC_test_123',
      TWILIO_AUTH_TOKEN: 'auth_tok_123',
      TWILIO_FROM_NUMBER: '+15005550006',
      OWNER_PHONE: '9900112233',
    },
    sendFetch: async (url, init) => {
      twilioCalls.push({ url, init });
      return new Response(JSON.stringify({ sid: `SM_${twilioCalls.length}` }), { status: 201 });
    },
  });
  assert.equal(twilioRes.status, 'sms_sent');
  assert.equal(twilioRes.smsProvider, 'twilio');
  assert.equal(twilioRes.customerSmsSent, true);
  assert.equal(twilioRes.ownerSmsSent, true);
  assert.equal(twilioCalls.length, 2);
  assert.match(twilioCalls[0].init.body, /To=%2B919825012345/);
  assert.match(twilioCalls[1].init.body, /To=%2B919900112233/);

  // 3. Public SMS webhook configured
  const webhookCalls = [];
  const hookRes = await dispatchPaymentPhoneNotification({
    order: sampleOrder,
    payment: { method: 'netbanking', bank: 'ICICI', contact: '+919811122233' },
    env: {
      PAYMENT_SMS_WEBHOOK_URL: 'https://sms-gateway.example.com/notify',
      PAYMENT_SMS_WEBHOOK_TOKEN: 'tok_secret',
    },
    sendFetch: async (url, init) => {
      webhookCalls.push({ url, body: JSON.parse(init.body), headers: init.headers });
      return new Response(JSON.stringify({ id: 'msg_wh_1' }), { status: 200 });
    },
  });
  assert.equal(hookRes.status, 'sms_sent');
  assert.equal(hookRes.smsProvider, 'sms_webhook');
  assert.equal(webhookCalls.length, 2);
  assert.equal(webhookCalls[0].headers.Authorization, 'Bearer tok_secret');
  assert.equal(webhookCalls[0].body.to, '+919811122233');
  assert.equal(webhookCalls[0].body.paymentChannel, 'netbanking');
  assert.equal(webhookCalls[0].body.paymentInstrument, 'Net-Banking (ICICI)');
  assert.equal(webhookCalls[0].body.payerPhone, '+919811122233');
  assert.equal(webhookCalls[1].body.to, '+919825012345');

  // 4. SSRF guard blocks private/metadata webhook URLs without firing fetch
  let ssrfFetched = false;
  const ssrfRes = await dispatchPaymentPhoneNotification({
    order: sampleOrder,
    payment,
    env: { PAYMENT_SMS_WEBHOOK_URL: 'http://169.254.169.254/latest/meta-data' },
    sendFetch: async () => {
      ssrfFetched = true;
      return new Response('{}', { status: 200 });
    },
  });
  assert.equal(ssrfFetched, false);
  assert.equal(ssrfRes.status, 'sms_failed_browser_fallback');
  assert.match(ssrfRes.error, /public http/i);
});

test('Card & Net-Banking verification/webhook capture payer phone + instrument and enforce notify-phone RBAC', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pier25-pay-phone-e2e-'));
  try {
    const store = await new RestaurantStore(join(dir, 'store.json')).init();
    const env = {
      RAZORPAY_KEY_ID: 'rzp_test_phone01',
      RAZORPAY_KEY_SECRET: 'rzp_test_phone_secret_123',
      RAZORPAY_WEBHOOK_SECRET: 'whsec_test_phone_1234567890123456',
      RAZORPAY_ENABLE_LIVE: 'false',
    };

    const payments = new Map();
    const fakeSdk = {
      orders: {
        create: async ({ amount, currency, receipt }) => ({
          id: `order_${receipt.slice(-8)}`,
          amount,
          currency,
          receipt,
          status: 'created',
        }),
      },
      payments: {
        fetch: async (paymentId) => payments.get(paymentId),
      },
    };

    const server = createAppServer({
      store,
      getConfig: () => getRazorpayConfig(env),
      sdkClient: fakeSdk,
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      const regCust = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Meera Iyer', email: 'meera@example.com', password: 'Password123' }),
      }).then((r) => r.json());

      const regOther = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Other User', email: 'other2@example.com', password: 'Password123' }),
      }).then((r) => r.json());

      // 1. Card payment flow
      const cardOrderRes = await fetch(`${baseUrl}/api/payments/create-order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${regCust.sessionToken}`,
        },
        body: JSON.stringify({
          items: [{ id: 'smoky-paneer-sizzler', quantity: 1 }],
          orderType: 'pickup',
          customerName: 'Meera Iyer',
          customerPhone: '9825011111',
          paymentChannel: 'card',
        }),
      }).then((r) => r.json());

      assert.equal(cardOrderRes.order.paymentChannel, 'card');
      assert.equal(cardOrderRes.checkoutOptions.prefill.method, 'card');

      payments.set('pay_card_verified_1', {
        id: 'pay_card_verified_1',
        order_id: cardOrderRes.razorpayOrder.id,
        amount: cardOrderRes.order.amountPaise,
        currency: 'INR',
        status: 'captured',
        method: 'card',
        contact: '+91 9825099999',
        card: { network: 'Visa', type: 'credit', last4: '4242' },
      });

      const sig = createHmac('sha256', env.RAZORPAY_KEY_SECRET)
        .update(`${cardOrderRes.razorpayOrder.id}|pay_card_verified_1`)
        .digest('hex');

      const verifyRes = await fetch(`${baseUrl}/api/payments/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${regCust.sessionToken}`,
        },
        body: JSON.stringify({
          orderId: cardOrderRes.order.id,
          razorpayOrderId: cardOrderRes.razorpayOrder.id,
          razorpayPaymentId: 'pay_card_verified_1',
          razorpaySignature: sig,
        }),
      }).then((r) => r.json());

      assert.equal(verifyRes.order.paymentChannel, 'card');
      assert.equal(verifyRes.order.paymentInstrument, 'Card (Visa · credit card · •••• 4242)');
      assert.equal(verifyRes.order.payerPhone, '+919825099999');
      assert.equal(verifyRes.order.phoneNotification.ownerStudioAlerted, true);
      assert.equal(verifyRes.order.phoneNotification.customerBrowserAlertEnabled, true);
      assert.deepEqual(verifyRes.order.phoneNotification.recipients, ['+919825099999', '+919825011111']);

      const studioSummary = store.getOrderNotifications();
      assert.equal(studioSummary.unreadCount, 1);
      assert.equal(studioSummary.unreadNotifications[0].paymentInstrument, 'Card (Visa · credit card · •••• 4242)');
      assert.equal(studioSummary.unreadNotifications[0].payerPhone, '+919825099999');

      // RBAC check on /notify-phone: other user denied (403), owner of order allowed (200)
      const forbiddenRes = await fetch(`${baseUrl}/api/payments/orders/${cardOrderRes.order.id}/notify-phone`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${regOther.sessionToken}`,
        },
        body: JSON.stringify({}),
      });
      assert.equal(forbiddenRes.status, 403);

      const resendRes = await fetch(`${baseUrl}/api/payments/orders/${cardOrderRes.order.id}/notify-phone`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${regCust.sessionToken}`,
        },
        body: JSON.stringify({}),
      });
      assert.equal(resendRes.status, 200);
      const resendData = await resendRes.json();
      assert.equal(resendData.phoneNotification.payerPhone, '+919825099999');

      // 2. Net-Banking webhook flow
      const nbOrderRes = await fetch(`${baseUrl}/api/payments/create-order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${regCust.sessionToken}`,
        },
        body: JSON.stringify({
          items: [{ id: 'coffee-cappuccino', quantity: 1 }],
          orderType: 'pickup',
          customerName: 'Meera Iyer',
          customerPhone: '9825011111',
          paymentChannel: 'netbanking',
        }),
      }).then((r) => r.json());
      assert.equal(nbOrderRes.checkoutOptions.prefill.method, 'netbanking');

      const nbHookBody = JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_nb_hook_1',
              order_id: nbOrderRes.razorpayOrder.id,
              amount: nbOrderRes.order.amountPaise,
              currency: 'INR',
              status: 'captured',
              method: 'netbanking',
              bank: 'HDFC',
              contact: '+919898112233',
              notes: { internalOrderId: nbOrderRes.order.id },
            },
          },
        },
      });
      const hookSig = createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(nbHookBody).digest('hex');
      const hookHttp = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': hookSig,
          'x-razorpay-event-id': 'evt_nb_hook_1',
        },
        body: nbHookBody,
      });
      assert.equal(hookHttp.status, 200);

      const updatedNbOrder = store.data.orders.find((o) => o.id === nbOrderRes.order.id);
      assert.equal(updatedNbOrder.paymentStatus, 'paid');
      assert.equal(updatedNbOrder.paymentChannel, 'netbanking');
      assert.equal(updatedNbOrder.paymentInstrument, 'Net-Banking (HDFC)');
      assert.equal(updatedNbOrder.payerPhone, '+919898112233');
      assert.equal(updatedNbOrder.phoneNotification.ownerStudioAlerted, true);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
