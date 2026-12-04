import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getFirestore,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from './firebase-applet-config.json';
import { clampFirestoreUserProfile } from './auth-sync.js';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

export function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid || null,
      email: auth.currentUser?.email || null,
      emailVerified: auth.currentUser?.emailVerified || false,
      isAnonymous: auth.currentUser?.isAnonymous || false,
      tenantId: auth.currentUser?.tenantId || null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId || null,
          email: provider.email || null,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

testConnection();

function isOwnerEmail(user) {
  return String(user?.email || '').trim().toLowerCase() === 'krishnaladva25@gmail.com';
}

function isVerifiedFirebaseUser(user) {
  if (!user?.uid) return false;
  if (user.emailVerified) return true;
  return Array.isArray(user.providerData) && user.providerData.some((p) => p.providerId === 'google.com');
}

export function getFirebaseAuthUser() {
  return auth.currentUser || null;
}

export async function signInWithGooglePopup() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  const idToken = await cred.user.getIdToken();
  let profileData = { publicData: null, privateData: null };
  try {
    profileData = await ensureUserDocumentsInFirestore(cred.user);
  } catch {
    // Non-blocking: backend /api/auth/firebase establishes session immediately
  }
  return { firebaseUser: cred.user, idToken, ...profileData };
}

export async function signOutFirebase() {
  try {
    await signOut(auth);
  } catch {
    // Ignore if not signed into Firebase
  }
}

export function subscribeFirebaseAuth(callback) {
  return onAuthStateChanged(auth, callback);
}

export async function ensureUserDocumentsInFirestore(firebaseUser) {
  if (!isVerifiedFirebaseUser(firebaseUser)) {
    return { publicData: null, privateData: null };
  }
  const publicRef = doc(db, 'users', firebaseUser.uid);
  const privateRef = doc(db, 'users', firebaseUser.uid, 'private', 'info');
  const clamped = clampFirestoreUserProfile(
    {
      displayName: firebaseUser.displayName,
      email: firebaseUser.email,
    },
    firebaseUser.email
  );

  let publicData = null;
  try {
    const snap = await getDocFromServer(publicRef);
    if (!snap.exists()) {
      await setDoc(publicRef, {
        uid: firebaseUser.uid,
        displayName: clamped.displayName,
        leaderboardOptIn: false,
        leaderboardAlias: '',
        loyaltyPoints: 0,
        totalLoyaltyEarned: 0,
        totalOrders: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      publicData = {
        uid: firebaseUser.uid,
        displayName: clamped.displayName,
        leaderboardOptIn: false,
        leaderboardAlias: '',
        loyaltyPoints: 0,
        totalLoyaltyEarned: 0,
        totalOrders: 0,
      };
    } else {
      publicData = snap.data();
      if (firebaseUser.displayName && publicData?.displayName !== clamped.displayName) {
        await updateDoc(publicRef, {
          displayName: clamped.displayName,
          updatedAt: serverTimestamp(),
        });
        publicData = { ...publicData, displayName: clamped.displayName };
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${firebaseUser.uid}`);
  }

  let privateData = null;
  try {
    await setDoc(
      privateRef,
      {
        uid: firebaseUser.uid,
        email: clamped.email,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    const privSnap = await getDocFromServer(privateRef);
    privateData = privSnap.exists() ? privSnap.data() : { uid: firebaseUser.uid, email: clamped.email };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${firebaseUser.uid}/private/info`);
  }

  return { publicData, privateData };
}

export async function loadUserDataFromFirestore(firebaseUser = auth.currentUser) {
  if (!isVerifiedFirebaseUser(firebaseUser)) {
    return { publicData: null, privateData: null };
  }
  const publicPath = `users/${firebaseUser.uid}`;
  const privatePath = `users/${firebaseUser.uid}/private/info`;
  let publicData = null;
  let privateData = null;

  try {
    const publicSnap = await getDocFromServer(doc(db, 'users', firebaseUser.uid));
    publicData = publicSnap.exists() ? publicSnap.data() : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, publicPath);
  }

  try {
    const privateSnap = await getDocFromServer(doc(db, 'users', firebaseUser.uid, 'private', 'info'));
    privateData = privateSnap.exists() ? privateSnap.data() : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, privatePath);
  }

  return { publicData, privateData };
}

export async function syncUserProfileToFirestore(updates = {}) {
  const user = auth.currentUser;
  if (!isVerifiedFirebaseUser(user)) return null;

  const clamped = clampFirestoreUserProfile(
    {
      displayName: updates.displayName || user.displayName,
      email: updates.email || user.email,
      phone: updates.phone,
      address: updates.address,
      dietaryPreferences: updates.dietaryPreferences,
      leaderboardOptIn: updates.leaderboardOptIn,
      leaderboardAlias: updates.leaderboardAlias,
    },
    user.email
  );

  const publicRef = doc(db, 'users', user.uid);
  const privateRef = doc(db, 'users', user.uid, 'private', 'info');

  try {
    const snap = await getDocFromServer(publicRef);
    if (!snap.exists()) {
      await setDoc(publicRef, {
        uid: user.uid,
        displayName: clamped.displayName,
        leaderboardOptIn: clamped.leaderboardOptIn,
        leaderboardAlias: clamped.leaderboardAlias,
        loyaltyPoints: 0,
        totalLoyaltyEarned: 0,
        totalOrders: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(publicRef, {
        displayName: clamped.displayName,
        leaderboardOptIn: clamped.leaderboardOptIn,
        leaderboardAlias: clamped.leaderboardAlias,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
  }

  try {
    await setDoc(
      privateRef,
      {
        uid: user.uid,
        email: clamped.email,
        phone: clamped.phone,
        address: clamped.address,
        dietaryPreferences: clamped.dietaryPreferences,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}/private/info`);
  }

  return clamped;
}

export function subscribeUserFirestoreData(firebaseUser, { onProfile, onOrders, onReservations } = {}) {
  if (!isVerifiedFirebaseUser(firebaseUser)) {
    return () => {};
  }
  const uid = firebaseUser.uid;
  const unsubscribers = [];
  let latestPublic = null;
  let latestPrivate = null;

  if (typeof onProfile === 'function') {
    const unsubPublic = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        latestPublic = snap.exists() ? snap.data() : null;
        onProfile({ publicData: latestPublic, privateData: latestPrivate });
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, `users/${uid}`);
      }
    );
    const unsubPrivate = onSnapshot(
      doc(db, 'users', uid, 'private', 'info'),
      (snap) => {
        latestPrivate = snap.exists() ? snap.data() : null;
        onProfile({ publicData: latestPublic, privateData: latestPrivate });
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, `users/${uid}/private/info`);
      }
    );
    unsubscribers.push(unsubPublic, unsubPrivate);
  }

  if (typeof onOrders === 'function') {
    const ordersQ = query(collection(db, 'orders'), where('userId', '==', uid));
    const unsubOrders = onSnapshot(
      ordersQ,
      (snap) => {
        onOrders(snap.docs.map((d) => d.data()));
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'orders');
      }
    );
    unsubscribers.push(unsubOrders);
  }

  if (typeof onReservations === 'function') {
    const resQ = query(collection(db, 'reservations'), where('userId', '==', uid));
    const unsubRes = onSnapshot(
      resQ,
      (snap) => {
        onReservations(snap.docs.map((d) => d.data()));
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'reservations');
      }
    );
    unsubscribers.push(unsubRes);
  }

  return () => {
    for (const unsub of unsubscribers) {
      try {
        unsub();
      } catch {
        // Ignore cleanup errors
      }
    }
  };
}

export async function syncOrderToFirestore(order) {
  const user = auth.currentUser;
  if (!user?.uid || !user.emailVerified || !order?.id) return;
  const orderPath = `orders/${order.id}`;
  const ref = doc(db, 'orders', order.id);
  const nextStatus = order.kitchenStatus || order.status || 'awaiting_acceptance';
  const cleanPhone = String(order.customerPhone || '').slice(0, 30);
  const cleanPayerPhone = String(order.payerPhone || cleanPhone || '').slice(0, 30);
  const cleanChannel = ['online', 'card', 'netbanking', 'upi', 'wallet', 'emi', 'paylater', 'cash_on_delivery'].includes(order.paymentChannel)
    ? order.paymentChannel
    : (order.paymentMethod === 'cash_on_delivery' ? 'cash_on_delivery' : 'online');
  const cleanInstrument = String(order.paymentInstrument || '').slice(0, 80);
  const cleanPhoneNotifStatus = String(order.phoneNotification?.status || order.phoneNotifStatus || '').slice(0, 40);
  try {
    let exists = false;
    try {
      const snap = await getDocFromServer(ref);
      exists = snap.exists();
    } catch {
      exists = false;
    }

    if (!exists) {
      await setDoc(ref, {
        id: order.id,
        userId: user.uid,
        customerName: String(order.customerName || 'Guest').slice(0, 80),
        customerPhone: cleanPhone,
        payerPhone: cleanPayerPhone,
        itemCount: Number(order.itemCount || 1),
        total: Number(order.total || 0),
        amountPaise: Math.round(Number(order.amountPaise ?? Math.round(Number(order.total || 0) * 100))),
        currency: String(order.currency || 'INR').slice(0, 8),
        status: nextStatus,
        kitchenStatus: nextStatus,
        paymentStatus: order.paymentStatus || 'pending',
        paymentMethod: String(order.paymentMethod || 'razorpay').slice(0, 40),
        paymentChannel: cleanChannel,
        paymentInstrument: cleanInstrument,
        phoneNotifStatus: cleanPhoneNotifStatus,
        paymentReference: String(order.paymentReference || '').slice(0, 80),
        razorpayOrderId: String(order.razorpayOrderId || '').slice(0, 80),
        razorpayPaymentId: String(order.razorpayPaymentId || '').slice(0, 80),
        mode: ['test', 'live', 'offline'].includes(order.mode) ? order.mode : 'offline',
        orderType: order.orderType || 'delivery',
        tableNumber: String(order.tableNumber || '').slice(0, 24),
        deliveryAddress: String(order.deliveryAddress || '').slice(0, 240),
        notes: String(order.notes || '').slice(0, 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (isOwnerEmail(user)) {
      await updateDoc(ref, {
        status: nextStatus,
        kitchenStatus: nextStatus,
        paymentStatus: order.paymentStatus || 'pending',
        paymentChannel: cleanChannel,
        ...(cleanInstrument ? { paymentInstrument: cleanInstrument } : {}),
        ...(cleanPhoneNotifStatus ? { phoneNotifStatus: cleanPhoneNotifStatus } : {}),
        paymentReference: String(order.paymentReference || '').slice(0, 80),
        razorpayOrderId: String(order.razorpayOrderId || '').slice(0, 80),
        razorpayPaymentId: String(order.razorpayPaymentId || '').slice(0, 80),
        ...(cleanPhone ? { customerPhone: cleanPhone } : {}),
        ...(cleanPayerPhone ? { payerPhone: cleanPayerPhone } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, orderPath);
  }
}

export async function updateOrderStatusInFirestore(orderId, nextStatus) {
  const user = auth.currentUser;
  if (!isVerifiedFirebaseUser(user) || !isOwnerEmail(user) || !orderId || !nextStatus) return;
  const path = `orders/${orderId}`;
  try {
    const ref = doc(db, 'orders', orderId);
    const snap = await getDocFromServer(ref);
    if (!snap.exists()) return;
    await updateDoc(ref, {
      status: String(nextStatus),
      kitchenStatus: String(nextStatus),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncReservationToFirestore(reservation) {
  const user = auth.currentUser;
  if (!user?.uid || !user.emailVerified || !reservation?.id) return;
  const path = `reservations/${reservation.id}`;
  try {
    await setDoc(doc(db, 'reservations', reservation.id), {
      id: reservation.id,
      userId: user.uid,
      name: String(reservation.name || '').slice(0, 80),
      date: reservation.date,
      time: reservation.time,
      partySize: Number(reservation.partySize),
      status: reservation.status || 'confirmed',
      notes: String(reservation.notes || '').slice(0, 300),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function cancelReservationInFirestore(reservationId) {
  const user = auth.currentUser;
  if (!user?.uid || !user.emailVerified || !reservationId) return;
  const path = `reservations/${reservationId}`;
  try {
    await updateDoc(doc(db, 'reservations', reservationId), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncReviewToFirestore(review) {
  const user = auth.currentUser;
  if (!user?.uid || !user.emailVerified || !review?.id) return;
  const path = `reviews/${review.id}`;
  try {
    await setDoc(doc(db, 'reviews', review.id), {
      id: review.id,
      userId: user.uid,
      authorName: String(review.authorName || 'Guest').slice(0, 80),
      rating: Number(review.rating),
      comment: String(review.comment || '').slice(0, 500),
      dishId: String(review.dishId || '').slice(0, 128),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function syncMenuItemToFirestore(item) {
  const user = auth.currentUser;
  if (!isVerifiedFirebaseUser(user) || !isOwnerEmail(user) || !item?.id) return;
  const path = `menuItems/${item.id}`;
  try {
    await setDoc(doc(db, 'menuItems', item.id), {
      id: String(item.id).slice(0, 128),
      name: String(item.name || '').slice(0, 100),
      category: String(item.category || '').slice(0, 50),
      subcategory: String(item.subcategory || '').slice(0, 80),
      showcaseSection: String(item.showcaseSection || '').slice(0, 80),
      description: String(item.description || '').slice(0, 500),
      price: item.price === null || item.price === undefined ? null : Number(item.price),
      discountPrice: item.discountPrice === null || item.discountPrice === undefined ? null : Number(item.discountPrice),
      comboPrice: item.comboPrice === null || item.comboPrice === undefined ? null : Number(item.comboPrice),
      comboLabel: String(item.comboLabel || '').slice(0, 100),
      dietaryType: item.dietaryType === 'non-veg' ? 'non-veg' : 'veg',
      imageUrl: String(item.imageUrl || 'dish.png').slice(0, 300),
      ingredients: Array.isArray(item.ingredients) ? item.ingredients.slice(0, 25) : [],
      dietaryTags: Array.isArray(item.dietaryTags) ? item.dietaryTags.slice(0, 10) : [],
      customisationOptions: Array.isArray(item.customisationOptions) ? item.customisationOptions.slice(0, 10) : [],
      prepMinutes: Math.max(1, Math.min(240, Math.round(Number(item.prepMinutes || 10)))),
      calories: Math.max(0, Math.min(5000, Math.round(Number(item.calories || 250)))),
      available: item.available !== false,
      stockStatus: ['in_stock', 'low_stock', 'out_of_stock'].includes(item.stockStatus) ? item.stockStatus : 'in_stock',
      isPopular: Boolean(item.isBestseller || item.isPopular),
      isBestseller: Boolean(item.isBestseller || item.isPopular),
      isNew: Boolean(item.isNewArrival || item.isNew),
      isNewArrival: Boolean(item.isNewArrival || item.isNew),
      isRecommended: Boolean(item.isRecommended),
      isDailySpecial: Boolean(item.isDailySpecial),
      dailySpecialPrice: item.dailySpecialPrice === null || item.dailySpecialPrice === undefined ? null : Number(item.dailySpecialPrice),
      dailySpecialStartedAt: item.dailySpecialStartedAt ? String(item.dailySpecialStartedAt).slice(0, 40) : null,
      dailySpecialExpiresAt: item.dailySpecialExpiresAt ? String(item.dailySpecialExpiresAt).slice(0, 40) : null,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteMenuItemFromFirestore(itemId) {
  const user = auth.currentUser;
  if (!isVerifiedFirebaseUser(user) || !isOwnerEmail(user) || !itemId) return;
  const path = `menuItems/${itemId}`;
  try {
    await deleteDoc(doc(db, 'menuItems', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncInventoryItemToFirestore(item) {
  const user = auth.currentUser;
  if (!isVerifiedFirebaseUser(user) || !isOwnerEmail(user) || !item?.id) return;
  const path = `inventory/${item.id}`;
  try {
    await setDoc(doc(db, 'inventory', item.id), {
      id: String(item.id).slice(0, 128),
      name: String(item.name || '').slice(0, 100),
      sku: String(item.sku || 'KRD-001').slice(0, 40),
      unit: String(item.unit || 'units').slice(0, 30),
      stockQty: Math.max(0, Number(item.stockQty ?? 0)),
      reorderLevel: Math.max(0, Number(item.reorderLevel ?? 0)),
      costPerUnit: Math.max(0, Number(item.costPerUnit ?? 0)),
      linkedDishIds: Array.isArray(item.linkedDishIds) ? item.linkedDishIds.slice(0, 50) : [],
      lowStockAlertAt: item.stockQty <= item.reorderLevel ? serverTimestamp() : null,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteInventoryItemFromFirestore(itemId) {
  const user = auth.currentUser;
  if (!isVerifiedFirebaseUser(user) || !isOwnerEmail(user) || !itemId) return;
  const path = `inventory/${itemId}`;
  try {
    await deleteDoc(doc(db, 'inventory', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

const syncedEliteGuestSignatures = new Map();

export async function syncEliteGuestToFirestore(guest) {
  const user = auth.currentUser;
  if (!isVerifiedFirebaseUser(user) || !isOwnerEmail(user) || !guest?.uid) return;
  const uid = String(guest.uid).slice(0, 128);
  const displayName = (String(guest.publicLabel || guest.displayName || '').trim() || 'Guest').slice(0, 32);
  const tier = ['Grand Reserve', 'Gold Circle', 'Forest Patron', 'Club Guest'].includes(guest.tier)
    ? guest.tier
    : 'Club Guest';
  const totalLoyaltyEarned = Math.min(1000000, Math.max(0, Math.round(Number(guest.totalLoyaltyEarned || 0))));
  const loyaltyPoints = Math.min(1000000, Math.max(0, Math.round(Number(guest.loyaltyPoints || 0))));
  const signature = `${displayName}|${tier}|${totalLoyaltyEarned}|${loyaltyPoints}`;
  if (syncedEliteGuestSignatures.get(uid) === signature) {
    return;
  }

  const path = `eliteGuests/${uid}`;
  try {
    await setDoc(doc(db, 'eliteGuests', uid), {
      uid,
      displayName,
      tier,
      totalLoyaltyEarned,
      loyaltyPoints,
      updatedAt: serverTimestamp(),
    });
    syncedEliteGuestSignatures.set(uid, signature);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncTableSessionToFirestore(session) {
  const user = auth.currentUser;
  if (!user?.uid || !user.emailVerified || !session?.id) return;
  const path = `tableSessions/${session.id}`;
  const ref = doc(db, 'tableSessions', session.id);
  const basePayload = {
    id: String(session.id).slice(0, 128),
    tableLabel: String(session.tableLabel || 'Table').slice(0, 24),
    zone: String(session.zone || 'Main Dining').slice(0, 40),
    seats: Math.max(1, Math.min(20, Math.round(Number(session.seats || 4)))),
    status: 'occupied',
    source: ['qr_scanner', 'qr_link', 'owner_manual', 'dine_in_order'].includes(session.source)
      ? session.source
      : 'qr_scanner',
    userId: user.uid,
    guestName: (String(session.guestName || user.displayName || '').trim() || 'Guest').slice(0, 80),
    partySize: Math.max(1, Math.min(20, Math.round(Number(session.partySize || session.seats || 2)))),
    activeOrderIds: Array.isArray(session.activeOrderIds) ? session.activeOrderIds.slice(0, 20) : [],
    updatedAt: serverTimestamp(),
  };

  try {
    let exists = false;
    try {
      const snap = await getDocFromServer(ref);
      exists = snap.exists();
    } catch {
      exists = false;
    }

    if (!exists) {
      await setDoc(ref, {
        ...basePayload,
        checkedInAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, basePayload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function releaseTableSessionFromFirestore(tableId) {
  const user = auth.currentUser;
  if (!isVerifiedFirebaseUser(user) || !isOwnerEmail(user) || !tableId) return;
  const path = `tableSessions/${tableId}`;
  try {
    await deleteDoc(doc(db, 'tableSessions', tableId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncQrScanEventToFirestore(scanEvent) {
  const user = auth.currentUser;
  if (!user?.uid || !user.emailVerified || !scanEvent?.scanId) return;
  const path = `qrScanEvents/${scanEvent.scanId}`;
  try {
    await setDoc(doc(db, 'qrScanEvents', scanEvent.scanId), {
      scanId: String(scanEvent.scanId).slice(0, 128),
      qrCodeId: String(scanEvent.qrCodeId || '').slice(0, 48),
      tableId: String(scanEvent.tableId || '').slice(0, 48),
      tableLabel: String(scanEvent.tableLabel || 'Table').slice(0, 24),
      zone: String(scanEvent.zone || 'Main Dining').slice(0, 40),
      guestName: String(scanEvent.guestName || user.displayName || 'Walk-In QR Guest').slice(0, 80),
      source: ['qr_scanner', 'qr_link', 'owner_manual', 'dine_in_order'].includes(scanEvent.source)
        ? scanEvent.source
        : 'qr_scanner',
      isNewTableCheckIn: Boolean(scanEvent.isNewTableCheckIn),
      userId: user.uid,
      read: false,
      scannedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function acknowledgeQrScanEventInFirestore(scanId) {
  const user = auth.currentUser;
  if (!isVerifiedFirebaseUser(user) || !isOwnerEmail(user) || !scanId) return;
  const path = `qrScanEvents/${scanId}`;
  try {
    await updateDoc(doc(db, 'qrScanEvents', scanId), {
      read: true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeOwnerQrScanNotifications(onEvents) {
  const user = auth.currentUser;
  if (!isVerifiedFirebaseUser(user) || !isOwnerEmail(user) || typeof onEvents !== 'function') {
    return () => {};
  }
  return onSnapshot(
    collection(db, 'qrScanEvents'),
    (snap) => {
      onEvents(snap.docs.map((d) => d.data()));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'qrScanEvents');
    }
  );
}

export function subscribeOwnerOrderNotifications(onOrders) {
  const user = auth.currentUser;
  if (!isVerifiedFirebaseUser(user) || !isOwnerEmail(user) || typeof onOrders !== 'function') {
    return () => {};
  }
  return onSnapshot(
    collection(db, 'orders'),
    (snap) => {
      onOrders(snap.docs.map((d) => d.data()));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'orders');
    }
  );
}
