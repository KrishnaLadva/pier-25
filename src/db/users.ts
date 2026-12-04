import { eq } from 'drizzle-orm';
import { db, isSqlConfigured } from './index.ts';
import { users } from './schema.ts';

export interface UpsertUserInput {
  uid: string;
  email: string;
  displayName?: string;
  role?: string;
  phone?: string;
  address?: string;
  dietaryPreferences?: string;
  loyaltyPoints?: number;
  totalLoyaltyEarned?: number;
  leaderboardOptIn?: boolean;
  leaderboardAlias?: string;
  authProvider?: string;
}

export async function getOrCreateUser(input: UpsertUserInput) {
  if (!isSqlConfigured()) return null;
  try {
    const cleanUid = String(input.uid || '').trim();
    const cleanEmail = String(input.email || '').trim().toLowerCase();
    if (!cleanUid || !cleanEmail) return null;

    const result = await db
      .insert(users)
      .values({
        uid: cleanUid,
        email: cleanEmail,
        displayName: String(input.displayName || cleanEmail.split('@')[0] || 'Guest').slice(0, 80),
        role: input.role === 'owner' ? 'owner' : 'customer',
        phone: String(input.phone || ''),
        address: String(input.address || ''),
        dietaryPreferences: String(input.dietaryPreferences || ''),
        loyaltyPoints: Math.max(0, Math.round(Number(input.loyaltyPoints || 0))),
        totalLoyaltyEarned: Math.max(0, Math.round(Number(input.totalLoyaltyEarned || input.loyaltyPoints || 0))),
        leaderboardOptIn: Boolean(input.leaderboardOptIn),
        leaderboardAlias: String(input.leaderboardAlias || ''),
        authProvider: String(input.authProvider || 'firebase'),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: cleanEmail,
          displayName: String(input.displayName || cleanEmail.split('@')[0] || 'Guest').slice(0, 80),
          role: input.role === 'owner' ? 'owner' : 'customer',
          phone: String(input.phone || ''),
          address: String(input.address || ''),
          dietaryPreferences: String(input.dietaryPreferences || ''),
          loyaltyPoints: Math.max(0, Math.round(Number(input.loyaltyPoints || 0))),
          totalLoyaltyEarned: Math.max(0, Math.round(Number(input.totalLoyaltyEarned || input.loyaltyPoints || 0))),
          leaderboardOptIn: Boolean(input.leaderboardOptIn),
          leaderboardAlias: String(input.leaderboardAlias || ''),
          authProvider: String(input.authProvider || 'firebase'),
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0] || null;
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database user sync failed. Please try again later.', { cause: error });
  }
}

export async function getUserByUidSql(uid: string) {
  if (!isSqlConfigured() || !uid) return null;
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    return rows[0] || null;
  } catch (error) {
    console.error('Database user lookup failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
