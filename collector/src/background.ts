import type { Rating, StarFilter } from '../../extension/src/messages';

const BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/$/, '');
type CollectMessage = { type: 'ARCHIVE_REVIEWS'; shopid: string; itemid: string; star: StarFilter; ratings: Rating[] };

async function archive(message: CollectMessage, sender: chrome.runtime.MessageSender) {
  if (!sender.url?.startsWith('https://shopee.vn/') || !/^\d+$/.test(message.shopid) || !/^\d+$/.test(message.itemid) ||
    !Number.isInteger(message.star) || message.star < 0 || message.star > 5 || !Array.isArray(message.ratings) || message.ratings.length > 100)
    throw Error('Yêu cầu thu thập không hợp lệ');
  if (!message.ratings.length) throw Error('Sản phẩm không trả về review nào.');
  const response = await fetch(`${BASE}/api/v1/reviews/archive`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ shopid: message.shopid, itemid: message.itemid, star: message.star, ratings: message.ratings }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.detail ?? `HTTP ${response.status}`);
  return { ok: true, saved: data.saved, filename: data.filename };
}

chrome.runtime.onMessage.addListener((message: CollectMessage, sender, sendResponse) => {
  if (message?.type !== 'ARCHIVE_REVIEWS') return;
  archive(message, sender).then(sendResponse).catch(error => sendResponse({ ok: false, error: String(error.message ?? error) }));
  return true;
});
