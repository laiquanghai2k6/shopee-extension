import test from 'node:test';
import assert from 'node:assert/strict';
import { validateApiResponse } from '../src/api-contract.ts';

const id = '11111111-1111-4111-8111-111111111111';
test('accepts the documented responses for extension workflows', () => {
  for (const [path, method, body] of [
    ['/reviews/ingest', 'POST', { accepted: 1, duplicated: 0 }],
    ['/products/456/analyses', 'POST', { id, status: 'queued' }],
    ['/analyses/' + id, 'GET', { id, status: 'queued', result: null, chat_available: false, analysis: null }],
    ['/analyses/' + id + '/chat', 'POST', { answer: 'Chưa đủ dữ liệu', evidence: [], mode: 'insufficient', retrieval: 'none' }],
    ['/products/456/recommendation-profile?sample_count=2', 'GET', { profile: null, cached: false }],
  ]) assert.deepEqual(validateApiResponse(path, method, body), body);
});

test('rejects malformed successful responses', () => {
  assert.throws(() => validateApiResponse('/reviews/ingest', 'POST', { accepted: '1', duplicated: 0 }));
  assert.throws(() => validateApiResponse('/products/456/analyses', 'POST', { status: 'queued' }));
  assert.throws(() => validateApiResponse('/products/456/recommendation-profile', 'GET', { cached: false }));
});
