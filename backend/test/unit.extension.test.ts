import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalize, validRatingId } from '../../extension/src/normalize';
import { sendExtensionMessage } from '../../extension/src/runtime';

describe('Unit · Chrome Extension normalize.ts', () => {
  it('validRatingId accepts numeric rating_id or cmtid with valid ctime', () => {
    expect(validRatingId({ rating_id: 123456, ctime: 1700000000 })).toBe('123456');
    expect(validRatingId({ cmtid: '987654', ctime: 1700000000 })).toBe('987654');
    expect(validRatingId({ rating_id: 'abc', ctime: 1700000000 })).toBeUndefined();
    expect(validRatingId({ rating_id: '123', ctime: 0 })).toBeUndefined();
  });

  it('normalize deduplicates, filters invalid stars, extracts variation & media', () => {
    const result = normalize('100', '200', [
      {
        rating_id: '1',
        rating_star: 5,
        comment: 'Vải mát, giao nhanh',
        author_username: 'buyer_a',
        ctime: 1700000001.8,
        images: ['img1.jpg'],
        like_count: 3,
        product_items: [{ model_name: 'Đen, L' }],
      },
      // duplicate rating_id -> skipped
      { rating_id: '1', rating_star: 5, comment: 'Trùng', ctime: 1700000002 },
      // invalid star -> skipped
      { rating_id: '2', rating_star: 6, comment: 'Sao sai', ctime: 1700000003 },
      { rating_id: '3', rating_star: 4.5, comment: 'Sao lẻ', ctime: 1700000004 },
      // valid with video & negative like_count clamped to 0
      {
        cmtid: '4',
        rating_star: 1,
        comment: 'Hàng lỗi',
        ctime: 1700000005,
        videos: [{ id: 'v1' }],
        like_count: -5,
      },
    ]);

    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({
      shop_id: '100',
      item_id: '200',
      rating_id: '1',
      rating_star: 5,
      comment: 'Vải mát, giao nhanh',
      author_username: 'buyer_a',
      ctime: 1700000001,
      has_media: true,
      like_count: 3,
      variation: 'Đen, L',
    });
    expect(result[1]).toMatchObject({
      rating_id: '4',
      rating_star: 1,
      has_media: true,
      like_count: 0,
      variation: null,
    });
  });
});

describe('Unit · Chrome Extension runtime.ts', () => {
  afterEach(() => {
    delete (globalThis as any).chrome;
  });

  it('throws friendly reload error when chrome.runtime is unavailable or invalidated', async () => {
    await expect(sendExtensionMessage({ type: 'PING' })).rejects.toThrow('Tiện ích đã mất kết nối');

    (globalThis as any).chrome = {
      runtime: {
        id: 'ext-1',
        sendMessage: vi.fn().mockRejectedValue(new Error('Extension context invalidated.')),
      },
    };
    await expect(sendExtensionMessage({ type: 'PING' })).rejects.toThrow('Tiện ích đã mất kết nối');
  });

  it('resolves response on success and rethrows unrelated runtime errors', async () => {
    (globalThis as any).chrome = {
      runtime: {
        id: 'ext-1',
        sendMessage: vi.fn().mockResolvedValue({ ok: true }),
      },
    };
    await expect(sendExtensionMessage({ type: 'PING' })).resolves.toEqual({ ok: true });

    (globalThis as any).chrome.runtime.sendMessage = vi.fn().mockRejectedValue(new Error('Network error'));
    await expect(sendExtensionMessage({ type: 'PING' })).rejects.toThrow('Network error');
  });
});
