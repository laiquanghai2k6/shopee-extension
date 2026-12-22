import { afterEach, describe, expect, it, vi } from 'vitest';
import { db } from '../src/db';
import { RecommendationProfilesController } from '../src/recommendation-profiles';

vi.mock('../src/db', () => ({ db: { select: vi.fn() } }));
vi.mock('../src/auth', () => ({
  JwtGuard: class {},
  parse: (schema: { parse: (value: unknown) => unknown }, value: unknown) => schema.parse(value),
}));

const now = new Date('2026-12-22T12:00:00.000Z');
const day = 86_400_000;

function mockProfile(age: number | null) {
  const row = age === null ? [] : [{
    profile: { version: 1, scope: { requested: 1 } },
    embedding: [0.1], sampledCount: 1, sourceReviewCount: 100,
    generatedAt: new Date(now.getTime() - age),
  }];
  vi.mocked(db.select)
    .mockReturnValueOnce({ from: () => ({ where: async () => [{ id: 'product' }] }) } as never)
    .mockReturnValueOnce({ from: () => ({ where: async () => row }) } as never);
}

describe('Recommendation profile cache', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it.each([
    [null, false],
    [14 * day, true],
    [14 * day + 1, false],
  ])('handles cache age %s milliseconds', async (age, cached) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    mockProfile(age);
    const result = await new RecommendationProfilesController().getProfile('123', undefined, undefined);
    expect(result.cached).toBe(cached);
    if (!cached) expect(result.profile).toBeNull();
    if (age !== null) expect(result).toMatchObject({ generated_at: new Date(now.getTime() - age).toISOString() });
  });
});
