# Pier 25 — Restaurant & Café Web Application

Pier 25 is a full-stack restaurant web application with online menu ordering, Razorpay Standard Checkout (Test Mode first), table reservations, floor-plan QR check-in, loyalty analytics, and an owner management studio.

## Quick Start

```bash
npm install
npm run build      # Bundles client modules into app.bundle.js
npm start          # Loads .env (if present) and starts Node server on http://localhost:3000
npm run lint       # Validates Firestore rules and JS/MJS syntax
node --test *.test.mjs
```

## Production Deployment (Render)

The production web service is deployed on Render and was confirmed live on December 4, 2026:

- **Site:** https://pier-25.onrender.com/
- **Source:** `main` branch of this repository
- **Build command:** `bun install --frozen-lockfile && bun run build`
- **Start command:** `bun run start`

The website can load without optional service credentials, but integrations that depend on them will be unavailable or limited until configured. Add production secrets in **Render Dashboard → Pier 25 → Environment**; never commit secret values to GitHub. Configure the keys required for the features you intend to use, such as `GEMINI_API_KEY` for Gemini AI, `AUTH_SECRET` for authentication, the `SQL_*` database settings for SQL-backed storage, and Razorpay credentials for payment checkout. Keep `RAZORPAY_ENABLE_LIVE=false` until the merchant is activated and live payments have been deliberately enabled. After changing environment variables, redeploy the service if Render does not deploy automatically.

---

## Testing Razorpay Integration (Test Mode)

> **Safety Default:** Live payments are disabled (`RAZORPAY_ENABLE_LIVE=false`). `rzp_live_*` keys are blocked unless `RAZORPAY_ENABLE_LIVE=true` is explicitly set. If credentials are missing or invalid, checkout safely shows **`Payment setup incomplete`** and blocks online payment submission.

### 1. Configure Test Mode Environment Variables

Copy `.env.example` to `.env` (or export variables in your runtime environment — never commit real secrets):

```env
RAZORPAY_KEY_ID=rzp_test_xxxxxxxxxxxxxx
RAZORPAY_KEY_SECRET=your_razorpay_test_key_secret
RAZORPAY_WEBHOOK_SECRET=your_razorpay_webhook_secret
RAZORPAY_ENABLE_LIVE=false
```

* **Use real Razorpay Test Mode keys only:** Get `RAZORPAY_KEY_ID` (must start with `rzp_test_`) and `RAZORPAY_KEY_SECRET` from **Razorpay Dashboard → Account & Settings → API Keys** while toggled to **Test Mode**. Custom strings (for example a username, PIN, or restaurant name) are rejected with `Payment setup incomplete: RAZORPAY_KEY_ID must start with rzp_test_ (Test Mode) or rzp_live_ (Live Mode)...` because Razorpay's API authenticates your keys directly.
* **Auto-capture setting:** Verify **Auto-capture payments** is enabled in **Razorpay Dashboard → Account & Settings → Payment Capture**. Pier 25 marks orders `paid` only when a payment reaches `captured`; `authorized` payments stay in **`Verifying payment`** until capture completes.
* **Automatic `.env` loading:** `server.mjs` loads `.env` automatically on startup (`npm start`). Rebuild/restart after editing `.env` (`npm run build && npm start`).

---

### 2. Official Razorpay Test Payment Methods

Use these official Razorpay sandbox credentials when `RAZORPAY_KEY_ID` starts with `rzp_test_`:

#### A. Domestic & International Test Cards

* **Expiry Date:** Any future date (e.g., `12/30`)
* **CVV:** Any 3 digits (e.g., `123`) or 4 digits for Amex (e.g., `1234`)
* **OTP on Mock Bank Screen:**
  * **Success:** Enter **4 to 10 digits** (e.g., `1234`) or click **Success**.
  * **Failure:** Enter **fewer than 4 digits** (e.g., `123`) or click **Failure**.

| Brand / Region | Card Number |
|---|---|
| Visa (Domestic Debit / Consumer) | `4100 2800 0000 1007` |
| Mastercard (Domestic Credit / Business) | `5555 5100 0008 1006` |
| Mastercard (Domestic Prepaid) | `5180 2872 0009 1001` |
| RuPay (Domestic Credit / Consumer) | `6527 6589 0000 1005` |
| Diners Club (Domestic) | `3608 280009 1007` |
| American Express (Domestic) | `3402 560004 01007` |
| Visa (International) | `4012 8888 8888 1881` |
| Mastercard (International) | `5555 5555 5555 4444` |

#### B. Specific Card Error Trigger Cards

To test explicit decline reasons on the Razorpay mock page:

| Simulated Failure Reason | Visa Test Card | Mastercard Test Card |
|---|---|---|
| Insufficient Funds | `4100 2800 0008 0001` | `5305 6200 0005 0001` |
| Card Declined | `4100 2800 0006 0003` | `5305 6200 0003 0003` |
| Payment Timed Out | `4100 2800 0009 0000` | `5305 6200 0006 0000` |
| Payment Cancelled | `4100 2800 0007 0002` | `5305 6200 0004 0002` |
| Disabled for Online Payments | `4100 2800 0003 0006` | `5305 6200 0000 0006` |

#### C. UPI, Netbanking & Wallets (Test Mode)

* **UPI Success VPA:** `success@razorpay`
* **UPI Failure VPA:** `failure@razorpay`
* **Netbanking / Wallets:** Pick any listed bank or wallet in Razorpay Checkout and click **Success** or **Failure** on Razorpay's mock authorization screen.

---

### 3. Verifying Checkout Flows in Test Mode

Open the Pier 25 storefront (`http://localhost:3000`), add any priced dish to your cart, open the Cart Drawer, enter guest details, select **`Pay Online · Razorpay (UPI, Cards, Netbanking, Wallets)`**, and verify:

#### 1) Payment Success Flow
1. Confirm the checkout badge shows **`Razorpay Test Mode`** and click **`Pay in Razorpay Test Mode`** (server creates a pending order + `razorpayOrderId` via `POST /api/payments/create-order`).
2. In the Razorpay Checkout modal, pay with Visa `4100 2800 0000 1007` (expiry `12/30`, CVV `123`, OTP `1234`) or UPI `success@razorpay`.
3. **Expected Result:**
   * Backend verifies the HMAC signature and fetches the payment from Razorpay via `POST /api/payments/verify`.
   * Cart clears and the tracking panel displays **`Payment: Paid`** (`Test Mode`) with the `pay_...` reference and **`Kitchen: Awaiting Acceptance`**.
   * Loyalty points (for signed-in customers) are credited **once**.
   * In **Owner Studio → Orders**, the order shows **`Paid`** (`Razorpay (Test)`), allowing kitchen staff to move it to `Accepted` → `Preparing` → `Ready` → `Completed`.

#### 2) Payment Failure Flow
1. Start a Razorpay checkout attempt with items in the cart.
2. On the mock bank/OTP screen, enter `< 4` OTP digits (e.g., `123`), click **Failure**, use an error-trigger card such as `4100 2800 0006 0003`, or enter UPI `failure@razorpay`.
3. **Expected Result:**
   * `payment.failed` handler calls `POST /api/payments/orders/:id/failure`.
   * Error banner explains the failure reason cleanly.
   * **Your cart stays intact** so you can fix details or retry payment.
   * Order status remains **`Payment: Failed`** and cannot be advanced by the kitchen.

#### 3) Customer Cancellation Flow
1. Click **`Pay in Razorpay Test Mode`** to open Razorpay Checkout, then click the **`×`** close button (`modal.ondismiss`) without completing payment.
2. **Expected Result:**
   * Checkout records dismissal (`gatewayStatus: 'dismissed'`) while keeping payment status as **`Pending`**.
   * **Your cart stays intact** and you can immediately reopen Checkout or switch to **`Pay on Delivery / Table`**.
   * Clicking **`Pay in Razorpay Test Mode`** repeatedly without changing the cart reuses the active pending order (`idempotencyKey`); modifying items, promo code, fulfillment, or points creates a new validated order.

#### 4) Network Drop / Closed Browser Recovery
* If the browser reloads or disconnects after payment capture, reopening the Cart Drawer automatically calls `POST /api/payments/orders/:id/sync` (or you can click **`Check Latest Payment Status`** in the tracking card) to fetch the captured status from Razorpay and finalize the order.

---

### 4. Using the Razorpay Webhook Test Simulator

Razorpay webhooks require a **publicly reachable HTTPS endpoint** and raw-body HMAC verification at:

```text
POST https://<your-public-domain>/api/webhooks/razorpay
```

#### Option A: Razorpay Dashboard Webhook Setup & Event Replay (Live Sandbox Delivery)
1. If testing on `localhost:3000`, start an HTTPS tunnel (e.g., `ngrok http 3000`) to get an `https://...` forwarding URL. (Skip this step if testing against your deployed HTTPS server URL.)
2. In **Razorpay Dashboard (Test Mode)** → **Account & Settings → Webhooks**, click **+ Add New Webhook**.
3. Configure:
   * **Webhook URL:** `https://<your-public-domain-or-ngrok-host>/api/webhooks/razorpay`
   * **Secret:** Same value as `RAZORPAY_WEBHOOK_SECRET` in `.env`
   * **Active Events:** Check `payment.captured`, `order.paid`, and `payment.failed` (optionally also `payment.authorized`, `refund.created`, `refund.processed`).
4. Complete a Test Mode payment or failure in Razorpay Checkout to trigger real webhook deliveries from Razorpay.
5. Inspect delivery status (`200 OK`) and raw payloads under **Razorpay Dashboard → Webhooks → Logs / Delivery Logs**, and use **Resend / Replay** on any logged event to confirm Pier 25 safely deduplicates repeated `x-razorpay-event-id` deliveries.

#### Option B: Local Signed Webhook Simulator (No Tunnel Required)
You can simulate signed Razorpay webhook events directly against `http://localhost:3000/api/webhooks/razorpay` using Node (`--env-file=.env` automatically reads `RAZORPAY_WEBHOOK_SECRET` from `.env`):

1. Create a pending Razorpay order from the Cart Drawer (note its `razorpayOrderId` like `order_...` and `amountPaise` from **Owner Studio → Orders** or `data/store.json`).
2. Run this command (replacing `ORDER_RZP_ID` and `AMOUNT_PAISE`):

```bash
ORDER_RZP_ID="order_test_replace_me" \
AMOUNT_PAISE="51345" \
node --env-file=.env -e '
const crypto = require("node:crypto");
const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
if (!secret) throw new Error("Set RAZORPAY_WEBHOOK_SECRET in .env first");
const body = JSON.stringify({
  event: "payment.captured",
  payload: {
    payment: {
      entity: {
        id: "pay_sim_" + Date.now(),
        order_id: process.env.ORDER_RZP_ID,
        amount: Number(process.env.AMOUNT_PAISE),
        currency: "INR",
        status: "captured"
      }
    }
  }
});
const sig = crypto.createHmac("sha256", secret).update(body).digest("hex");
fetch("http://localhost:3000/api/webhooks/razorpay", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "x-razorpay-signature": sig,
    "x-razorpay-event-id": "evt_sim_" + Date.now()
  },
  body
}).then(r => r.json()).then(console.log);
'
```

* Re-running the same request with the **same `x-razorpay-event-id`** returns `{ "status": "ok", "duplicate": true, "action": "ignored_duplicate" }` without duplicating loyalty points or inventory deductions.
* Sending a `payment.failed` event for an already-paid order returns `{ "status": "ok", "action": "ignored_already_paid" }`.

#### Option C: Automated Full-Suite Verification (13 Scenarios)

Run the built-in Razorpay integration suite (mocked gateway SDK + real HMAC checkout and webhook signature validation):

```bash
node --test razorpay.test.mjs
```

---

### 5. Switching to Live Mode After Merchant Activation

1. Complete KYC & merchant activation in the Razorpay Dashboard.
2. Switch Razorpay Dashboard to **Live Mode**, generate Live API Keys (`rzp_live_...`), and register a separate Live Webhook pointing to `https://<your-production-domain>/api/webhooks/razorpay` with a strong live webhook secret.
3. Update production environment variables:
   * `RAZORPAY_KEY_ID=rzp_live_...`
   * `RAZORPAY_KEY_SECRET=<live_secret>`
   * `RAZORPAY_WEBHOOK_SECRET=<live_webhook_secret>`
   * `RAZORPAY_ENABLE_LIVE=true`
4. Verify a low-value real transaction end-to-end and confirm webhook delivery before announcing live payments.
