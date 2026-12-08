export const REVIEW_LIMIT_PER_STAR = 1000;
export const ANALYSIS_REVIEW_LIMIT = REVIEW_LIMIT_PER_STAR * 5;

export type AnalysisJob = {
  analysisId: string;
  ratingIds?: string[];
  productTitle?: string;
};
