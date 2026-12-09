import { ANALYSIS_REVIEW_LIMIT, type ChatAnswer, type ExtensionMessage, type Review } from './messages';
import { normalize } from './normalize';
import { CHAT_HISTORY_LIMIT, FOLLOW_UP, chatHistoryKey, tokenValid, type ChatTurn } from './popup-storage';
const BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/$/, '');
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const activeChats = new Set<string>();
async function api(path: string, method: string, body?: unknown, idempotencyKey?: string, signal?: AbortSignal) {
  const { jwt } = await chrome.storage.local.get('jwt');
  if (!jwt && !path.startsWith('/auth/')) throw Error('Vui lòng đăng nhập trong tiện ích trước khi sử dụng.');
  const response = await fetch(`${BASE}/api/v1${path}`, { method, signal, headers: { 'Content-Type': 'application/json', ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}), ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  if (!response.ok) { if (response.status === 401 && !path.startsWith('/auth/')) await chrome.storage.local.remove(['jwt', 'email', 'authMode', 'sentCount', 'lastItemId', 'analysisId']); const error = Error(data.detail ?? `HTTP ${response.status}`) as Error & { status: number; retryAfter: number }; error.status = response.status; error.retryAfter = Number(response.headers.get('Retry-After')) || 0; throw error; }
  return data;
}
async function ensureSession() {
  const session = await chrome.storage.local.get(['jwt', 'authMode', 'email', 'lastItemId', 'analysisId']);
  if (session.authMode === 'account' && session.jwt && tokenValid(session.jwt)) return session;
  await chrome.storage.local.remove(['jwt', 'email', 'authMode', 'sentCount', 'lastItemId', 'analysisId']);
  throw Error('Vui lòng đăng nhập trong tiện ích trước khi sử dụng.');
}
async function saveAccount(data: { access_token: string; user: { email: string } }) {
  await chrome.storage.local.set({ jwt: data.access_token, authMode: 'account', email: data.user.email, sentCount: 0, lastItemId: null, analysisId: null });
}
async function sendBatch(batch: Review[]) {
  const key = crypto.randomUUID();
  for (let attempt = 0; attempt < 4; attempt++) {
    try { return await api('/reviews/ingest', 'POST', { reviews: batch }, key) as { accepted: number; duplicated: number }; }
    catch (err) {
      const e = err as Error & { status?: number; retryAfter?: number };
      if (attempt === 3 || (e.status && e.status !== 429 && e.status < 500)) throw err;
      await sleep(Math.max((e.retryAfter ?? 0) * 1000, 500 * 2 ** attempt) + Math.random() * 300);
    }
  }
  throw Error('Gửi review thất bại sau nhiều lần thử.');
}
async function handle(msg: ExtensionMessage, sender: chrome.runtime.MessageSender) {
  if (msg.type === 'LOGIN' || msg.type === 'REGISTER') { const data = await api(msg.type === 'LOGIN' ? '/auth/login' : '/auth/register', 'POST', { email: msg.email, password: msg.password }) as { access_token: string; user: { email: string } }; await saveAccount(data); return { ok: true }; }
  if (msg.type === 'GOOGLE_LOGIN') {
    if (!chrome.runtime.getManifest().oauth2?.client_id) throw Error('Google OAuth chưa được cấu hình. Hãy đặt VITE_GOOGLE_CLIENT_ID và build lại tiện ích.');
    const result = await chrome.identity.getAuthToken({ interactive: true });
    if (!result?.token) throw Error('Không nhận được quyền truy cập từ Google.');
    try {
      const data = await api('/auth/google', 'POST', { access_token: result.token }) as { access_token: string; user: { email: string } };
      await saveAccount(data);
    } finally {
      await chrome.identity.removeCachedAuthToken({ token: result.token });
    }
    return { ok: true };
  }
  if (msg.type === 'ENSURE_SESSION') { await ensureSession(); return { ok: true }; }
  if (msg.type === 'ANALYSE') {
    await ensureSession();
    const { lastReviewSet } = await chrome.storage.local.get('lastReviewSet');
    const input = msg.ratingIds
      ? { rating_ids: msg.ratingIds, requested_total: msg.requestedTotal, product_title: msg.productTitle, product_info: msg.productInfo }
      : lastReviewSet?.itemId === msg.itemid
      ? { rating_ids: lastReviewSet.ratingIds, requested_total: lastReviewSet.requestedTotal,
        product_title: lastReviewSet.productTitle, product_info: lastReviewSet.productInfo }
      : undefined;
    const data = await api(`/products/${encodeURIComponent(msg.itemid)}/analyses`, 'POST', input, msg.requestId ?? crypto.randomUUID());
    await chrome.storage.local.set({
      analysisId: data.id,
      ...(msg.ratingIds && { lastItemId: msg.itemid, sentCount: msg.ratingIds.length,
        lastReviewSet: { itemId: msg.itemid, ratingIds: msg.ratingIds, requestedTotal: msg.requestedTotal,
          productTitle: msg.productTitle, productInfo: msg.productInfo } }),
    });
    return { ok: true, data };
  }
  if (msg.type === 'GET_ANALYSIS') {
    const { jwt, email } = await ensureSession();
    const timeout = AbortSignal.timeout(8000);
    const data = await api(`/analyses/${encodeURIComponent(msg.id)}`, 'GET', undefined, undefined, timeout).catch(error => {
      if (timeout.aborted) throw Error('Máy chủ phản hồi chậm khi tải trạng thái phân tích.');
      throw error;
    });
    if (data.status === 'done') {
      const current = await chrome.storage.local.get(['jwt', 'analysisId']);
      if (current.jwt === jwt && current.analysisId === msg.id) {
        await chrome.storage.local.set({ cachedAnalysis: { email, data: {
          id: data.id, status: data.status, analysis: data.analysis, chat_available: data.chat_available,
        } } }).catch(() => {});
      }
    }
    return { ok: true, data };
  }
  if (msg.type === 'OPEN_POPUP') {
    if (!sender.url?.startsWith('https://shopee.vn/') || sender.tab?.windowId === undefined) {
      throw Error('Hãy mở tiện ích từ trang sản phẩm Shopee.');
    }
    const { analysisId, lastItemId } = await ensureSession();
    const itemId = new URL(sender.url).pathname.match(/i\.\d+\.(\d+)/)?.[1];
    if (!itemId || itemId !== lastItemId || msg.id !== analysisId) {
      throw Error('Kết quả đang mở thuộc lần phân tích khác. Hãy phân tích sản phẩm này để xem kết quả.');
    }
    try {
      await chrome.action.openPopup({ windowId: sender.tab.windowId });
    } catch {
      throw Error('Không mở được cửa sổ tiện ích. Hãy bấm biểu tượng tiện ích trên Chrome.');
    }
    return { ok: true };
  }
  if (msg.type === 'ASK_REVIEWS') {
    if (sender.url !== chrome.runtime.getURL('popup.html')) throw Error('Hãy mở popup của tiện ích để đặt câu hỏi.');
    const { jwt, email, lastItemId, analysisId } = await ensureSession();
    if (!email || !lastItemId || analysisId !== msg.id) throw Error('Sản phẩm đã thay đổi. Hãy đặt lại câu hỏi.');
    const key = chatHistoryKey(email, lastItemId);
    if (activeChats.has(key)) throw Error('Chatbot đang xử lý câu hỏi trước.');
    activeChats.add(key);
    try {
      const history: ChatTurn[] = (await chrome.storage.local.get(key))[key] ?? [];
      const previous = history.slice().reverse().find(turn => turn.analysisId === msg.id && !FOLLOW_UP.test(turn.question));
      const data: ChatAnswer = await api(`/analyses/${encodeURIComponent(msg.id)}/chat`, 'POST', {
        question: msg.question, previous_question: previous?.question,
      });
      const turn: ChatTurn = { analysisId: msg.id, question: msg.question, response: {
        ...data, evidence: data.evidence.map(({ rating_id, rating_star }) => ({ rating_id, rating_star })),
      } };
      const turns = [...history, turn].slice(-CHAT_HISTORY_LIMIT);
      if ((await chrome.storage.local.get('jwt')).jwt === jwt) await chrome.storage.local.set({ [key]: turns });
      return { ok: true };
    } finally {
      activeChats.delete(key);
    }
  }
  if (msg.type === 'SEND_REVIEWS') {
    if (!sender.url?.startsWith('https://shopee.vn/') || !/^\d+$/.test(msg.shopid) || !/^\d+$/.test(msg.itemid) ||
      !Number.isInteger(msg.star) || msg.star < 1 || msg.star > 5 ||
      !Array.isArray(msg.ratings) || msg.ratings.length > ANALYSIS_REVIEW_LIMIT) throw Error('Yêu cầu phân tích không hợp lệ.');
    await ensureSession();
    const reviews = normalize(msg.shopid, msg.itemid, msg.ratings).filter(review => review.rating_star === msg.star);
    for (let offset = 0; offset < reviews.length; offset += 50) {
      await sendBatch(reviews.slice(offset, offset + 50));
    }
    return { ok: true, ratingIds: reviews.map(review => review.rating_id) };
  }
}
chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  handle(message, sender).then(value => sendResponse(value)).catch(error => sendResponse({ ok: false, error: String(error.message ?? error) }));
  return true;
});
