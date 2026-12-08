import type { PageRequest, PageResult, Rating, StarFilter } from './messages';
import { observeProduct } from './product';
declare const __SRA_CHANNEL__: 'analyser' | 'collector';
if (__SRA_CHANNEL__ === 'analyser') observeProduct();

// This code runs in MAIN world so XHR uses the Shopee page context and cookies.
function xhrGet(url: string): Promise<{ error?: number; data?: { ratings?: Rating[] } }> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('GET', url);
    x.timeout = 15000;
    x.setRequestHeader('x-api-source', 'pc');
    x.setRequestHeader('x-shopee-language', 'vi');
    x.setRequestHeader('x-requested-with', 'XMLHttpRequest');
    x.onload = () => {
      try {
        if (x.status < 200 || x.status >= 300) throw Error(`Shopee trả về HTTP ${x.status}`);
        resolve(JSON.parse(x.responseText));
      } catch (error) { reject(error); }
    };
    x.onerror = () => reject(Error('Không kết nối được với Shopee'));
    x.ontimeout = () => reject(Error('Shopee phản hồi quá chậm. Hãy thử lại.'));
    x.send();
  });
}
async function fetchAllRatings(shopid: string, itemid: string, max: number, star: StarFilter) {
  const limit = 50, all: Rating[] = [];
  // Shopee can include a few ratings from other star groups in a filtered response.
  // Filter locally and scan further pages so a mixed page does not discard valid ratings.
  const maxScan = star ? max * 5 : max;
  const seen = new Set<string>();
  for (let offset = 0; offset < maxScan && all.length < max; offset += limit) {
    const url = `/api/v2/item/get_ratings?filter=0&flag=1&limit=${limit}&offset=${offset}` +
      `&type=${star}&exclude_filter=1&filter_size=0&fold_filter=0&relevant_reviews=false` +
      `&request_source=2&need_translation=1&shopid=${shopid}&itemid=${itemid}`;
    const res = await xhrGet(url);
    if (res.error) throw new Error('Shopee error ' + res.error);
    const list = res.data?.ratings || [];
    for (const rating of list) {
      if (star && rating.rating_star !== star) continue;
      const id = String(rating.cmtid ?? '');
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      all.push(rating);
      if (all.length >= max) break;
    }
    if (list.length < limit || all.length >= max) break;
    await new Promise(r => setTimeout(r, 800 + Math.random() * 700));
  }
  return all;
}
window.addEventListener('message', async event => {
  if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'SRA_FETCH' || event.data.channel !== __SRA_CHANNEL__) return;
  const request = event.data as PageRequest;
  if (!/^\d+$/.test(request.shopid) || !/^\d+$/.test(request.itemid) ||
    !Number.isInteger(request.star) || request.star < 0 || request.star > 5 ||
    !Number.isInteger(request.max) || request.max < 1 || request.max > 1000) return;
  let reply: PageResult;
  try { reply = { type: 'SRA_RESULT', channel: __SRA_CHANNEL__, shopid: request.shopid, itemid: request.itemid, star: request.star, ok: true, ratings: await fetchAllRatings(request.shopid, request.itemid, request.max, request.star) }; }
  catch (e) { reply = { type: 'SRA_RESULT', channel: __SRA_CHANNEL__, shopid: request.shopid, itemid: request.itemid, star: request.star, ok: false, error: String(e) }; }
  window.postMessage(reply, location.origin);
});
