import { describe, expect, it } from 'vitest';
import { answerFromAnalysisReport } from './analysis-chat';
import type { AiResult } from './analyses';

const unmentionedAspect = { counts: { positive: 0, neutral: 0, negative: 0, not_mentioned: 5 }, evidence: [] };
const result: AiResult = {
  sentiment: 'mixed', total: 5, skipped: 2,
  counts: { positive: 3, neutral: 1, negative: 1 },
  star_counts: { 1: 1, 2: 0, 3: 0, 4: 0, 5: 6 },
  review_filter: {
    empty_count: 1,
    reason_counts: { off_topic: 1, different_product: 0, order_message: 0 },
    examples: [{ rating_id: '12345', reason: 'off_topic', comment: 'Một lời mời mua hàng khác.' }],
  },
  evidence: [],
  review_warnings: {
    warning_count: 1,
    reason_counts: { duplicate_text: 1, generic_text: 0, rating_text_mismatch: 0 },
    examples: [],
  },
  aspects: {
    quality: unmentionedAspect, price: unmentionedAspect, delivery: unmentionedAspect, shop: unmentionedAspect,
    packaging: { counts: { positive: 2, neutral: 0, negative: 1, not_mentioned: 2 }, evidence: [] },
  },
  report_details: {
    productAspects: [],
    issues: [{ aspect: 'Đóng gói', text: 'Một review phản ánh hộp bị móp.' }],
    samples: { positive: ['Đóng gói chắc.'], neutral: [], negative: [], insufficient: [] },
  },
};

describe('chat about the analysis report', () => {
  it('explains the exclusion shown in the popup, including the stored review', () => {
    const response = answerFromAnalysisReport(result, '1 loại do không phù hợp là gì');
    expect(response).toMatchObject({ mode: 'statistics', retrieval: 'none', evidence: [] });
    expect(response?.answer).toContain('Có 1 review bị loại');
    expect(response?.answer).toContain('#12345 — Nội dung lạc đề');
    expect(answerFromAnalysisReport(result, 'Vì sao?', 'Review nào bị loại?')?.answer).toBe(response?.answer);
    expect(answerFromAnalysisReport(result, 'Chiếm bao nhiêu phần trăm?', 'Review nào bị loại?')?.answer)
      .toContain('1/7 review thu thập');
  });

  it('distinguishes legacy snapshots from recorded zero exclusions', () => {
    const legacy = { ...result, review_filter: undefined };
    expect(answerFromAnalysisReport(legacy, 'Review nào bị loại?')?.answer).toContain('chưa lưu chi tiết');
    const noneExcluded = { ...result, review_filter: { ...result.review_filter!, empty_count: 2, examples: [],
      reason_counts: { off_topic: 0, different_product: 0, order_message: 0 } } };
    expect(answerFromAnalysisReport(noneExcluded, 'Review nào bị loại?')?.answer).toContain('0 review bị loại');
  });

  it('uses the report sample and the correct denominator for each section', () => {
    expect(answerFromAnalysisReport(result, 'Đã phân tích bao nhiêu review?')?.answer).toContain('5/7');
    expect(answerFromAnalysisReport(result, 'Tỷ lệ đánh giá tích cực?')?.answer).toContain('3/5');
    expect(answerFromAnalysisReport(result, 'Khía cạnh đóng gói thì sao?')?.answer).toContain('3 lượt đề cập');
    expect(answerFromAnalysisReport(result, 'Người mua phản ánh gì?')?.answer).toContain('hộp bị móp');
    expect(answerFromAnalysisReport(result, 'Dấu hiệu cần kiểm tra là gì?')?.answer).toContain('1/5');
    expect(answerFromAnalysisReport(result, 'Review tích cực tiêu biểu?')?.answer).toContain('Đóng gói chắc.');
    expect(answerFromAnalysisReport(result, 'Review tiêu biểu tích cực?')?.answer).toContain('Đóng gói chắc.');
    expect(answerFromAnalysisReport(result, 'Tóm tắt báo cáo này giúp tôi')?.answer).toContain('5/7');
  });

  it('answers the rating mismatch question from flagged examples and supports a count follow-up', () => {
    const snapshot: AiResult = { ...result, review_warnings: {
      warning_count: 4,
      reason_counts: { duplicate_text: 2, generic_text: 0, rating_text_mismatch: 3 },
      examples: [{ rating_id: '999', comment: 'Nội dung trùng lặp', reasons: ['duplicate_text'] }],
      rating_mismatch_examples: [{ rating_id: '210', rating_star: 5, comment: 'Hàng bị vỡ khi nhận.' }],
    } };
    const question = 'Số sao và câu chữ không khớp là những cái nào';
    const response = answerFromAnalysisReport(snapshot, question);
    expect(response).toMatchObject({ mode: 'statistics', retrieval: 'none' });
    expect(response?.answer).toContain('3/5');
    expect(response?.answer).toContain('lưu 1/3 ví dụ');
    expect(response?.answer).toContain('#210 · 5★ — “Hàng bị vỡ khi nhận.”');
    expect(response?.answer).not.toContain('#999');
    expect(answerFromAnalysisReport(snapshot, 'Bao nhiêu?', question)?.answer).not.toContain('#210');
  });

  it('uses legacy mismatch examples when available and reports when they were not stored', () => {
    const snapshot: AiResult = { ...result, review_warnings: {
      warning_count: 1,
      reason_counts: { duplicate_text: 0, generic_text: 0, rating_text_mismatch: 1 },
      examples: [{ rating_id: '42', comment: 'Hàng tốt, dùng ổn.', reasons: ['rating_text_mismatch'] }],
    }, chat_corpus: {
      product_title: null, reviews: [{ rating_id: '42', rating_star: 2, comment: 'Hàng tốt, dùng ổn.' }],
    } };
    const question = 'Review nào có nội dung không khớp với số sao?';
    expect(answerFromAnalysisReport(snapshot, question)?.answer).toContain('#42 · 2★');
    snapshot.review_warnings.examples = [];
    expect(answerFromAnalysisReport(snapshot, question)?.answer).toContain('chưa có ví dụ cụ thể');
    expect(answerFromAnalysisReport(result, question)?.answer).toContain('0/5');
  });

  it('lets product and rating-specific questions continue to the existing chat', () => {
    expect(answerFromAnalysisReport(result, 'Giá hiện tại bao nhiêu?')).toBeNull();
    expect(answerFromAnalysisReport(result, 'Khách phàn nàn giao hàng chậm không?')).toBeNull();
    expect(answerFromAnalysisReport(result, 'Có bao nhiêu review 1 sao tiêu cực?')).toBeNull();
    expect(answerFromAnalysisReport(result, 'Có bao nhiêu review tiêu cực nói dép không bền?')).toBeNull();
  });
});
