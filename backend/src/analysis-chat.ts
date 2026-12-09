import type { AiResult } from './analyses';
import { buildAnalysisSummary } from './analysis-summary';

const exclusionReasons = {
  different_product: 'Có dấu hiệu nói về sản phẩm khác',
  off_topic: 'Nội dung lạc đề',
  order_message: 'Tin nhắn về việc giao đơn',
} as const;
const sentimentLabels = {
  positive: 'Tích cực', neutral: 'Trung tính', negative: 'Tiêu cực', insufficient: 'Chưa đủ thông tin',
} as const;

const excludedQuestion = /\b(?:loai do khong phu hop|(?:bi |da )loai(?: bo)? (?:khoi mau|khoi phan tich)|(?:review|danh gia|cai) (?:nao )?(?:bi |da )loai|loai bao nhieu (?:review|danh gia)|ly do (?:loai|bi loai)|tai sao (?:lai )?(?:bi )?loai)\b/;
const followUp = /^(?:vi sao|tai sao|ly do la gi|cu the(?: la gi)?|(?:review|danh gia|cai) nao|con bao nhieu|(?:chiem )?bao nhieu(?: (?:review|phan tram))?)$/;
const reportMention = /\b(?:bao cao|ket qua phan tich|mau phan tich|so lieu)\b/;
const scopeQuestion = /\b(?:pham vi (?:du lieu|phan tich)|phan bo (?:so )?sao|(?:bao nhieu|so luong) (?:review|danh gia) (?:da |duoc |bi )?(?:thu thap|phan tich|bo qua)|(?:thu thap|phan tich|bo qua) bao nhieu (?:review|danh gia)|(?:review|danh gia) (?:rong|khong co noi dung)|bo qua do khong co noi dung|toi da bao nhieu (?:review|danh gia) moi muc sao)\b/;
const overview = /^(?:(?:cho (?:toi|minh) )?(?:xem |biet )?)?(?:(?:tom tat|giai thich|doc|nhan xet) )?(?:bao cao|tong quan(?: bao cao)?|ket qua phan tich)(?: nay)?(?: la gi| nhu the nao| giup (?:toi|minh))?$|^(?:ai|ban|he thong) (?:da )?phan tich (?:gi|nhung gi|duoc nhung gi|nhung gi trong bao cao)$/;
const integrityQuestion = /\b(?:dau hieu (?:can kiem tra|bat thuong)|nghi (?:lac de|review ao)|review (?:ao|trung lap|bi gan co)|noi dung trung lap|review nao lac de)\b/;
const ratingMismatchQuestion = /\b(?:sao\b.{0,35}\b(?:cau chu|noi dung|loi nhan xet)\b|(?:cau chu|noi dung|loi nhan xet)\b.{0,35}\b(?:so sao|muc sao)\b).{0,30}\b(?:khong khop|trai nguoc|mau thuan)\b|\b(?:khong khop|trai nguoc|mau thuan)\b.{0,25}\b(?:so sao|muc sao|[1-5] sao)\b|\b(?:lech|lech voi) (?:so sao|muc sao)\b/;
const issuesQuestion = /\b(?:van de (?:nguoi mua )?phan anh|van de (?:noi bat|chinh)|(?:nguoi mua|khach(?: hang)?) (?:phan anh|phan nan) (?:ve )?(?:gi|dieu gi))\b/;
const aspectQuestion = /\b(?:khia canh|luot de cap)\b/;
const sampleQuestion = /\b(?:review|danh gia) (?:(?:tich cuc|trung tinh|tieu cuc|chua du thong tin) )?(?:tieu bieu|minh hoa)\b/;
const starGroup = /\b[1-5] sao\b/;
const indicator = /\b(?:bao nhieu|ti le|ty le|phan tram|so luong|tong quan|cam xuc|xu huong|da so)\b/;
const sentimentQuestion = /^(?:co )?(?:(?:bao nhieu|so luong|ti le|ty le|phan tram) (?:review |danh gia )?(?:tich cuc|trung tinh|tieu cuc|chua du thong tin)(?: la bao nhieu| chiem bao nhieu(?: phan tram)?)?|(?:tong quan |xu huong )?cam xuc)(?: trong (?:mau|mau phan tich|bao cao))?$|^(?:review|danh gia) (?:tich cuc|trung tinh|tieu cuc|chua du thong tin) (?:chiem )?bao nhieu(?: phan tram)?$/;

function normalized(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

function percentage(count: number, total: number) {
  return total ? ` (${(Math.round(count / total * 1000) / 10).toLocaleString('vi-VN')}%)` : '';
}

function statistics(lines: string[]) {
  return { answer: lines.join('\n'), evidence: [], mode: 'statistics', retrieval: 'none' } as const;
}

function ratingMismatchAnswer(result: AiResult, analyzed: number, countOnly: boolean) {
  const warnings = result.review_warnings;
  const count = warnings?.reason_counts?.rating_text_mismatch;
  if (!warnings || count === undefined) return statistics(['Lần phân tích này chưa lưu số liệu về số sao và nội dung không khớp.']);
  const lines = [`Có ${count}/${analyzed} review được gắn cờ vì số sao và nội dung không khớp${percentage(count, analyzed)}.`];
  if (!count || countOnly) return statistics(lines);

  const examples = warnings.rating_mismatch_examples ?? warnings.examples
    .filter(row => row.reasons.includes('rating_text_mismatch')).slice(0, 4)
    .map(row => ({
      ...row,
      rating_star: result.chat_corpus?.reviews.find(review => review.rating_id === row.rating_id)?.rating_star ?? null,
    }));
  if (examples.length) {
    lines.push(examples.length < count ? `Báo cáo lưu ${examples.length}/${count} ví dụ:` : 'Các review được gắn cờ:');
    lines.push(...examples.map(row =>
      `#${row.rating_id}${row.rating_star === null ? '' : ` · ${row.rating_star}★`} — “${row.comment.slice(0, 240)}”`));
  } else {
    lines.push('Báo cáo này chỉ lưu tổng số, chưa có ví dụ cụ thể cho dấu hiệu này. Bạn có thể phân tích lại để lưu ví dụ.');
  }
  return statistics(lines);
}

function excludedAnswer(excluded: number, filter: AiResult['review_filter']) {
  if (!filter) return statistics(['Lần phân tích này chưa lưu chi tiết về các review bị loại.']);
  if (excluded === 0) return statistics(['Báo cáo ghi nhận 0 review bị loại do nội dung không phù hợp.']);
  const lines = [`Có ${excluded} review bị loại do nội dung không phù hợp.`];
  for (const reason of Object.keys(exclusionReasons) as (keyof typeof exclusionReasons)[]) {
    const count = filter.reason_counts[reason];
    if (count) lines.push(`${exclusionReasons[reason]} — ${count} review.`);
  }
  if (filter.examples.length) {
    lines.push(filter.examples.length < excluded ? 'Các review bị loại được lưu làm ví dụ:' : 'Review bị loại:');
    for (const { rating_id, comment, reason } of filter.examples) {
      lines.push(`#${rating_id} — ${exclusionReasons[reason]}. Đoạn nội dung đã lưu: “${comment}”`);
    }
  }
  return statistics(lines);
}

export function answerFromAnalysisReport(result: AiResult, question: string, previousQuestion?: string) {
  const report = buildAnalysisSummary(result);
  if (!report) return null;
  const text = normalized(question);
  const previous = normalized(previousQuestion ?? '');
  const { scope, sentiment, integrity } = report;

  if (ratingMismatchQuestion.test(text) || (followUp.test(text) && ratingMismatchQuestion.test(previous))) {
    const asksForExamples = /\b(?:nao|liet ke|vi du|cu the)\b/.test(text);
    const countOnly = !asksForExamples && /\b(?:bao nhieu|phan tram|ti le|ty le|so luong)\b/.test(text);
    return ratingMismatchAnswer(result, scope.analyzed, countOnly);
  }

  if (excludedQuestion.test(text) || (followUp.test(text) && excludedQuestion.test(previous))) {
    if (/\b(?:phan tram|ti le|ty le)\b/.test(text) && result.review_filter) {
      return statistics([`${scope.excluded}/${scope.collected} review thu thập bị loại do nội dung không phù hợp${percentage(scope.excluded, scope.collected)}.`]);
    }
    return excludedAnswer(scope.excluded, result.review_filter);
  }

  const scopeLines = [
    `Đã phân tích ${scope.analyzed}/${scope.collected} review thu thập${percentage(scope.analyzed, scope.collected)}.`,
    result.review_filter
      ? `Bỏ qua ${scope.skippedEmpty} review không có nội dung và loại ${scope.excluded} review do nội dung không phù hợp.`
      : `Có ${result.skipped} review không được phân tích. Báo cáo này chưa lưu chi tiết lý do.`,
  ];
  const sentimentKeys = Object.keys(sentimentLabels) as (keyof typeof sentimentLabels)[];
  const requestedSentiment = sentimentKeys.filter(key => text.includes(normalized(sentimentLabels[key])));
  const sentimentLines = (keys: typeof sentimentKeys) => keys.map(key =>
    `${sentimentLabels[key]} — ${sentiment[key]}/${scope.analyzed} review đã phân tích${percentage(sentiment[key], scope.analyzed)}.`);

  if (!starGroup.test(text) && (scopeQuestion.test(text) ||
      /^(?:co )?bao nhieu (?:review|danh gia)(?: trong mau)?$/.test(text))) {
    const stars = Object.entries(scope.stars ?? {}).sort(([a], [b]) => Number(b) - Number(a));
    if (stars.length) scopeLines.push(`Số sao trong toàn bộ mẫu: ${stars.map(([star, count]) => `${star}★ ${count}`).join(' · ')}.`);
    if (scope.requested !== undefined) scopeLines.push(`Số review yêu cầu thu thập là ${scope.requested}.`);
    if (scope.perStarCap !== undefined) scopeLines.push(`Mỗi mức sao lấy tối đa ${scope.perStarCap} review.`);
    return statistics(scopeLines);
  }

  if (sampleQuestion.test(text)) {
    const keys = requestedSentiment.length ? requestedSentiment : sentimentKeys;
    const samples = keys.flatMap(key => (report.samples[key] ?? []).slice(0, 1)
      .map(sample => `${sentimentLabels[key]} — “${sample.slice(0, 240)}”`));
    return statistics(samples.length ? samples : ['Báo cáo chưa lưu review tiêu biểu cho nhóm bạn hỏi.']);
  }

  if (integrityQuestion.test(text)) {
    const lines = [`${integrity.flagged}/${scope.analyzed} review đã phân tích có dấu hiệu cần kiểm tra${percentage(integrity.flagged, scope.analyzed)}.`];
    lines.push(...integrity.signals.map(signal => `${signal.label} — ${signal.count} review.`));
    if (result.review_relevance?.review_count === scope.analyzed) {
      lines.push(`${report.offTopic}/${scope.analyzed} review đã phân tích được gắn cờ nghi lạc đề${percentage(report.offTopic, scope.analyzed)}.`);
      if (/\b(?:review|danh gia) nao lac de\b/.test(text) && result.review_relevance.examples.length) {
        lines.push(`Ví dụ được lưu: ${result.review_relevance.examples.map(row => `#${row.rating_id}`).join(', ')}.`);
      }
    } else if (/lac de/.test(text)) {
      lines.push('Lần phân tích này chưa có thống kê nghi lạc đề trên các review đã phân tích.');
    }
    if (/trung lap/.test(text)) {
      lines.push(...integrity.groups.slice(0, 3).map(group => `${group.copies} bản sao — “${group.summary.slice(0, 240)}”`));
    }
    if (integrity.flagged || report.offTopic) lines.push('Các dấu hiệu này cần được kiểm tra trước khi kết luận đánh giá là giả.');
    return statistics(lines);
  }

  if (issuesQuestion.test(text)) {
    const issues = report.issues.map(issue => `${issue.aspect} — ${issue.text}`);
    return statistics(issues.length ? issues : ['Báo cáo chưa ghi nhận vấn đề nổi bật do người mua phản ánh.']);
  }

  const aspects = [...report.aspects, ...report.productAspects];
  const matchedAspects = aspects.filter(aspect => {
    const label = normalized(aspect.label);
    return label && (label === 'gia' ? /(?<!danh )\bgia\b/.test(text) : ` ${text} `.includes(` ${label} `));
  });
  const aspectStats = aspectQuestion.test(text) || (matchedAspects.length &&
    (reportMention.test(text) || (indicator.test(text) && requestedSentiment.length > 0)));
  if (aspectStats && !starGroup.test(text)) {
    const selected = (matchedAspects.length ? matchedAspects : aspects).filter(aspect => aspect.total > 0);
    const lines = selected.map(({ label, total, pos, neu, neg }) =>
      `${label} có ${total} lượt đề cập — ${pos} tích cực${percentage(pos, total)}, ${neu} ${label === 'Hương vị' ? 'ý kiến trái chiều trong cùng review' : 'trung tính'}${percentage(neu, total)}, ${neg} tiêu cực${percentage(neg, total)}.`);
    return statistics(lines.length ? [...lines, 'Một review có thể đề cập nhiều khía cạnh.'] :
      ['Báo cáo chưa có lượt đề cập được ghi nhận cho khía cạnh bạn hỏi.']);
  }

  if (overview.test(text)) {
    const mainIssues = report.issues.map(issue => issue.aspect);
    return statistics([...scopeLines, ...sentimentLines(sentimentKeys),
      ...(mainIssues.length ? [`Vấn đề được ghi nhận ở các mục: ${mainIssues.join(', ')}.`] : []),
      `${integrity.flagged}/${scope.analyzed} review đã phân tích có dấu hiệu cần kiểm tra.`]);
  }

  if (sentimentQuestion.test(text) || (reportMention.test(text) && /\btong quan cam xuc\b/.test(text))) {
    return statistics(sentimentLines(requestedSentiment.length ? requestedSentiment : sentimentKeys));
  }
  return null;
}
