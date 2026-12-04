import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FOOD_TAXONOMY,
  OWNER_EMAIL,
  RestaurantStore,
  calculateCartTotals,
  computeAnalyticsSnapshot,
  createSeedMenu,
  hashPassword,
  signSessionToken,
  verifyPassword,
  verifyPaymentSubmission,
  verifySessionToken,
} from './backend-store.mjs';

test('seed menu contains unified Coffee, Croissants, and Bakery & Desserts with realistic ₹ prices and availability', () => {
  const menu = createSeedMenu();
  const coffees = menu.filter((m) => m.category === 'Coffee');
  const croissants = menu.filter((m) => m.category === 'Croissants');
  const bakery = menu.filter((m) => m.category === 'Bakery & Desserts');

  assert.equal(coffees.length, FOOD_TAXONOMY.Coffee.length);
  assert.equal(croissants.length, FOOD_TAXONOMY.Croissants.length);
  assert.equal(bakery.length, FOOD_TAXONOMY['Bakery & Desserts'].length);

  for (const item of [...coffees, ...croissants, ...bakery]) {
    assert.equal(typeof item.price, 'number');
    assert.ok(item.price > 0, `${item.name} should have a positive INR price`);
    assert.equal(item.available, true);
  }
  assert.equal(menu.find((m) => m.id === 'croissant-chicken')?.dietaryType, 'non-veg');
});

test('calculateCartTotals computes authoritative INR subtotal, promo, loyalty, GST, and free delivery', () => {
  const menu = createSeedMenu();
  const totals = calculateCartTotals(
    [
      { id: 'smoky-paneer-sizzler', quantity: 2 }, // ₹978
      { id: 'crispy-masala-dosa', quantity: 1 }, // ₹279 -> subtotal ₹1257
    ],
    menu,
    {
      orderType: 'delivery',
      promoCode: 'PIER10', // 10% = 125.70
      redeemPoints: 200, // ₹20.00
      availablePoints: 300,
    }
  );
  assert.equal(totals.subtotal, 1257);
  assert.equal(totals.promoDiscount, 125.7);
  assert.equal(totals.loyaltyDiscount, 20);
  assert.equal(totals.pointsRedeemed, 200);
  assert.equal(totals.deliveryFee, 0);
  assert.equal(totals.itemCount, 3);
  // discounted = 1257 - 125.7 - 20 = 1111.30; tax 5% = 55.57; total = 1166.87
  assert.equal(totals.tax, 55.57);
  assert.equal(totals.total, 1166.87);
});

test('calculateCartTotals rejects unpriced draft items, unknown dishes, and invalid quantities', () => {
  const menu = createSeedMenu();
  const draftItem = {
    id: 'draft-seasonal-tart',
    name: 'Draft Seasonal Tart',
    category: 'Bakery & Desserts',
    price: null,
    available: false,
    stockStatus: 'in_stock',
  };
  assert.throws(
    () => calculateCartTotals([{ id: 'draft-seasonal-tart', quantity: 1 }], [...menu, draftItem]),
    /not been set by the restaurant owner/
  );
  assert.throws(() => calculateCartTotals([{ id: 'unknown-dish', quantity: 1 }], menu), /not found/);
  assert.throws(() => calculateCartTotals([{ id: 'crispy-masala-dosa', quantity: 0 }], menu), /Invalid item quantity/);
});

test('verifyPaymentSubmission allows cash_on_delivery and rejects unverified browser card/UPI payloads', () => {
  assert.throws(
    () => verifyPaymentSubmission({ method: 'card', cardNumber: '4242 4242 4242 4242', expiry: '12/28', cvv: '123' }),
    /verified through Razorpay Checkout/i
  );
  assert.throws(
    () => verifyPaymentSubmission({ method: 'upi', upiId: 'krishna@okbank' }),
    /verified through Razorpay Checkout/i
  );

  const cod = verifyPaymentSubmission({ method: 'cash_on_delivery' });
  assert.equal(cod.verified, true);
  assert.equal(cod.method, 'cash_on_delivery');
  assert.equal(cod.paymentStatus, 'pending');
  assert.match(cod.paymentReference, /^COD-/);
});

test('password hashing and HMAC session tokens verify securely', () => {
  const hash = hashPassword('MySecret123');
  assert.equal(verifyPassword('MySecret123', hash), true);
  assert.equal(verifyPassword('WrongPass', hash), false);

  const token = signSessionToken({ uid: 'u1', role: 'owner', exp: Date.now() + 60000 }, 'test-secret');
  const parsed = verifySessionToken(token, 'test-secret');
  assert.equal(parsed.uid, 'u1');
  assert.equal(verifySessionToken(token, 'wrong-secret'), null);
});

test('RestaurantStore persists owner ₹ price updates, customisation orders, inventory deduction, and analytics', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pier25-store-'));
  try {
    const store = await new RestaurantStore(join(dir, 'store.json')).init();
    assert.equal(store.data.settings.restaurantName, 'Pier 25');

    const customer = await store.registerUser({
      displayName: 'Maya Guest',
      email: 'maya@example.com',
      password: 'password123',
    });
    assert.equal(customer.role, 'customer');
    assert.equal(customer.loyaltyPoints, 50);

    const owner = await store.registerUser({
      displayName: 'Krishna Owner',
      email: OWNER_EMAIL,
      password: 'ownerpassword',
    });
    assert.equal(owner.role, 'owner');

    // Owner enters ₹180 regular, ₹150 discount, and ₹290 combo price for Espresso inside unified Food Items
    const updatedEspresso = await store.upsertMenuItem(
      { price: 180, discountPrice: 150, comboPrice: 290, comboLabel: 'Espresso + Butter Croissant' },
      'coffee-espresso'
    );
    assert.equal(updatedEspresso.price, 180);
    assert.equal(updatedEspresso.discountPrice, 150);
    assert.equal(updatedEspresso.comboPrice, 290);
    assert.equal(updatedEspresso.comboLabel, 'Espresso + Butter Croissant');

    const { order, user: updatedCustomer } = await store.createOrder({
      user: customer,
      items: [
        { id: 'smoky-paneer-sizzler', quantity: 2, pricingMode: 'combo' }, // ₹549 * 2 = ₹1098
        { id: 'coffee-espresso', quantity: 1, pricingMode: 'individual', customisations: { 'Roast Profile': 'Single-Origin Fruity' } },
      ],
      orderType: 'pickup',
      customerName: 'Maya Guest',
      payment: { method: 'cash_on_delivery' },
    });

    assert.equal(order.status, 'awaiting_acceptance');
    assert.equal(order.kitchenStatus, 'awaiting_acceptance');
    assert.equal(order.paymentStatus, 'pending');
    assert.equal(order.subtotal, 1098 + 150);
    assert.equal(order.items[1].customisationSummary, 'Roast Profile: Single-Origin Fruity');
    assert.ok(updatedCustomer.loyaltyPoints > 50);

    // Reject combo mode when item has no comboPrice
    const baseDosa = store.data.menuItems.find((m) => m.id === 'crispy-masala-dosa');
    assert.ok(baseDosa.comboPrice > 0);
    assert.throws(
      () => calculateCartTotals([{ id: 'masala-puff-chai', quantity: 1, pricingMode: 'combo' }], store.data.menuItems),
      /Combo pricing is not available/
    );

    // Creating a draft item without a price automatically keeps it unavailable until priced
    const draftTart = await store.upsertMenuItem({
      name: 'Draft Caramel Tart',
      category: 'Bakery & Desserts',
      description: 'Seasonal caramel tart awaiting final kitchen costing.',
      price: null,
    });
    assert.equal(draftTart.price, null);
    assert.equal(draftTart.available, false);
    assert.throws(
      () => calculateCartTotals([{ id: draftTart.id, quantity: 1 }], store.data.menuItems),
      /not been set by the restaurant owner/
    );

    // Stock deducted for linked Paneer Blocks (initial 18 - 2 = 16)
    const paneer = store.data.inventory.find((i) => i.id === 'inv-paneer');
    assert.equal(paneer.stockQty, 16);

    const analytics = computeAnalyticsSnapshot(store.data);
    assert.equal(analytics.totalOrders, 1);
    assert.equal(analytics.totalRevenue, order.total);

    // Reload from disk to verify persistence
    const reloaded = await new RestaurantStore(join(dir, 'store.json')).init();
    assert.equal(reloaded.data.orders.length, 1);
    assert.equal(reloaded.data.menuItems.find((m) => m.id === 'coffee-espresso')?.discountPrice, 150);
    assert.equal(reloaded.data.menuItems.find((m) => m.id === 'coffee-espresso')?.comboPrice, 290);
    assert.equal(reloaded.findUserByEmail(OWNER_EMAIL).role, 'owner');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('RestaurantStore Elite Guests leaderboard is strictly opt-in, shows aliases/initials, and hides PII & order counts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pier25-elite-'));
  try {
    const store = await new RestaurantStore(join(dir, 'store.json')).init();
    const initialBoard = store.getEliteGuestsLeaderboard({ limit: 6 });
    assert.equal(initialBoard.guests.length, 6);
    assert.equal(initialBoard.guests[0].displayName, 'Ananya V.');
    assert.equal(initialBoard.guests[0].totalLoyaltyEarned, 1680);

    // Ensure PII and private activity fields are completely absent from public leaderboard response
    for (const g of initialBoard.guests) {
      assert.equal(g.email, undefined);
      assert.equal(g.phone, undefined);
      assert.equal(g.address, undefined);
      assert.equal(g.totalOrders, undefined);
      assert.equal(g.favoriteHighlight, undefined);
    }

    // Register a new high-volume customer (opt-in defaults to false)
    const vip = await store.registerUser({
      displayName: 'Zara Kapoor',
      email: 'zara.vip@example.com',
      password: 'password123',
    });
    assert.equal(vip.totalLoyaltyEarned, 50);
    assert.equal(vip.leaderboardOptIn, false);

    // High-value order earns > 1800 points (₹19,560 subtotal -> ~1956 points)
    await store.createOrder({
      user: vip,
      items: [{ id: 'smoky-paneer-sizzler', quantity: 40 }],
      orderType: 'pickup',
      customerName: 'Zara Kapoor',
      redeemPoints: 50,
      payment: { method: 'cash_on_delivery' },
    });

    const reviewGuest = await store.findUserById(vip.uid);
    await store.addReview({
      user: store.sanitizeUser(reviewGuest),
      rating: 5,
      comment: 'Incredible sizzler catering!',
      dishId: 'smoky-paneer-sizzler',
    });

    // Still hidden from public leaderboard while leaderboardOptIn === false
    const privateBoard = store.getEliteGuestsLeaderboard({ limit: 6 });
    assert.equal(privateBoard.guests.some((g) => g.uid === vip.uid), false);
    assert.equal(privateBoard.guests[0].displayName, 'Ananya V.');

    // Opt in with blank alias -> masked initials "Z. K."
    await store.updateProfile(vip.uid, { leaderboardOptIn: true, leaderboardAlias: '' });
    const maskedBoard = store.getEliteGuestsLeaderboard({ limit: 6 });
    assert.equal(maskedBoard.guests[0].uid, vip.uid);
    assert.equal(maskedBoard.guests[0].displayName, 'Z. K.');
    assert.equal(maskedBoard.guests[0].totalOrders, undefined);

    // Opt in with custom public alias -> "Chef Zara"
    await store.updateProfile(vip.uid, { leaderboardOptIn: true, leaderboardAlias: 'Chef Zara' });
    const updatedBoard = store.getEliteGuestsLeaderboard({ limit: 6 });
    assert.equal(updatedBoard.guests[0].displayName, 'Chef Zara');
    assert.ok(updatedBoard.guests[0].totalLoyaltyEarned > 1900);
    assert.equal(updatedBoard.guests[0].tier, 'Grand Reserve');
    assert.equal(updatedBoard.guests[0].email, undefined);
    assert.equal(updatedBoard.guests[0].totalOrders, undefined);

    // Verify automated inventory threshold, acknowledgment, and restock workflows
    const chai = store.data.inventory.find((i) => i.id === 'inv-chai-pastry');
    assert.ok(chai.stockQty <= chai.reorderLevel);

    const ackRes = await store.acknowledgeInventoryAlert('inv-chai-pastry');
    assert.equal(ackRes.alertSummary.activeAlerts.some((a) => a.id === 'inv-chai-pastry'), false);

    // Raising threshold on a healthy SKU triggers a fresh alert automatically and preserves SKU/unit
    const paneerUpdate = await store.upsertInventoryItem({ reorderLevel: 25 }, 'inv-paneer');
    assert.ok(paneerUpdate.lowStockAlertAt);
    assert.equal(paneerUpdate.sku, 'KRD-102');
    assert.equal(paneerUpdate.unit, 'kg');

    // One-click restock replenishes above threshold and clears alert
    const restockRes = await store.restockInventoryItem('inv-paneer');
    assert.ok(restockRes.item.stockQty > restockRes.item.reorderLevel);
    assert.equal(restockRes.alertSummary.allAlerts.some((a) => a.id === 'inv-paneer'), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


