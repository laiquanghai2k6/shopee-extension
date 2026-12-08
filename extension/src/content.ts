import { REVIEW_LIMIT_PER_STAR, type PageRequest, type PageResult, type ExtensionMessage, type StarFilter, type ProductCapture, type ProductInfo } from './messages';
import { sendExtensionMessage } from './runtime';

const products = new Map<string, ProductInfo>();
window.addEventListener('message', (event: MessageEvent<ProductCapture>) => {
  if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'SRA_PRODUCT') return;
  const product = event.data.product;
  if (typeof product?.shop_id !== 'string' || typeof product.item_id !== 'string'
      || !/^\d{1,40}$/.test(product.shop_id) || !/^\d{1,40}$/.test(product.item_id)) return;
  const key = `${product.shop_id}:${product.item_id}`;
  products.delete(key);
  products.set(key, product);
  if (products.size > 8) products.delete(products.keys().next().value!);
});

function getIds() {
  const match = location.pathname.match(/i\.(\d+)\.(\d+)/);
  return match ? { shopid: match[1], itemid: match[2] } : null;
}

function getProductTitle() {
  const title = document.querySelector('h1')?.textContent?.trim()
    || document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content.trim();
  if (title && !/^shopee(?:\s+việt nam)?$/i.test(title)) return title.slice(0, 500);

  const slug = location.pathname.match(/\/([^/]+)-i\.\d+\.\d+\/?$/)?.[1];
  if (!slug) return undefined;
  try {
    return decodeURIComponent(slug).replaceAll('-', ' ').trim().slice(0, 500) || undefined;
  } catch {
    return undefined;
  }
}

let fetching = false;
const analysisStars = [5, 4, 3, 2, 1] as const;
type AnalysisReply = { ok: boolean; error?: string; data?: { status: string; result?: {
  sentiment: string; total: number; counts: { positive: number; neutral: number; negative: number };
} | null } };

async function followAnalysis(id: string, button: HTMLButtonElement) {
  for (let attempt = 0; attempt < 100; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 3000));
    const response = await Promise.race([
      sendExtensionMessage<AnalysisReply>({ type: 'GET_ANALYSIS', id } satisfies ExtensionMessage),
      new Promise<never>((_, reject) => setTimeout(() => reject(Error('Không tải được trạng thái phân tích')), 15000)),
    ]);
    if (!response?.ok) throw Error(response?.error ?? 'Không tải được kết quả');
    if (response.data?.status === 'failed') throw Error('AI phân tích thất bại. Kiểm tra log worker và ai-service.');
    if (response.data?.status === 'done') {
      const result = response.data.result;
      if (!result?.counts) throw Error('Kết quả cũ hoặc không hợp lệ. Hãy phân tích lại.');
      const labels: Record<string, string> = { positive: 'Tích cực', neutral: 'Trung tính', negative: 'Tiêu cực', mixed: 'Hỗn hợp', unknown: 'Chưa đủ dữ liệu' };
      button.textContent = `${labels[result.sentiment] ?? result.sentiment}: ${result.counts.positive} tích cực, ${result.counts.neutral} trung tính, ${result.counts.negative} tiêu cực. Mở tiện ích để xem chi tiết.`;
      return;
    }
    button.textContent = response.data?.status === 'running' ? 'AI đang phân tích review...' : 'Đang chờ AI phân tích...';
  }
  button.textContent = 'AI vẫn đang xử lý. Mở tiện ích để xem kết quả sau.';
}

async function restoreAnalysis(itemid: string, button: HTMLButtonElement) {
  const storage = globalThis.chrome?.storage?.local;
  if (!storage || !globalThis.chrome?.runtime?.id) return;
  const { lastItemId, analysisId } = await storage.get(['lastItemId', 'analysisId']);
  if (!analysisId || lastItemId !== itemid || fetching || !button.isConnected) return;
  fetching = true; button.disabled = true;
  button.textContent = 'Đang tải kết quả phân tích gần nhất...';
  try { await followAnalysis(analysisId, button); }
  catch (error) { button.textContent = error instanceof Error ? error.message : 'Không tải được kết quả'; }
  finally { button.disabled = false; fetching = false; }
}
function ensureButton() {
  if (!document.body) return;
  let button = document.getElementById('sra-analyse') as HTMLButtonElement | null;
  if (!getIds()) { button?.remove(); return; }
  if (button) return;
  button = document.createElement('button');
  button.id = 'sra-analyse';
  button.textContent = 'Phân tích sản phẩm';
  Object.assign(button.style, { position: 'fixed', right: '22px', bottom: '82px', zIndex: '2147483647', maxWidth: '230px', padding: '11px 16px', background: '#ee4d2d', color: '#fff', border: '1px solid #d94123', borderRadius: '999px', boxShadow: '0 7px 22px rgba(137,52,26,.28)', cursor: 'pointer', fontFamily: 'system-ui,sans-serif', fontWeight: '700', fontSize: '13px' });
  document.body.appendChild(button);
  button.onclick = async () => {
    const ids = getIds(); if (!ids || fetching) return;
    fetching = true; button!.disabled = true; button!.textContent = 'Đang kết nối...';
    try {
      const session = await sendExtensionMessage<{ ok: boolean; error?: string }>({ type: 'ENSURE_SESSION' } satisfies ExtensionMessage);
      if (!session?.ok) throw Error(session?.error ?? 'Không kết nối được API');
      const ratingIds = new Set<string>();
      const productTitle = getProductTitle();
      for (const star of analysisStars) {
        if (getIds()?.itemid !== ids.itemid) throw Error('Trang sản phẩm đã thay đổi.');
        button!.textContent = `Đang lấy review ${star}★ · đã lưu ${ratingIds.size}`;
        const ratings = await fetchStar(ids, star);
        if (!ratings.length) continue;
        button!.textContent = `Đang lưu ${ratings.length} review ${star}★`;
        const stored = await sendExtensionMessage<{ ok: boolean; ratingIds?: string[]; error?: string }>(
          { type: 'SEND_REVIEWS', ...ids, star, ratings } satisfies ExtensionMessage,
        );
        if (!stored?.ok || !stored.ratingIds) throw Error(stored?.error ?? 'Không lưu được nhóm review.');
        for (const id of stored.ratingIds) ratingIds.add(id);
      }
      if (getIds()?.itemid !== ids.itemid) throw Error('Trang sản phẩm đã thay đổi.');
      if (!ratingIds.size) throw Error('Sản phẩm không có review hợp lệ để phân tích.');
      const analysis = await sendExtensionMessage<{ ok: boolean; data?: { id: string }; error?: string }>(
        { type: 'ANALYSE', itemid: ids.itemid, ratingIds: [...ratingIds], productTitle,
          productInfo: products.get(`${ids.shopid}:${ids.itemid}`), requestId: crypto.randomUUID() } satisfies ExtensionMessage,
      );
      if (!analysis?.ok || !analysis.data?.id) throw Error(analysis?.error ?? 'Không tạo được lượt phân tích.');
      await followAnalysis(analysis.data.id, button!);
    } catch (error) {
      button!.textContent = error instanceof Error ? error.message : 'Không kết nối được API';
    } finally {
      button!.disabled = false; fetching = false;
    }
  };
  void restoreAnalysis(getIds()!.itemid, button).catch(() => {
    if (!fetching) button!.textContent = 'Không tải được kết quả cũ. Bấm để phân tích lại.';
  });
}

function fetchStar(ids: NonNullable<ReturnType<typeof getIds>>, star: StarFilter) {
  return new Promise<Extract<PageResult, {ok: true}>['ratings']>((resolve, reject) => {
    const timeout = setTimeout(() => {
      window.removeEventListener('message', onResult);
      reject(Error(`Hết thời gian lấy review ${star}★. Hãy thử lại.`));
    }, 300_000);
    function onResult(event: MessageEvent<PageResult>) {
      const data = event.data;
      if (event.source !== window || event.origin !== location.origin || data?.type !== 'SRA_RESULT'
        || data.channel !== 'analyser' || data.shopid !== ids.shopid || data.itemid !== ids.itemid || data.star !== star) return;
      clearTimeout(timeout);
      window.removeEventListener('message', onResult);
      if (data.ok) resolve(data.ratings);
      else reject(Error(`Lỗi lấy review ${star}★. ${data.error}`));
    }
    window.addEventListener('message', onResult);
    window.postMessage({ type: 'SRA_FETCH', channel: 'analyser', ...ids, max: REVIEW_LIMIT_PER_STAR, star } satisfies PageRequest, location.origin);
  });
}
function startAnalysisButton() {
  ensureButton();
  setInterval(ensureButton, 1000);
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startAnalysisButton, { once: true });
} else {
  startAnalysisButton();
}
