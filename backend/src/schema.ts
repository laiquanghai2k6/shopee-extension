import { pgTable, uuid, text, varchar, integer, boolean, timestamp, jsonb, uniqueIndex, index } from 'drizzle-orm/pg-core';
import type { AiResult } from './analyses';

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 320 }).notNull().unique(),
  passwordHash: text('password_hash'),
  googleSub: varchar('google_sub', { length: 255 }).unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
export const products = pgTable('products', {
  id: uuid('id').primaryKey().defaultRandom(),
  shopId: varchar('shop_id', { length: 40 }).notNull(),
  itemId: varchar('item_id', { length: 40 }).notNull().unique(),
  name: varchar('name', { length: 255 }),
});
export const reviews = pgTable('reviews', {
  id: uuid('id').primaryKey().defaultRandom(),
  productId: uuid('product_id').notNull().references(() => products.id),
  ratingId: varchar('rating_id', { length: 40 }).notNull(),
  ratingStar: integer('rating_star').notNull(),
  comment: varchar('comment', { length: 5000 }).notNull(),
  authorUsername: varchar('author_username', { length: 255 }).notNull(),
  ctime: timestamp('ctime', { withTimezone: true }).notNull(),
  hasMedia: boolean('has_media').notNull(),
  likeCount: integer('like_count').notNull(),
  variation: varchar('variation', { length: 255 }),
}, t => [uniqueIndex('reviews_rating_id_uq').on(t.ratingId), index('reviews_product_ctime_idx').on(t.productId, t.ctime, t.id)]);
export const analyses = pgTable('analyses', {
  id: uuid('id').primaryKey().defaultRandom(),
  productId: uuid('product_id').notNull().references(() => products.id),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  status: varchar('status', { length: 20 }).notNull().default('queued'),
  result: jsonb('result').$type<AiResult>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
export const recommendationProfiles = pgTable('recommendation_profiles', {
  productId: uuid('product_id').primaryKey().references(() => products.id),
  reviewHash: varchar('review_hash', { length: 64 }).notNull(),
  sampledCount: integer('sampled_count').notNull(),
  sourceReviewCount: integer('source_review_count'),
  profile: jsonb('profile').$type<Record<string, unknown>>().notNull(),
  embedding: jsonb('embedding').$type<number[] | null>(),
  generatedAt: timestamp('generated_at', { withTimezone: true }).notNull().defaultNow(),
});
export const idempotency = pgTable('idempotency_keys', {
  key: varchar('key', { length: 255 }).notNull(),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  fingerprint: varchar('fingerprint', { length: 64 }).notNull(),
  status: integer('status').notNull(),
  body: jsonb('body').notNull(),
  location: text('location'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, t => [uniqueIndex('idempotency_owner_key_uq').on(t.ownerId, t.key)]);
