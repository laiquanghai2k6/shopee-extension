import type { Rating, Review } from './messages';
const number = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : 0;
export function validRatingId(r: Rating): string | undefined {
  const id = String(r.rating_id ?? r.cmtid ?? '');
  if (/^\d{1,40}$/.test(id) && number(r.ctime) >= 1) return id;
}

export function normalize(shopid: string, itemid: string, ratings: Rating[]): Review[] {
  const seen = new Set<string>();
  return ratings.flatMap(r => {
    const rating_id = validRatingId(r);
    if (!rating_id || seen.has(rating_id)) return [];
    seen.add(rating_id);
    const star = number(r.rating_star);
    if (star < 1 || star > 5 || !Number.isInteger(star)) return [];
    const variation = Array.isArray(r.product_items) ? r.product_items.map((p: Rating) => p.model_name).filter(Boolean).join(', ') : null;
    return [{ shop_id: shopid, item_id: itemid, rating_id, rating_star: star,
      comment: String(r.comment ?? '').slice(0, 5000), author_username: String(r.author_username ?? '').slice(0, 255),
      ctime: Math.floor(number(r.ctime)), has_media: (Array.isArray(r.images) && r.images.length > 0) || (Array.isArray(r.videos) && r.videos.length > 0),
      like_count: Math.max(0, Math.floor(number(r.like_count))), variation: variation ? variation.slice(0, 255) : null }];
  });
}
