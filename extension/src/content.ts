import type { PageRequest, PageResult, ExtensionMessage } from './messages';
function getIds() { const m = location.pathname.match(/i\.(\d+)\.(\d+)/); return m ? { shopid: m[1], itemid: m[2] } : null; }
function ensureButton() {
  let btn = document.getElementById('sra-btn') as HTMLButtonElement | null;
  if (!getIds()) { btn?.remove(); return; }
  if (btn) return;
  btn = document.createElement('button'); btn.id = 'sra-btn'; btn.textContent = '★  Lấy đánh giá';
  btn.title = 'Lấy đánh giá sản phẩm để phân tích';
  Object.assign(btn.style, { position: 'fixed', right: '22px', bottom: '82px', zIndex: '2147483647', maxWidth: '230px', padding: '11px 16px', background: '#ee4d2d', color: '#fff', border: '1px solid #d94123', borderRadius: '999px', boxShadow: '0 7px 22px rgba(137, 52, 26, .28)', cursor: 'pointer', fontFamily: 'system-ui, sans-serif', fontWeight: '700', fontSize: '13px', lineHeight: '1.4', whiteSpace: 'normal' });
  document.body.appendChild(btn);
  btn.onclick = async () => { const ids = getIds(); if (!ids) return; btn!.disabled = true; btn!.textContent = 'Đang kết nối...'; try { const session = await chrome.runtime.sendMessage({ type: 'ENSURE_SESSION' } satisfies ExtensionMessage) as { ok: boolean; error?: string }; if (!session?.ok) throw Error(session?.error ?? 'Không kết nối được API'); btn!.textContent = 'Đang lấy đánh giá...'; window.postMessage({ type: 'SRA_FETCH', ...ids, max: 200 } satisfies PageRequest, location.origin); } catch (error) { btn!.textContent = error instanceof Error ? error.message : 'Không kết nối được API'; btn!.disabled = false; } };
}
window.addEventListener('message', event => {
  if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'SRA_RESULT') return;
  const data = event.data as PageResult;
  const ids = getIds(); const btn = document.getElementById('sra-btn');
  if (!btn || !ids || data.shopid !== ids.shopid || data.itemid !== ids.itemid) return;
  if (!data.ok) { btn.textContent = 'Lỗi lấy review: ' + data.error; (btn as HTMLButtonElement).disabled = false; return; }
  btn.textContent = `Đã lấy ${data.ratings.length} review, đang gửi...`;
  chrome.runtime.sendMessage({ type: 'SEND_REVIEWS', ...ids, ratings: data.ratings } satisfies ExtensionMessage, (response: { ok: boolean; sent?: number; error?: string }) => {
    btn.textContent = response?.ok ? `Đã gửi ${response.sent} review` : `Lỗi gửi: ${response?.error ?? chrome.runtime.lastError?.message ?? 'Không rõ'}`;
    (btn as HTMLButtonElement).disabled = false;
  });
});
ensureButton(); setInterval(ensureButton, 1000);
