import { ANALYSIS_REVIEW_LIMIT, type ChatAnswer, type ExtensionMessage, type Review } from './messages';
import { normalize } from './normalize';
import { contractFetch, type ApiResponses } from './api-contract';
import { CHAT_HISTORY_LIMIT, FOLLOW_UP, chatHistoryKey, tokenValid, type ChatTurn } from './popup-storage';
const BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/$/, '');
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const activeChats = new Set<string>();
type ProductAnalysisRef = { id: string; sentCount: number; updatedAt: number };
type ProductAnalysisMap = Record<string, ProductAnalysisRef>;
type PopupContext = { itemId: string; analysisId: string; expiresAt: number };
async function api(path: string, method: string, body?: unknown, idempotencyKey?: string, signal?: AbortSignal) {
  const { jwt } = await chrome.storage.local.get('jwt');
  if (!jwt && !path.startsWith('/auth/')) throw Error('Vui lòng đăng nhập trong tiện ích trước khi sử dụng.');
  const { response, data } = await contractFetch(`${BASE}/api/v1${path}`, path, { method, signal, headers: { 'Content-Type': 'application/json', ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}), ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!response.ok) { if (response.status === 401 && !path.startsWith('/auth/')) await chrome.storage.local.remove(['jwt', 'email', 'authMode', 'sentCount', 'lastItemId', 'analysisId', 'analysisByItem', 'reviewSetByItem', 'popupContext']); const error = Error(data.detail ?? `HTTP ${response.status}`) as Error & { status: number; retryAfter: number }; error.status = response.status; error.retryAfter = Number(response.headers.get('Retry-After')) || 0; throw error; }
  return data;
}
async function ensureSession() {
  const session = await chrome.storage.local.get(['jwt', 'authMode', 'email', 'lastItemId', 'analysisId', 'analysisByItem', 'reviewSetByItem']);
  if (session.authMode === 'account' && session.jwt && tokenValid(session.jwt)) return session;
  await chrome.storage.local.remove(['jwt', 'email', 'authMode', 'sentCount', 'lastItemId', 'analysisId', 'analysisByItem', 'reviewSetByItem', 'popupContext']);
  throw Error('Vui lòng đăng nhập trong tiện ích trước khi sử dụng.');
}
async function saveAccount(data: { access_token: string; user: { email: string } }) {
  await chrome.storage.local.set({ jwt: data.access_token, authMode: 'account', email: data.user.email, sentCount: 0, lastItemId: null, analysisId: null, analysisByItem: {}, reviewSetByItem: {}, popupContext: null });
}
async function sendBatch(batch: Review[]) {
  const key = crypto.randomUUID();
  for (let attempt = 0; attempt < 4; attempt++) {
    try { return await api('/reviews/ingest', 'POST', { reviews: batch }, key) as ApiResponses['ingest']; }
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
    const { lastReviewSet, reviewSetByItem } = await chrome.storage.local.get(['lastReviewSet', 'reviewSetByItem']);
    const savedReviewSet = (reviewSetByItem as Record<string, typeof lastReviewSet> | undefined)?.[msg.itemid] ?? lastReviewSet;
    const input = msg.ratingIds
      ? { rating_ids: msg.ratingIds, requested_total: msg.requestedTotal, product_title: msg.productTitle, product_info: msg.productInfo }
      : savedReviewSet?.itemId === msg.itemid
      ? { rating_ids: savedReviewSet.ratingIds, requested_total: savedReviewSet.requestedTotal,
        product_title: savedReviewSet.productTitle, product_info: savedReviewSet.productInfo }
      : undefined;
    const requestId = msg.requestId ?? crypto.randomUUID();
    await chrome.storage.local.set({ activeAnalysisRequest: { id: requestId, itemId: msg.itemid } });
    try {
      const data = await api(`/products/${encodeURIComponent(msg.itemid)}/analyses`, 'POST', input, requestId) as ApiResponses['createAnalysis'];
      const state = await chrome.storage.local.get(['analysisByItem', 'reviewSetByItem', 'activeAnalysisRequest']);
      const analyses = { ...((state.analysisByItem as ProductAnalysisMap | undefined) ?? {}) };
      const reviewSets = { ...((state.reviewSetByItem as Record<string, unknown> | undefined) ?? {}) };
      const prior = analyses[msg.itemid];
      const sentCount = msg.ratingIds?.length ?? prior?.sentCount ?? 0;
      analyses[msg.itemid] = { id: data.id, sentCount, updatedAt: Date.now() };
      const oldestFirst = (items: Record<string, { updatedAt: number }>) => Object.keys(items)
        .sort((a, b) => items[a].updatedAt - items[b].updatedAt);
      for (const key of oldestFirst(analyses).slice(0, Math.max(0, Object.keys(analyses).length - 50))) delete analyses[key];
      if (msg.ratingIds) reviewSets[msg.itemid] = { itemId: msg.itemid, ratingIds: msg.ratingIds,
        requestedTotal: msg.requestedTotal, productTitle: msg.productTitle, productInfo: msg.productInfo };
      for (const key of oldestFirst(Object.fromEntries(Object.keys(reviewSets).map(itemId =>
        [itemId, { updatedAt: analyses[itemId]?.updatedAt ?? 0 }])))
        .slice(0, Math.max(0, Object.keys(reviewSets).length - 50))) delete reviewSets[key];
      const update: Record<string, unknown> = { analysisByItem: analyses, reviewSetByItem: reviewSets };
      const active = state.activeAnalysisRequest as { id?: string; itemId?: string } | undefined;
      if (active?.id === requestId && active.itemId === msg.itemid) {
        Object.assign(update, { analysisId: data.id, lastItemId: msg.itemid, sentCount,
          cachedAnalysis: null, popupContext: null, activeAnalysisRequest: null });
        if (reviewSets[msg.itemid]) update.lastReviewSet = reviewSets[msg.itemid];
      }
      await chrome.storage.local.set(update);
      return { ok: true, data };
    } catch (error) {
      const state = await chrome.storage.local.get('activeAnalysisRequest');
      const active = state.activeAnalysisRequest as { id?: string } | undefined;
      if (active?.id === requestId) await chrome.storage.local.set({ activeAnalysisRequest: null });
      throw error;
    }
  }
  if (msg.type === 'ANALYSE_RECOMMENDATION') {
    if (!sender.url?.startsWith('https://shopee.vn/') || !/^\d{1,40}$/.test(msg.itemid) ||
      !Array.isArray(msg.ratingIds) || msg.ratingIds.length < 1 || msg.ratingIds.length > ANALYSIS_REVIEW_LIMIT ||
      !Number.isInteger(msg.requestedTotal) || (msg.requestedTotal ?? 0) < msg.ratingIds.length) {
      throw Error('Yêu cầu phân tích sản phẩm gợi ý không hợp lệ.');
    }
    await ensureSession();
    const input = { rating_ids: msg.ratingIds, requested_total: msg.requestedTotal,
      product_title: msg.productTitle, product_info: msg.productInfo };
    const data = await api(`/products/${encodeURIComponent(msg.itemid)}/analyses`, 'POST', input,
      msg.requestId ?? crypto.randomUUID());
    return { ok: true, data };
  }
  if (msg.type === 'GET_RECOMMENDATION_PROFILE') {
    if (!sender.url?.startsWith('https://shopee.vn/') || !/^\d{1,40}$/.test(msg.itemid) ||
      (msg.ratingCount !== undefined && (!Number.isSafeInteger(msg.ratingCount) || msg.ratingCount < 0)) ||
      (msg.sampleCount !== undefined && (!Number.isSafeInteger(msg.sampleCount) || msg.sampleCount < 1 || msg.sampleCount > ANALYSIS_REVIEW_LIMIT))) {
      throw Error('Yêu cầu tải hồ sơ sản phẩm không hợp lệ.');
    }
    await ensureSession();
    const params = new URLSearchParams();
    if (msg.ratingCount !== undefined) params.set('rating_count', String(msg.ratingCount));
    if (msg.sampleCount !== undefined) params.set('sample_count', String(msg.sampleCount));
    const query = params.size ? `?${params.toString()}` : '';
    const data = await api(`/products/${encodeURIComponent(msg.itemid)}/recommendation-profile${query}`, 'GET');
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
      const current = await chrome.storage.local.get(['jwt', 'analysisId', 'analysisByItem']);
      const known = Object.values((current.analysisByItem as ProductAnalysisMap | undefined) ?? {}).some(item => item.id === msg.id);
      if (current.jwt === jwt && (current.analysisId === msg.id || known)) {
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
    const { analysisId, lastItemId, analysisByItem } = await ensureSession();
    const itemId = new URL(sender.url).pathname.match(/i\.\d+\.(\d+)/)?.[1];
    const saved = (analysisByItem as ProductAnalysisMap | undefined)?.[itemId ?? ''];
    const expectedId = saved?.id ?? (itemId === lastItemId ? analysisId : undefined);
    if (!itemId || msg.id !== expectedId) {
      throw Error('Không tìm thấy kết quả của sản phẩm đang mở. Hãy bấm “Phân tích sản phẩm” trên trang này.');
    }
    await chrome.storage.local.set({ popupContext: { itemId, analysisId: msg.id, expiresAt: Date.now() + 30 * 60_000 } satisfies PopupContext });
    try {
      await chrome.action.openPopup({ windowId: sender.tab.windowId });
    } catch {
      await chrome.storage.local.set({ popupContext: null });
      throw Error('Không mở được cửa sổ tiện ích. Hãy bấm biểu tượng tiện ích trên Chrome.');
    }
    return { ok: true };
  }
  if (msg.type === 'ASK_REVIEWS') {
    if (sender.url !== chrome.runtime.getURL('popup.html')) throw Error('Hãy mở popup của tiện ích để đặt câu hỏi.');
    const { jwt, email, lastItemId, analysisId, analysisByItem, popupContext } = await ensureSession();
    const map = (analysisByItem as ProductAnalysisMap | undefined) ?? {};
    const context = popupContext as PopupContext | undefined;
    const contextItem = context?.analysisId === msg.id && context.expiresAt > Date.now() ? context.itemId : undefined;
    const storedItem = Object.entries(map).find(([, item]) => item.id === msg.id)?.[0];
    const itemId = contextItem ?? storedItem ?? (analysisId === msg.id ? lastItemId : undefined);
    if (!email || !itemId) throw Error('Sản phẩm đã thay đổi. Hãy mở lại kết quả của sản phẩm này.');
    const key = chatHistoryKey(email, itemId);
    if (activeChats.has(key)) throw Error('Chatbot đang xử lý câu hỏi trước.');
    activeChats.add(key);
    try {
      const history: ChatTurn[] = (await chrome.storage.local.get(key))[key] ?? [];
      const previous = history.slice().reverse().find(turn => turn.analysisId === msg.id && !FOLLOW_UP.test(turn.question));
      const data: ChatAnswer = await api(`/analyses/${encodeURIComponent(msg.id)}/chat`, 'POST', {
        question: msg.question, previous_question: previous?.question,
      });
      const turn: ChatTurn = { analysisId: msg.id, question: msg.question, response: {
        ...data, evidence: data.evidence,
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
