export const ORDER_JOURNEY_STEPS = [
  'awaiting_acceptance',
  'accepted',
  'preparing',
  'ready',
  'completed',
];

const JOURNEY_STEP_LABELS = {
  awaiting_acceptance: 'Awaiting Acceptance',
  accepted: 'Accepted',
  preparing: 'Preparing',
  ready: 'Ready',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

const NEXT_STAGE_BUTTON_META = {
  awaiting_acceptance: {
    nextStatus: 'accepted',
    buttonLabel: 'Accept Order',
    shortLabel: 'Accept',
  },
  accepted: {
    nextStatus: 'preparing',
    buttonLabel: 'Start Preparing',
    shortLabel: 'Prepare',
  },
  preparing: {
    nextStatus: 'ready',
    buttonLabel: 'Mark Ready',
    shortLabel: 'Ready',
  },
  ready: {
    nextStatus: 'completed',
    buttonLabel: 'Complete Order',
    shortLabel: 'Complete',
  },
};

export function normalizeOrderJourneyStatus(status) {
  const s = String(status || 'awaiting_acceptance').trim().toLowerCase();
  if (s === 'confirmed') return 'awaiting_acceptance';
  if (s === 'out_for_delivery') return 'ready';
  if (ORDER_JOURNEY_STEPS.includes(s) || s === 'cancelled') return s;
  return 'awaiting_acceptance';
}

export function getOrderJourneyStepLabel(status) {
  const norm = normalizeOrderJourneyStatus(status);
  return JOURNEY_STEP_LABELS[norm] || norm.replace(/_/g, ' ');
}

export function getNextOrderJourneyAction(order) {
  if (!order) return null;
  const currentStatus = normalizeOrderJourneyStatus(order.kitchenStatus || order.status);
  const meta = NEXT_STAGE_BUTTON_META[currentStatus];
  if (!meta) return null;

  const isRazorpay = order.paymentMethod === 'razorpay';
  const payStatus = String(order.paymentStatus || 'pending').toLowerCase();
  const paymentBlocked = isRazorpay && payStatus !== 'paid';
  const reviewBlocked = Boolean(order.needsStaffReview);

  let disabledReason = '';
  if (paymentBlocked) {
    disabledReason = 'Awaiting captured Razorpay payment before kitchen acceptance.';
  } else if (reviewBlocked) {
    disabledReason = 'Resolve unavailable item staff review before advancing.';
  }

  return {
    currentStatus,
    nextStatus: meta.nextStatus,
    buttonLabel: meta.buttonLabel,
    shortLabel: meta.shortLabel,
    canAdvance: !paymentBlocked && !reviewBlocked,
    disabledReason,
  };
}

export function buildOrderAlertSignature(notif) {
  if (!notif) return '';
  const id = String(notif.id || notif.orderId || '').trim();
  const eventType = String(notif.eventType || 'new_order').trim();
  const payStatus = String(notif.paymentStatus || 'pending').trim().toLowerCase();
  return `${id}::${eventType}::${payStatus}`;
}

export function formatBrowserOrderAlertCopy(notif) {
  const orderId = String(notif?.orderId || notif?.id || 'Order').trim();
  const eventType = String(notif?.eventType || 'new_order').trim();
  const customerName = String(notif?.customerName || 'Guest').trim();
  const payerPhone = String(notif?.payerPhone || notif?.customerPhone || '').trim();
  const instrument = String(notif?.paymentInstrument || '').trim();
  const total = Number(notif?.total || 0);
  const totalLabel = Number.isInteger(total)
    ? `₹${total.toLocaleString('en-IN')}`
    : `₹${total.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const fulfillment = String(notif?.orderType || 'delivery').replace(/_/g, ' ');
  const tableTag = notif?.tableNumber ? ` (${notif.tableNumber})` : '';
  const isPaid = eventType === 'payment_completed' || String(notif?.paymentStatus || '').toLowerCase() === 'paid';

  const title = isPaid
    ? `Payment Completed${instrument ? ` (${instrument})` : ''} · ${orderId}`
    : `New Online Order · ${orderId}`;

  const parts = [
    `${totalLabel} · ${fulfillment}${tableTag}`,
    `Guest: ${customerName}`,
  ];
  if (payerPhone) {
    parts.push(isPaid ? `Paid From: ${payerPhone}` : `Phone: ${payerPhone}`);
  }
  if (notif?.itemsSummary) {
    parts.push(notif.itemsSummary);
  }
  parts.push(isPaid ? 'Customer phone & Owner Studio notified.' : 'Pay at Delivery / Table.');

  return {
    title,
    body: parts.join(' · '),
    tag: `pier25-order-${orderId}-${isPaid ? 'paid' : 'new'}`,
  };
}

export function formatCustomerPaymentAlertCopy(order) {
  const orderId = String(order?.id || 'Order').trim();
  const payerPhone = String(order?.payerPhone || order?.customerPhone || '').trim();
  const instrument = String(order?.paymentInstrument || '').trim();
  const total = Number(order?.total || 0);
  const totalLabel = Number.isInteger(total)
    ? `₹${total.toLocaleString('en-IN')}`
    : `₹${total.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const payRef = String(order?.razorpayPaymentId || order?.paymentReference || '').trim();

  const parts = [
    `${totalLabel} confirmed${instrument ? ` via ${instrument}` : ''}`,
    ...(payerPhone ? [`Paid From: ${payerPhone}`] : []),
    ...(payRef ? [`Ref: ${payRef}`] : []),
    'Owner Studio notified.',
  ];

  return {
    title: `Payment Confirmed · ${orderId}`,
    body: parts.join(' · '),
    tag: `pier25-cust-paid-${orderId}`,
  };
}

export function isBrowserNotificationSupported(win = typeof window !== 'undefined' ? window : null) {
  return Boolean(win && typeof win.Notification === 'function');
}

export function getBrowserNotificationPermission(win = typeof window !== 'undefined' ? window : null) {
  if (!isBrowserNotificationSupported(win)) return 'unsupported';
  return String(win.Notification.permission || 'default');
}

export async function requestBrowserNotificationPermission(win = typeof window !== 'undefined' ? window : null) {
  if (!isBrowserNotificationSupported(win)) return 'unsupported';
  if (win.Notification.permission === 'granted') return 'granted';
  if (win.Notification.permission === 'denied') return 'denied';
  try {
    const result = await win.Notification.requestPermission();
    return String(result || win.Notification.permission || 'default');
  } catch {
    return String(win.Notification.permission || 'default');
  }
}

export function dispatchBrowserNotification({
  dedupeKey = '',
  title,
  body = '',
  tag = '',
  seenKeys = null,
  onClick = null,
  win = typeof window !== 'undefined' ? window : null,
} = {}) {
  const permission = getBrowserNotificationPermission(win);
  if (dedupeKey && seenKeys instanceof Set) {
    if (seenKeys.has(dedupeKey)) {
      return { dispatched: false, reason: 'duplicate', permission };
    }
  }
  if (permission !== 'granted' || !title) {
    return { dispatched: false, reason: permission === 'granted' ? 'missing_title' : `permission_${permission}`, permission };
  }
  if (dedupeKey && seenKeys instanceof Set) {
    seenKeys.add(dedupeKey);
  }
  try {
    const notif = new win.Notification(title, {
      body: String(body || ''),
      tag: String(tag || dedupeKey || `pier25-${Date.now()}`),
      requireInteraction: false,
    });
    if (typeof onClick === 'function') {
      notif.onclick = () => {
        try {
          win.focus?.();
        } catch {
          // Ignore focus failures
        }
        onClick();
        try {
          notif.close?.();
        } catch {
          // Ignore close failures
        }
      };
    }
    return { dispatched: true, notification: notif, permission };
  } catch {
    return { dispatched: false, reason: 'constructor_error', permission };
  }
}
