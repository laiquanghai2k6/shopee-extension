import { createHash } from 'node:crypto';
import type { AiResult } from './analyses';
import type { ProductInfo } from './analysis-input';
import { buildAnalysisSummary } from './analysis-summary';

const ASPECTS = {
  quality: 'Chất lượng', price: 'Giá trị so với giá', delivery: 'Giao hàng',
  packaging: 'Đóng gói', shop: 'Shop',
} as const;

export function reviewSetHash(ids: string[]) {
  return createHash('sha256').update([...new Set(ids)].sort().join('\n')).digest('hex');
}

export function profileEmbeddingText(profile: Record<string, unknown>) {
  const strengths = Array.isArray(profile.strengths) ? profile.strengths.map(row => (row as { aspect?: string }).aspect ?? '') : [];
  const weaknesses = Array.isArray(profile.weaknesses) ? profile.weaknesses.map(row => (row as { aspect?: string }).aspect ?? '') : [];
  const audience = Array.isArray(profile.target_audience) ? profile.target_audience : [];
  return [String(profile.summary ?? ''), `Điểm mạnh: ${strengths.join(', ')}`,
    `Điểm yếu: ${weaknesses.join(', ')}`, `Phù hợp: ${audience.join(', ')}`].join('. ').slice(0, 4000);
}

export function buildRecommendationProfile(result: AiResult, title: string, rows: Array<{
  rating_id: string; rating_star: number; comment: string; ctime: number; has_media: boolean; like_count: number;
}>, productInfo?: ProductInfo, requestedTotal = rows.length) {
  const strengths: { aspect: string; frequency: string; evidence_review_ids: string[] }[] = [];
  const weaknesses: { aspect: string; frequency: string; evidence_review_ids: string[] }[] = [];
  const aspectScores: Record<string, number> = {};
  const sampleStarCounts = Object.fromEntries([1, 2, 3, 4, 5].map(star => [String(star), rows.filter(row => row.rating_star === star).length]));
  const sourceStars: Record<string, number> = { ...(productInfo?.star_counts ?? result.star_counts ?? {}) };
  const sourceTotal = Object.values(sourceStars).reduce<number>((sum, count) => sum + count, 0);
  const aspectScoresByLabel: Record<string, number> = {};
  for (const [key, label] of Object.entries(ASPECTS)) {
    const aspect = result.aspects?.[key as keyof typeof ASPECTS];
    const counts = aspect?.counts;
    let weightedPositive = 0, weightedNeutral = 0, weightedNegative = 0;
    if (result.aspects_by_star && sourceTotal > 0) {
      for (const star of ['1', '2', '3', '4', '5'] as const) {
        const byStar = result.aspects_by_star[star]?.[key as keyof typeof ASPECTS]?.counts;
        const groupTotal = (sampleStarCounts[star] as number) || 0;
        if (!byStar || !groupTotal) continue;
        const populationWeight = (sourceStars[star] ?? 0) / sourceTotal;
        weightedPositive += populationWeight * (byStar.positive / groupTotal);
        weightedNeutral += populationWeight * (byStar.neutral / groupTotal);
        weightedNegative += populationWeight * (byStar.negative / groupTotal);
      }
    } else {
      const total = (counts?.positive ?? 0) + (counts?.neutral ?? 0) + (counts?.negative ?? 0);
      if (total) {
        weightedPositive = (counts?.positive ?? 0) / total;
        weightedNeutral = (counts?.neutral ?? 0) / total;
        weightedNegative = (counts?.negative ?? 0) / total;
      }
    }
    const mentionRate = weightedPositive + weightedNeutral + weightedNegative;
    if (mentionRate) {
      aspectScores[key] = Number(((weightedPositive * 5 + weightedNeutral * 3 + weightedNegative) / mentionRate).toFixed(2));
      aspectScoresByLabel[label] = aspectScores[key];
    }
    const evidenceFor = (polarity: 'positive' | 'negative') => (aspect?.evidence ?? [])
      .filter(row => row.label === polarity).map(row => row.rating_id).slice(0, 5);
    const referenceCount = productInfo?.rating_count ?? (sourceTotal || rows.length);
    const frequency = (rate: number) => rate * referenceCount >= 10 ? 'cao' : rate * referenceCount >= 4 ? 'trung bình' : 'thấp';
    if (weightedPositive > 0) strengths.push({ aspect: label, frequency: frequency(weightedPositive), evidence_review_ids: evidenceFor('positive') });
    if (weightedNegative > 0) weaknesses.push({ aspect: label, frequency: frequency(weightedNegative), evidence_review_ids: evidenceFor('negative') });
  }
  strengths.sort((a, b) => (aspectScoresByLabel[b.aspect] ?? 0) - (aspectScoresByLabel[a.aspect] ?? 0));
  weaknesses.sort((a, b) => (aspectScoresByLabel[a.aspect] ?? 5) - (aspectScoresByLabel[b.aspect] ?? 5));
  const actualStars = sourceStars;
  const weightedSentiment = { ...result.counts } as Record<string, number>;
  if (sourceTotal > 0 && result.sentiment_by_star) {
    for (const key of ['positive', 'neutral', 'negative', 'insufficient']) weightedSentiment[key] = 0;
    for (const star of ['1', '2', '3', '4', '5'] as const) {
      const group = result.sentiment_by_star[star];
      const sampleTotal = Object.values(group ?? {}).reduce<number>((sum, value) => sum + value, 0);
      if (!sampleTotal) continue;
      const weight = ((sourceStars[star] ?? 0) / sourceTotal) * (productInfo?.rating_count ?? sourceTotal);
      for (const key of ['positive', 'neutral', 'negative', 'insufficient'] as const) weightedSentiment[key] += weight * ((group[key] ?? 0) / sampleTotal);
    }
  }
  const classified = weightedSentiment.positive + weightedSentiment.neutral + weightedSentiment.negative;
  const summary = classified
    ? `Ước tính theo phân bố sao toàn bộ: ${Math.round(weightedSentiment.positive)} review tích cực, ${Math.round(weightedSentiment.neutral)} trung tính và ${Math.round(weightedSentiment.negative)} tiêu cực.`
    : `Chưa đủ review có nội dung để kết luận về ${title}.`;
  const redFlags: string[] = [];
  if (result.review_warnings.warning_count >= 5) redFlags.push(`${result.review_warnings.warning_count} review có tín hiệu cần kiểm tra`);
  if ((result.review_relevance?.flagged_count ?? 0) >= 5) redFlags.push(`${result.review_relevance!.flagged_count} review có thể không liên quan sản phẩm`);
  const evidenceReviews = [...rows].filter(row => row.comment.trim()).sort((a, b) => {
    const score = (row: typeof a) => Math.min(2, row.comment.trim().length / 120) +
      (row.has_media ? 1 : 0) + Math.min(1, row.like_count / 10) + Math.min(1, Math.max(0, row.ctime) / 2_000_000_000);
    return score(b) - score(a);
  }).slice(0, 5).map(row => ({ rating_id: row.rating_id, rating_star: row.rating_star,
    comment: row.comment.slice(0, 500), ctime: row.ctime, has_media: row.has_media, like_count: row.like_count }));
  const report = buildAnalysisSummary(result);
  return {
    version: 1, product_id: productInfo?.item_id ?? '', title, summary, strengths, weaknesses,
    aspect_scores: aspectScores, target_audience: [] as string[], use_cases: [] as string[],
    red_flags: redFlags, best_for: strengths[0]?.aspect ?? '', avoid_if: weaknesses[0]?.aspect ?? '',
    sentiment_label: result.sentiment, sentiment: weightedSentiment, sentiment_raw: result.counts,
    weighted_sentiment: weightedSentiment,
    counts: result.counts, star_counts: actualStars,
    scope: { collected: rows.length, analyzed: result.total, requested: requestedTotal, stars: actualStars },
    sampled_star_counts: sampleStarCounts,
    review_hash: reviewSetHash(rows.map(row => row.rating_id)),
    aspects: report?.aspects ?? [], issues: report?.issues ?? [], samples: report?.samples ?? {}, evidence_reviews: evidenceReviews,
    sampled_review_count: rows.length, analyzed_review_count: result.total,
    source_review_count: productInfo?.rating_count ?? null,
  };
}
