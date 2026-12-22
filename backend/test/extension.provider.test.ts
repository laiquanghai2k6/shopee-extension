import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { Verifier } from '@pact-foundation/pact';
import { afterAll, beforeAll, describe, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';

const enabled = process.env.VERIFY_EXTENSION_PACT === '1';
describe.skipIf(!enabled)('Extension pact against the backend', () => {
  const namespace = 'pact_extension_' + randomUUID().replaceAll('-', '');
  const id = '11111111-1111-4111-8111-111111111111';
  let admin: Pool;
  let scoped: Pool | undefined;
  let app: INestApplication;
  let baseUrl: string;
  let token: string;
  let createdSchema = false;
  let closeBackend: (() => Promise<unknown>) | undefined;

  beforeAll(async () => {
    if (!process.env.TEST_DATABASE_URL) throw Error('TEST_DATABASE_URL is required');
    admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query('CREATE SCHEMA ' + namespace);
    createdSchema = true;
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set('options', '-c search_path=' + namespace);
    scoped = new Pool({ connectionString: url.toString() });
    for (const file of ['0000_init.sql', '0001_google_accounts.sql', '0002_recommendation_profiles.sql']) {
      const sql = readFileSync(resolve(__dirname, '../drizzle', file), 'utf8')
        .replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;\s*/, '');
      await scoped.query(sql);
    }
    delete process.env.PGHOST;
    process.env.DATABASE_URL = url.toString();
    process.env.JWT_SECRET ||= 'local-contract-fixture-at-least-32-characters';
    const redisUrl = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
    redisUrl.pathname = '/15';
    process.env.REDIS_URL = redisUrl.toString();
    const { NestFactory } = await import('@nestjs/core');
    const { AppModule } = await import('../src/app');
    const { db, pool } = await import('../src/db');
    const { products, analyses } = await import('../src/schema');
    const { redis } = await import('../src/platform');
    const { queue } = await import('../src/reviews');
    closeBackend = async () => {
      await app?.close();
      await queue.close();
      await redis.quit();
      await pool.end();
    };
    vi.spyOn(queue, 'add').mockResolvedValue({} as never);
    app = await NestFactory.create(AppModule, { logger: false });
    app.setGlobalPrefix('api/v1', { exclude: ['livez', 'readyz', 'metrics'] });
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    const registration = await fetch(baseUrl + '/api/v1/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'contract-' + randomUUID() + '@example.com', password: randomUUID() }),
    });
    if (registration.status !== 201) throw Error('Could not create contract fixture: ' + registration.status);
    const account = await registration.json() as { access_token: string; user: { id: string } };
    token = account.access_token;
    const [product] = await db.insert(products).values({ shopId: '123', itemId: '456' }).returning();
    await db.insert(analyses).values({ id, productId: product.id, ownerId: account.user.id });
    await db.insert(analyses).values({
      id: '22222222-2222-4222-8222-222222222222', productId: product.id, ownerId: account.user.id,
      status: 'done', result: { chat_corpus: { reviews: [] } } as never,
    });
    process.env.AI_CHAT_URL = 'http://127.0.0.1:1/contract-ai';
    process.env.AI_SERVICE_TOKEN = 'contract-fixture';
    const originalFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      if (String(input) === process.env.AI_CHAT_URL) {
        return Promise.resolve(Response.json({
          answer: 'Chưa đủ dữ liệu.', evidence: [], mode: 'insufficient', retrieval: 'none',
        }));
      }
      return originalFetch(input, init);
    });
  }, 60000);

  afterAll(async () => {
    try { await closeBackend?.(); }
    finally {
      try { await scoped?.end(); }
      finally {
        try { if (createdSchema) await admin.query('DROP SCHEMA ' + namespace + ' CASCADE'); }
        finally { await admin?.end(); }
      }
    }
  });

  it('verifies the extension interactions with real controllers', async () => {
    await new Verifier({
      provider: 'Shopee backend', providerBaseUrl: baseUrl,
      pactUrls: [resolve(__dirname, '../pacts/Shopee extension-Shopee backend.json')],
      requestFilter: (req, _res, next) => {
        req.headers.authorization = 'Bearer ' + token;
        next();
      },
    }).verifyProvider();
  }, 60000);
});
