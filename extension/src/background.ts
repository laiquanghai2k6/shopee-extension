import { ANALYSIS_REVIEW_LIMIT, type ExtensionMessage, type Review } from './messages';
import { normalize } from './normalize';
const BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/$/, '');
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
function tokenValid(token: string) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const exp = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='))).exp;
    return typeof exp === 'number' && exp > Date.now() / 1000 + 30;
  } catch { return false; }
}
async function api(path: string, method: string, body?: unknown, idempotencyKey?: string) {
  const { jwt } = await chrome.storage.local.get('jwt');
  if (!jwt && !path.startsWith('/auth/')) throw Error('Vui lòng đăng nhập trong tiện ích trước khi sử dụng.');
  const response = await fetch(`${BASE}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}), ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  if (!response.ok) { if (response.status === 401 && !path.startsWith('/auth/')) await chrome.storage.local.remove(['jwt', 'email', 'authMode', 'sentCount', 'lastItemId', 'analysisId']); const error = Error(data.detail ?? `HTTP ${response.status}`) as Error & { status: number; retryAfter: number }; error.status = response.status; error.retryAfter = Number(response.headers.get('Retry-After')) || 0; throw error; }
  return data;
}
async function ensureSession() {
  const { jwt, authMode } = await chrome.storage.local.get(['jwt', 'authMode']);
  if (authMode === 'account' && jwt && tokenValid(jwt)) return;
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
    const input = lastReviewSet?.itemId === msg.itemid
      ? { rating_ids: lastReviewSet.ratingIds, product_title: lastReviewSet.productTitle }
      : undefined;
    const data = await api(`/products/${encodeURIComponent(msg.itemid)}/analyses`, 'POST', input, crypto.randomUUID());
    await chrome.storage.local.set({ analysisId: data.id });
    return { ok: true, data };
  }
  if (msg.type === 'GET_ANALYSIS') { await ensureSession(); return { ok: true, data: await api(`/analyses/${encodeURIComponent(msg.id)}`, 'GET') }; }
  if (msg.type === 'ASK_REVIEWS') {
    if (sender.url !== chrome.runtime.getURL('popup.html')) throw Error('Hãy mở popup của tiện ích để đặt câu hỏi.');
    await ensureSession();
    const data = await api(`/analyses/${encodeURIComponent(msg.id)}/chat`, 'POST', { question: msg.question });
    return { ok: true, data };
  }
  if (msg.type === 'SEND_REVIEWS') {
    if (!sender.url?.startsWith('https://shopee.vn/') || !/^\d+$/.test(msg.shopid) || !/^\d+$/.test(msg.itemid) ||
      !Number.isInteger(msg.star) || msg.star < 0 || msg.star > 5 ||
      !Array.isArray(msg.ratings) || msg.ratings.length > ANALYSIS_REVIEW_LIMIT) throw Error('Yêu cầu phân tích không hợp lệ.');
    await ensureSession();
    const reviews = normalize(msg.shopid, msg.itemid, msg.ratings);
    if (!reviews.length) throw Error('Sản phẩm không có review hợp lệ để phân tích.');
    await chrome.storage.local.set({ sentCount: 0, lastItemId: msg.itemid, analysisId: null, lastReviewSet: null });
    let sent = 0;
    for (let offset = 0; offset < reviews.length; offset += 50) {
      const result = await sendBatch(reviews.slice(offset, offset + 50));
      sent += result.accepted + result.duplicated;
      await chrome.storage.local.set({ sentCount: sent });
    }
    const ratingIds = reviews.map(review => review.rating_id);
    const productTitle = typeof msg.productTitle === 'string' ? msg.productTitle.trim().slice(0, 500) || undefined : undefined;
    const lastReviewSet = { itemId: msg.itemid, ratingIds, ...(productTitle && { productTitle }) };
    await chrome.storage.local.set({ lastReviewSet });
    const analysis = await api(`/products/${encodeURIComponent(msg.itemid)}/analyses`, 'POST',
      { rating_ids: ratingIds, product_title: productTitle }, crypto.randomUUID()) as { id: string; status: string };
    await chrome.storage.local.set({ analysisId: analysis.id });
    return { ok: true, sent, analysisId: analysis.id };
  }
}
chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  handle(message, sender).then(value => sendResponse(value)).catch(error => sendResponse({ ok: false, error: String(error.message ?? error) }));
  return true;
});
