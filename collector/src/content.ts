import type { PageRequest, PageResult, Rating, StarFilter } from '../../extension/src/messages';
import { sendExtensionMessage } from '../../extension/src/runtime';

function getIds() {
  const match = location.pathname.match(/i\.(\d+)\.(\d+)/);
  return match ? { shopid: match[1], itemid: match[2] } : null;
}

type ArchiveReply = { ok: boolean; saved?: number; filename?: string; error?: string };
type Collection = {
  shopid: string; itemid: string; stars: StarFilter[]; index: number;
  saved: number; files: number; perStar: string[];
};
let collection: Collection | null = null;
let fetchingStar: StarFilter | null = null;

function sendBatch(shopid: string, itemid: string, star: StarFilter, ratings: Rating[]) {
  return new Promise<ArchiveReply>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Máy chủ không phản hồi sau 25 giây')), 25000);
    void sendExtensionMessage<ArchiveReply>({ type: 'ARCHIVE_REVIEWS', shopid, itemid, star, ratings })
      .then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

function finish(button: HTMLButtonElement, select: HTMLSelectElement | null, message: string) {
  button.textContent = message;
  button.disabled = false;
  if (select) select.disabled = false;
  collection = null;
  fetchingStar = null;
}

function fetchNextStar(button: HTMLButtonElement) {
  if (!collection) return;
  if (collection.index >= collection.stars.length) {
    finish(button, document.getElementById('src-star') as HTMLSelectElement | null,
      `Đã lưu ${collection.saved} review (${collection.perStar.join(', ')}; ${collection.files} file)`);
    return;
  }
  fetchingStar = collection.stars[collection.index];
  button.textContent = `Đang lấy ${fetchingStar} sao (${collection.index + 1}/${collection.stars.length})...`;
  window.postMessage({ type: 'SRA_FETCH', channel: 'collector', shopid: collection.shopid,
    itemid: collection.itemid, max: 1000, star: fetchingStar } satisfies PageRequest, location.origin);
}

function ensureButton() {
  let button = document.getElementById('src-collect') as HTMLButtonElement | null;
  if (!getIds()) { button?.remove(); document.getElementById('src-star')?.remove(); return; }
  if (button) return;
  const select = document.createElement('select'); select.id = 'src-star';
  select.setAttribute('aria-label', 'Chọn số sao cần lấy');
  for (const [value, label] of [['0', 'Tất cả (tối đa 1.000 mỗi sao)'], ['1', '1 sao'], ['2', '2 sao'], ['3', '3 sao'], ['4', '4 sao'], ['5', '5 sao']]) select.add(new Option(label, value));
  Object.assign(select.style, { position: 'fixed', right: '22px', bottom: '190px', zIndex: '2147483647', padding: '8px 12px', background: '#fff', color: '#222', borderRadius: '8px', fontFamily: 'system-ui,sans-serif' });
  document.body.appendChild(select);
  button = document.createElement('button'); button.id = 'src-collect'; button.textContent = 'Thu thập review';
  Object.assign(button.style, { position: 'fixed', right: '22px', bottom: '142px', zIndex: '2147483647', padding: '11px 16px', borderRadius: '999px', border: '1px solid #285e54', background: '#167b68', color: '#fff', cursor: 'pointer', fontFamily: 'system-ui,sans-serif', fontWeight: '700', fontSize: '13px' });
  document.body.appendChild(button);
  button.onclick = () => {
    const ids = getIds(); if (!ids || collection) return;
    const choice = Number(select.value) as StarFilter;
    collection = { ...ids, stars: choice === 0 ? [1, 2, 3, 4, 5] : [choice], index: 0, saved: 0, files: 0, perStar: [] };
    select.disabled = true; button!.disabled = true;
    fetchNextStar(button!);
  };
}

window.addEventListener('message', event => {
  if (!collection || fetchingStar === null || event.source !== window || event.origin !== location.origin ||
    event.data?.type !== 'SRA_RESULT' || event.data.channel !== 'collector') return;
  const data = event.data as PageResult;
  const ids = getIds(); const button = document.getElementById('src-collect') as HTMLButtonElement | null;
  const select = document.getElementById('src-star') as HTMLSelectElement | null;
  if (!button || !ids || ids.shopid !== collection.shopid || ids.itemid !== collection.itemid ||
    data.shopid !== collection.shopid || data.itemid !== collection.itemid || data.star !== fetchingStar) return;
  if (!data.ok) {
    finish(button, select, `Lỗi ở ${fetchingStar} sao (đã lưu ${collection.saved}): ${data.error}`);
    return;
  }
  const current = collection;
  const star = fetchingStar;
  // Ignore duplicate responses while the batches for this star are being archived.
  fetchingStar = null;
  void (async () => {
    let saved = 0;
    try {
      for (let offset = 0; offset < data.ratings.length; offset += 100) {
        button.textContent = `Đang lưu ${star} sao: ${saved}/${data.ratings.length}...`;
        const response = await sendBatch(current.shopid, current.itemid, star, data.ratings.slice(offset, offset + 100));
        if (!response?.ok) throw Error(response?.error ?? 'Máy chủ từ chối lưu review');
        saved += response.saved ?? 0;
        current.saved += response.saved ?? 0;
        current.files++;
      }
      current.perStar.push(`${star}★: ${saved}`);
      current.index++;
      fetchNextStar(button);
    } catch (error) {
      finish(button, select, `Lỗi ở ${star} sao (đã lưu ${current.saved}): ${error instanceof Error ? error.message : String(error)}`);
    }
  })();
});

ensureButton(); setInterval(ensureButton, 1000);
