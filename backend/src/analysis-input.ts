import { z } from 'zod';

export const REVIEW_LIMIT_PER_STAR = 1000;
export const ANALYSIS_REVIEW_LIMIT = REVIEW_LIMIT_PER_STAR * 5;

const productId = z.string().regex(/^\d{1,40}$/);
const price = z.number().nonnegative();
export const productInfoSchema = z.strictObject({
  shop_id: productId,
  item_id: productId,
  title: z.string().trim().min(1).max(500).optional(),
  description: z.string().trim().min(1).max(6000).optional(),
  options: z.array(z.string().trim().min(1).max(160)).max(50).optional(),
  price_vnd: price.optional(),
  max_price_vnd: price.optional(),
  rating: z.number().min(0).max(5).optional(),
  rating_count: z.number().int().nonnegative().optional(),
  star_counts: z.record(z.enum(['1', '2', '3', '4', '5']), z.number().int().nonnegative()).optional(),
  sold: z.string().trim().min(1).max(80).optional(),
  stock: z.number().int().nonnegative().optional(),
}).refine(info => info.max_price_vnd === undefined ||
  (info.price_vnd !== undefined && info.max_price_vnd >= info.price_vnd), 'Invalid product price range');
export type ProductInfo = z.infer<typeof productInfoSchema>;

export type AnalysisJob = {
  analysisId: string;
  ratingIds?: string[];
  requestedTotal?: number;
  productTitle?: string;
  productInfo?: ProductInfo;
};
