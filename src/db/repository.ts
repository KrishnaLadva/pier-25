import { eq, inArray, count } from 'drizzle-orm';
import { db, isSqlConfigured } from './index.ts';
import {
  enquiries,
  inventoryItems,
  menuItems,
  orders,
  reservations,
  reviewTopicAnalyses,
  reviewTopicCorrections,
  reviews,
  users,
  voiceSessions,
} from './schema.ts';
import { getOrCreateUser } from './users.ts';

let initialSeedPromise: Promise<void> | null = null;

function toDateOrNow(val: unknown): Date {
  if (val instanceof Date && Number.isFinite(val.getTime())) return val;
  if (typeof val === 'string' && val.trim()) {
    const d = new Date(val);
    if (Number.isFinite(d.getTime())) return d;
  }
  return new Date();
}

async function resolveUserIdMap(uids: string[]): Promise<Map<string, number>> {
  const cleanUids = [...new Set(uids.map((u) => String(u || '').trim()).filter((u) => u && u !== 'guest'))];
  const map = new Map<string, number>();
  if (cleanUids.length === 0) return map;
  const rows = await db
    .select({ id: users.id, uid: users.uid })
    .from(users)
    .where(inArray(users.uid, cleanUids));
  for (const row of rows) {
    map.set(row.uid, row.id);
  }
  return map;
}

export async function upsertMenuItemSql(item: Record<string, any>) {
  if (!isSqlConfigured() || !item?.id) return null;
  try {
    const values = {
      id: String(item.id),
      name: String(item.name || ''),
      category: String(item.category || 'Menu'),
      subcategory: String(item.subcategory || ''),
      showcaseSection: String(item.showcaseSection || ''),
      description: String(item.description || ''),
      price: item.price !== null && item.price !== undefined ? Math.round(Number(item.price)) : null,
      discountPrice: item.discountPrice !== null && item.discountPrice !== undefined ? Math.round(Number(item.discountPrice)) : null,
      comboPrice: item.comboPrice !== null && item.comboPrice !== undefined ? Math.round(Number(item.comboPrice)) : null,
      comboLabel: String(item.comboLabel || ''),
      dietaryType: item.dietaryType === 'non-veg' ? 'non-veg' : 'veg',
      imageUrl: String(item.imageUrl || 'dish.png'),
      ingredients: Array.isArray(item.ingredients) ? item.ingredients.map(String) : [],
      dietaryTags: Array.isArray(item.dietaryTags) ? item.dietaryTags.map(String) : [],
      customisationOptions: Array.isArray(item.customisationOptions) ? item.customisationOptions : [],
      prepMinutes: Math.max(1, Math.round(Number(item.prepMinutes || 10))),
      calories: Math.max(0, Math.round(Number(item.calories || 200))),
      available: item.available !== false,
      stockStatus: String(item.stockStatus || 'in_stock'),
      isBestseller: Boolean(item.isBestseller ?? item.isPopular),
      isNewArrival: Boolean(item.isNewArrival ?? item.isNew),
      isRecommended: Boolean(item.isRecommended),
      isDailySpecial: Boolean(item.isDailySpecial),
      dailySpecialPrice: item.dailySpecialPrice !== null && item.dailySpecialPrice !== undefined ? Math.round(Number(item.dailySpecialPrice)) : null,
      dailySpecialStartedAt: item.dailySpecialStartedAt ? String(item.dailySpecialStartedAt) : null,
      dailySpecialExpiresAt: item.dailySpecialExpiresAt ? String(item.dailySpecialExpiresAt) : null,
      updatedAt: toDateOrNow(item.updatedAt),
    };
    await db
      .insert(menuItems)
      .values(values)
      .onConflictDoUpdate({ target: menuItems.id, set: values });
    return values;
  } catch (error) {
    console.error('Database menu item upsert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function deleteMenuItemSql(itemId: string) {
  if (!isSqlConfigured() || !itemId) return;
  try {
    await db.delete(menuItems).where(eq(menuItems.id, String(itemId)));
  } catch (error) {
    console.error('Database menu item delete failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function upsertOrderSql(order: Record<string, any>) {
  if (!isSqlConfigured() || !order?.id) return null;
  try {
    const uid = String(order.userId || 'guest');
    const idMap = await resolveUserIdMap([uid]);
    const values = {
      id: String(order.id),
      userId: idMap.get(uid) ?? null,
      userUid: uid,
      customerName: String(order.customerName || 'Guest'),
      customerPhone: String(order.customerPhone || ''),
      payerPhone: String(order.payerPhone || order.customerPhone || ''),
      orderType: String(order.orderType || 'delivery'),
      tableNumber: String(order.tableNumber || ''),
      deliveryAddress: String(order.deliveryAddress || ''),
      notes: String(order.notes || ''),
      items: Array.isArray(order.items) ? order.items : [],
      subtotal: Math.round(Number(order.subtotal || 0)),
      discountAmount: Math.round(Number(order.discountAmount || 0)),
      loyaltyDiscount: Math.round(Number(order.loyaltyDiscount || 0)),
      deliveryFee: Math.round(Number(order.deliveryFee || 0)),
      taxAmount: Math.round(Number(order.taxAmount || 0)),
      total: Math.round(Number(order.total || 0)),
      amountPaise: Math.round(Number(order.amountPaise || 0)),
      currency: String(order.currency || 'INR'),
      kitchenStatus: String(order.kitchenStatus || order.status || 'awaiting_acceptance'),
      paymentStatus: String(order.paymentStatus || 'pending'),
      paymentMethod: String(order.paymentMethod || 'razorpay'),
      paymentChannel: String(order.paymentChannel || 'online'),
      paymentReference: String(order.paymentReference || ''),
      razorpayOrderId: String(order.razorpayOrderId || ''),
      razorpayPaymentId: String(order.razorpayPaymentId || ''),
      createdAt: toDateOrNow(order.createdAt),
      updatedAt: toDateOrNow(order.updatedAt),
    };
    await db
      .insert(orders)
      .values(values)
      .onConflictDoUpdate({ target: orders.id, set: values });
    return values;
  } catch (error) {
    console.error('Database order upsert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function upsertReservationSql(reservation: Record<string, any>) {
  if (!isSqlConfigured() || !reservation?.id) return null;
  try {
    const uid = String(reservation.userId || 'guest');
    const idMap = await resolveUserIdMap([uid]);
    const values = {
      id: String(reservation.id),
      userId: idMap.get(uid) ?? null,
      userUid: uid,
      name: String(reservation.name || 'Guest'),
      date: String(reservation.date || ''),
      time: String(reservation.time || ''),
      partySize: Math.max(1, Math.round(Number(reservation.partySize || 2))),
      status: String(reservation.status || 'confirmed'),
      tableLabel: String(reservation.tableLabel || ''),
      notes: String(reservation.notes || ''),
      createdAt: toDateOrNow(reservation.createdAt),
      updatedAt: toDateOrNow(reservation.updatedAt),
    };
    await db
      .insert(reservations)
      .values(values)
      .onConflictDoUpdate({ target: reservations.id, set: values });
    return values;
  } catch (error) {
    console.error('Database reservation upsert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function upsertReviewSql(review: Record<string, any>) {
  if (!isSqlConfigured() || !review?.id) return null;
  try {
    const uid = String(review.userId || 'guest');
    const idMap = await resolveUserIdMap([uid]);
    const values = {
      id: String(review.id),
      userId: idMap.get(uid) ?? null,
      userUid: uid,
      authorName: String(review.authorName || 'Guest'),
      rating: Math.max(1, Math.min(5, Math.round(Number(review.rating || 5)))),
      comment: String(review.comment || ''),
      dishId: String(review.dishId || ''),
      isDemo: Boolean(review.isDemo || review.isSeeded || uid.startsWith('seed-') || ['rev-1', 'rev-2', 'rev-3'].includes(String(review.id))),
      createdAt: toDateOrNow(review.createdAt),
    };
    await db
      .insert(reviews)
      .values(values)
      .onConflictDoUpdate({ target: reviews.id, set: values });
    return values;
  } catch (error) {
    console.error('Database review upsert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function deleteReviewSql(reviewId: string) {
  if (!isSqlConfigured() || !reviewId) return;
  try {
    await db.delete(reviews).where(eq(reviews.id, String(reviewId)));
  } catch (error) {
    console.error('Database review delete failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function upsertReviewTopicAnalysisSql(reviewId: string, record: Record<string, any>) {
  if (!isSqlConfigured() || !reviewId || !record) return;
  try {
    const values = {
      reviewId: String(reviewId),
      topics: Array.isArray(record.topics) ? record.topics.map(String) : [],
      sentiment: String(record.sentiment || 'unclear'),
      evidence: Array.isArray(record.evidence) ? record.evidence.map(String) : [],
      toneNote: String(record.toneNote || ''),
      textSignature: String(record.textSignature || ''),
      analysedAt: toDateOrNow(record.analysedAt),
    };
    await db
      .insert(reviewTopicAnalyses)
      .values(values)
      .onConflictDoUpdate({ target: reviewTopicAnalyses.reviewId, set: values });
  } catch (error) {
    console.error('Database review topic analysis upsert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function upsertReviewTopicCorrectionSql(reviewId: string, record: Record<string, any>) {
  if (!isSqlConfigured() || !reviewId || !record) return;
  try {
    const values = {
      reviewId: String(reviewId),
      topics: Array.isArray(record.topics) ? record.topics.map(String) : [],
      sentiment: String(record.sentiment || 'unclear'),
      note: String(record.note || ''),
      correctedByUid: String(record.correctedBy || record.correctedByUid || ''),
      correctedAt: toDateOrNow(record.correctedAt),
    };
    await db
      .insert(reviewTopicCorrections)
      .values(values)
      .onConflictDoUpdate({ target: reviewTopicCorrections.reviewId, set: values });
  } catch (error) {
    console.error('Database review topic correction upsert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function deleteReviewTopicCorrectionSql(reviewId: string) {
  if (!isSqlConfigured() || !reviewId) return;
  try {
    await db.delete(reviewTopicCorrections).where(eq(reviewTopicCorrections.reviewId, String(reviewId)));
  } catch (error) {
    console.error('Database review topic correction delete failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function upsertInventoryItemSql(item: Record<string, any>) {
  if (!isSqlConfigured() || !item?.id) return;
  try {
    const values = {
      id: String(item.id),
      name: String(item.name || ''),
      sku: String(item.sku || 'KRD-001'),
      unit: String(item.unit || 'units'),
      stockQty: Math.max(0, Math.round(Number(item.stockQty ?? 0))),
      reorderLevel: Math.max(0, Math.round(Number(item.reorderLevel ?? 0))),
      costPerUnit: Math.max(0, Math.round(Number(item.costPerUnit ?? 0))),
      linkedDishIds: Array.isArray(item.linkedDishIds) ? item.linkedDishIds.map(String) : [],
      updatedAt: toDateOrNow(item.updatedAt),
    };
    await db
      .insert(inventoryItems)
      .values(values)
      .onConflictDoUpdate({ target: inventoryItems.id, set: values });
  } catch (error) {
    console.error('Database inventory upsert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function deleteInventoryItemSql(invId: string) {
  if (!isSqlConfigured() || !invId) return;
  try {
    await db.delete(inventoryItems).where(eq(inventoryItems.id, String(invId)));
  } catch (error) {
    console.error('Database inventory delete failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function upsertEnquirySql(enquiry: Record<string, any>) {
  if (!isSqlConfigured() || !enquiry?.id) return;
  try {
    const values = {
      id: String(enquiry.id),
      name: String(enquiry.name || 'Guest'),
      email: String(enquiry.email || ''),
      topic: String(enquiry.topic || 'General'),
      partySize: enquiry.partySize ? Math.round(Number(enquiry.partySize)) : null,
      message: String(enquiry.message || ''),
      aiReply: enquiry.aiReply && typeof enquiry.aiReply === 'object' ? enquiry.aiReply : null,
      createdAt: toDateOrNow(enquiry.createdAt),
    };
    await db
      .insert(enquiries)
      .values(values)
      .onConflictDoUpdate({ target: enquiries.id, set: values });
  } catch (error) {
    console.error('Database enquiry upsert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function createVoiceSessionSql(input: {
  id: string;
  userUid?: string;
  model?: string;
  voiceName?: string;
}) {
  if (!isSqlConfigured() || !input?.id) return null;
  try {
    const uid = String(input.userUid || 'guest');
    const idMap = await resolveUserIdMap([uid]);
    const values = {
      id: String(input.id),
      userId: idMap.get(uid) ?? null,
      userUid: uid,
      model: String(input.model || 'gemini-3.8-live'),
      voiceName: String(input.voiceName || 'Zephyr'),
      status: 'active',
      turnCount: 0,
      lastUserTranscript: '',
      lastAssistantTranscript: '',
      startedAt: new Date(),
    };
    await db.insert(voiceSessions).values(values).onConflictDoNothing();
    return values;
  } catch (error) {
    console.error('Database voice session create failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function updateVoiceSessionSql(
  id: string,
  patch: {
    status?: string;
    turnCount?: number;
    lastUserTranscript?: string;
    lastAssistantTranscript?: string;
    endedAt?: Date | null;
  }
) {
  if (!isSqlConfigured() || !id) return;
  try {
    const updateSet: Record<string, unknown> = {};
    if (patch.status !== undefined) updateSet.status = String(patch.status);
    if (patch.turnCount !== undefined) updateSet.turnCount = Math.max(0, Math.round(Number(patch.turnCount)));
    if (patch.lastUserTranscript !== undefined) {
      updateSet.lastUserTranscript = String(patch.lastUserTranscript).slice(0, 500);
    }
    if (patch.lastAssistantTranscript !== undefined) {
      updateSet.lastAssistantTranscript = String(patch.lastAssistantTranscript).slice(0, 500);
    }
    if (patch.endedAt !== undefined) updateSet.endedAt = patch.endedAt;
    if (Object.keys(updateSet).length === 0) return;

    await db.update(voiceSessions).set(updateSet).where(eq(voiceSessions.id, String(id)));
  } catch (error) {
    console.error('Database voice session update failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function syncStoreSnapshotToSql(data: Record<string, any>) {
  if (!isSqlConfigured() || !data) return false;
  try {
    for (const user of data.users || []) {
      await getOrCreateUser({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        phone: user.phone,
        address: user.address,
        dietaryPreferences: user.dietaryPreferences,
        loyaltyPoints: user.loyaltyPoints,
        totalLoyaltyEarned: user.totalLoyaltyEarned,
        leaderboardOptIn: user.leaderboardOptIn,
        leaderboardAlias: user.leaderboardAlias,
        authProvider: user.authProvider || 'seed',
      });
    }
    for (const item of data.menuItems || []) {
      await upsertMenuItemSql(item);
    }
    for (const ord of data.orders || []) {
      await upsertOrderSql(ord);
    }
    for (const resv of data.reservations || []) {
      await upsertReservationSql(resv);
    }
    for (const rev of data.reviews || []) {
      await upsertReviewSql(rev);
    }
    for (const [revId, rec] of Object.entries(data.reviewTopicAnalyses || {})) {
      await upsertReviewTopicAnalysisSql(revId, rec as Record<string, any>);
    }
    for (const [revId, rec] of Object.entries(data.reviewTopicCorrections || {})) {
      await upsertReviewTopicCorrectionSql(revId, rec as Record<string, any>);
    }
    for (const inv of data.inventory || []) {
      await upsertInventoryItemSql(inv);
    }
    for (const enq of data.enquiries || []) {
      await upsertEnquirySql(enq);
    }
    return true;
  } catch (error) {
    console.error('Database snapshot sync failed:', error);
    throw new Error('Database synchronization failed. Please try again later.', { cause: error });
  }
}

export async function ensureInitialSqlSeed(data: Record<string, any>) {
  if (!isSqlConfigured() || !data) return false;
  if (!initialSeedPromise) {
    initialSeedPromise = (async () => {
      const existing = await db.select({ total: count() }).from(menuItems);
      const totalRows = Number(existing[0]?.total || 0);
      if (totalRows === 0) {
        await syncStoreSnapshotToSql(data);
      }
    })().catch((err) => {
      initialSeedPromise = null;
      throw err;
    });
  }
  await initialSeedPromise;
  return true;
}

export async function getOrdersForUserSql(uid: string) {
  if (!isSqlConfigured() || !uid) return [];
  try {
    return await db
      .select({ order: orders })
      .from(orders)
      .innerJoin(users, eq(orders.userId, users.id))
      .where(eq(users.uid, uid));
  } catch (error) {
    console.error('Database user orders query failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
