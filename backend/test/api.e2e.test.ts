import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { NestFactory, type INestApplication } from '@nestjs/core';
import request from 'supertest';
import { AppModule } from '../src/app';
import { db, pool } from '../src/db';
import { redis } from '../src/platform';
import { eq } from 'drizzle-orm';
import { analyses, products } from '../src/schema';

let app: INestApplication;
let token = '';
let secondToken = '';
let itemId = '';
const email = () => `test-${crypto.randomUUID()}@example.com`;
const credentials = () => ({ email: email(), password: 'example-password-123' });
beforeAll(async () => {
  if (!process.env.DATABASE_URL || !process.env.REDIS_URL || !process.env.JWT_SECRET) throw Error('E2E requires database, Redis and JWT_SECRET');
  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1', { exclude: ['livez', 'readyz', 'metrics'] });
  await app.init();
});
afterAll(async () => { await app?.close(); await pool.end(); await redis.quit(); });

describe('API end-to-end', () => {
  it('registers, logs in, rejects invalid credentials', async () => {
    const creds = credentials();
    const created = await request(app.getHttpServer()).post('/api/v1/auth/register').send(creds).expect(201);
    token = created.body.access_token;
    expect(created.body.user.passwordHash).toBeUndefined();
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login').send(creds).expect(200);
    expect(login.body.access_token).toBeTruthy();
    const other = await request(app.getHttpServer()).post('/api/v1/auth/register').send(credentials()).expect(201);
    secondToken = other.body.access_token;
    await request(app.getHttpServer()).post('/api/v1/auth/login').send({ ...creds, password: 'wrong-password' }).expect(401);
  });
  it('validates ingest, deduplicates and paginates real rows', async () => {
    itemId = String(Date.now());
    const review = (rating_id: string, ctime: number) => ({ shop_id: '123', item_id: itemId, rating_id, rating_star: 5, comment: 'good', author_username: 'buyer', ctime, has_media: false, like_count: 0, variation: null });
    const rows = [review(String(Date.now()) + '1', 1760000001), review(String(Date.now()) + '2', 1760000002)];
    await request(app.getHttpServer()).post('/api/v1/reviews/ingest').send({ reviews: rows }).expect(401);
    await request(app.getHttpServer()).post('/api/v1/reviews/ingest').set('Authorization', `Bearer ${token}`).send({ reviews: [rows[0], rows[0]] }).expect(202).expect(r => expect(r.body).toEqual({ accepted: 1, duplicated: 1 }));
    await request(app.getHttpServer()).post('/api/v1/reviews/ingest').set('Authorization', `Bearer ${token}`).send({ reviews: rows }).expect(202).expect(r => expect(r.body).toEqual({ accepted: 1, duplicated: 1 }));
    const first = await request(app.getHttpServer()).get(`/api/v1/products/${itemId}/reviews?limit=1&fields=rating_id,comment`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(first.body.data).toHaveLength(1); expect(first.body.next_cursor).toBeTruthy();
    expect(Object.keys(first.body.data[0])).toEqual(['rating_id', 'comment']);
    const second = await request(app.getHttpServer()).get(`/api/v1/products/${itemId}/reviews?limit=1&cursor=${first.body.next_cursor}`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(second.body.data[0].rating_id).not.toBe(first.body.data[0].rating_id);
    await request(app.getHttpServer()).post('/api/v1/reviews/ingest').set('Authorization', `Bearer ${token}`).send({ reviews: [rows[0], { ...rows[1], unexpected: 1 }] }).expect(422);
  });
  it('keeps analyses private and returns Location', async () => {
    const made = await request(app.getHttpServer()).post(`/api/v1/products/${itemId}/analyses`).set('Authorization', `Bearer ${token}`).expect(202);
    expect(made.headers.location).toBe(`/api/v1/analyses/${made.body.id}`);
    await request(app.getHttpServer()).get(made.headers.location).set('Authorization', `Bearer ${secondToken}`).expect(403);
    await request(app.getHttpServer()).get(made.headers.location).set('Authorization', `Bearer ${token}`).expect(200);
  });
  it('rejects anonymous sessions and previously issued guest tokens', async () => {
    await request(app.getHttpServer()).post('/api/v1/auth/guest-sessions').send({}).expect(404);
    const legacyGuest = jwt.sign({}, process.env.JWT_SECRET!, { subject: crypto.randomUUID(), expiresIn: '7d', issuer: 'shopee-reviews-api' });
    await request(app.getHttpServer()).get(`/api/v1/products/${itemId}/reviews?limit=1`).set('Authorization', `Bearer ${legacyGuest}`).expect(401);
  });
  it('creates a Google account from a verified token, then signs in with its sub', async () => {
    const oldClientId = process.env.GOOGLE_CLIENT_ID;
    process.env.GOOGLE_CLIENT_ID = 'extension-client.apps.googleusercontent.com';
    const googleEmail = email();
    const googleSub = crypto.randomUUID();
    const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async url =>
      new Response(JSON.stringify(String(url).includes('tokeninfo')
        ? { audience: process.env.GOOGLE_CLIENT_ID, expires_in: '3500', scope: 'openid email' }
        : { sub: googleSub, email: googleEmail, email_verified: true }), { status: 200 }));
    try {
      const first = await request(app.getHttpServer()).post('/api/v1/auth/google').send({ access_token: 'google-access-token' }).expect(200);
      const second = await request(app.getHttpServer()).post('/api/v1/auth/google').send({ access_token: 'google-access-token' }).expect(200);
      expect(second.body.user.id).toBe(first.body.user.id);
      await request(app.getHttpServer()).get(`/api/v1/products/${itemId}/reviews?limit=1`).set('Authorization', `Bearer ${first.body.access_token}`).expect(200);
      await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: googleEmail, password: 'example-password-123' }).expect(401);
      mock.mockImplementation(async url => new Response(JSON.stringify(String(url).includes('tokeninfo')
        ? { audience: 'another-client', expires_in: '3500', scope: 'openid email' }
        : { sub: googleSub, email: googleEmail, email_verified: true }), { status: 200 }));
      await request(app.getHttpServer()).post('/api/v1/auth/google').send({ access_token: 'wrong-client' }).expect(401);
    } finally { mock.mockRestore(); if (oldClientId === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = oldClientId; }
  });
  it('limits login by IP with Retry-After', async () => {
    const body = { email: email(), password: 'wrong-password' };
    let throttled = false;
    for (let i = 0; i < 9; i++) {
      const result = await request(app.getHttpServer()).post('/api/v1/auth/login').send(body);
      if (result.status === 429) { expect(result.headers['retry-after']).toBeTruthy(); throttled = true; break; }
    }
    expect(throttled).toBe(true);
  });
});
