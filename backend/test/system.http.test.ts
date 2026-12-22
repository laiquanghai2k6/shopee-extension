import 'reflect-metadata';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app';
import { redis, ProblemFilter } from '../src/platform';
import { db } from '../src/db';

vi.mock('../src/db', () => ({ db: { execute: vi.fn() } }));
vi.mock('bullmq', () => ({ Queue: class {} }));

// Mount only the system controller for HTTP serialization checks.
const systemController = Reflect.getMetadata('controllers', AppModule)[0];
@Module({ controllers: [systemController] })
class SystemTestModule {}

describe('System HTTP responses', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await NestFactory.create(SystemTestModule, { logger: false });
    app.useGlobalFilters(new ProblemFilter());
    await app.init();
  });
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(db.execute).mockResolvedValue([] as never);
    vi.spyOn(redis, 'ping').mockResolvedValue('PONG');
  });
  afterAll(async () => { await app?.close(); });

  it('returns JSON with the expected shape for liveness and readiness', async () => {
    for (const path of ['/livez', '/readyz']) {
      const response = await request(app.getHttpServer()).get(path).expect(200).expect('Content-Type', /application\/json/);
      expect(response.body).toEqual({ status: 'ok' });
    }
  });

  it('returns a problem response when a dependency is unavailable', async () => {
    vi.mocked(db.execute).mockRejectedValueOnce(new Error('fixture failure'));
    const response = await request(app.getHttpServer()).get('/readyz').expect(503);
    expect(response.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(response.body.status).toBe(503);
  });

  it('serves metrics with a text content type', async () => {
    const response = await request(app.getHttpServer()).get('/metrics').expect(200);
    expect(response.headers['content-type']).toMatch(/text\/plain/);
    expect(response.text).toContain('http_requests_total');
  });
});
