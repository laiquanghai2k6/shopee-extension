import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpException,
  NotFoundException,
  UnauthorizedException,
  type ArgumentsHost,
  type CallHandler,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { of, lastValueFrom } from 'rxjs';
import {
  Deprecated,
  DeprecationInterceptor,
  ProblemFilter,
  enforceRate,
  redis,
  telemetry,
} from '../src/platform';
import { JwtGuard, parse } from '../src/auth';
import { ArchiveController } from '../src/archive';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function makeRes() {
  const headers: Record<string, unknown> = {};
  const listeners: Record<string, () => void> = {};
  const res = {
    statusCode: 200,
    headers,
    body: undefined as unknown,
    contentType: '',
    setHeader: vi.fn((k: string, v: unknown) => { headers[k] = v; }),
    getHeader: vi.fn((k: string) => headers[k]),
    status: vi.fn(function (this: typeof res, code: number) { res.statusCode = code; return res; }),
    type: vi.fn(function (this: typeof res, t: string) { res.contentType = t; return res; }),
    json: vi.fn((b: unknown) => { res.body = b; }),
    send: vi.fn((b: unknown) => { res.body = b; }),
    on: vi.fn((ev: string, fn: () => void) => { listeners[ev] = fn; }),
    emit: (ev: string) => listeners[ev]?.(),
  };
  return res;
}

describe('Unit · platform.ts (telemetry, ProblemFilter, DeprecationInterceptor, enforceRate)', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('telemetry preserves valid X-Request-Id, generates UUID when missing, and records metrics on finish', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res1 = makeRes();
    const next1 = vi.fn();
    telemetry(
      { headers: { 'x-request-id': 'req-123' }, method: 'GET', baseUrl: '/api/v1', route: { path: '/ping' } } as never,
      res1 as never,
      next1,
    );
    expect(res1.headers['X-Request-Id']).toBe('req-123');
    expect(res1.headers['X-API-Version-Served']).toBe('1');
    expect(next1).toHaveBeenCalledOnce();
    res1.emit('finish');
    expect(logSpy).toHaveBeenCalled();

    const res2 = makeRes();
    telemetry({ headers: { 'x-request-id': 'bad id!!' }, method: 'POST', baseUrl: '' } as never, res2 as never, vi.fn());
    expect(String(res2.headers['X-Request-Id'])).toMatch(/^[0-9a-f-]{36}$/);
    res2.emit('finish');
  });

  it('ProblemFilter formats HttpException statuses and unexpected 500 errors as RFC 9457', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const filter = new ProblemFilter();
    const cases: [unknown, number, string][] = [
      [new BadRequestException('bad'), 400, 'Bad Request'],
      [new UnauthorizedException('unauth'), 401, 'Unauthorized'],
      [new ForbiddenException('forbid'), 403, 'Forbidden'],
      [new NotFoundException('missing'), 404, 'Not Found'],
      [new ConflictException('dup'), 409, 'Conflict'],
      [new GoneException('gone'), 410, 'Gone'],
      [new HttpException('invalid', 422), 422, 'Unprocessable Content'],
      [new HttpException('slow down', 429), 429, 'Too Many Requests'],
      [new Error('boom'), 500, 'Internal Server Error'],
    ];
    for (const [error, expectedStatus, expectedTitle] of cases) {
      const res = makeRes();
      res.headers['X-Request-Id'] = 'rid-1';
      const host = {
        switchToHttp: () => ({
          getResponse: () => res,
          getRequest: () => ({ originalUrl: '/api/v1/test' }),
        }),
      } as unknown as ArgumentsHost;
      filter.catch(error, host);
      expect(res.statusCode).toBe(expectedStatus);
      expect(res.contentType).toBe('application/problem+json');
      expect(res.body).toMatchObject({
        type: 'about:blank',
        title: expectedTitle,
        status: expectedStatus,
        instance: '/api/v1/test',
        request_id: 'rid-1',
      });
    }
    expect(errSpy).toHaveBeenCalledOnce();
  });

  it('DeprecationInterceptor passes through normal routes, adds Sunset/Link headers before sunset, and throws 410 Gone after sunset', async () => {
    const reflector = new Reflector();
    const interceptor = new DeprecationInterceptor(reflector);
    const next: CallHandler = { handle: () => of({ ok: true }) };

    // 1. Non-deprecated handler
    const plain = () => {};
    const resPlain = makeRes();
    const ctxPlain = {
      getHandler: () => plain,
      switchToHttp: () => ({ getResponse: () => resPlain }),
    } as unknown as ExecutionContext;
    expect(await lastValueFrom(interceptor.intercept(ctxPlain, next))).toEqual({ ok: true });
    expect(resPlain.headers['Deprecation']).toBeUndefined();

    // 2. Deprecated with future sunsetDate
    class DemoCtrl {
      @Deprecated('2099-03-01T00:00:00Z', '/api/v2/analyses/:id')
      futureHandler() {}

      @Deprecated('2020-01-01T00:00:00Z', '/api/v2/analyses/:id')
      pastHandler() {}
    }
    const resFuture = makeRes();
    const ctxFuture = {
      getHandler: () => DemoCtrl.prototype.futureHandler,
      switchToHttp: () => ({ getResponse: () => resFuture }),
    } as unknown as ExecutionContext;
    await lastValueFrom(interceptor.intercept(ctxFuture, next));
    expect(resFuture.headers['Deprecation']).toBe('true');
    expect(resFuture.headers['Link']).toBe('</api/v2/analyses/:id>; rel="successor-version"');
    expect(String(resFuture.headers['Sunset'])).toContain('2099');

    // 3. Deprecated after sunsetDate -> 410 Gone
    const resPast = makeRes();
    const ctxPast = {
      getHandler: () => DemoCtrl.prototype.pastHandler,
      switchToHttp: () => ({ getResponse: () => resPast }),
    } as unknown as ExecutionContext;
    expect(() => interceptor.intercept(ctxPast, next)).toThrow(GoneException);
  });

  it('enforceRate allows requests within limit and throws 429 with Retry-After when exceeded', async () => {
    const evalSpy = vi.spyOn(redis, 'eval');
    const res = makeRes();

    evalSpy.mockResolvedValueOnce([1, 60] as never);
    await expect(enforceRate('login:127.0.0.1', 5, 60, res as never)).resolves.toBeUndefined();

    evalSpy.mockResolvedValueOnce([6, 42] as never);
    await expect(enforceRate('login:127.0.0.1', 5, 60, res as never)).rejects.toMatchObject({ status: 429 });
    expect(res.headers['Retry-After']).toBe(42);
  });
});

describe('Unit · auth.ts (parse, JwtGuard) & archive.ts (ArchiveController)', () => {
  const prevSecret = process.env.JWT_SECRET;
  const prevCollector = process.env.COLLECTOR_EXTENSION_ID;
  const prevDir = process.env.RECEIVED_DIR;
  let tempDir = '';

  beforeEach(async () => {
    process.env.JWT_SECRET = 'unit-test-secret-with-at-least-32-characters';
    process.env.COLLECTOR_EXTENSION_ID = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    tempDir = await mkdtemp(join(tmpdir(), 'sra-archive-'));
    process.env.RECEIVED_DIR = tempDir;
  });

  afterEach(async () => {
    process.env.JWT_SECRET = prevSecret;
    process.env.COLLECTOR_EXTENSION_ID = prevCollector;
    process.env.RECEIVED_DIR = prevDir;
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  });

  it('parse returns parsed data on valid input and throws 422 on invalid input', () => {
    const schema = z.strictObject({ n: z.number().int() });
    expect(parse(schema, { n: 5 })).toEqual({ n: 5 });
    expect(() => parse(schema, { n: 'bad' })).toThrow(HttpException);
  });

  it('JwtGuard rejects missing, malformed, and non-account tokens, and accepts valid account JWT', () => {
    const guard = new JwtGuard();
    const makeCtx = (auth?: string) => {
      const req: Record<string, unknown> = { headers: auth ? { authorization: auth } : {} };
      return { req, ctx: { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext };
    };

    expect(() => guard.canActivate(makeCtx().ctx)).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(makeCtx('Bearer invalid.token').ctx)).toThrow(UnauthorizedException);

    const guestToken = jwt.sign({ kind: 'guest' }, process.env.JWT_SECRET!, { subject: 'u1', issuer: 'shopee-reviews-api', expiresIn: '1h' });
    expect(() => guard.canActivate(makeCtx(`Bearer ${guestToken}`).ctx)).toThrow(UnauthorizedException);

    const validToken = jwt.sign({ kind: 'account' }, process.env.JWT_SECRET!, { subject: 'u1', issuer: 'shopee-reviews-api', expiresIn: '1h' });
    const good = makeCtx(`Bearer ${validToken}`);
    expect(guard.canActivate(good.ctx)).toBe(true);
    expect(good.req.userId).toBe('u1');
  });

  it('ArchiveController enforces collector origin, validates rating consistency, and saves JSON', async () => {
    const ctrl = new ArchiveController();
    const origin = `chrome-extension://${process.env.COLLECTOR_EXTENSION_ID}`;
    const validBody = {
      shopid: '123',
      itemid: '456',
      star: 5,
      ratings: [{ shopid: '123', itemid: '456', cmtid: '999', rating_star: 5, comment: 'ok' }],
    };

    await expect(ctrl.archive('https://evil.example', validBody)).rejects.toThrow(ForbiddenException);
    await expect(ctrl.archive(origin, { ...validBody, ratings: [{ shopid: '999', itemid: '456', cmtid: '1', rating_star: 5 }] })).rejects.toThrow(BadRequestException);

    const saved = await ctrl.archive(origin, validBody);
    expect(saved.saved).toBe(1);
    expect(saved.filename).toMatch(/^456_5star_.*\.json$/);
  });
});
