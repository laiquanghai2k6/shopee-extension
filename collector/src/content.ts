import type { PageRequest, PageResult, Rating, StarFilter } from '../../extension/src/messages';

function getIds() {
  const match = location.pathname.match(/i\.(\d+)\.(\d+)/);
  return match ? { shopid: match[1], itemid: match[2] } : null;
}
let fetchingStar: StarFilter | null = null;
type ArchiveReply = { ok: boolean; saved?: number; filename?: string; error?: string };

function sendBatch(shopid: string, itemid: string, star: StarFilter, ratings: Rating[]) {
  return new Promise<ArchiveReply>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Máy chủ không phản hồi sau 25 giây')), 25000);
    chrome.runtime.sendMessage({ type: 'ARCHIVE_REVIEWS', shopid, itemid, star, ratings }, (response: ArchiveReply) => {
      clearTimeout(timer);
      if (chrome.runtime.lastError) reject(Error(chrome.runtime.lastError.message));
      else resolve(response);
    });
  });
}

function ensureButton() {
  let button = document.getElementById('src-collect') as HTMLButtonElement | null;
  if (!getIds()) { button?.remove(); document.getElementById('src-star')?.remove(); return; }
  if (button) return;
  const select = document.createElement('select'); select.id = 'src-star';
  select.setAttribute('aria-label', 'Chọn số sao cần lấy');
  for (const [value, label] of [['0', 'Tất cả số sao'], ['1', '1 sao'], ['2', '2 sao'], ['3', '3 sao'], ['4', '4 sao'], ['5', '5 sao']]) select.add(new Option(label, value));
  Object.assign(select.style, { position: 'fixed', right: '22px', bottom: '190px', zIndex: '2147483647', padding: '8px 12px', background: '#fff', color: '#222', borderRadius: '8px', fontFamily: 'system-ui,sans-serif' });
  document.body.appendChild(select);
  button = document.createElement('button'); button.id = 'src-collect'; button.textContent = 'Thu thập review';
  Object.assign(button.style, { position: 'fixed', right: '22px', bottom: '142px', zIndex: '2147483647', padding: '11px 16px', borderRadius: '999px', border: '1px solid #285e54', background: '#167b68', color: '#fff', cursor: 'pointer', fontFamily: 'system-ui,sans-serif', fontWeight: '700', fontSize: '13px' });
  document.body.appendChild(button);
  button.onclick = () => {
    const ids = getIds(); if (!ids || fetchingStar !== null) return;
    fetchingStar = Number(select.value) as StarFilter;
    select.disabled = true; button!.disabled = true; button!.textContent = 'Đang lấy review...';
    window.postMessage({ type: 'SRA_FETCH', channel: 'collector', ...ids, max: 1000, star: fetchingStar } satisfies PageRequest, location.origin);
  };
}

window.addEventListener('message', event => {
  if (fetchingStar === null || event.source !== window || event.origin !== location.origin || event.data?.type !== 'SRA_RESULT' || event.data.channel !== 'collector') return;
  const data = event.data as PageResult;
  const ids = getIds(); const button = document.getElementById('src-collect') as HTMLButtonElement | null;
  const select = document.getElementById('src-star') as HTMLSelectElement | null;
  if (!button || !ids || data.shopid !== ids.shopid || data.itemid !== ids.itemid || data.star !== fetchingStar) return;
  if (!data.ok) { button.textContent = 'Lỗi lấy review: ' + data.error; button.disabled = false; if (select) select.disabled = false; fetchingStar = null; return; }
  void (async () => {
    let saved = 0; let files = 0;
    try {
      for (let offset = 0; offset < data.ratings.length; offset += 100) {
        button.textContent = `Đã lưu ${saved}/${data.ratings.length} review...`;
        const response = await sendBatch(ids.shopid, ids.itemid, data.star, data.ratings.slice(offset, offset + 100));
        if (!response?.ok) throw Error(response?.error ?? 'Máy chủ từ chối lưu review');
        saved += response.saved ?? 0; files++;
      }
      if (!data.ratings.length) throw Error('Không có review để lưu');
      button.textContent = `Đã lưu ${saved} review (${files} file trong received/)`;
    } catch (error) {
      button.textContent = `Lỗi sau ${saved} review: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      button.disabled = false; if (select) select.disabled = false; fetchingStar = null;
    }
  })();
});
ensureButton(); setInterval(ensureButton, 1000);
