export function clampFirestoreUserProfile(input = {}, fallbackEmail = '') {
  const cleanEmail = String(input.email || fallbackEmail || '').trim().slice(0, 160);
  const rawName = String(input.displayName || '').trim();
  const fallbackName = cleanEmail ? cleanEmail.split('@')[0] : 'Pier 25 Guest';
  const displayName = (rawName || fallbackName).slice(0, 80);

  return {
    displayName,
    email: cleanEmail,
    phone: String(input.phone || '').trim().slice(0, 30),
    address: String(input.address || '').trim().slice(0, 240),
    dietaryPreferences: String(input.dietaryPreferences || '').trim().slice(0, 200),
    leaderboardOptIn: Boolean(input.leaderboardOptIn),
    leaderboardAlias: String(input.leaderboardAlias || '').trim().slice(0, 32),
  };
}

export function mergeUserProfileFromFirestore(serverUser, firestorePublic = null, firestorePrivate = null) {
  if (!serverUser && !firestorePublic && !firestorePrivate) return null;
  const base = serverUser ? { ...serverUser } : {};
  const nextDisplayName =
    String(firestorePublic?.displayName || '').trim() ||
    String(base.displayName || '').trim() ||
    'Pier 25 Guest';

  return {
    ...base,
    uid: base.uid || firestorePublic?.uid || firestorePrivate?.uid || '',
    email: base.email || firestorePrivate?.email || '',
    displayName: nextDisplayName.slice(0, 80),
    phone: String(base.phone || firestorePrivate?.phone || '').trim().slice(0, 30),
    address: String(base.address || firestorePrivate?.address || '').trim().slice(0, 240),
    dietaryPreferences: String(base.dietaryPreferences || firestorePrivate?.dietaryPreferences || '').trim().slice(0, 200),
    leaderboardOptIn:
      typeof base.leaderboardOptIn === 'boolean'
        ? base.leaderboardOptIn
        : Boolean(firestorePublic?.leaderboardOptIn),
    leaderboardAlias: String(base.leaderboardAlias ?? firestorePublic?.leaderboardAlias ?? '').trim().slice(0, 32),
    loyaltyPoints: Math.max(Number(base.loyaltyPoints || 0), Number(firestorePublic?.loyaltyPoints || 0)),
    totalOrders: Math.max(Number(base.totalOrders || 0), Number(firestorePublic?.totalOrders || 0)),
    firestoreSynced: Boolean(firestorePublic || firestorePrivate),
  };
}

export function formatFirebaseAuthError(error) {
  const code = String(error?.code || '');
  const msg = String(error?.message || '');

  if (code === 'auth/popup-closed-by-user' || msg.includes('popup-closed-by-user')) {
    return 'Google sign-in popup was closed before completing. Click "Continue with Google" to try again.';
  }
  if (code === 'auth/cancelled-popup-request' || msg.includes('cancelled-popup-request')) {
    return 'Another sign-in window is already open. Please finish or close it and try again.';
  }
  if (code === 'auth/popup-blocked' || msg.includes('popup-blocked')) {
    return 'Browser blocked the Google sign-in popup. Allow popups for this site and click Continue with Google again.';
  }
  if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain')) {
    const host = typeof window !== 'undefined' && window.location?.hostname ? window.location.hostname : 'this domain';
    return `Domain "${host}" is not authorized for Google Sign-In yet. Add it under Firebase Console -> Authentication -> Settings -> Authorized domains.`;
  }
  if (code === 'auth/network-request-failed' || msg.includes('network-request-failed')) {
    return 'Network error while contacting Google Sign-In. Please check your connection and try again.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Google Sign-In is not enabled for this Firebase project yet. Enable the Google provider in Firebase Authentication.';
  }
  return msg || 'Unable to complete Google Sign-In. Please try again.';
}
