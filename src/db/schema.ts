import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default('Guest'),
  role: text('role').notNull().default('customer'),
  phone: text('phone').notNull().default(''),
  address: text('address').notNull().default(''),
  dietaryPreferences: text('dietary_preferences').notNull().default(''),
  loyaltyPoints: integer('loyalty_points').notNull().default(0),
  totalLoyaltyEarned: integer('total_loyalty_earned').notNull().default(0),
  leaderboardOptIn: boolean('leaderboard_opt_in').notNull().default(false),
  leaderboardAlias: text('leaderboard_alias').notNull().default(''),
  authProvider: text('auth_provider').notNull().default('firebase'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const menuItems = pgTable('menu_items', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  subcategory: text('subcategory').notNull().default(''),
  showcaseSection: text('showcase_section').notNull().default(''),
  description: text('description').notNull().default(''),
  price: integer('price'),
  discountPrice: integer('discount_price'),
  comboPrice: integer('combo_price'),
  comboLabel: text('combo_label').notNull().default(''),
  dietaryType: text('dietary_type').notNull().default('veg'),
  imageUrl: text('image_url').notNull().default('dish.png'),
  ingredients: jsonb('ingredients').$type<string[]>().notNull().default([]),
  dietaryTags: jsonb('dietary_tags').$type<string[]>().notNull().default([]),
  customisationOptions: jsonb('customisation_options')
    .$type<Array<{ name: string; choices: string[] }>>()
    .notNull()
    .default([]),
  prepMinutes: integer('prep_minutes').notNull().default(10),
  calories: integer('calories').notNull().default(200),
  available: boolean('available').notNull().default(true),
  stockStatus: text('stock_status').notNull().default('in_stock'),
  isBestseller: boolean('is_bestseller').notNull().default(false),
  isNewArrival: boolean('is_new_arrival').notNull().default(false),
  isRecommended: boolean('is_recommended').notNull().default(false),
  isDailySpecial: boolean('is_daily_special').notNull().default(false),
  dailySpecialPrice: integer('daily_special_price'),
  dailySpecialStartedAt: text('daily_special_started_at'),
  dailySpecialExpiresAt: text('daily_special_expires_at'),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const orders = pgTable('orders', {
  id: text('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  userUid: text('user_uid').notNull().default('guest'),
  customerName: text('customer_name').notNull(),
  customerPhone: text('customer_phone').notNull().default(''),
  payerPhone: text('payer_phone').notNull().default(''),
  orderType: text('order_type').notNull().default('delivery'),
  tableNumber: text('table_number').notNull().default(''),
  deliveryAddress: text('delivery_address').notNull().default(''),
  notes: text('notes').notNull().default(''),
  items: jsonb('items').$type<Array<Record<string, unknown>>>().notNull().default([]),
  subtotal: integer('subtotal').notNull().default(0),
  discountAmount: integer('discount_amount').notNull().default(0),
  loyaltyDiscount: integer('loyalty_discount').notNull().default(0),
  deliveryFee: integer('delivery_fee').notNull().default(0),
  taxAmount: integer('tax_amount').notNull().default(0),
  total: integer('total').notNull().default(0),
  amountPaise: integer('amount_paise').notNull().default(0),
  currency: text('currency').notNull().default('INR'),
  kitchenStatus: text('kitchen_status').notNull().default('awaiting_acceptance'),
  paymentStatus: text('payment_status').notNull().default('pending'),
  paymentMethod: text('payment_method').notNull().default('razorpay'),
  paymentChannel: text('payment_channel').notNull().default('online'),
  paymentReference: text('payment_reference').notNull().default(''),
  razorpayOrderId: text('razorpay_order_id').notNull().default(''),
  razorpayPaymentId: text('razorpay_payment_id').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const reservations = pgTable('reservations', {
  id: text('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  userUid: text('user_uid').notNull().default('guest'),
  name: text('name').notNull(),
  date: text('date').notNull(),
  time: text('time').notNull(),
  partySize: integer('party_size').notNull(),
  status: text('status').notNull().default('confirmed'),
  tableLabel: text('table_label').notNull().default(''),
  notes: text('notes').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const reviews = pgTable('reviews', {
  id: text('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  userUid: text('user_uid').notNull(),
  authorName: text('author_name').notNull(),
  rating: integer('rating').notNull(),
  comment: text('comment').notNull(),
  dishId: text('dish_id').notNull().default(''),
  isDemo: boolean('is_demo').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow(),
});

export const reviewTopicAnalyses = pgTable('review_topic_analyses', {
  reviewId: text('review_id')
    .primaryKey()
    .references(() => reviews.id, { onDelete: 'cascade' }),
  topics: jsonb('topics').$type<string[]>().notNull().default([]),
  sentiment: text('sentiment').notNull().default('unclear'),
  evidence: jsonb('evidence').$type<string[]>().notNull().default([]),
  toneNote: text('tone_note').notNull().default(''),
  textSignature: text('text_signature').notNull().default(''),
  analysedAt: timestamp('analysed_at').defaultNow(),
});

export const reviewTopicCorrections = pgTable('review_topic_corrections', {
  reviewId: text('review_id')
    .primaryKey()
    .references(() => reviews.id, { onDelete: 'cascade' }),
  topics: jsonb('topics').$type<string[]>().notNull().default([]),
  sentiment: text('sentiment').notNull().default('unclear'),
  note: text('note').notNull().default(''),
  correctedByUid: text('corrected_by_uid').notNull().default(''),
  correctedAt: timestamp('corrected_at').defaultNow(),
});

export const inventoryItems = pgTable('inventory_items', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  sku: text('sku').notNull(),
  unit: text('unit').notNull(),
  stockQty: integer('stock_qty').notNull().default(0),
  reorderLevel: integer('reorder_level').notNull().default(0),
  costPerUnit: integer('cost_per_unit').notNull().default(0),
  linkedDishIds: jsonb('linked_dish_ids').$type<string[]>().notNull().default([]),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const enquiries = pgTable('enquiries', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  topic: text('topic').notNull(),
  partySize: integer('party_size'),
  message: text('message').notNull(),
  aiReply: jsonb('ai_reply').$type<Record<string, unknown> | null>(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const voiceSessions = pgTable('voice_sessions', {
  id: text('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  userUid: text('user_uid').notNull().default('guest'),
  model: text('model').notNull().default('gemini-3.8-live'),
  voiceName: text('voice_name').notNull().default('Zephyr'),
  status: text('status').notNull().default('active'),
  turnCount: integer('turn_count').notNull().default(0),
  lastUserTranscript: text('last_user_transcript').notNull().default(''),
  lastAssistantTranscript: text('last_assistant_transcript').notNull().default(''),
  startedAt: timestamp('started_at').defaultNow(),
  endedAt: timestamp('ended_at'),
});

export const usersRelations = relations(users, ({ many }) => ({
  orders: many(orders),
  reservations: many(reservations),
  reviews: many(reviews),
  voiceSessions: many(voiceSessions),
}));

export const ordersRelations = relations(orders, ({ one }) => ({
  customer: one(users, {
    fields: [orders.userId],
    references: [users.id],
  }),
}));

export const reservationsRelations = relations(reservations, ({ one }) => ({
  guest: one(users, {
    fields: [reservations.userId],
    references: [users.id],
  }),
}));

export const reviewsRelations = relations(reviews, ({ one }) => ({
  author: one(users, {
    fields: [reviews.userId],
    references: [users.id],
  }),
  topicAnalysis: one(reviewTopicAnalyses, {
    fields: [reviews.id],
    references: [reviewTopicAnalyses.reviewId],
  }),
  topicCorrection: one(reviewTopicCorrections, {
    fields: [reviews.id],
    references: [reviewTopicCorrections.reviewId],
  }),
}));

export const voiceSessionsRelations = relations(voiceSessions, ({ one }) => ({
  guest: one(users, {
    fields: [voiceSessions.userId],
    references: [users.id],
  }),
}));
