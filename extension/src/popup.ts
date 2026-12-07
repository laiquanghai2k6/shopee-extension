import type { ChatAnswer, ExtensionMessage } from './messages';

const aspectNames = { price: 'Giá', quality: 'Chất lượng', delivery: 'Giao hàng', packaging: 'Đóng gói', shop: 'Shop' };
const aspectLabels = { negative: 'Tiêu cực', neutral: 'Trung tính', positive: 'Tích cực' };
const stars = ['5', '4', '3', '2', '1'] as const;
const percent = new Intl.NumberFormat('vi-VN', { style: 'percent', maximumFractionDigits: 1 });
const warningNames: Record<string, string> = {
  duplicate_text: 'Nội dung trùng nhau', near_duplicate: 'Nội dung rất giống review khác',
  generic_text: 'Nội dung quá chung chung', posting_burst: 'Nhiều review đăng sát giờ',
  rating_text_mismatch: 'Số sao và câu chữ không khớp',
};
const exclusionNames = {
  different_product: 'Nói về sản phẩm khác',
  off_topic: 'Nội dung lạc đề',
  order_message: 'Tin nhắn trao đổi đơn hàng',
};
type ExclusionReason = keyof typeof exclusionNames;

type Analysis = {
  id?: string;
  status?: string;
  chat_available?: boolean;
  result?: {
    sentiment: string;
    total: number;
    skipped: number;
    review_filter?: {
      empty_count: number;
      reason_counts: Record<ExclusionReason, number>;
      examples: { rating_id: string; comment: string; reason: ExclusionReason }[];
    };
    counts: { negative: number; neutral: number; positive: number };
    star_counts?: Record<typeof stars[number], number>;
    evidence: { rating_id: string; label: string; comment: string }[];
    aspects?: Record<keyof typeof aspectNames, {
      counts: Record<keyof typeof aspectLabels | 'not_mentioned', number>;
      evidence: { rating_id: string; label: keyof typeof aspectLabels; comment: string }[];
    }>;
    review_warnings?: { warning_count: number; reason_counts: { duplicate_text: number; generic_text: number; rating_text_mismatch: number }; examples: { rating_id: string; comment: string; reasons: string[] }[] };
    review_risk?: { review_count: number; flagged_count: number;
      examples: { rating_id: string; comment: string; reasons: string[]; score: number }[] };
    review_relevance?: { review_count: number; flagged_count: number;
      examples: { rating_id: string; comment: string; score: number }[] };
  } | null;
};
type Reply<Data> = { ok: boolean; error?: string; data?: Data };
const $ = (id: string) => document.getElementById(id)!;
const authSubmit = $('auth-submit') as HTMLButtonElement;
const analyseButton = $('analyse') as HTMLButtonElement;
const chatQuestion = $('chat-question') as HTMLInputElement;
const chatSubmit = $('chat-submit') as HTMLButtonElement;
let chatAnalysisId: string | undefined;
let authMode: 'LOGIN' | 'REGISTER' = 'LOGIN';
let refreshing = false;

function showError(message = '') {
  $('error').textContent = message;
  $('error').hidden = !message;
}

function setAuthMode(mode: typeof authMode) {
  authMode = mode;
  for (const [tabId, active] of [['tab-login', mode === 'LOGIN'], ['tab-register', mode === 'REGISTER']] as const) {
    const tab = $(tabId);
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  }
  authSubmit.textContent = mode === 'LOGIN' ? 'Đăng nhập' : 'Tạo tài khoản';
  $('auth-hint').textContent = mode === 'LOGIN'
    ? 'Dùng tài khoản của bạn để gửi review và xem phân tích.'
    : 'Tạo tài khoản một lần. Bạn sẽ được đăng nhập ngay.';
  ($('password') as HTMLInputElement).autocomplete = mode === 'LOGIN' ? 'current-password' : 'new-password';
  showError();
}

function send<Data = Analysis>(message: ExtensionMessage): Promise<Reply<Data>> {
  return chrome.runtime.sendMessage(message);
}

function setChat(analysis?: Analysis) {
  const visible = analysis?.status === 'done';
  const id = visible && analysis.chat_available ? analysis.id : undefined;
  $('chat').hidden = !visible;
  $('chat-form').hidden = !id;
  $('chat-unavailable').hidden = !visible || Boolean(id);
  if (chatAnalysisId !== id) {
    chatAnalysisId = id;
    chatQuestion.value = '';
    chatSubmit.disabled = false;
    $('chat-output').replaceChildren();
  }
}

$('chat-form').addEventListener('submit', async event => {
  event.preventDefault();
  const id = chatAnalysisId;
  const question = chatQuestion.value.trim();
  if (!id || !question || chatSubmit.disabled) return;
  const output = $('chat-output');
  chatSubmit.disabled = true;
  output.textContent = 'Đang tìm review liên quan…';
  try {
    const response = await send<ChatAnswer>({ type: 'ASK_REVIEWS', id, question });
    if (id !== chatAnalysisId || (await chrome.storage.local.get('analysisId')).analysisId !== id) return;
    if (!response.ok || !response.data) throw Error(response.error ?? 'Hỏi đáp đang tạm gián đoạn.');
    const { answer, evidence } = response.data;
    const text = document.createElement('div');
    text.className = 'answer';
    text.textContent = answer;
    output.replaceChildren(text);
    if (evidence.length) {
      const list = document.createElement('ul');
      for (const review of evidence) {
        const item = document.createElement('li');
        const rating = review.rating_star ? ` · ${review.rating_star}★` : '';
        item.textContent = `#${review.rating_id}${rating} · “${review.comment}”`;
        list.append(item);
      }
      output.append(list);
    }
  } catch (error) {
    if (id === chatAnalysisId) output.textContent = error instanceof Error ? error.message : 'Hỏi đáp đang tạm gián đoạn.';
  } finally {
    if (id === chatAnalysisId) chatSubmit.disabled = false;
  }
});

function renderResult(analysis: Analysis) {
  const panel = $('result');
  panel.hidden = false;
  panel.replaceChildren();
  const title = document.createElement('strong');
  title.className = 'result-title';
  title.textContent = ({
    queued: 'Đang chờ phân tích',
    running: 'Đang phân tích',
    done: 'Kết quả phân tích',
    failed: 'Phân tích thất bại',
  } as Record<string, string>)[analysis.status ?? ''] ?? 'Đang tải kết quả';
  panel.append(title);

  if (!analysis.result) {
    const p = document.createElement('p');
    p.textContent = analysis.status === 'failed'
      ? 'Vui lòng thử tạo phân tích mới.'
      : 'Kết quả sẽ tự cập nhật khi worker xử lý xong.';
    panel.append(p);
    return;
  }

  if (!analysis.result.counts) {
    const old = document.createElement('p');
    old.textContent = 'Kết quả cũ. Hãy phân tích lại để dùng model Shopee.';
    panel.append(old);
    return;
  }
  const sentiment = ({ positive: 'Tích cực', negative: 'Tiêu cực', neutral: 'Trung tính', mixed: 'Hỗn hợp', unknown: 'Chưa đủ dữ liệu' } as Record<string, string>)[analysis.result.sentiment] ?? analysis.result.sentiment;
  const summary = document.createElement('p');
  const { total, skipped, star_counts: starCounts, review_filter: filter } = analysis.result;
  summary.textContent = `Xu hướng: ${sentiment} · AI phân tích ${total}/${total + skipped} review trong mẫu`;
  panel.append(summary);
  const counts = document.createElement('p');
  counts.textContent = (['positive', 'neutral', 'negative'] as const).map(label => {
    const count = analysis.result!.counts[label];
    return `${aspectLabels[label]} ${count}${total ? ` (${percent.format(count / total)})` : ''}`;
  }).join(' · ');
  panel.append(counts);
  const emptyCount = filter?.empty_count ?? skipped;
  if (emptyCount) {
    const empty = document.createElement('p');
    empty.textContent = `Bỏ qua ${emptyCount} review không có nội dung.`;
    panel.append(empty);
  }
  if (filter && skipped > emptyCount) {
    const details = document.createElement('details');
    const heading = document.createElement('summary');
    heading.textContent = `Loại ${skipped - emptyCount} review không phù hợp để phân tích`;
    const reasons = document.createElement('p');
    reasons.textContent = (Object.keys(exclusionNames) as ExclusionReason[])
      .filter(reason => filter.reason_counts[reason] > 0)
      .map(reason => `${exclusionNames[reason]} (${filter.reason_counts[reason]})`).join(' · ');
    const examples = document.createElement('ul');
    for (const review of filter.examples) {
      const item = document.createElement('li');
      item.textContent = `${exclusionNames[review.reason]}: "${review.comment}"`;
      examples.append(item);
    }
    details.append(heading, reasons, examples);
    panel.append(details);
  }
  if (starCounts) {
    const distribution = document.createElement('p');
    distribution.textContent = `Số sao của toàn bộ mẫu: ${stars.map(star => `${star}★ ${starCounts[star]}`).join(' · ')}`;
    panel.append(distribution);
  }
  if (analysis.result.evidence?.length) {
    const heading = document.createElement('strong');
    heading.textContent = 'Review minh họa';
    panel.append(heading);
    const list = document.createElement('ul');
    for (const review of analysis.result.evidence) {
      const item = document.createElement('li');
      const label = ({ positive: 'Tích cực', negative: 'Tiêu cực', neutral: 'Trung tính' } as Record<string, string>)[review.label] ?? review.label;
      item.textContent = `${label}: “${review.comment}”`;
      list.append(item);
    }
    panel.append(list);
  }
  if (analysis.result.aspects) {
    const heading = document.createElement('strong');
    heading.textContent = 'Cảm xúc theo khía cạnh';
    panel.append(heading);
    for (const key of Object.keys(aspectNames) as (keyof typeof aspectNames)[]) {
      const { counts, evidence } = analysis.result.aspects[key];
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      const mentioned = counts.positive + counts.neutral + counts.negative;
      summary.textContent = mentioned
        ? `${aspectNames[key]} · ${mentioned} lượt đề cập · ${counts.positive} tích cực · ${counts.neutral} trung tính · ${counts.negative} tiêu cực`
        : `${aspectNames[key]} · Chưa ghi nhận lượt đề cập`;
      if (evidence.length) {
        const list = document.createElement('ul');
        for (const review of evidence) {
          const item = document.createElement('li');
          item.textContent = `${aspectLabels[review.label]}: “${review.comment}”`;
          list.append(item);
        }
        details.append(summary, list);
        panel.append(details);
      } else {
        const line = document.createElement('p');
        line.textContent = summary.textContent;
        panel.append(line);
      }
    }
  }
  if (analysis.result.review_relevance) {
    const relevance = analysis.result.review_relevance;
    const details = document.createElement('details');
    const heading = document.createElement('summary');
    heading.textContent = `Nghi lạc đề theo E5 (${relevance.flagged_count}/${relevance.review_count})`;
    const description = document.createElement('p');
    description.textContent = 'Xem các gợi ý để kiểm tra nội dung. Những review này vẫn được tính trong kết quả phân tích.';
    details.append(heading, description);
    if (relevance.examples.length) {
      const list = document.createElement('ul');
      for (const review of relevance.examples) {
        const item = document.createElement('li');
        item.textContent = `${Math.round(review.score * 100)}/100 điểm · "${review.comment}"`;
        list.append(item);
      }
      details.append(list);
    }
    panel.append(details);
  }
  if (analysis.result.review_risk) {
    const risk = analysis.result.review_risk;
    const heading = document.createElement('strong');
    heading.textContent = `Review cần kiểm tra (${risk.flagged_count}/${risk.review_count})`;
    const explanation = document.createElement('p');
    explanation.textContent = 'Điểm ưu tiên dùng để xếp hạng dấu hiệu. Việc xác minh review cần thêm bằng chứng.';
    panel.append(heading, explanation);
    if (risk.examples.length) {
      const list = document.createElement('ul');
      for (const review of risk.examples) {
        const item = document.createElement('li');
        const reasons = review.reasons.map(reason => warningNames[reason] ?? reason).join(', ');
        item.textContent = `${Math.round(review.score * 100)} điểm · ${reasons}. “${review.comment}”`;
        list.append(item);
      }
      panel.append(list);
    }
  }
  if (analysis.result.review_warnings) {
    const warnings = analysis.result.review_warnings;
    const heading = document.createElement('strong');
    heading.textContent = `Dấu hiệu cần kiểm tra: ${warnings.warning_count} review`;
    panel.append(heading);
    const description = document.createElement('p');
    description.textContent = 'Các dấu hiệu này không chứng minh review là giả.';
    panel.append(description);
    const summary = document.createElement('p');
    summary.textContent = Object.entries(warnings.reason_counts)
      .filter(([, count]) => count > 0).map(([reason, count]) => `${warningNames[reason] ?? reason}: ${count}`).join(' · ') || 'Chưa thấy dấu hiệu trong tập review này.';
    panel.append(summary);
    if (warnings.examples.length) {
      const list = document.createElement('ul');
      for (const review of warnings.examples) {
        const item = document.createElement('li');
        item.textContent = `${review.reasons.map(reason => warningNames[reason] ?? reason).join(', ')}: "${review.comment}"`;
        list.append(item);
      }
      panel.append(list);
    }
  }
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const { jwt, email, sentCount, lastItemId, analysisId, authMode: mode } = await chrome.storage.local.get(['jwt', 'email', 'sentCount', 'lastItemId', 'analysisId', 'authMode']);
    const showAuth = mode !== 'account' || !jwt;
    $('auth-section').hidden = !showAuth;
    $('dashboard').hidden = showAuth || !jwt;
    if (showAuth || !jwt) { setChat(); return; }
    $('account-email').textContent = email ?? 'Tài khoản đã đăng nhập';
    $('sent-count').textContent = String(sentCount ?? 0);
    $('product').textContent = lastItemId
      ? `Sản phẩm #${lastItemId} · ${sentCount ?? 0} review đã gửi để phân tích`
      : 'Mở trang sản phẩm rồi bấm “Phân tích sản phẩm”.';
    analyseButton.hidden = !lastItemId || !sentCount;
    $('result').hidden = !analysisId;
    if (!analysisId || (chatAnalysisId && chatAnalysisId !== analysisId)) setChat();
    if (analysisId) {
      const response = await send({ type: 'GET_ANALYSIS', id: analysisId });
      if ((await chrome.storage.local.get('analysisId')).analysisId !== analysisId) return;
      if (response.ok && response.data) {
        setChat(response.data);
        renderResult(response.data);
      }
      else showError(response.error ?? 'Không tải được kết quả phân tích.');
    }
  } catch (error) {
    showError(error instanceof Error ? error.message : 'Không kết nối được với tiện ích.');
  } finally {
    refreshing = false;
  }
}

$('tab-login').addEventListener('click', () => setAuthMode('LOGIN'));
$('tab-register').addEventListener('click', () => setAuthMode('REGISTER'));
$('auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  showError();
  authSubmit.disabled = true;
  authSubmit.textContent = authMode === 'REGISTER' ? 'Đang tạo tài khoản...' : 'Đang đăng nhập...';
  try {
    const response = await send({
      type: authMode,
      email: ($('email') as HTMLInputElement).value.trim(),
      password: ($('password') as HTMLInputElement).value,
    });
    if (!response.ok) throw new Error(response.error ?? 'Không thể xác thực.');
    ($('password') as HTMLInputElement).value = '';
    await refresh();
  } catch (error) {
    showError(error instanceof Error ? error.message : 'Không kết nối được với máy chủ.');
  } finally {
    authSubmit.disabled = false;
    authSubmit.textContent = authMode === 'LOGIN' ? 'Đăng nhập' : 'Tạo tài khoản';
  }
});
$('google-login').addEventListener('click', async () => {
  const button = $('google-login') as HTMLButtonElement;
  button.disabled = true;
  showError();
  try {
    const response = await send({ type: 'GOOGLE_LOGIN' });
    if (!response.ok) throw new Error(response.error ?? 'Không thể đăng nhập bằng Google.');
    await refresh();
  } catch (error) {
    showError(error instanceof Error ? error.message : 'Không thể đăng nhập bằng Google.');
  } finally { button.disabled = false; }
});
$('logout').addEventListener('click', async () => {
  await chrome.storage.local.remove(['jwt', 'email', 'authMode', 'sentCount', 'lastItemId', 'analysisId']);
  showError();
  await refresh();
});
analyseButton.addEventListener('click', async () => {
  const { lastItemId } = await chrome.storage.local.get('lastItemId');
  if (!lastItemId) return;
  analyseButton.disabled = true;
  analyseButton.textContent = 'Đang tạo phân tích...';
  showError();
  try {
    const response = await send({ type: 'ANALYSE', itemid: lastItemId });
    if (!response.ok) throw new Error(response.error ?? 'Không thể tạo phân tích.');
    await refresh();
  } catch (error) {
    showError(error instanceof Error ? error.message : 'Không kết nối được với máy chủ.');
  } finally {
    analyseButton.disabled = false;
    analyseButton.textContent = 'Phân tích sản phẩm này';
  }
});
chrome.storage.onChanged.addListener(() => { void refresh(); });
setInterval(() => { void refresh(); }, 3000);
void send({ type: 'ENSURE_SESSION' }).then(() => refresh(), () => refresh());
