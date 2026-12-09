import type { AiResult } from './analyses';
import { REVIEW_LIMIT_PER_STAR } from './analysis-input';

const aspects = {
  quality: 'Chất lượng', price: 'Giá', delivery: 'Giao hàng', packaging: 'Đóng gói', shop: 'Shop',
} as const;
const signals = {
  duplicate_text: 'Nội dung trùng nhau',
  rating_text_mismatch: 'Số sao và câu chữ không khớp',
  generic_text: 'Nội dung quá chung chung',
} as const;

export function buildAnalysisSummary(result: AiResult) {
  if (!result.counts) return null;
  const { total: analyzed, skipped, counts, review_filter: filter, report_details: details } = result;
  const sentiment = { ...counts, insufficient: counts.insufficient ?? 0 };
  if (Object.values(sentiment).reduce((sum, value) => sum + value, 0) !== analyzed) return null;
  const skippedEmpty = filter?.empty_count ?? skipped;
  const warnings = result.review_warnings;
  const relevance = result.review_relevance;

  return {
    scope: { collected: analyzed + skipped, analyzed, skippedEmpty, excluded: skipped - skippedEmpty,
      requested: result.requested_total,
      perStarCap: result.requested_total === undefined ? REVIEW_LIMIT_PER_STAR : undefined,
      stars: result.star_counts },
    sentiment,
    aspects: (Object.keys(aspects) as (keyof typeof aspects)[]).map(key => {
      const { positive: pos = 0, neutral: neu = 0, negative: neg = 0 } = result.aspects?.[key]?.counts ?? {};
      return { label: aspects[key], total: pos + neu + neg, pos, neu, neg };
    }),
    productAspects: details?.productAspects ?? [],
    issues: details?.issues ?? [],
    integrity: {
      flagged: warnings?.warning_count ?? 0,
      flaggedBase: analyzed,
      signals: (Object.keys(signals) as (keyof typeof signals)[])
        .map(key => ({ label: signals[key], count: warnings?.reason_counts[key] ?? 0 }))
        .filter(signal => signal.count > 0),
      groups: warnings?.groups ?? [],
    },
    offTopic: relevance?.review_count === analyzed ? relevance.flagged_count : 0,
    samples: details?.samples ?? {
      positive: [...new Set(result.evidence?.filter(row => row.label === 'positive').map(row => row.comment))],
      neutral: [...new Set(result.evidence?.filter(row => row.label === 'neutral').map(row => row.comment))],
      negative: [...new Set(result.evidence?.filter(row => row.label === 'negative').map(row => row.comment))],
      insufficient: [],
    },
  };
}
