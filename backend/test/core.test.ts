import { describe, expect, it, vi } from 'vitest';
import { HttpAiClient } from '../src/analyses';

describe('real AI service contract', () => {
  it('sends the product title and accepts both review exclusions and risk scores', async () => {
    const evidence = [{ rating_id: '900', label: 'positive', comment: 'Sản phẩm tốt' }];
    const emptyAspect = { counts: { negative: 0, neutral: 0, positive: 0, not_mentioned: 1 }, evidence: [] };
    const payload = { sentiment: 'positive', total: 1, skipped: 1,
      counts: { negative: 0, neutral: 0, positive: 1 },
      star_counts: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 2 },
      review_filter: {
        empty_count: 0,
        reason_counts: { different_product: 1, off_topic: 0, order_message: 0 },
        examples: [{ rating_id: '901', comment: 'Màu son đẹp, lên môi mịn', reason: 'different_product' }],
      },
      evidence,
      aspects: {
        price: emptyAspect, delivery: emptyAspect, packaging: emptyAspect, shop: emptyAspect,
        quality: { counts: { negative: 0, neutral: 0, positive: 1, not_mentioned: 0 }, evidence },
      },
      review_warnings: {
        warning_count: 0, reason_counts: { duplicate_text: 0, generic_text: 0, rating_text_mismatch: 0 },
        examples: [],
      },
      review_risk: { model: 'logistic', review_count: 2, flagged_count: 1,
        examples: [{ rating_id: '900', comment: evidence[0].comment, score: .91, reasons: ['near_duplicate'] }] },
      review_relevance: { review_count: 1, flagged_count: 1,
        examples: [{ rating_id: '900', comment: evidence[0].comment, score: .81 }] },
    };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));
    try {
      const rows = [
        { rating_id: '900', rating_star: 5, comment: 'Sản phẩm tốt', ctime: 1796510000, has_media: true },
        { rating_id: '901', rating_star: 5, comment: 'Màu son đẹp, lên môi mịn' },
      ];
      const result = await new HttpAiClient('http://ai-service:9000/analyse', 'secret').analyse(rows, 'Lạp xưởng ăn liền');
      expect(result).toEqual(payload);
      expect(fetchMock).toHaveBeenCalledWith('http://ai-service:9000/analyse', expect.objectContaining({
        method: 'POST', headers: expect.objectContaining({ authorization: 'Bearer secret' }),
        body: JSON.stringify({ reviews: rows, product_title: 'Lạp xưởng ăn liền' }),
      }));
    } finally { fetchMock.mockRestore(); }
  });
});
