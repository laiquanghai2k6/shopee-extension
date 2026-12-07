import { ANALYSIS_REVIEW_LIMIT, type PageRequest, type PageResult, type ExtensionMessage } from './messages';
import { sendExtensionMessage } from './runtime';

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
let awaitingReviews = false;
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
      button!.textContent = `Đang lấy tối đa ${ANALYSIS_REVIEW_LIMIT} review...`;
      awaitingReviews = true;
      window.postMessage({ type: 'SRA_FETCH', channel: 'analyser', ...ids, max: ANALYSIS_REVIEW_LIMIT, star: 0 } satisfies PageRequest, location.origin);
    } catch (error) {
      button!.textContent = error instanceof Error ? error.message : 'Không kết nối được API';
      button!.disabled = false; fetching = false;
    }
  };
  void restoreAnalysis(getIds()!.itemid, button).catch(() => {
    if (!fetching) button!.textContent = 'Không tải được kết quả cũ. Bấm để phân tích lại.';
  });
}

window.addEventListener('message', event => {
  if (!awaitingReviews || event.source !== window || event.origin !== location.origin || event.data?.type !== 'SRA_RESULT' || event.data.channel !== 'analyser') return;
  const data = event.data as PageResult;
  const ids = getIds(); const button = document.getElementById('sra-analyse') as HTMLButtonElement | null;
  if (!button || !ids || data.shopid !== ids.shopid || data.itemid !== ids.itemid || data.star !== 0) return;
  awaitingReviews = false;
  if (!data.ok) {
    button.textContent = 'Lỗi lấy review: ' + data.error; button.disabled = false; fetching = false; return;
  }
  button.textContent = `Đang gửi ${data.ratings.length} review...`;
  void sendExtensionMessage<{ ok: boolean; sent?: number; analysisId?: string; error?: string }>(
    { type: 'SEND_REVIEWS', ...ids, star: 0, ratings: data.ratings, productTitle: getProductTitle() } satisfies ExtensionMessage,
  ).then(response => {
      if (!response?.ok || !response.analysisId) throw Error(response?.error ?? 'Không tạo được job phân tích');
      button.textContent = `Đã nhận ${response.sent} review. Đang chờ AI phân tích...`;
      return followAnalysis(response.analysisId, button);
    }).catch(error => {
      button.textContent = error instanceof Error ? error.message : 'Không tải được kết quả phân tích';
    }).finally(() => { button.disabled = false; fetching = false; });
});
ensureButton(); setInterval(ensureButton, 1000);
