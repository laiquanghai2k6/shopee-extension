import type { ExtensionMessage } from './messages';

type Analysis = {
  id?: string;
  status?: string;
  result?: { sentiment: string; fake_score: number; evidence: string[] } | null;
};
type Reply = { ok: boolean; error?: string; data?: Analysis };
const $ = (id: string) => document.getElementById(id)!;
const authSubmit = $('auth-submit') as HTMLButtonElement;
const analyseButton = $('analyse') as HTMLButtonElement;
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

function send(message: ExtensionMessage): Promise<Reply> {
  return chrome.runtime.sendMessage(message);
}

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

  const sentiment = ({ positive: 'Tích cực', negative: 'Tiêu cực', mixed: 'Trung lập / hỗn hợp', unknown: 'Chưa đủ dữ liệu' } as Record<string, string>)[analysis.result.sentiment] ?? analysis.result.sentiment;
  const summary = document.createElement('p');
  summary.textContent = `Xu hướng: ${sentiment}`;
  panel.append(summary);
  const detail = document.createElement('p');
  detail.textContent = 'Điểm nghi vấn: dữ liệu mô phỏng, chưa có mô hình AI.';
  panel.append(detail);
  if (analysis.result.evidence?.length) {
    const evidence = document.createElement('p');
    evidence.textContent = `Review tham chiếu: ${analysis.result.evidence.join(', ')}`;
    panel.append(evidence);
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
    if (showAuth || !jwt) return;
    $('account-email').textContent = email ?? 'Tài khoản đã đăng nhập';
    $('sent-count').textContent = String(sentCount ?? 0);
    $('product').textContent = lastItemId
      ? `Sản phẩm #${lastItemId} · ${sentCount ?? 0} review đã gửi`
      : 'Mở trang sản phẩm rồi bấm “Lấy đánh giá”.';
    analyseButton.hidden = !lastItemId || !sentCount;
    $('result').hidden = !analysisId;
    if (analysisId) {
      const response = await send({ type: 'GET_ANALYSIS', id: analysisId });
      if (response.ok && response.data) renderResult(response.data);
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
