import { describe, expect, it, vi } from 'vitest';
import { reviewDto, ReviewsService } from '../src/reviews';

vi.mock('bullmq', () => ({ Queue: class {} }));
vi.mock('../src/db', () => ({ db: {} }));

const review = {
  shop_id: '123', item_id: '456', rating_id: '789', rating_star: 5,
  comment: 'Đóng gói tốt', author_username: 'tester', ctime: 1700000000,
  has_media: true, like_count: 0, variation: null,
};

describe('Review input contract', () => {
  it('accepts the complete review shape, including nullable variation', () => {
    expect(reviewDto.parse(review)).toEqual(review);
  });

  it.each([
    ['missing comment', { ...review, comment: undefined }],
    ['string rating', { ...review, rating_star: '5' }],
    ['rating outside range', { ...review, rating_star: 6 }],
    ['invalid timestamp', { ...review, ctime: 0 }],
    ['negative likes', { ...review, like_count: -1 }],
    ['invalid media flag', { ...review, has_media: 'true' }],
    ['unexpected field', { ...review, extra: true }],
  ])('rejects %s', (_label, value) => {
    expect(reviewDto.safeParse(value).success).toBe(false);
  });

  it('rejects mixed products and invalid pagination before querying the database', async () => {
    const service = new ReviewsService();
    await expect(service.ingest('fixture', { reviews: [review, { ...review, item_id: '999' }] }, undefined))
      .rejects.toMatchObject({ status: 422 });
    await expect(service.list('456', { limit: '0' })).rejects.toMatchObject({ status: 422 });
  });
});
