import { resolve } from 'node:path';
import { PactV3 } from '@pact-foundation/pact';
import { describe, expect, it } from 'vitest';
import { HttpAiClient } from '../src/analyses';

describe('Backend consumer of AI analysis', () => {
  it('sends a review and reads the analysis result', async () => {
    const pact = new PactV3({
      consumer: 'Shopee backend',
      provider: 'Shopee AI service',
      dir: resolve(__dirname, '../pacts'),
    });
    const review = { rating_id: '101', rating_star: 5, comment: 'Đóng gói rất tốt, giao nhanh.' };
    const result = {
      sentiment: 'positive', total: 1, skipped: 0,
      counts: { negative: 0, neutral: 0, positive: 1, insufficient: 0 },
      evidence: [{ rating_id: '101', label: 'positive', comment: review.comment }],
      review_warnings: {
        warning_count: 0,
        reason_counts: { duplicate_text: 0, generic_text: 0, rating_text_mismatch: 0 },
        examples: [],
      },
    };
    pact.uponReceiving('an analysis of one review')
      .withRequest({
        method: 'POST', path: '/analyse',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer contract-fixture' },
        body: { reviews: [review] },
      })
      .willRespondWith({ status: 200, headers: { 'Content-Type': 'application/json' }, body: result });
    await pact.executeTest(async server => {
      const client = new HttpAiClient(server.url + '/analyse', 'contract-fixture');
      expect(await client.analyse([review])).toEqual(result);
    });
  }, 30000);
});
