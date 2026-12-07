export const ANALYSIS_REVIEW_LIMIT = 500;

export type AnalysisJob = {
  analysisId: string;
  ratingIds?: string[];
  productTitle?: string;
};
