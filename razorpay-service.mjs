import { randomBytes } from 'node:crypto';
import Razorpay from 'razorpay';
import rzpUtils from 'razorpay/dist/utils/razorpay-utils.js';

const { validatePaymentVerification, validateWebhookSignature } = rzpUtils;

export function generateSecureWebhookSecret(length = 32) {
  const byteCount = Math.max(24, Math.ceil((Number(length) || 32) * 0.75));
  return randomBytes(byteCount).toString('base64url').slice(0, Number(length) || 32);
}

export function detectRazorpayMode(keyId = '') {
  const clean = String(keyId || '').trim();
  if (clean.startsWith('rzp_live_')) return 'live';
  if (clean.startsWith('rzp_test_')) return 'test';
  return 'unconfigured';
}

function isPlaceholderCredential(value = '') {
  const clean = String(value || '').trim().toLowerCase();
  if (!clean) return false;
  if (/^rzp_(test|live)_x+$/.test(clean)) return true;
  return (
    clean.includes('replace_me') ||
    clean.includes('placeholder') ||
    clean.startsWith('your_')
  );
}

export function getRazorpayConfig(env = process.env) {
  const keyId = String(env?.RAZORPAY_KEY_ID ?? '').trim();
  const keySecret = String(env?.RAZORPAY_KEY_SECRET ?? '').trim();
  const rawWebhookSecret = String(env?.RAZORPAY_WEBHOOK_SECRET ?? '').trim();
  const webhookSecret = isPlaceholderCredential(rawWebhookSecret) ? '' : rawWebhookSecret;
  const enableLive = String(env?.RAZORPAY_ENABLE_LIVE ?? '').trim() === 'true';

  if (!keyId || !keySecret) {
    return {
      configured: false,
      webhookConfigured: Boolean(webhookSecret),
      keyId: '',
      keySecret: '',
      webhookSecret,
      mode: 'unconfigured',
      liveBlocked: false,
      currency: 'INR',
      message: 'Payment setup incomplete',
    };
  }

  const detectedMode = detectRazorpayMode(keyId);
  if (detectedMode === 'unconfigured') {
    return {
      configured: false,
      webhookConfigured: Boolean(webhookSecret),
      keyId: '',
      keySecret: '',
      webhookSecret,
      mode: 'unconfigured',
      liveBlocked: false,
      currency: 'INR',
      message:
        'Payment setup incomplete: RAZORPAY_KEY_ID must start with rzp_test_ or rzp_live_.',
    };
  }

  if (isPlaceholderCredential(keyId) || isPlaceholderCredential(keySecret)) {
    return {
      configured: false,
      webhookConfigured: Boolean(webhookSecret),
      keyId: '',
      keySecret: '',
      webhookSecret,
      mode: 'unconfigured',
      liveBlocked: false,
      currency: 'INR',
      message:
        'Payment setup incomplete: replace placeholder Razorpay credentials with Test Mode keys from your Razorpay Dashboard.',
    };
  }

  const liveBlocked = detectedMode === 'live' && !enableLive;
  return {
    configured: !liveBlocked,
    webhookConfigured: Boolean(webhookSecret),
    keyId: liveBlocked ? '' : keyId,
    keySecret: liveBlocked ? '' : keySecret,
    webhookSecret,
    mode: detectedMode,
    liveBlocked,
    currency: 'INR',
    message: liveBlocked
      ? 'Live payments are disabled by default. Use Test Mode (rzp_test_*) keys first or set RAZORPAY_ENABLE_LIVE=true after merchant activation.'
      : '',
  };
}

export function toPublicPaymentConfig(config = getRazorpayConfig()) {
  return {
    configured: Boolean(config.configured),
    webhookConfigured: Boolean(config.webhookConfigured),
    keyId: config.configured ? config.keyId : '',
    mode: config.mode || 'unconfigured',
    liveBlocked: Boolean(config.liveBlocked),
    currency: 'INR',
    merchantName: 'Pier 25',
    message: config.configured ? '' : config.message || 'Payment setup incomplete',
  };
}

export function createRazorpayClient(config = getRazorpayConfig(), sdkOverride = null) {
  if (sdkOverride) return sdkOverride;
  if (!config?.configured || !config?.keyId || !config?.keySecret) {
    const err = new Error(config?.message || 'Payment setup incomplete');
    err.statusCode = config?.liveBlocked ? 403 : 503;
    throw err;
  }
  return new Razorpay({
    key_id: config.keyId,
    key_secret: config.keySecret,
  });
}

export function verifyCheckoutSignature({
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
  keySecret,
}) {
  const orderId = String(razorpayOrderId || '').trim();
  const paymentId = String(razorpayPaymentId || '').trim();
  const signature = String(razorpaySignature || '').trim();
  const secret = String(keySecret || '').trim();

  if (!orderId || !paymentId || !signature || !secret) {
    return false;
  }
  try {
    return Boolean(
      validatePaymentVerification(
        { order_id: orderId, payment_id: paymentId },
        signature,
        secret
      )
    );
  } catch {
    return false;
  }
}

export function verifyWebhookRequestSignature({ rawBody, signature, webhookSecret }) {
  const sig = String(signature || '').trim();
  const secret = String(webhookSecret || '').trim();
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody ?? '');

  if (!sig || !secret || !bodyStr) {
    return false;
  }
  try {
    return Boolean(validateWebhookSignature(bodyStr, sig, secret));
  } catch {
    return false;
  }
}

export async function createGatewayOrder({
  client,
  amountPaise,
  currency = 'INR',
  receipt,
  notes = {},
}) {
  if (!Number.isInteger(amountPaise) || amountPaise < 100) {
    const err = new Error('Order total must be at least ₹1.00 (100 paise) for Razorpay checkout.');
    err.statusCode = 400;
    throw err;
  }
  try {
    return await client.orders.create({
      amount: amountPaise,
      currency,
      receipt: String(receipt || '').slice(0, 40),
      notes,
    });
  } catch (error) {
    const statusCode = Number(error?.statusCode || error?.status || 502);
    const apiDescription = String(error?.error?.description || error?.message || '').trim();
    const err = new Error(
      statusCode === 401
        ? 'Razorpay authentication failed: verify RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Secrets.'
        : apiDescription || 'Unable to create Razorpay payment order.'
    );
    err.statusCode = statusCode >= 400 && statusCode < 600 ? statusCode : 502;
    throw err;
  }
}

export async function verifyCapturedPaymentFromGateway({
  client,
  expectedRazorpayOrderId,
  razorpayPaymentId,
  submittedRazorpayOrderId = '',
  razorpaySignature = '',
  keySecret = '',
  expectedAmountPaise,
  expectedCurrency = 'INR',
  requireSignature = true,
}) {
  const cleanExpectedOrderId = String(expectedRazorpayOrderId || '').trim();
  const cleanSubmittedOrderId = String(submittedRazorpayOrderId || '').trim();
  const cleanPaymentId = String(razorpayPaymentId || '').trim();

  if (!cleanExpectedOrderId || !cleanPaymentId) {
    const err = new Error('Missing Razorpay order or payment reference.');
    err.statusCode = 400;
    throw err;
  }

  if (cleanSubmittedOrderId && cleanSubmittedOrderId !== cleanExpectedOrderId) {
    const err = new Error('Payment order mismatch: payment does not belong to this restaurant order.');
    err.statusCode = 400;
    throw err;
  }

  if (requireSignature) {
    const validSig = verifyCheckoutSignature({
      razorpayOrderId: cleanExpectedOrderId,
      razorpayPaymentId: cleanPaymentId,
      razorpaySignature,
      keySecret,
    });
    if (!validSig) {
      const err = new Error('Invalid payment signature. Order cannot be marked paid.');
      err.statusCode = 400;
      throw err;
    }
  }

  const payment = await client.payments.fetch(cleanPaymentId);
  if (!payment || typeof payment !== 'object') {
    const err = new Error('Unable to retrieve payment status from Razorpay.');
    err.statusCode = 502;
    throw err;
  }

  if (String(payment.order_id || '').trim() !== cleanExpectedOrderId) {
    const err = new Error('Gateway payment belongs to a different order.');
    err.statusCode = 400;
    throw err;
  }

  const actualAmountPaise = Number(payment.amount);
  const actualCurrency = String(payment.currency || '').trim().toUpperCase();
  if (!Number.isInteger(actualAmountPaise) || actualAmountPaise !== Number(expectedAmountPaise)) {
    const err = new Error('Gateway payment amount does not match server-calculated order total.');
    err.statusCode = 400;
    throw err;
  }

  if (actualCurrency !== String(expectedCurrency || 'INR').toUpperCase()) {
    const err = new Error(`Unexpected payment currency "${actualCurrency}".`);
    err.statusCode = 400;
    throw err;
  }

  const gatewayStatus = String(payment.status || '').trim().toLowerCase();
  if (gatewayStatus === 'captured') {
    return {
      state: 'paid',
      gatewayStatus,
      payment,
    };
  }

  if (gatewayStatus === 'authorized' || gatewayStatus === 'created') {
    return {
      state: 'pending',
      gatewayStatus,
      message:
        gatewayStatus === 'authorized'
          ? 'Verifying payment: authorization received and awaiting capture confirmation.'
          : 'Verifying payment: awaiting payment confirmation from Razorpay.',
      payment,
    };
  }

  if (gatewayStatus === 'failed') {
    return {
      state: 'failed',
      gatewayStatus,
      message: payment.error_description || payment.error_reason || 'Payment failed at Razorpay.',
      payment,
    };
  }

  if (gatewayStatus === 'refunded') {
    return {
      state: 'refunded',
      gatewayStatus,
      message: 'This payment has already been refunded.',
      payment,
    };
  }

  return {
    state: 'pending',
    gatewayStatus,
    message: 'Verifying payment status with Razorpay.',
    payment,
  };
}
