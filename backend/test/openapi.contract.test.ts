import 'reflect-metadata';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app';
import { db } from '../src/db';
import { ProblemFilter, redis } from '../src/platform';
import { responseValidator } from './contracts/openapi';

vi.mock('../src/db', () => ({ db: { execute: vi.fn() } }));
vi.mock('bullmq', () => ({ Queue: class {} }));
const systemController = Reflect.getMetadata('controllers', AppModule)[0];
@Module({ controllers: [systemController] })
class ContractSystemModule {}

describe('OpenAPI provider response contracts', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await NestFactory.create(ContractSystemModule, { logger: false });
    app.useGlobalFilters(new ProblemFilter());
    await app.init();
  });
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(db.execute).mockResolvedValue([] as never);
    vi.spyOn(redis, 'ping').mockResolvedValue('PONG');
  });
  afterAll(async () => { await app?.close(); });

  it.each(['/livez', '/readyz'])('validates %s against the OpenAPI response', async path => {
    const response = await request(app.getHttpServer()).get(path).expect(200).expect('Content-Type', /json/);
    const validate = responseValidator(path, 'get', 200, 'application/json');
    expect(validate(response.body), JSON.stringify(validate.errors)).toBe(true);
  });

  it('rejects changed types, missing fields and undeclared fields', () => {
    const validate = responseValidator('/livez', 'get', 200, 'application/json');
    for (const body of [{ status: 1 }, {}, { status: 'ok', unexpected: true }]) {
      expect(validate(body)).toBe(false);
    }
  });

  it('validates the metrics response against the text schema', async () => {
    const response = await request(app.getHttpServer()).get('/metrics').expect(200);
    const validate = responseValidator('/metrics', 'get', 200, 'text/plain');
    expect(validate(response.text), JSON.stringify(validate.errors)).toBe(true);
  });

  it('validates the readiness failure response against the referenced schema', async () => {
    vi.mocked(db.execute).mockRejectedValueOnce(new Error('fixture failure'));
    const response = await request(app.getHttpServer()).get('/readyz').expect(503);
    const validate = responseValidator('/readyz', 'get', 503, 'application/problem+json');
    expect(validate(response.body), JSON.stringify(validate.errors)).toBe(true);
  });
});
