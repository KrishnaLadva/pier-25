const CHANNEL_LABELS = {
  card: 'Card',
  netbanking: 'Net-Banking',
  upi: 'UPI',
  wallet: 'Wallet',
  emi: 'EMI',
  paylater: 'Pay Later',
  online: 'Online (Razorpay)',
  cash_on_delivery: 'Pay on Delivery / Table',
};

export function normalizePhoneNumber(rawPhone = '') {
  const cleaned = String(rawPhone || '').trim();
  if (!cleaned) return '';
  const digits = cleaned.replace(/\D+/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  if (digits.length >= 7 && digits.length <= 15) return `+${digits}`;
  return '';
}

export function sanitizePhoneForHref(rawPhone = '') {
  const cleaned = String(rawPhone || '').trim();
  if (!cleaned) return '';
  const hasPlus = cleaned.startsWith('+');
  const digits = cleaned.replace(/\D+/g, '');
  if (!digits) return '';
  return `${hasPlus ? '+' : ''}${digits}`;
}

export function formatRupeesCompact(amount = 0) {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return '₹0';
  return Number.isInteger(num)
    ? `₹${num.toLocaleString('en-IN')}`
    : `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function extractPaymentDetails({ payment = null, order = {} } = {}) {
  const isCod = order?.paymentMethod === 'cash_on_delivery';
  const rawMethod = String(payment?.method || '').trim().toLowerCase();
  const fallbackChannel = isCod
    ? 'cash_on_delivery'
    : ['card', 'netbanking', 'upi', 'wallet', 'emi', 'paylater', 'online'].includes(
          String(order?.paymentChannel || '').trim().toLowerCase()
        )
      ? String(order.paymentChannel).trim().toLowerCase()
      : 'online';

  const paymentChannel = ['card', 'netbanking', 'upi', 'wallet', 'emi', 'paylater'].includes(rawMethod)
    ? rawMethod
    : fallbackChannel;

  let paymentInstrument = CHANNEL_LABELS[paymentChannel] || 'Online (Razorpay)';
  if (paymentChannel === 'card') {
    const network = String(payment?.card?.network || '').trim();
    const last4 = String(payment?.card?.last4 || payment?.card?.last_4 || '').trim();
    const cardType = String(payment?.card?.type || '').trim();
    const parts = [network, cardType ? `${cardType} card` : '', last4 ? `•••• ${last4}` : ''].filter(Boolean);
    paymentInstrument = parts.length > 0 ? `Card (${parts.join(' · ')})` : 'Credit / Debit Card';
  } else if (paymentChannel === 'netbanking') {
    const bank = String(payment?.bank || '').trim();
    paymentInstrument = bank ? `Net-Banking (${bank})` : 'Net-Banking';
  } else if (paymentChannel === 'upi') {
    const vpa = String(payment?.vpa || payment?.upi?.vpa || '').trim().slice(0, 60);
    paymentInstrument = vpa ? `UPI (${vpa})` : 'UPI';
  } else if (paymentChannel === 'wallet') {
    const wallet = String(payment?.wallet || '').trim();
    paymentInstrument = wallet ? `Wallet (${wallet})` : 'Online Wallet';
  }

  const gatewayContactRaw = String(payment?.contact || '').trim().slice(0, 30);
  const orderPhoneRaw = String(order?.customerPhone || '').trim().slice(0, 30);
  const payerPhoneRaw = gatewayContactRaw || String(order?.payerPhone || '').trim().slice(0, 30) || orderPhoneRaw;

  const payerPhoneNormalized = normalizePhoneNumber(payerPhoneRaw);
  const customerPhoneNormalized = normalizePhoneNumber(orderPhoneRaw);
  const payerPhone = payerPhoneNormalized || payerPhoneRaw;

  const recipients = [];
  for (const candidate of [payerPhoneNormalized, customerPhoneNormalized]) {
    if (candidate && !recipients.includes(candidate)) {
      recipients.push(candidate);
    }
  }

  return {
    paymentChannel,
    paymentInstrument: paymentInstrument.slice(0, 80),
    payerPhone: String(payerPhone || '').slice(0, 30),
    payerPhoneDisplay: String(payerPhoneRaw || payerPhoneNormalized || '').slice(0, 30),
    recipients,
  };
}

export function buildCustomerPaymentSmsText({ order, paymentInstrument = '', payerPhone = '' } = {}) {
  const orderId = String(order?.id || 'Order').trim();
  const total = formatRupeesCompact(order?.total || 0);
  const payRef = String(order?.razorpayPaymentId || order?.paymentReference || '').trim();
  const via = paymentInstrument ? ` via ${paymentInstrument}` : '';
  const refPart = payRef ? ` Ref: ${payRef}.` : '';
  const phonePart = payerPhone ? ` Linked No: ${payerPhone}.` : '';
  return `Pier 25: Payment of ${total} received${via} for Order ${orderId}.${refPart}${phonePart} Kitchen is awaiting acceptance.`;
}

function isAllowedExternalWebhookUrl(rawUrl = '') {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (!['https:', 'http:'].includes(parsed.protocol)) return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function sendViaTwilio({ to, body, env, sendFetch }) {
  const sid = String(env.TWILIO_ACCOUNT_SID || '').trim();
  const token = String(env.TWILIO_AUTH_TOKEN || '').trim();
  const from = String(env.TWILIO_FROM_NUMBER || '').trim();
  const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`;
  const params = new URLSearchParams({ To: to, From: from, Body: body });
  const authHeader = `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`;

  const res = await sendFetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || `Twilio SMS request failed (${res.status}).`);
  }
  return {
    provider: 'twilio',
    providerMessageId: String(data?.sid || '').slice(0, 80),
  };
}

async function sendViaWebhook({ to, body, order, paymentDetails, env, sendFetch }) {
  const webhookUrl = String(env.PAYMENT_SMS_WEBHOOK_URL || '').trim();
  if (!isAllowedExternalWebhookUrl(webhookUrl)) {
    throw new Error('PAYMENT_SMS_WEBHOOK_URL must be a public http(s) endpoint.');
  }
  const token = String(env.PAYMENT_SMS_WEBHOOK_TOKEN || '').trim();
  const res = await sendFetch(webhookUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      event: 'payment.completed',
      to,
      message: body,
      orderId: order?.id || '',
      total: Number(order?.total || 0),
      amountPaise: Number(order?.amountPaise || 0),
      currency: order?.currency || 'INR',
      paymentId: order?.razorpayPaymentId || order?.paymentReference || '',
      paymentChannel: paymentDetails?.paymentChannel || 'online',
      paymentInstrument: paymentDetails?.paymentInstrument || 'Online (Razorpay)',
      payerPhone: paymentDetails?.payerPhone || to,
      merchant: 'Pier 25',
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || data?.message || `SMS webhook request failed (${res.status}).`);
  }
  return {
    provider: 'sms_webhook',
    providerMessageId: String(data?.id || data?.messageId || '').slice(0, 80),
  };
}

export async function dispatchPaymentPhoneNotification({
  order,
  payment = null,
  paymentDetails = null,
  env = process.env,
  sendFetch = globalThis.fetch,
} = {}) {
  const details = paymentDetails || extractPaymentDetails({ payment, order });
  const now = new Date().toISOString();
  const message = buildCustomerPaymentSmsText({
    order,
    paymentInstrument: details.paymentInstrument,
    payerPhone: details.payerPhone,
  });

  const ownerPhone = normalizePhoneNumber(env?.OWNER_PHONE || '');
  const customerRecipients = [...details.recipients];
  const allTargets = [...customerRecipients];
  if (ownerPhone && !allTargets.includes(ownerPhone)) {
    allTargets.push(ownerPhone);
  }

  const twilioConfigured = Boolean(
    String(env?.TWILIO_ACCOUNT_SID || '').trim() &&
      String(env?.TWILIO_AUTH_TOKEN || '').trim() &&
      String(env?.TWILIO_FROM_NUMBER || '').trim()
  );
  const webhookConfigured = Boolean(String(env?.PAYMENT_SMS_WEBHOOK_URL || '').trim());
  const smsProviderConfigured = twilioConfigured || webhookConfigured;

  if (customerRecipients.length === 0 && !ownerPhone) {
    return {
      status: 'no_phone_number',
      smsProviderConfigured,
      smsProvider: twilioConfigured ? 'twilio' : webhookConfigured ? 'sms_webhook' : 'none',
      payerPhone: details.payerPhone,
      recipients: [],
      ownerSmsSent: false,
      customerSmsSent: false,
      ownerStudioAlerted: true,
      customerBrowserAlertEnabled: true,
      message,
      dispatchedAt: now,
      deliveries: [],
      error: 'No valid payer phone number attached to payment or order.',
    };
  }

  if (!smsProviderConfigured || typeof sendFetch !== 'function') {
    return {
      status: 'browser_and_studio_sent',
      smsProviderConfigured: false,
      smsProvider: 'none',
      payerPhone: details.payerPhone,
      recipients: customerRecipients,
      ownerSmsSent: false,
      customerSmsSent: false,
      ownerStudioAlerted: true,
      customerBrowserAlertEnabled: true,
      message,
      dispatchedAt: now,
      deliveries: [],
      note: 'Owner Studio & customer phone browser alert active. Add Twilio or PAYMENT_SMS_WEBHOOK_URL secrets for carrier SMS.',
    };
  }

  const deliveries = [];
  let customerSmsSent = false;
  let ownerSmsSent = false;
  let firstError = '';

  for (const target of allTargets) {
    const isOwnerTarget = Boolean(ownerPhone && target === ownerPhone);
    const smsText = isOwnerTarget
      ? `Pier 25 Studio: Paid ${formatRupeesCompact(order?.total || 0)} via ${details.paymentInstrument} for ${order?.id} from ${details.payerPhone || 'Guest'}.`
      : message;
    try {
      const receipt = twilioConfigured
        ? await sendViaTwilio({ to: target, body: smsText, env, sendFetch })
        : await sendViaWebhook({ to: target, body: smsText, order, paymentDetails: details, env, sendFetch });
      deliveries.push({
        to: target,
        role: isOwnerTarget ? 'owner' : 'customer',
        status: 'sent',
        ...receipt,
        sentAt: now,
      });
      if (isOwnerTarget) ownerSmsSent = true;
      else customerSmsSent = true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!firstError) firstError = msg;
      deliveries.push({
        to: target,
        role: isOwnerTarget ? 'owner' : 'customer',
        status: 'failed',
        error: msg.slice(0, 180),
        sentAt: now,
      });
    }
  }

  return {
    status: customerSmsSent ? 'sms_sent' : 'sms_failed_browser_fallback',
    smsProviderConfigured: true,
    smsProvider: twilioConfigured ? 'twilio' : 'sms_webhook',
    payerPhone: details.payerPhone,
    recipients: customerRecipients,
    ownerSmsSent,
    customerSmsSent,
    ownerStudioAlerted: true,
    customerBrowserAlertEnabled: true,
    message,
    dispatchedAt: now,
    deliveries,
    ...(firstError ? { error: firstError } : {}),
  };
}
