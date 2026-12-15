import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ServiceUnavailableException } from '@nestjs/common';

const state = vi.hoisted(() => ({
  dbSelectResults: [] as unknown[][],
  dbUpdateCalls: [] as Array<Record<string, unknown>>,
  dbExecuteOk: true,
  redisPingOk: true,
  aiResult: {
    sentiment: 'positive', total: 2, skipped: 0,
    counts: { negative: 0, neutral: 0, positive: 2, insufficient: 0 }, evidence: [],
    review_warnings: {
      warning_count: 0,
      reason_counts: { duplicate_text: 0, generic_text: 0, rating_text_mismatch: 0 },
      examples: [],
    },
  } as Record<string, unknown>,
  aiShouldFail: false,
  processor: null as ((job: any) => Promise<void>) | null,
  failedHandler: null as ((job: any, err: Error) => void) | null,
}));

vi.mock('bullmq', () => ({
  Worker: class {
    constructor(_name: string, processor: (job: any) => Promise<void>) {
      state.processor = processor;
    }
    on(event: string, cb: (job: any, err: Error) => void) {
      if (event === 'failed') state.failedHandler = cb;
      return this;
    }
    close = vi.fn().mockResolvedValue(undefined);
  },
  Queue: class {
    add = vi.fn().mockResolvedValue(undefined);
  },
}));

vi.mock('../src/db', () => {
  const makeChain = () => {
    const chain: Record<string, any> = {};
    for (const m of ['from', 'where', 'orderBy', 'limit']) chain[m] = vi.fn(() => chain);
    chain.then = (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
      Promise.resolve(state.dbSelectResults.shift() ?? []).then(resolve, reject);
    return chain;
  };
  return {
    db: {
      execute: vi.fn(async () => {
        if (!state.dbExecuteOk) throw new Error('db down');
        return { rows: [1] };
      }),
      select: vi.fn(() => makeChain()),
      update: vi.fn(() => ({
        set: vi.fn((vals: Record<string, unknown>) => {
          state.dbUpdateCalls.push(vals);
          return { where: vi.fn().mockResolvedValue(undefined) };
        }),
      })),
      insert: vi.fn(() => ({
        values: vi.fn(() => ({ onConflictDoUpdate: vi.fn().mockResolvedValue(undefined) })),
      })),
    },
    pool: { end: vi.fn().mockResolvedValue(undefined) },
  };
});

vi.mock('ioredis', () => ({
  default: class {
    ping = vi.fn(async () => {
      if (!state.redisPingOk) throw new Error('redis down');
      return 'PONG';
    });
    quit = vi.fn().mockResolvedValue('OK');
  },
}));

vi.mock('../src/platform', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/platform')>();
  return {
    ...actual,
    redis: {
      ping: vi.fn(async () => {
        if (!state.redisPingOk) throw new Error('redis down');
        return 'PONG';
      }),
      quit: vi.fn().mockResolvedValue('OK'),
    },
  };
});

vi.mock('../src/analyses', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/analyses')>();
  return {
    ...actual,
    HttpAiClient: class {
      analyse = vi.fn(async () => {
        if (state.aiShouldFail) throw new Error('AI timeout');
        return state.aiResult;
      });
    },
  };
});

import { AppModule } from '../src/app';

describe('Unit · AppModule / SystemController (app.ts)', () => {
  beforeEach(() => {
    state.dbExecuteOk = true;
    state.redisPingOk = true;
  });

  it('exposes /livez, /readyz (200 & 503), and /metrics', async () => {
    const controllers: any[] = Reflect.getMetadata('controllers', AppModule) ?? [];
    const SystemController = controllers[0];
    const ctrl = new SystemController();

    expect(ctrl.live()).toEqual({ status: 'ok' });
    await expect(ctrl.ready()).resolves.toEqual({ status: 'ok' });

    state.dbExecuteOk = false;
    await expect(ctrl.ready()).rejects.toBeInstanceOf(ServiceUnavailableException);

    state.dbExecuteOk = true;
    state.redisPingOk = false;
    await expect(ctrl.ready()).rejects.toBeInstanceOf(ServiceUnavailableException);

    let contentType = '';
    let body = '';
    const res = {
      type(t: string) { contentType = t; return this; },
      send(b: string) { body = b; return this; },
    };
    await ctrl.metrics(res as any);
    expect(contentType).toContain('text/plain');
    expect(body).toContain('http_requests_total');
  });
});

describe('Unit · BullMQ Analysis Worker (worker.ts)', () => {
  afterEach(() => vi.unstubAllGlobals());

  beforeEach(() => {
    state.dbSelectResults = [];
    state.dbUpdateCalls = [];
    state.aiShouldFail = false;
  });

  it('requires AI_SERVICE_URL and AI_SERVICE_TOKEN on startup', async () => {
    const prevUrl = process.env.AI_SERVICE_URL;
    const prevTok = process.env.AI_SERVICE_TOKEN;
    delete process.env.AI_SERVICE_URL;
    delete process.env.AI_SERVICE_TOKEN;
    vi.resetModules();
    await expect(import('../src/worker')).rejects.toThrow('AI_SERVICE_URL and AI_SERVICE_TOKEN are required');
    if (prevUrl) process.env.AI_SERVICE_URL = prevUrl;
    if (prevTok) process.env.AI_SERVICE_TOKEN = prevTok;
  });

  it('processes jobs (skip missing/done, ratingIds path, star-bucket path, retry/failed transitions)', async () => {
    process.env.AI_SERVICE_URL = 'http://ai-service:9000';
    process.env.AI_SERVICE_TOKEN = 'test-token';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ embedding: [0.1, 0.2] }) }));
    vi.resetModules();
    await import('../src/worker');
    expect(state.processor).toBeTypeOf('function');

    // 1. Missing analysis or already done -> no-op
    state.dbSelectResults.push([]);
    await state.processor!({ data: { analysisId: 1 }, attemptsMade: 0, opts: { attempts: 2 } });
    expect(state.dbUpdateCalls).toHaveLength(0);

    state.dbSelectResults.push([{ id: 2, productId: 10, status: 'done' }]);
    await state.processor!({ data: { analysisId: 2 }, attemptsMade: 0, opts: { attempts: 2 } });
    expect(state.dbUpdateCalls).toHaveLength(0);

    // 2. Success with explicit ratingIds
    state.dbSelectResults.push(
      [{ id: 3, productId: 10, status: 'queued' }],
      [{ rating_id: '101', rating_star: 5, comment: 'Rất tốt', ctime: new Date('2026-12-01T00:00:00Z'), has_media: false, like_count: 1 }],
    );
    await state.processor!({
      data: { analysisId: 3, ratingIds: ['101'], productTitle: 'Áo thun', requestedTotal: 1 },
      attemptsMade: 0,
      opts: { attempts: 2 },
    });
    expect(state.dbUpdateCalls[0]).toEqual({ status: 'running' });
    expect(state.dbUpdateCalls[1]).toMatchObject({ status: 'done' });

    // 3. Incomplete ratingIds set -> retryable ('queued') when attempts remain
    state.dbUpdateCalls = [];
    state.dbSelectResults.push(
      [{ id: 4, productId: 10, status: 'queued' }],
      [], // 0 rows vs 1 expected
    );
    await expect(
      state.processor!({ data: { analysisId: 4, ratingIds: ['999'] }, attemptsMade: 0, opts: { attempts: 2 } }),
    ).rejects.toThrow('incomplete');
    expect(state.dbUpdateCalls[1]).toEqual({ status: 'queued' });

    // 4. Success without ratingIds (fetches 5 star buckets)
    state.dbUpdateCalls = [];
    state.dbSelectResults.push(
      [{ id: 5, productId: 10, status: 'queued' }],
      [], [], [], [],
      [{ rating_id: '501', rating_star: 5, comment: 'Đẹp', ctime: new Date('2026-12-02T00:00:00Z'), has_media: true, like_count: 0 }],
    );
    await state.processor!({ data: { analysisId: 5, productTitle: 'Áo sơ mi' }, attemptsMade: 0, opts: { attempts: 1 } });
    expect(state.dbUpdateCalls[1]).toMatchObject({ status: 'done' });

    // 5. AI failure on final attempt -> marks status 'failed'
    state.dbUpdateCalls = [];
    state.aiShouldFail = true;
    state.dbSelectResults.push([{ id: 6, productId: 10, status: 'queued' }], [], [], [], [], []);
    await expect(
      state.processor!({ data: { analysisId: 6 }, attemptsMade: 0, opts: { attempts: 1 } }),
    ).rejects.toThrow('AI timeout');
    expect(state.dbUpdateCalls[1]).toEqual({ status: 'failed' });

    // 6. Worker 'failed' listener logs structured error
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.failedHandler?.({ id: 'job-6' }, new Error('AI timeout'));
    expect(errSpy).toHaveBeenCalledWith(JSON.stringify({ job_id: 'job-6', error: 'AI timeout' }));
    errSpy.mockRestore();
  });
});
