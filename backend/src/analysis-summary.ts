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

export function buildReviewDigest(result: AiResult) {
  if (!result.counts) return null;
  const labels = {
    quality: 'Chất lượng', price: 'Giá', delivery: 'Giao hàng',
    packaging: 'Đóng gói', shop: 'Shop',
  } as const;
  const topics = Object.entries(labels).map(([key, label]) => {
    const data = result.aspects?.[key as keyof typeof labels];
    const counts = data?.counts;
    return {
      key, label,
      counts: {
        positive: counts?.positive ?? 0,
        neutral: counts?.neutral ?? 0,
        negative: counts?.negative ?? 0,
        not_mentioned: counts?.not_mentioned ?? 0,
      },
      evidence: (data?.evidence ?? []).slice(0, 2).map(({ rating_id, label: sentiment, comment }) => ({
        rating_id, sentiment, comment: comment.slice(0, 180),
      })),
    };
  });
  const genericExamples = result.review_warnings?.generic_examples ??
    (result.review_warnings?.examples ?? []).filter(({ reasons }) => reasons.includes('generic_text'))
      .map(({ rating_id, comment }) => ({ rating_id, rating_star: null, comment }));
  return {
    scope: { collected: result.total + result.skipped, analyzed: result.total },
    overall: { sentiment: result.sentiment, counts: result.counts },
    topics,
    issues: (result.report_details?.issues ?? []).slice(0, 3)
      .map(({ aspect, text }) => ({ aspect, text: text.slice(0, 180) })),
    warning_counts: result.review_warnings?.reason_counts ?? {},
    generic_examples: genericExamples.slice(0, 5)
      .map(({ rating_id, rating_star, comment }) => ({ rating_id, rating_star, comment })),
    rating_mismatch_examples: (result.review_warnings?.rating_mismatch_examples ?? []).slice(0, 4)
      .map(({ rating_id, rating_star, comment }) => ({ rating_id, rating_star, comment })),
    warning_examples: (result.review_warnings?.examples ?? []).slice(0, 3)
      .map(({ rating_id, reasons }) => ({ rating_id, reasons })),
  };
}
