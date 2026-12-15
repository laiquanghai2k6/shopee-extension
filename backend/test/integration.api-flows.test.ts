import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { hash } from 'bcryptjs';
import { createHash } from 'node:crypto';
import { AuthController } from '../src/auth';
import { ReviewsController, ReviewsService, queue } from '../src/reviews';
import { db } from '../src/db';
import { redis } from '../src/platform';

function makeRes() {
  const headers: Record<string, unknown> = {};
  const res = {
    statusCode: 200,
    headers,
    setHeader: vi.fn((k: string, v: unknown) => { headers[k] = v; }),
    status: vi.fn((code: number) => { res.statusCode = code; return res; }),
    type: vi.fn(() => res),
    send: vi.fn((v: unknown) => v),
  };
  return res;
}

const sampleReview = (overrides: Record<string, unknown> = {}) => ({
  shop_id: '12345',
  item_id: '67890',
  rating_id: '1001',
  rating_star: 5,
  comment: 'Dong goi tot',
  author_username: 'buyer1',
  ctime: 1700000000,
  has_media: false,
  like_count: 1,
  variation: 'Den',
  ...overrides,
});

describe('Integration · AuthController (register, login, google OAuth)', () => {
  const prevSecret = process.env.JWT_SECRET;
  const prevGoogle = process.env.GOOGLE_CLIENT_ID;

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.JWT_SECRET = 'integration-test-secret-at-least-32-chars';
    process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
    vi.spyOn(redis, 'eval').mockResolvedValue([1, 60] as never);
  });

  afterEach(() => {
    process.env.JWT_SECRET = prevSecret;
    process.env.GOOGLE_CLIENT_ID = prevGoogle;
  });

  it('register creates account with JWT and maps duplicate email (23505) to 409 Conflict', async () => {
    const ctrl = new AuthController();
    const res = makeRes();
    const req = { ip: '127.0.0.1' } as never;

    vi.spyOn(db, 'insert').mockReturnValueOnce({
      values: () => ({
        returning: async () => [{ id: 'u-1', email: 'new@example.com' }],
      }),
    } as never);

    const created = await ctrl.register({ email: 'NEW@example.com', password: 'password123' }, req, res as never);
    expect(created.user).toEqual({ id: 'u-1', email: 'new@example.com' });
    expect(created.access_token).toBeTruthy();

    vi.spyOn(db, 'insert').mockReturnValueOnce({
      values: () => ({
        returning: async () => {
          const err = Object.assign(new Error('duplicate'), { code: '23505' });
          throw err;
        },
      }),
    } as never);
    await expect(ctrl.register({ email: 'new@example.com', password: 'password123' }, req, res as never))
      .rejects.toThrow(ConflictException);
  });

  it('login verifies bcrypt password and rejects wrong credentials with 401', async () => {
    const ctrl = new AuthController();
    const res = makeRes();
    const req = { ip: '127.0.0.1' } as never;
    const pwHash = await hash('password123', 4);

    vi.spyOn(db, 'select').mockReturnValueOnce({
      from: () => ({ where: async () => [{ id: 'u-1', email: 'a@example.com', passwordHash: pwHash }] }),
    } as never);
    const ok = await ctrl.login({ email: 'a@example.com', password: 'password123' }, req, res as never);
    expect(ok.user.id).toBe('u-1');
    expect(ok.access_token).toBeTruthy();

    vi.spyOn(db, 'select').mockReturnValueOnce({
      from: () => ({ where: async () => [{ id: 'u-1', email: 'a@example.com', passwordHash: pwHash }] }),
    } as never);
    await expect(ctrl.login({ email: 'a@example.com', password: 'wrongpassword' }, req, res as never))
      .rejects.toThrow(UnauthorizedException);
  });

  it('google OAuth handles unconfigured 503, invalid token 401, existing sub 200, email conflict 409, and new user 200', async () => {
    const ctrl = new AuthController();
    const res = makeRes();
    const req = { ip: '127.0.0.1' } as never;

    delete process.env.GOOGLE_CLIENT_ID;
    await expect(ctrl.google({ access_token: 'tok' }, req, res as never)).rejects.toThrow(ServiceUnavailableException);
    process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';

    // Invalid Google response -> 401
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 400 }))
      .mockResolvedValueOnce(new Response('{}', { status: 400 }));
    await expect(ctrl.google({ access_token: 'bad' }, req, res as never)).rejects.toThrow(UnauthorizedException);

    // Valid token + existing google_sub -> 200
    const mockGoogleOk = () => {
      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response(JSON.stringify({ aud: 'test-client.apps.googleusercontent.com', expires_in: '3600', scope: 'openid email', sub: 'gsub-1' }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ sub: 'gsub-1', email: 'g@example.com', email_verified: true }), { status: 200 }));
    };
    mockGoogleOk();
    vi.spyOn(db, 'select').mockReturnValueOnce({
      from: () => ({ where: async () => [{ id: 'u-g1', email: 'g@example.com', googleSub: 'gsub-1' }] }),
    } as never);
    const existing = await ctrl.google({ access_token: 'ok-tok' }, req, res as never);
    expect(existing.user.id).toBe('u-g1');

    // Valid token + email already registered with password -> 409
    mockGoogleOk();
    vi.spyOn(db, 'select')
      .mockReturnValueOnce({ from: () => ({ where: async () => [] }) } as never)
      .mockReturnValueOnce({ from: () => ({ where: async () => [{ id: 'u-pw' }] }) } as never);
    await expect(ctrl.google({ access_token: 'ok-tok' }, req, res as never)).rejects.toThrow(ConflictException);

    // Valid token + brand new user -> 200
    mockGoogleOk();
    vi.spyOn(db, 'select')
      .mockReturnValueOnce({ from: () => ({ where: async () => [] }) } as never)
      .mockReturnValueOnce({ from: () => ({ where: async () => [] }) } as never);
    vi.spyOn(db, 'insert').mockReturnValueOnce({
      values: () => ({ returning: async () => [{ id: 'u-g2', email: 'g@example.com' }] }),
    } as never);
    const created = await ctrl.google({ access_token: 'ok-tok' }, req, res as never);
    expect(created.user.id).toBe('u-g2');
  });
});

describe('Integration · ReviewsService & ReviewsController (ingest, idempotency, cursor/ETag, createAnalysis)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(redis, 'eval').mockResolvedValue([1, 60] as never);
  });

  it('ingest validates same-product rule, handles idempotency replay/conflict/expiry, shop mismatch, and deduplication', async () => {
    const svc = new ReviewsService();

    // Mixed products in one batch -> 422
    await expect(svc.ingest('u1', {
      reviews: [sampleReview({ item_id: '1' }), sampleReview({ item_id: '2', rating_id: '1002' })],
    }, undefined)).rejects.toMatchObject({ status: 422 });

    // Invalid Idempotency-Key -> 400
    vi.spyOn(db, 'transaction').mockImplementationOnce(async (fn) => fn({} as never));
    await expect(svc.ingest('u1', { reviews: [sampleReview()] }, 'bad key with spaces!')).rejects.toThrow(BadRequestException);

    // Idempotency replay (same payload, valid expiry)
    const body = { reviews: [sampleReview()] };
    const fp = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    vi.spyOn(db, 'transaction').mockImplementationOnce(async (fn) => fn({
      execute: async () => {},
      select: () => ({ from: () => ({ where: async () => [{ fingerprint: fp, status: 200, body: { accepted: 1, duplicated: 0 }, location: null, expiresAt: new Date(Date.now() + 60000) }] }) }),
    } as never));
    const replayed = await svc.ingest('u1', body, 'key-1');
    expect(replayed.body).toEqual({ accepted: 1, duplicated: 0 });

    // Idempotency conflict (different payload) -> 409
    vi.spyOn(db, 'transaction').mockImplementationOnce(async (fn) => fn({
      execute: async () => {},
      select: () => ({ from: () => ({ where: async () => [{ fingerprint: 'other-hash', status: 200, body: {}, location: null, expiresAt: new Date(Date.now() + 60000) }] }) }),
    } as never));
    await expect(svc.ingest('u1', body, 'key-1')).rejects.toThrow(ConflictException);

    // Expired key + shop mismatch -> 409
    const delMock = vi.fn(async () => {});
    vi.spyOn(db, 'transaction').mockImplementationOnce(async (fn) => fn({
      execute: async () => {},
      delete: () => ({ where: delMock }),
      insert: () => ({ values: () => ({ onConflictDoNothing: async () => {} }) }),
      select: vi.fn()
        .mockReturnValueOnce({ from: () => ({ where: async () => [{ fingerprint: 'old', expiresAt: new Date(Date.now() - 1000) }] }) })
        .mockReturnValueOnce({ from: () => ({ where: async () => [{ id: 'p1', shopId: '99999', itemId: '67890' }] }) }),
    } as never));
    await expect(svc.ingest('u1', body, 'key-1')).rejects.toThrow(ConflictException);
    expect(delMock).toHaveBeenCalledOnce();

    // Happy path upsert with 1 new + 1 duplicate inside batch
    vi.spyOn(db, 'transaction').mockImplementationOnce(async (fn) => fn({
      execute: async () => {},
      insert: () => ({
        values: () => ({
          onConflictDoNothing: async () => {},
          onConflictDoUpdate: async () => {},
        }),
      }),
      select: vi.fn()
        .mockReturnValueOnce({ from: () => ({ where: async () => [] }) }) // idempotency miss
        .mockReturnValueOnce({ from: () => ({ where: async () => [{ id: 'p1', shopId: '12345', itemId: '67890' }] }) })
        .mockReturnValueOnce({ from: () => ({ where: async () => [] }) }), // existing reviews
    } as never));
    const ctrl = new ReviewsController(svc);
    const res = makeRes();
    const out = await ctrl.ingest({ userId: 'u1' } as never, res as never, {
      reviews: [sampleReview({ rating_id: '1001' }), sampleReview({ rating_id: '1001' })],
    }, 'key-ok');
    expect(out).toEqual({ accepted: 1, duplicated: 1 });
  });

  it('list handles 404 product, invalid fields/cursor 400, cursor pagination, and Controller ETag/304', async () => {
    const svc = new ReviewsService();

    // Product not found -> 404
    vi.spyOn(db, 'select').mockReturnValueOnce({ from: () => ({ where: async () => [] }) } as never);
    await expect(svc.list('67890', {})).rejects.toThrow(NotFoundException);

    // Invalid fields -> 400
    vi.spyOn(db, 'select').mockReturnValueOnce({ from: () => ({ where: async () => [{ id: 'p1' }] }) } as never);
    await expect(svc.list('67890', { fields: 'unknown_col' })).rejects.toThrow(BadRequestException);

    // Invalid cursor -> 400
    vi.spyOn(db, 'select').mockReturnValueOnce({ from: () => ({ where: async () => [{ id: 'p1' }] }) } as never);
    await expect(svc.list('67890', { cursor: 'not-base64-json' })).rejects.toThrow(BadRequestException);

    // Happy path with filters, sort=oldest, cursor, and next_cursor + ETag 304
    const row1 = { id: '11111111-1111-4111-8111-111111111111', ratingId: 'r1', ratingStar: 5, comment: 'ok1', authorUsername: 'a', ctime: new Date('2026-01-01T00:00:00Z'), hasMedia: true, likeCount: 2, variation: null };
    const row2 = { id: '22222222-2222-4222-8222-222222222222', ratingId: 'r2', ratingStar: 5, comment: 'ok2', authorUsername: 'b', ctime: new Date('2026-01-02T00:00:00Z'), hasMedia: true, likeCount: 0, variation: null };
    const validCursor = Buffer.from(JSON.stringify({ t: '2025-12-31T00:00:00.000Z', id: '33333333-3333-4333-8333-333333333333', sort: 'oldest' })).toString('base64url');

    const mockListDb = () => {
      vi.spyOn(db, 'select')
        .mockReturnValueOnce({ from: () => ({ where: async () => [{ id: 'p1' }] }) } as never)
        .mockReturnValueOnce({ from: () => ({ where: () => ({ orderBy: () => ({ limit: async () => [row1, row2] }) }) }) } as never);
    };

    const ctrl = new ReviewsController(svc);
    mockListDb();
    const res1 = makeRes();
    const page1 = await ctrl.list('67890', { limit: '1', rating_star: '5', has_media: 'true', sort: 'oldest', cursor: validCursor, fields: 'rating_id,comment' }, { headers: {} } as never, res1 as never);
    expect(page1?.data).toEqual([{ rating_id: 'r1', comment: 'ok1' }]);
    expect(page1?.next_cursor).toBeTruthy();
    expect(res1.headers['ETag']).toBeTruthy();
    expect(res1.headers['Cache-Control']).toBe('private, max-age=30');

    // Second call with matching If-None-Match -> 304
    mockListDb();
    const res2 = makeRes();
    const page2 = await ctrl.list('67890', { limit: '1', rating_star: '5', has_media: 'true', sort: 'oldest', cursor: validCursor, fields: 'rating_id,comment' }, { headers: { 'if-none-match': res1.headers['ETag'] } } as never, res2 as never);
    expect(res2.statusCode).toBe(304);
    expect(page2).toBeUndefined();
  });

  it('createAnalysis validates requested_total/product_info/rating_ids, enqueues BullMQ job, and sets Location header', async () => {
    const svc = new ReviewsService();

    // requested_total without rating_ids -> 400
    await expect(svc.createAnalysis('u1', '67890', undefined, { requested_total: 10 })).rejects.toThrow(BadRequestException);

    // Product not found -> 404
    vi.spyOn(db, 'select').mockReturnValueOnce({ from: () => ({ where: async () => [] }) } as never);
    await expect(svc.createAnalysis('u1', '67890', undefined, {})).rejects.toThrow(NotFoundException);

    // product_info mismatch -> 400
    vi.spyOn(db, 'select').mockReturnValueOnce({ from: () => ({ where: async () => [{ id: 'p1', shopId: '12345', itemId: '67890' }] }) } as never);
    await expect(svc.createAnalysis('u1', '67890', undefined, { product_info: { shop_id: '99999', item_id: '67890' } })).rejects.toThrow(BadRequestException);

    // Missing rating_id in DB -> 400
    vi.spyOn(db, 'select').mockReturnValueOnce({ from: () => ({ where: async () => [{ id: 'p1', shopId: '12345', itemId: '67890' }] }) } as never);
    vi.spyOn(db, 'transaction').mockImplementationOnce(async (fn) => fn({
      select: () => ({ from: () => ({ where: async () => [] }) }),
    } as never));
    await expect(svc.createAnalysis('u1', '67890', undefined, { rating_ids: ['1001'] })).rejects.toThrow(BadRequestException);

    // Happy path -> 202 + Location + queue.add
    vi.spyOn(db, 'select').mockReturnValueOnce({ from: () => ({ where: async () => [{ id: 'p1', shopId: '12345', itemId: '67890' }] }) } as never);
    vi.spyOn(db, 'transaction').mockImplementationOnce(async (fn) => fn({
      select: () => ({ from: () => ({ where: async () => [{ star: 5 }] }) }),
      insert: () => ({ values: () => ({ returning: async () => [{ id: 'an-1', status: 'queued' }] }) }),
    } as never));
    const addSpy = vi.spyOn(queue, 'add').mockResolvedValueOnce({} as never);

    const ctrl = new ReviewsController(svc);
    const res = makeRes();
    const out = await ctrl.analyse('67890', { userId: 'u1' } as never, res as never, { rating_ids: ['1001'], product_title: 'Test' }, undefined);
    expect(out).toEqual({ id: 'an-1', status: 'queued' });
    expect(res.headers['Location']).toBe('/api/v1/analyses/an-1');
    expect(addSpy).toHaveBeenCalledOnce();
  });
});
