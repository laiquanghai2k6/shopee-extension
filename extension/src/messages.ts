export type Rating = Record<string, unknown>;
export const ANALYSIS_REVIEW_LIMIT = 5000;
export const COLLECTOR_REVIEW_LIMIT = 1000;
export type Review = { shop_id: string; item_id: string; rating_id: string; rating_star: number; comment: string; author_username: string; ctime: number; has_media: boolean; like_count: number; variation: string | null };
export type StarFilter = 0 | 1 | 2 | 3 | 4 | 5;
export type ProductInfo = {
  shop_id: string;
  item_id: string;
  title?: string;
  description?: string;
  options?: string[];
  price_vnd?: number;
  max_price_vnd?: number;
  rating?: number;
  rating_count?: number;
  star_counts?: Record<string, number>;
  sold?: string;
  stock?: number;
};
export type ProductCapture = { type: 'SRA_PRODUCT'; product: ProductInfo };
export type Recommendation = { shop_id: string; item_id: string; title: string; image?: string; price_vnd?: number; rating?: number; rating_count?: number; star_counts?: Record<string, number>; sold?: string };
export type PageRequest = { type: 'SRA_FETCH'; channel: 'analyser' | 'collector' | 'suggestion'; shopid: string; itemid: string; max: number; star: StarFilter; offset?: number; requestId?: string };
export type PageResult = { type: 'SRA_RESULT'; channel: 'analyser' | 'collector' | 'suggestion'; shopid: string; itemid: string; star: StarFilter; requestId?: string } &
  ({ ok: true; ratings: Rating[]; nextOffset?: number } | { ok: false; error: string });
export type RecommendationCapture = { type: 'SRA_RECOMMENDATIONS'; recommendations: Recommendation[] };
export type PdpRecommendation = Recommendation & { is_ad?: boolean; is_virtual?: boolean; shop_name?: string };
export type PdpRecommendationCapture = { type: 'SRA_PDP_RECOMMENDATIONS'; recommendations: PdpRecommendation[] };
export type ChatAnswer = {
  answer: string;
  evidence: { rating_id: string; rating_star: number | null; comment: string }[];
  product_evidence?: { id: string; text: string }[];
  mode: 'llm' | 'extractive' | 'statistics' | 'insufficient' | 'product';
};
export type ExtensionMessage = { type: 'SEND_REVIEWS'; shopid: string; itemid: string; star: StarFilter; ratings: Rating[] } | { type: 'LOGIN' | 'REGISTER'; email: string; password: string } | { type: 'GOOGLE_LOGIN' } | { type: 'ENSURE_SESSION' } | { type: 'ANALYSE' | 'ANALYSE_RECOMMENDATION'; itemid: string; ratingIds?: string[]; requestedTotal?: number; productTitle?: string; productInfo?: ProductInfo; requestId?: string } | { type: 'GET_RECOMMENDATION_PROFILE'; itemid: string; ratingCount?: number; sampleCount?: number } | { type: 'GET_ANALYSIS' | 'OPEN_POPUP'; id: string } | { type: 'ASK_REVIEWS'; id: string; question: string };
