import { resolve } from 'node:path';
import { PactV3, MatchersV3 } from '@pact-foundation/pact';
import { describe, expect, it } from 'vitest';
import { contractFetch, validateApiResponse } from '../../extension/src/api-contract';
import { buildAnalysisSummary } from '../src/analysis-summary';
import type { AiResult } from '../src/analyses';

const id = '11111111-1111-4111-8111-111111111111';
const completedId = '22222222-2222-4222-8222-222222222222';
const review = {
  shop_id: '123', item_id: '456', rating_id: '101', rating_star: 5,
  comment: 'Đóng gói cẩn thận, giao hàng nhanh.', author_username: 'fixture',
  ctime: 1700000000, has_media: false, like_count: 0, variation: null,
};

describe('Extension consumer of backend', () => {
  it('accepts a completed report built by the backend', () => {
    const result: AiResult = {
      sentiment: 'positive', total: 1, skipped: 0,
      counts: { positive: 1, neutral: 0, negative: 0, insufficient: 0 },
      evidence: [{ rating_id: '101', label: 'positive', comment: 'Đóng gói cẩn thận.' }],
      review_warnings: { warning_count: 0,
        reason_counts: { duplicate_text: 0, generic_text: 0, rating_text_mismatch: 0 }, examples: [] },
    };
    const response = JSON.parse(JSON.stringify({
      id, status: 'done', result, chat_available: false, analysis: buildAnalysisSummary(result),
    }));
    expect(validateApiResponse('/analyses/' + id, 'GET', response)).toEqual(response);
  });

  it('exchanges review and analysis data through the extension HTTP client', async () => {
    const pact = new PactV3({
      consumer: 'Shopee extension', provider: 'Shopee backend',
      dir: resolve(__dirname, '../pacts'),
    });
    const interactions = [
      { method: 'POST', path: '/reviews/ingest', body: { reviews: [review] }, status: 200, result: { accepted: 1, duplicated: 0 } },
      { method: 'POST', path: '/products/456/analyses', body: {}, status: 202,
        result: { id: MatchersV3.regex('^[0-9a-f-]{36}$', id), status: 'queued' } },
      { method: 'GET', path: '/analyses/' + id, status: 200,
        result: { id, status: 'queued', result: null, chat_available: false, analysis: null } },
      { method: 'POST', path: '/analyses/' + completedId + '/chat', body: { question: 'Có đủ dữ liệu không?' },
        status: 200, result: { answer: 'Chưa đủ dữ liệu.', evidence: [], mode: 'insufficient', retrieval: 'none' } },
      { method: 'GET', path: '/products/456/recommendation-profile', status: 200,
        result: { profile: null, cached: false } },
    ];
    for (const item of interactions) pact.addInteraction({
      uponReceiving: item.method + ' ' + item.path,
      withRequest: { method: item.method, path: '/api/v1' + item.path,
        headers: { 'Content-Type': 'application/json' }, ...(item.body ? { body: item.body } : {}) },
      willRespondWith: { status: item.status, headers: { 'Content-Type': 'application/json' }, body: item.result },
    });
    await pact.executeTest(async server => {
      for (const item of interactions) {
        const { response, data } = await contractFetch(server.url + '/api/v1' + item.path, item.path, {
          method: item.method, headers: { 'Content-Type': 'application/json' },
          ...(item.body ? { body: JSON.stringify(item.body) } : {}),
        });
        expect(response.status).toBe(item.status);
        expect(data).toBeTruthy();
      }
    });
  }, 30000);
});
