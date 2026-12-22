import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import { responseValidator } from './contracts/openapi';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// This suite never falls back to the application's DATABASE_URL or PGHOST.
const state = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock('../src/db', () => ({ get db() { return state.db; } }));
vi.mock('bullmq', () => ({ Queue: class {} }));

const url = process.env.TEST_DATABASE_URL;
const review = (rating: string, time: number, star: number, media: boolean) => ({
  shop_id: '123', item_id: '456', rating_id: rating, rating_star: star,
  comment: `Review ${rating}`, author_username: 'fixture', ctime: time,
  has_media: media, like_count: 0, variation: null,
});

describe.skipIf(!url)('Reviews with isolated PostgreSQL schema', () => {
  let admin: Pool;
  let scoped: Pool | undefined;
  let namespace: string | undefined;
  let service: import('../src/reviews').ReviewsService;
  let owner: string;

  beforeAll(() => { admin = new Pool({ connectionString: url }); });
  beforeEach(async () => {
    const name = `test_reviews_${randomUUID().replaceAll('-', '')}`;
    await admin.query(`CREATE SCHEMA ${name}`);
    namespace = name;
    const scopedUrl = new URL(url!);
    scopedUrl.searchParams.set('options', `-c search_path=${name}`);
    scoped = new Pool({ connectionString: scopedUrl.toString() });
    const migration = readFileSync(join(process.cwd(), 'drizzle', '0000_init.sql'), 'utf8')
      .replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;\s*/, '');
    await scoped.query(migration);
    const fixture = await scoped.query<{ id: string }>(
      'INSERT INTO users(email, password_hash) VALUES ($1, $2) RETURNING id',
      ['fixture@example.com', 'unused-fixture-value'],
    );
    owner = fixture.rows[0].id;
    state.db = drizzle(scoped);
    const { ReviewsService } = await import('../src/reviews');
    service = new ReviewsService();
  });
  afterEach(async () => {
    state.db = undefined;
    try { await scoped?.end(); } finally {
      scoped = undefined;
      if (namespace) {
        const name = namespace;
        namespace = undefined;
        await admin.query(`DROP SCHEMA ${name} CASCADE`);
      }
    }
  });
  afterAll(async () => { await admin?.end(); });

  it('persists reviews and applies filtering, ordering and cursor pagination', async () => {
    const ingested = await service.ingest(owner, { reviews: [
      review('101', 1700000001, 5, true),
      review('102', 1700000002, 3, false),
      review('103', 1700000003, 5, true),
    ] }, undefined);
    const ingestContract = responseValidator('/api/v1/reviews/ingest', 'post', 200, 'application/json');
    expect(ingestContract(ingested.body), JSON.stringify(ingestContract.errors)).toBe(true);
    const saved = await scoped!.query('SELECT rating_id FROM reviews ORDER BY rating_id');
    expect(saved.rows.map(r => r.rating_id)).toEqual(['101', '102', '103']);
    const first = await service.list('456', { rating_star: '5', has_media: 'true', sort: 'oldest', limit: '1' });
    expect(first.data.map(r => r.rating_id)).toEqual(['101']);
    expect(first.next_cursor).toBeTruthy();
    const second = await service.list('456', { rating_star: '5', has_media: 'true', sort: 'oldest', limit: '1', cursor: first.next_cursor });
    expect(second.data.map(r => r.rating_id)).toEqual(['103']);
    expect(second.next_cursor).toBeNull();
    const newest = await service.list('456', { sort: 'newest' });
    expect(newest.data.map(r => r.rating_id)).toEqual(['103', '102', '101']);
    const responseContract = z.strictObject({
      data: z.array(z.strictObject({
        rating_id: z.string(), rating_star: z.number().int().min(1).max(5),
        comment: z.string(), author_username: z.string(), ctime: z.number().int(),
        has_media: z.boolean(), like_count: z.number().int().nonnegative(), variation: z.string().nullable(),
      })),
      next_cursor: z.string().nullable(),
    });
    expect(responseContract.safeParse(newest).success).toBe(true);
    const validate = responseValidator('/api/v1/products/{itemId}/reviews', 'get', 200, 'application/json');
    expect(validate(newest), JSON.stringify(validate.errors)).toBe(true);
  });

  it('replays concurrent requests with the same key and stores one result', async () => {
    const payload = { reviews: [review('101', 1700000001, 5, true)] };
    const results = await Promise.all([
      service.ingest(owner, payload, 'fixture-key'),
      service.ingest(owner, payload, 'fixture-key'),
    ]);
    expect(results[0]).toEqual(results[1]);
    expect(results[0].body).toEqual({ accepted: 1, duplicated: 0 });
    const counts = await scoped!.query('SELECT (SELECT count(*)::int FROM reviews) AS reviews, (SELECT count(*)::int FROM idempotency_keys) AS keys');
    expect(counts.rows[0]).toEqual({ reviews: 1, keys: 1 });
    await expect(service.ingest(owner, { reviews: [review('102', 1700000002, 4, false)] }, 'fixture-key'))
      .rejects.toMatchObject({ status: 409 });
    const after = await scoped!.query('SELECT rating_id FROM reviews');
    expect(after.rows.map(r => r.rating_id)).toEqual(['101']);
  });
});
