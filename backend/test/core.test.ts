import { describe, expect, it, vi } from 'vitest';
import { HttpAiClient } from '../src/analyses';

describe('real AI service contract', () => {
  it('sends review text and accepts a sentiment result without a fake-review score', async () => {
    const payload = { sentiment: 'positive', total: 1, skipped: 0,
      counts: { negative: 0, neutral: 0, positive: 1 },
      evidence: [{ rating_id: '900', label: 'positive', comment: 'Sản phẩm tốt' }] };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));
    try {
      const result = await new HttpAiClient('http://ai-service:9000/analyse', 'secret').analyse([
        { rating_id: '900', rating_star: 5, comment: 'Sản phẩm tốt' },
      ]);
      expect(result).toEqual(payload);
      expect(fetchMock).toHaveBeenCalledWith('http://ai-service:9000/analyse', expect.objectContaining({
        method: 'POST', headers: expect.objectContaining({ authorization: 'Bearer secret' }),
      }));
    } finally { fetchMock.mockRestore(); }
  });
});
