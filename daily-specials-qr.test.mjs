import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  computeDailySpecialSavingsPct,
  createDailySpecialWindow,
  formatDailySpecialRemaining,
  isDailySpecialActive,
} from './daily-specials.js';
import {
  DEFAULT_QR_TABLE_MAPPINGS,
  DEFAULT_TABLE_PRESETS,
  FLOOR_PLAN_TABLES,
  PUBLIC_SITE_URL,
  buildTableMenuUrl,
  buildTableQrCodeId,
  normalizeTableLabel,
  parseScannedQrPayload,
  parseTableQueryFromSearch,
  resolveQrCodeToTable,
  sanitizeMenuOrigin,
  tableLabelToId,
} from './qr-tools.js';
import { OWNER_EMAIL, RestaurantStore, calculateCartTotals, signSessionToken } from './backend-store.mjs';
import { createAppServer } from './server.mjs';

test('daily-specials helpers compute 24-hour window, active checks, countdown label, and savings percentage', () => {
  const nowMs = Date.parse('2026-11-18T10:00:00.000Z');
  const win = createDailySpecialWindow({
    enabled: true,
    dailySpecialPrice: 199,
    regularPrice: 250,
    durationHours: 24,
    nowMs,
  });

  assert.equal(win.isDailySpecial, true);
  assert.equal(win.dailySpecialPrice, 199);
  assert.equal(win.dailySpecialExpiresAt, '2026-11-19T10:00:00.000Z');

  const item = { price: 250, ...win };
  assert.equal(isDailySpecialActive(item, nowMs + 60 * 60 * 1000), true);
  assert.equal(isDailySpecialActive(item, nowMs + 25 * 60 * 60 * 1000), false);
  assert.equal(computeDailySpecialSavingsPct(item, nowMs), 20);
  assert.match(formatDailySpecialRemaining(item, nowMs), /24h (0m )?left|23h 59m left/);

  assert.throws(
    () =>
      createDailySpecialWindow({
        enabled: true,
        dailySpecialPrice: 260,
        regularPrice: 250,
        nowMs,
      }),
    /must be lower than the regular price/
  );
});

test('qr-tools builds and parses table menu URLs, qrCodeIds, and scanned QR payloads cleanly', () => {
  assert.ok(DEFAULT_TABLE_PRESETS.includes('Table 05'));
  assert.equal(FLOOR_PLAN_TABLES.length >= 12, true);
  assert.equal(DEFAULT_QR_TABLE_MAPPINGS.length, FLOOR_PLAN_TABLES.length);
  assert.equal(tableLabelToId('Courtyard A1'), 'courtyard-a1');
  assert.equal(buildTableQrCodeId('Table 05'), 'P25-QR-TABLE-05');
  assert.equal(normalizeTableLabel('General Menu'), '');

  const resolvedDirectId = resolveQrCodeToTable('P25-QR-COURTYARD-A1');
  assert.equal(resolvedDirectId?.tableId, 'courtyard-a1');
  assert.equal(resolvedDirectId?.tableLabel, 'Courtyard A1');

  const url = buildTableMenuUrl({
    origin: 'https://pier25.example.com/some/path',
    tableLabel: 'Table 05',
    orderType: 'dine_in',
    sectionHash: '#interactive-menu',
  });
  assert.equal(
    url,
    'https://pier25.example.com/?table=Table+05&qrId=P25-QR-TABLE-05&orderType=dine_in#interactive-menu'
  );

  const queryParsed = parseTableQueryFromSearch(new URL(url).search, new URL(url).hash);
  assert.equal(queryParsed.hasTable, true);
  assert.equal(queryParsed.tableLabel, 'Table 05');
  assert.equal(queryParsed.tableId, 'table-05');
  assert.equal(queryParsed.qrCodeId, 'P25-QR-TABLE-05');
  assert.equal(queryParsed.orderType, 'dine_in');

  // Legacy URL without qrId param still resolves cleanly
  const legacyQuery = parseTableQueryFromSearch('?table=Table+05&orderType=dine_in', '#interactive-menu');
  assert.equal(legacyQuery.hasTable, true);
  assert.equal(legacyQuery.qrCodeId, 'P25-QR-TABLE-05');

  const scannedFromUrl = parseScannedQrPayload(url);
  assert.equal(scannedFromUrl.valid, true);
  assert.equal(scannedFromUrl.tableLabel, 'Table 05');
  assert.equal(scannedFromUrl.tableId, 'table-05');
  assert.equal(scannedFromUrl.qrCodeId, 'P25-QR-TABLE-05');
  assert.equal(scannedFromUrl.zone, 'Main Dining');

  const scannedQrCodeId = parseScannedQrPayload('P25-QR-LOUNGE-L1');
  assert.equal(scannedQrCodeId.valid, true);
  assert.equal(scannedQrCodeId.tableId, 'lounge-l1');
  assert.equal(scannedQrCodeId.tableLabel, 'Lounge L1');
  assert.equal(scannedQrCodeId.zone, 'Lounge');

  const scannedDirect = parseScannedQrPayload('Courtyard A2');
  assert.equal(scannedDirect.valid, true);
  assert.equal(scannedDirect.tableLabel, 'Courtyard A2');
  assert.equal(scannedDirect.zone, 'Open Courtyard');

  const invalid = parseScannedQrPayload('https://evil.example.com/no-table');
  assert.equal(invalid.valid, false);

  assert.equal(sanitizeMenuOrigin('http://localhost:3000'), PUBLIC_SITE_URL);
  assert.equal(sanitizeMenuOrigin('http://127.0.0.1:3000'), PUBLIC_SITE_URL);
  assert.equal(sanitizeMenuOrigin(''), PUBLIC_SITE_URL);

  const localhostFallbackUrl = buildTableMenuUrl({
    origin: 'http://localhost:3000',
    tableLabel: 'Table 05',
    orderType: 'dine_in',
    sectionHash: '#interactive-menu',
  });
  assert.ok(localhostFallbackUrl.startsWith(PUBLIC_SITE_URL));
  assert.equal(
    localhostFallbackUrl,
    `${PUBLIC_SITE_URL}/?table=Table+05&qrId=P25-QR-TABLE-05&orderType=dine_in#interactive-menu`
  );
});

test('RestaurantStore manages Daily Specials, QR scanner table check-ins, dine-in orders, and Floor Plan release', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pier25-specials-qr-'));
  try {
    const store = await new RestaurantStore(join(dir, 'store.json')).init();

    // 1. Seeded Artisan Brioche Burger is active as 24h Daily Special at ₹339 (vs ₹399)
    const totals = calculateCartTotals([{ id: 'artisan-brioche-burger', quantity: 1 }], store.data.menuItems, {
      orderType: 'dine_in',
    });
    assert.equal(totals.subtotal, 339);

    // 2. Owner toggles Crispy Masala Dosa onto 24h Daily Special at ₹229
    const featured = await store.setDailySpecial('crispy-masala-dosa', {
      enabled: true,
      dailySpecialPrice: 229,
      durationHours: 24,
    });
    assert.equal(featured.isDailySpecialActive, true);
    assert.equal(featured.dailySpecialPrice, 229);

    // 3. Turn it off
    const disabled = await store.setDailySpecial('crispy-masala-dosa', { enabled: false });
    assert.equal(disabled.isDailySpecialActive, false);

    // 4. Customer scans Table 05 QR code in AI Concierge Visual Search
    const checkinRes = await store.checkInTable({
      tableLabel: 'Table 05',
      guestName: 'Aarav Mehta',
      source: 'qr_scanner',
    });
    assert.equal(checkinRes.session.id, 'table-05');
    assert.equal(checkinRes.session.source, 'qr_scanner');
    assert.equal(checkinRes.isNewTableCheckIn, true);
    assert.equal(checkinRes.floorPlan.summary.qrCheckedInCount, 1);
    assert.equal(checkinRes.floorPlan.summary.occupiedCount, 1);

    // 5. Place dine-in order for Table 05 and verify linkage on Floor Plan
    const { order } = await store.createOrder({
      user: null,
      items: [{ id: 'artisan-brioche-burger', quantity: 1 }],
      orderType: 'dine_in',
      tableNumber: 'Table 05',
      customerName: 'Aarav Mehta',
      payment: { method: 'cash_on_delivery' },
    });
    assert.equal(order.tableNumber, 'Table 05');

    const fpWithOrder = store.getFloorPlanState();
    const table5 = fpWithOrder.tables.find((t) => t.id === 'table-05');
    assert.equal(table5.status, 'occupied');
    assert.equal(table5.checkedInViaQr, true);
    assert.equal(table5.activeOrders.length, 1);
    assert.equal(table5.activeOrders[0].id, order.id);

    // Complete the order, then release table cleanly
    await store.updateOrderStatus(order.id, 'completed', { role: 'owner' });
    const releaseRes = await store.releaseTable('table-05');
    assert.equal(releaseRes.wasOccupied, true);
    assert.equal(releaseRes.floorPlan.summary.occupiedCount, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('RestaurantStore.mapQrScanToTable maps unique QR scans to Table IDs and manages Owner Studio check-in notifications', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pier25-qr-map-'));
  try {
    const store = await new RestaurantStore(join(dir, 'store.json')).init();

    // Register a custom QR sticker mapped to Courtyard A1
    const customMap = await store.upsertQrTableMapping({
      qrCodeId: 'P25-VIP-COURTYARD-01',
      tableLabel: 'Courtyard A1',
    });
    assert.equal(customMap.qrCodeId, 'P25-VIP-COURTYARD-01');
    assert.equal(customMap.tableId, 'courtyard-a1');

    // 1. Unique scan event for unoccupied Courtyard A1 triggers new table check-in notification
    const firstScan = await store.mapQrScanToTable({
      scanId: 'SCAN-TEST-001',
      qrCodeId: 'P25-VIP-COURTYARD-01',
      guestName: 'Riya Kapoor',
      source: 'qr_scanner',
    });
    assert.equal(firstScan.tableId, 'courtyard-a1');
    assert.equal(firstScan.isNewTableCheckIn, true);
    assert.equal(firstScan.deduplicated, false);
    assert.equal(firstScan.scanEvent.qrCodeId, 'P25-VIP-COURTYARD-01');
    assert.equal(firstScan.notification?.tableId, 'courtyard-a1');
    assert.equal(firstScan.notificationsSummary.unreadCount, 1);

    // 2. Replaying exact same scanId is idempotent and creates no duplicate notification
    const replay = await store.mapQrScanToTable({
      scanId: 'SCAN-TEST-001',
      qrCodeId: 'P25-VIP-COURTYARD-01',
      guestName: 'Riya Kapoor',
      source: 'qr_scanner',
    });
    assert.equal(replay.deduplicated, true);
    assert.equal(replay.isNewTableCheckIn, false);
    assert.equal(replay.notificationsSummary.unreadCount, 1);

    // 3. Another scan while table is already occupied updates session without spamming duplicate alert
    const secondGuestSameTable = await store.mapQrScanToTable({
      scanId: 'SCAN-TEST-002',
      qrCodeId: 'P25-VIP-COURTYARD-01',
      guestName: 'Kabir Shah',
      source: 'qr_link',
    });
    assert.equal(secondGuestSameTable.deduplicated, false);
    assert.equal(secondGuestSameTable.isNewTableCheckIn, false);
    assert.equal(secondGuestSameTable.notificationsSummary.unreadCount, 1);

    // 4. Releasing table allows a fresh QR scan to raise a brand-new table notification
    await store.releaseTable('courtyard-a1');
    const afterRelease = await store.mapQrScanToTable({
      scanId: 'SCAN-TEST-003',
      qrPayload: 'https://pier25.example.com/?table=Courtyard+A1&qrId=P25-VIP-COURTYARD-01',
      guestName: 'Ananya Verma',
      source: 'qr_link',
    });
    assert.equal(afterRelease.isNewTableCheckIn, true);
    assert.equal(afterRelease.notificationsSummary.unreadCount, 2);

    // 5. Owner acknowledges one, then acknowledges all
    const ackOne = await store.acknowledgeTableCheckInNotification(firstScan.notification.id);
    assert.equal(ackOne.unreadCount, 1);

    const ackAll = await store.acknowledgeAllTableCheckInNotifications();
    assert.equal(ackAll.unreadCount, 0);
    assert.equal(ackAll.acknowledgedCount, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('HTTP QR scan endpoint persists mapped check-in notifications and protects owner notification routes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pier25-qr-http-'));
  const store = await new RestaurantStore(join(dir, 'store.json')).init();
  const server = createAppServer({ store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Public QR scan maps to Table 03
    const scanResp = await fetch(`${baseUrl}/api/tables/qr-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scanId: 'SCAN-HTTP-9001',
        qrCodeId: 'P25-QR-TABLE-03',
        guestName: 'Dev Patel',
        source: 'qr_scanner',
      }),
    });
    assert.equal(scanResp.status, 200);
    const scanBody = await scanResp.json();
    assert.equal(scanBody.tableId, 'table-03');
    assert.equal(scanBody.isNewTableCheckIn, true);
    assert.equal(scanBody.mapping.qrCodeId, 'P25-QR-TABLE-03');

    // 2. Unauthenticated access to owner notifications is blocked
    const unauthResp = await fetch(`${baseUrl}/api/owner/table-notifications`);
    assert.equal(unauthResp.status, 401);

    // 3. Owner session fetches unread notifications & overview
    const ownerSession = await store.upsertFirebaseUser({
      uid: 'owner-test-uid',
      email: OWNER_EMAIL,
      displayName: 'Krishna Ladva',
      emailVerified: true,
    });
    const ownerToken = signSessionToken(
      { uid: ownerSession.uid, role: ownerSession.role, exp: Date.now() + 3600_000 },
      store.getSessionSecret()
    );

    const ownerNotifsResp = await fetch(`${baseUrl}/api/owner/table-notifications`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(ownerNotifsResp.status, 200);
    const notifsBody = await ownerNotifsResp.json();
    assert.equal(notifsBody.unreadCount, 1);
    assert.equal(notifsBody.unreadNotifications[0].tableId, 'table-03');

    const overviewResp = await fetch(`${baseUrl}/api/owner/overview`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(overviewResp.status, 200);
    const overviewBody = await overviewResp.json();
    assert.equal(overviewBody.tableNotificationsSummary.unreadCount, 1);

    // 4. Owner acknowledges the notification
    const ackResp = await fetch(
      `${baseUrl}/api/owner/table-notifications/${encodeURIComponent(notifsBody.unreadNotifications[0].id)}/acknowledge`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: '{}',
      }
    );
    assert.equal(ackResp.status, 200);
    const ackBody = await ackResp.json();
    assert.equal(ackBody.unreadCount, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
