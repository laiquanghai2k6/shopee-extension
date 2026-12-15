import type { ExtensionMessage } from './messages';
import { chatHistoryKey, tokenValid, type ChatTurn } from './popup-storage';

type Aspect = { label: string; total: number; pos: number; neu: number; neg: number };
type Sentiment = 'positive' | 'neutral' | 'negative' | 'insufficient';
type AnalysisReport = {
  scope: {
    collected: number; analyzed: number; skippedEmpty: number; excluded: number;
    requested?: number; perStarCap?: number; stars?: Record<string, number>;
  };
  sentiment: Record<Sentiment, number>;
  aspects: Aspect[];
  productAspects: Aspect[];
  issues: { aspect: string; text: string }[];
  integrity: {
    flagged: number; flaggedBase: number;
    signals: { label: string; count: number }[];
    groups: { id: string; copies: number; topScore: number | null; summary: string }[];
  };
  offTopic: number;
  samples: Record<Sentiment, string[]>;
};

declare const ReviewReport: {
  buildReport(analysis: AnalysisReport): unknown;
  renderReport(report: unknown): string;
};

type Analysis = {
  id?: string;
  status?: string;
  chat_available?: boolean;
  analysis?: AnalysisReport | null;
};
type Reply<Data> = { ok: boolean; error?: string; data?: Data };
const $ = (id: string) => document.getElementById(id)!;
const authSubmit = $('auth-submit') as HTMLButtonElement;
const analyseButton = $('analyse') as HTMLButtonElement;
const chatQuestion = $('chat-question') as HTMLInputElement;
const chatSubmit = $('chat-submit') as HTMLButtonElement;
let chatAnalysisId: string | undefined;
let authMode: 'LOGIN' | 'REGISTER' = 'LOGIN';
type Selection = { id?: string; itemId?: string; historyKey?: string; jwt?: string; job?: Analysis; loading?: boolean; historyVersion?: number };
let selection: Selection = {};
let refreshVersion = 0;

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
    $('chat-status').textContent = '';
    if (id) void restoreHistory(selection);
  }
}

function renderTurn({ question, response }: ChatTurn) {
  const turn = document.createElement('div');
  turn.className = 'answer';
  const questionLine = document.createElement('strong');
  questionLine.textContent = question;
  const text = document.createElement('p');
  text.textContent = response.answer;
  turn.append(questionLine, text);
  const { evidence, mode, product_evidence: productEvidence = [] } = response;
  if (productEvidence.length) {
    const sources = document.createElement('details');
    const heading = document.createElement('summary');
    heading.textContent = 'Xem thông tin từ trang sản phẩm Shopee';
    const list = document.createElement('ul');
    for (const source of productEvidence) {
      const item = document.createElement('li');
      item.textContent = `[Shopee ${source.id}] ${source.text}`;
      list.append(item);
    }
    sources.append(heading, list);
    turn.append(sources);
  } else if (mode === 'product') {
    const source = document.createElement('small');
    source.textContent = 'Nguồn từ trang sản phẩm Shopee tại thời điểm phân tích';
    turn.append(source);
  }
  if (evidence.length) {
    const sources = document.createElement('details');
    const heading = document.createElement('summary');
    heading.textContent = `Xem ${evidence.length} review dẫn chứng`;
    const list = document.createElement('ul');
    for (const review of evidence) {
      const item = document.createElement('li');
      const rating = review.rating_star ? ` · ${review.rating_star}★` : '';
      const comment = review.comment ? `: “${review.comment}”` : '';
      item.textContent = `#${review.rating_id}${rating}${comment}`;
      list.append(item);
    }
    sources.append(heading, list);
    turn.append(sources);
  }
  return turn;
}

async function restoreHistory(current: Selection) {
  if (!current.historyKey) return;
  const version = current.historyVersion = (current.historyVersion ?? 0) + 1;
  try {
    const history: ChatTurn[] = (await chrome.storage.local.get(current.historyKey))[current.historyKey] ?? [];
    if (current !== selection || chatAnalysisId !== current.id || version !== current.historyVersion) return;
    const output = $('chat-output');
    output.replaceChildren(...history.slice().reverse().map(renderTurn));
    output.scrollTop = 0;
  } catch {
    if (current === selection) $('chat-status').textContent = 'Không tải được lịch sử hỏi đáp.';
  }
}

$('chat-form').addEventListener('submit', async event => {
  event.preventDefault();
  const current = selection;
  const id = chatAnalysisId;
  const question = chatQuestion.value.trim();
  if (!id || !question || chatSubmit.disabled) return;
  chatSubmit.disabled = true;
  $('chat-status').textContent = 'Đang tìm thông tin để trả lời…';
  try {
    const response = await send({ type: 'ASK_REVIEWS', id, question });
    if (current !== selection) return;
    if (!response.ok) throw Error(response.error ?? 'Hỏi đáp đang tạm gián đoạn.');
    if (chatQuestion.value.trim() === question) chatQuestion.value = '';
    $('chat-status').textContent = '';
  } catch (error) {
    if (current === selection) $('chat-status').textContent = error instanceof Error ? error.message : 'Hỏi đáp đang tạm gián đoạn.';
  } finally {
    if (current === selection) chatSubmit.disabled = false;
  }
});

function renderResult(job: Analysis) {
  const panel = $('result');
  panel.hidden = false;
  const { analysis } = job;
  if (analysis) {
    panel.innerHTML = ReviewReport.renderReport(ReviewReport.buildReport(analysis));
    return;
  }
  const title = document.createElement('strong');
  title.className = 'result-title';
  const statusText: Record<string, string> = {
    queued: 'Đang chờ phân tích',
    running: 'Đang phân tích',
    done: 'Chưa có báo cáo',
    failed: 'Phân tích thất bại',
  };
  title.textContent = statusText[job.status ?? ''] ?? 'Đang tải kết quả';
  const message = document.createElement('p');
  message.textContent = job.status === 'done' || job.status === 'failed'
    ? 'Hãy phân tích lại sản phẩm để tạo báo cáo.'
    : 'Kết quả sẽ tự cập nhật khi phân tích xong.';
  panel.replaceChildren(title, message);
}

async function loadAnalysis(current: Selection) {
  if (!current.id || current.loading || current.job?.status === 'done' || current.job?.status === 'failed') return;
  current.loading = true;
  try {
    const response = await send({ type: 'GET_ANALYSIS', id: current.id });
    if (current !== selection) return;
    if (!response.ok || !response.data) throw Error(response.error ?? 'Không tải được kết quả phân tích.');
    current.job = response.data;
    renderResult(current.job);
    setChat(current.job);
    showError();
  } catch (error) {
    if (current === selection) showError(error instanceof Error ? error.message : 'Không tải được kết quả phân tích.');
  } finally {
    current.loading = false;
  }
}

const popupStateKeys = ['jwt', 'email', 'sentCount', 'lastItemId', 'analysisId', 'authMode', 'cachedAnalysis', 'analysisByItem', 'popupContext'];
async function refresh() {
  const version = ++refreshVersion;
  try {
    const { jwt, email, sentCount, lastItemId, analysisId, authMode: mode, cachedAnalysis, analysisByItem, popupContext } =
      await chrome.storage.local.get(popupStateKeys);
    if (version !== refreshVersion) return;
    const showAuth = mode !== 'account' || !jwt || !tokenValid(jwt);
    $('popup-loading').hidden = true;
    $('auth-section').hidden = !showAuth;
    $('dashboard').hidden = showAuth;
    if (showAuth) {
      selection = {};
      setChat();
      return;
    }
    const context = popupContext as { itemId?: string; analysisId?: string; expiresAt?: number } | null;
    const useContext = Boolean(context?.itemId && context.analysisId && (context.expiresAt ?? 0) > Date.now());
    const selectedItemId = useContext ? context!.itemId : lastItemId;
    const selectedAnalysisId = useContext ? context!.analysisId : analysisId;
    const productAnalyses = (analysisByItem as Record<string, { sentCount?: number }> | undefined) ?? {};
    const selectedSentCount = productAnalyses[selectedItemId ?? '']?.sentCount ?? sentCount;
    $('account-email').textContent = email ?? 'Tài khoản đã đăng nhập';
    $('sent-count').textContent = String(selectedSentCount ?? 0);
    $('product').textContent = selectedItemId
      ? `Sản phẩm #${selectedItemId} · ${selectedSentCount ?? 0} review đã gửi để phân tích`
      : 'Mở trang sản phẩm rồi bấm “Phân tích sản phẩm”.';
    analyseButton.hidden = !selectedItemId || !selectedSentCount;
    $('result').hidden = !selectedAnalysisId;
    const historyKey = email && selectedItemId ? chatHistoryKey(email, selectedItemId) : undefined;
    if (selection.id !== selectedAnalysisId || selection.itemId !== selectedItemId || selection.jwt !== jwt || selection.historyKey !== historyKey) {
      selection = { id: selectedAnalysisId, itemId: selectedItemId, jwt, historyKey };
      setChat();
      showError();
      if (selectedAnalysisId) renderResult({});
    }
    if (selectedAnalysisId && cachedAnalysis?.email === email && cachedAnalysis?.data?.id === selectedAnalysisId &&
        cachedAnalysis.data.status === 'done' && selection.job?.status !== 'done') {
      const current = selection;
      const job: Analysis = cachedAnalysis.data;
      current.job = job;
      // Let Chrome paint the popup before building the report and chat history.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (current !== selection) return;
        renderResult(job);
        setChat(job);
        showError();
      }));
    }
    void loadAnalysis(selection);
  } catch (error) {
    if (version === refreshVersion) {
      $('popup-loading').hidden = true;
      showError(error instanceof Error ? error.message : 'Không kết nối được với tiện ích.');
    }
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
  const itemId = selection.itemId;
  if (!itemId) return;
  analyseButton.disabled = true;
  analyseButton.textContent = 'Đang tạo phân tích...';
  showError();
  try {
    const response = await send({ type: 'ANALYSE', itemid: itemId });
    if (!response.ok) throw new Error(response.error ?? 'Không thể tạo phân tích.');
    await refresh();
  } catch (error) {
    showError(error instanceof Error ? error.message : 'Không kết nối được với máy chủ.');
  } finally {
    analyseButton.disabled = false;
    analyseButton.textContent = 'Phân tích lại mẫu đã lưu';
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (popupStateKeys.some(key => key in changes)) void refresh();
  if (selection.historyKey && selection.historyKey in changes) void restoreHistory(selection);
});
setInterval(() => { void loadAnalysis(selection); }, 3000);
window.addEventListener('pagehide', () => {
  void chrome.storage.local.get('popupContext').then(({ popupContext }) => {
    if ((popupContext as { analysisId?: string } | null)?.analysisId === chatAnalysisId) {
      return chrome.storage.local.set({ popupContext: null });
    }
  }).catch(() => {});
});
void refresh();
