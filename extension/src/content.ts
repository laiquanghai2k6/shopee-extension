import { ANALYSIS_REVIEW_LIMIT, type PageRequest, type PageResult, type ExtensionMessage, type StarFilter, type ProductCapture, type ProductInfo } from './messages';
import { validRatingId } from './normalize';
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

const analysisStars = [5, 4, 3, 2, 1] as const;
type ProductIds = NonNullable<ReturnType<typeof getIds>>;
type AnalysisReply = { ok: boolean; error?: string; data?: { status: string; result?: {
  counts: { positive: number; neutral: number; negative: number };
} | null } };
type AnalysisControls = {
  ids: ProductIds;
  panel: HTMLDivElement;
  analyse: HTMLButtonElement;
  total: HTMLInputElement;
  open: HTMLButtonElement;
  status: HTMLDivElement;
  readyId?: string;
};
let controls: AnalysisControls | undefined;

function isCurrent(view: AnalysisControls) {
  const ids = getIds();
  return view.panel.isConnected && ids?.shopid === view.ids.shopid && ids.itemid === view.ids.itemid;
}

function showResult(view: AnalysisControls, id?: string) {
  view.readyId = id;
  view.open.hidden = !id;
  view.open.style.display = id ? '' : 'none';
}

async function readAnalysis(id: string) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      sendExtensionMessage<AnalysisReply>({ type: 'GET_ANALYSIS', id } satisfies ExtensionMessage),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(Error('Không tải được trạng thái phân tích.')), 15000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function followAnalysis(id: string, view: AnalysisControls) {
  while (isCurrent(view)) {
    const response = await readAnalysis(id);
    if (!isCurrent(view)) return;
    if (!response?.ok) throw Error(response?.error ?? 'Không tải được kết quả.');
    if (response.data?.status === 'failed') throw Error('Phân tích thất bại. Hãy thử lại.');
    if (response.data?.status === 'done') {
      if (!response.data.result?.counts) throw Error('Kết quả cũ hoặc không hợp lệ. Hãy phân tích lại.');
      const { analysisId, lastItemId } = await chrome.storage.local.get(['analysisId', 'lastItemId']);
      if (isCurrent(view) && analysisId === id && lastItemId === view.ids.itemid) showResult(view, id);
      return;
    }
    view.analyse.textContent = response.data?.status === 'running' ? 'AI đang phân tích review…' : 'Đang chờ AI phân tích…';
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
}

async function runAnalysis(view: AnalysisControls, action: () => Promise<void>, label: string) {
  if (view.analyse.disabled || !isCurrent(view)) return;
  showResult(view);
  view.status.textContent = '';
  view.analyse.disabled = true;
  view.total.disabled = true;
  view.analyse.style.cursor = 'wait';
  view.analyse.setAttribute('aria-busy', 'true');
  view.analyse.textContent = label;
  try {
    await action();
  } catch (error) {
    if (isCurrent(view)) view.status.textContent = error instanceof Error ? error.message : 'Không tải được kết quả.';
  } finally {
    view.analyse.disabled = false;
    view.total.disabled = false;
    view.analyse.style.cursor = 'pointer';
    view.analyse.removeAttribute('aria-busy');
    view.analyse.textContent = 'Phân tích sản phẩm';
  }
}

async function restoreAnalysis(view: AnalysisControls) {
  if (!globalThis.chrome?.runtime?.id) return;
  try {
    const { lastItemId, analysisId, cachedAnalysis, email } =
      await chrome.storage.local.get(['lastItemId', 'analysisId', 'cachedAnalysis', 'email']);
    if (!isCurrent(view) || view.analyse.disabled) return;
    if (!analysisId || lastItemId !== view.ids.itemid) {
      showResult(view);
      return;
    }
    if (view.readyId === analysisId) return;
    if (cachedAnalysis?.email === email && cachedAnalysis?.data?.id === analysisId && cachedAnalysis.data.status === 'done') {
      view.status.textContent = '';
      showResult(view, analysisId);
      return;
    }
    await runAnalysis(view, () => followAnalysis(analysisId, view), 'Đang tải trạng thái phân tích…');
  } catch (error) {
    if (isCurrent(view)) view.status.textContent = error instanceof Error ? error.message : 'Không tải được kết quả.';
  }
}

async function analyseProduct(view: AnalysisControls, requestedTotal: number) {
  const { ids, analyse } = view;
  const session = await sendExtensionMessage<{ ok: boolean; error?: string }>({ type: 'ENSURE_SESSION' } satisfies ExtensionMessage);
  if (!session?.ok) throw Error(session?.error ?? 'Không kết nối được API.');
  if (!isCurrent(view)) return;
  const ratingIds = new Set<string>();
  const productTitle = getProductTitle();
  let available = analysisStars.map(star => ({ star, offset: 0, collected: 0 }));
  while (ratingIds.size < requestedTotal && available.length) {
    const missing = requestedTotal - ratingIds.size;
    const quota = Math.floor(missing / available.length);
    const remainder = missing % available.length;
    const next: typeof available = [];
    available.sort((a, b) => a.collected - b.collected || b.star - a.star);
    for (const [index, group] of available.entries()) {
      const { star, offset } = group;
      const max = quota + Number(index < remainder);
      if (max === 0) {
        next.push(group);
        continue;
      }
      analyse.textContent = `Đang lấy review ${star}★ · ${ratingIds.size}/${requestedTotal}`;
      const { ratings, nextOffset } = await fetchStar(ids, star, max, offset);
      if (!isCurrent(view)) return;
      const uniqueRatings = ratings.filter(rating => {
        const id = validRatingId(rating);
        return id && !ratingIds.has(id);
      });
      const before = ratingIds.size;
      if (uniqueRatings.length) {
        analyse.textContent = `Đang lưu ${uniqueRatings.length} review ${star}★`;
        const stored = await sendExtensionMessage<{ ok: boolean; ratingIds?: string[]; error?: string }>(
          { type: 'SEND_REVIEWS', ...ids, star, ratings: uniqueRatings } satisfies ExtensionMessage,
        );
        if (!isCurrent(view)) return;
        if (!stored?.ok || !stored.ratingIds) throw Error(stored?.error ?? 'Không lưu được nhóm review.');
        for (const id of stored.ratingIds) ratingIds.add(id);
      }
      if (nextOffset !== undefined && nextOffset > offset) {
        next.push({ star, offset: nextOffset, collected: group.collected + ratingIds.size - before });
      }
    }
    available = next;
  }
  if (!ratingIds.size) throw Error('Sản phẩm không có review hợp lệ để phân tích.');
  analyse.textContent = 'Đang gửi yêu cầu phân tích…';
  const analysis = await sendExtensionMessage<{ ok: boolean; data?: { id: string }; error?: string }>(
    { type: 'ANALYSE', itemid: ids.itemid, ratingIds: [...ratingIds], requestedTotal, productTitle,
      productInfo: products.get(`${ids.shopid}:${ids.itemid}`), requestId: crypto.randomUUID() } satisfies ExtensionMessage,
  );
  if (!analysis?.ok || !analysis.data?.id) throw Error(analysis?.error ?? 'Không tạo được lượt phân tích.');
  await followAnalysis(analysis.data.id, view);
}

function ensureButtons() {
  if (!document.body) return;
  if (controls && isCurrent(controls)) return;
  controls?.panel.remove();
  controls = undefined;
  const ids = getIds();
  if (!ids) return;

  const panel = document.createElement('div');
  panel.id = 'sra-controls';
  Object.assign(panel.style, { position: 'fixed', right: '22px', bottom: '82px', zIndex: '2147483647',
    display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '8px', maxWidth: '250px',
    fontFamily: 'system-ui, sans-serif', fontSize: '13px' });
  const analyse = document.createElement('button');
  analyse.id = 'sra-analyse';
  analyse.type = 'button';
  analyse.textContent = 'Phân tích sản phẩm';
  const open = document.createElement('button');
  open.id = 'sra-open-popup';
  open.type = 'button';
  open.textContent = 'Đã phân tích xong';
  open.title = 'Mở báo cáo phân tích';
  for (const button of [analyse, open]) {
    Object.assign(button.style, { padding: '11px 16px', border: '1px solid #d94123', borderRadius: '10px',
      boxShadow: '0 4px 16px rgba(137,52,26,.20)', cursor: 'pointer', fontWeight: '700', fontSize: '13px' });
  }
  Object.assign(analyse.style, { background: '#ee4d2d', color: '#fff' });
  Object.assign(open.style, { background: '#fff', color: '#be3820' });
  const status = document.createElement('div');
  status.setAttribute('role', 'status');
  Object.assign(status.style, { color: '#a32f19', background: '#fff', textAlign: 'right' });

  const label = document.createElement('label');
  label.textContent = 'Tổng số review';
  Object.assign(label.style, { display: 'flex', alignItems: 'center', gap: '8px', padding: '7px 10px',
    background: '#fff', color: '#28251f', border: '1px solid #dedbd7', borderRadius: '10px' });
  const total = document.createElement('input');
  total.type = 'number';
  total.min = '1';
  total.max = String(ANALYSIS_REVIEW_LIMIT);
  total.step = '1';
  total.required = true;
  total.value = '500';
  Object.assign(total.style, { width: '76px', padding: '4px 6px', color: '#28251f',
    background: '#fff', border: '1px solid #dedbd7', borderRadius: '5px' });
  label.append(total);

  const view: AnalysisControls = { ids, panel, analyse, total, open, status };
  controls = view;
  showResult(view);
  panel.append(status, open, label, analyse);
  document.body.appendChild(panel);
  analyse.onclick = () => {
    if (!total.reportValidity()) return;
    const requestedTotal = total.valueAsNumber;
    void runAnalysis(view, () => analyseProduct(view, requestedTotal), 'Đang kết nối…');
  };
  open.onclick = async () => {
    if (!view.readyId || open.disabled || !isCurrent(view)) return;
    open.disabled = true;
    const label = open.textContent;
    open.textContent = 'Đang mở tiện ích…';
    view.status.textContent = '';
    try {
      const response = await sendExtensionMessage<{ ok: boolean; error?: string }>(
        { type: 'OPEN_POPUP', id: view.readyId } satisfies ExtensionMessage,
      );
      if (!response?.ok) throw Error(response?.error ?? 'Không mở được tiện ích.');
    } catch (error) {
      if (isCurrent(view)) view.status.textContent = error instanceof Error ? error.message : 'Không mở được tiện ích.';
    } finally {
      open.disabled = false;
      open.textContent = label;
    }
  };
  void restoreAnalysis(view);
}

function fetchStar(ids: ProductIds, star: StarFilter, max: number, offset: number) {
  const requestId = crypto.randomUUID();
  return new Promise<Extract<PageResult, {ok: true}>>((resolve, reject) => {
    const timeout = setTimeout(() => {
      window.removeEventListener('message', onResult);
      reject(Error(`Hết thời gian lấy review ${star}★. Hãy thử lại.`));
    }, 300_000);
    function onResult(event: MessageEvent<PageResult>) {
      const data = event.data;
      if (event.source !== window || event.origin !== location.origin || data?.type !== 'SRA_RESULT'
        || data.channel !== 'analyser' || data.shopid !== ids.shopid || data.itemid !== ids.itemid || data.star !== star || data.requestId !== requestId) return;
      clearTimeout(timeout);
      window.removeEventListener('message', onResult);
      if (data.ok) resolve(data);
      else reject(Error(`Lỗi lấy review ${star}★. ${data.error}`));
    }
    window.addEventListener('message', onResult);
    window.postMessage({ type: 'SRA_FETCH', channel: 'analyser', ...ids, max, offset, star, requestId } satisfies PageRequest, location.origin);
  });
}
function startAnalysisButton() {
  ensureButtons();
  setInterval(ensureButtons, 1000);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (controls && area === 'local' && ('analysisId' in changes || 'lastItemId' in changes)) {
      void restoreAnalysis(controls);
    }
  });
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startAnalysisButton, { once: true });
} else {
  startAnalysisButton();
}
