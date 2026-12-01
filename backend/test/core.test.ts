import { describe, expect, it } from 'vitest';
import { MockAiClient } from '../src/analyses';
describe('MockAiClient contract', () => {
  it('returns result with evidence rating IDs', async () => {
    const result = await new MockAiClient().analyse([{ rating_id: '900', rating_star: 5, comment: 'Tốt' }]);
    expect(result).toEqual({ sentiment: 'positive', fake_score: 0, evidence: ['900'] });
  });
});
