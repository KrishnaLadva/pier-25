import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  clampFirestoreUserProfile,
  formatFirebaseAuthError,
  mergeUserProfileFromFirestore,
} from './auth-sync.js';
import { OWNER_EMAIL, RestaurantStore, signSessionToken, verifySessionToken } from './backend-store.mjs';

test('clampFirestoreUserProfile enforces Firestore blueprint and rule length limits', () => {
  const longName = 'A'.repeat(120);
  const longEmail = `${'b'.repeat(170)}@example.com`;
  const longPhone = '9'.repeat(50);
  const longAddress = 'Street '.repeat(60);
  const longDietary = 'Vegan, Nut-free '.repeat(30);

  const clamped = clampFirestoreUserProfile(
    {
      displayName: longName,
      email: longEmail,
      phone: longPhone,
      address: longAddress,
      dietaryPreferences: longDietary,
      leaderboardOptIn: true,
      leaderboardAlias: 'X'.repeat(50),
    },
    'fallback@pier25.in'
  );

  assert.equal(clamped.displayName.length, 80);
  assert.equal(clamped.email.length, 160);
  assert.equal(clamped.phone.length, 30);
  assert.equal(clamped.address.length, 240);
  assert.equal(clamped.dietaryPreferences.length, 200);
  assert.equal(clamped.leaderboardOptIn, true);
  assert.equal(clamped.leaderboardAlias.length, 32);

  const fallback = clampFirestoreUserProfile({}, 'meera.shah@example.com');
  assert.equal(fallback.displayName, 'meera.shah');
  assert.equal(fallback.email, 'meera.shah@example.com');

  const guest = clampFirestoreUserProfile({}, '');
  assert.equal(guest.displayName, 'Pier 25 Guest');
});

test('mergeUserProfileFromFirestore merges public and private Firestore docs without losing server fields', () => {
  const serverUser = {
    uid: 'fb-uid-1',
    email: 'arjun@example.com',
    displayName: 'Arjun',
    role: 'customer',
    phone: '',
    address: '',
    dietaryPreferences: '',
    loyaltyPoints: 50,
    totalOrders: 0,
  };

  const merged = mergeUserProfileFromFirestore(
    serverUser,
    {
      uid: 'fb-uid-1',
      displayName: 'Arjun Mehta',
      loyaltyPoints: 140,
      totalOrders: 3,
      leaderboardOptIn: true,
      leaderboardAlias: 'Espresso Arjun',
    },
    {
      uid: 'fb-uid-1',
      email: 'arjun@example.com',
      phone: '+91 98200 11223',
      address: 'Bandra West, Mumbai',
      dietaryPreferences: 'Vegetarian, Oat milk',
    }
  );

  assert.equal(merged.displayName, 'Arjun Mehta');
  assert.equal(merged.phone, '+91 98200 11223');
  assert.equal(merged.address, 'Bandra West, Mumbai');
  assert.equal(merged.dietaryPreferences, 'Vegetarian, Oat milk');
  assert.equal(merged.leaderboardOptIn, true);
  assert.equal(merged.leaderboardAlias, 'Espresso Arjun');
  assert.equal(merged.loyaltyPoints, 140);
  assert.equal(merged.totalOrders, 3);
  assert.equal(merged.firestoreSynced, true);

  const unlinked = mergeUserProfileFromFirestore(serverUser, null, null);
  assert.equal(unlinked.firestoreSynced, false);
  assert.equal(unlinked.loyaltyPoints, 50);
  assert.equal(mergeUserProfileFromFirestore(null, null, null), null);
});

test('formatFirebaseAuthError maps common Google Sign-In failure codes to clear guidance', () => {
  assert.match(formatFirebaseAuthError({ code: 'auth/popup-closed-by-user' }), /popup was closed/i);
  assert.match(formatFirebaseAuthError({ code: 'auth/popup-blocked' }), /blocked/i);
  assert.match(formatFirebaseAuthError({ code: 'auth/unauthorized-domain' }), /Authorized domains/i);
  assert.match(formatFirebaseAuthError({ code: 'auth/network-request-failed' }), /Network error/i);
  assert.match(formatFirebaseAuthError({ code: 'auth/operation-not-allowed' }), /Google provider/i);
  assert.equal(formatFirebaseAuthError({ message: 'Custom failure' }), 'Custom failure');
});

test('RestaurantStore.upsertFirebaseUser handles verified customer vs owner roles and persists profile updates', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'pier25-auth-test-'));
  const dbPath = join(tempDir, 'db.json');
  try {
    const store = new RestaurantStore(dbPath);
    await store.init();

    const customer = await store.upsertFirebaseUser({
      uid: 'google-cust-1',
      email: 'riya@example.com',
      displayName: 'Riya Patel',
      emailVerified: true,
    });
    assert.equal(customer.role, 'customer');
    assert.equal(customer.loyaltyPoints, 50);

    const unverifiedOwnerAttempt = await store.upsertFirebaseUser({
      uid: 'unverified-owner',
      email: OWNER_EMAIL,
      displayName: 'Unverified',
      emailVerified: false,
    });
    assert.equal(unverifiedOwnerAttempt.role, 'customer');

    const verifiedOwner = await store.upsertFirebaseUser({
      uid: 'verified-owner',
      email: OWNER_EMAIL,
      displayName: 'Krishna Ladva',
      emailVerified: true,
    });
    assert.equal(verifiedOwner.role, 'owner');

    const updated = await store.updateProfile(customer.uid, {
      displayName: 'Riya K. Patel',
      phone: '+91 98111 22334',
      address: 'Colaba Causeway, Mumbai',
      dietaryPreferences: 'Eggless, Mild Spice',
    });
    assert.equal(updated.displayName, 'Riya K. Patel');
    assert.equal(updated.phone, '+91 98111 22334');

    const reloadedStore = new RestaurantStore(dbPath);
    await reloadedStore.init();
    const persisted = reloadedStore.sanitizeUser(reloadedStore.findUserById(customer.uid));
    assert.equal(persisted.displayName, 'Riya K. Patel');
    assert.equal(persisted.address, 'Colaba Causeway, Mumbai');
    assert.equal(persisted.dietaryPreferences, 'Eggless, Mild Spice');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('RestaurantStore.upsertFirebaseUser preserves existing owner uid, stores firebaseUid, and supports session tokens', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'pier25-owner-link-'));
  const dbPath = join(tempDir, 'db.json');
  try {
    const store = new RestaurantStore(dbPath);
    await store.init();

    // Seed an existing email-registered owner account first (like usr-f7db740ede31)
    const registeredOwner = await store.registerUser({
      displayName: 'Krishna Ladva',
      email: OWNER_EMAIL,
      password: 'owner-secret-password',
    });
    assert.equal(registeredOwner.role, 'owner');
    const originalUid = registeredOwner.uid;

    // Now sign in with Google/Firebase having a different Firebase UID
    const linked = await store.upsertFirebaseUser({
      uid: 'firebase-google-uid-999',
      email: OWNER_EMAIL.toUpperCase(),
      displayName: 'Krishna Owner',
      emailVerified: true,
    });
    assert.equal(linked.uid, originalUid);
    assert.equal(linked.role, 'owner');
    assert.equal(store.findUserById(originalUid).firebaseUid, 'firebase-google-uid-999');

    // Reload and confirm link + role persist
    const reloaded = new RestaurantStore(dbPath);
    await reloaded.init();
    const rawOwner = reloaded.findUserById(originalUid);
    assert.equal(rawOwner.firebaseUid, 'firebase-google-uid-999');
    assert.equal(rawOwner.role, 'owner');

    // Sign & verify bearer/cookie session token
    const secret = reloaded.getSessionSecret();
    const token = signSessionToken(
      { uid: rawOwner.uid, role: rawOwner.role, exp: Date.now() + 60_000 },
      secret
    );
    const verifiedPayload = verifySessionToken(token, secret);
    assert.equal(verifiedPayload.uid, originalUid);
    assert.equal(verifiedPayload.role, 'owner');

    assert.equal(verifySessionToken(`${token}tampered`, secret), null);
    const expired = signSessionToken(
      { uid: rawOwner.uid, role: rawOwner.role, exp: Date.now() - 1000 },
      secret
    );
    assert.equal(verifySessionToken(expired, secret), null);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
