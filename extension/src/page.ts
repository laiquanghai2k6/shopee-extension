import { ANALYSIS_REVIEW_LIMIT, COLLECTOR_REVIEW_LIMIT, type PageRequest, type PageResult, type Rating } from './messages';
import { validRatingId } from './normalize';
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
async function fetchAllRatings({ shopid, itemid, max, star, offset: start = 0 }: PageRequest) {
  const limit = 50, all: Rating[] = [];
  // Shopee can include a few ratings from other star groups in a filtered response.
  // Filter locally and scan further pages so a mixed page does not discard valid ratings.
  const collecting = __SRA_CHANNEL__ === 'collector';
  const seen = new Set<string>();
  let previousPage: string | undefined;
  for (let offset = start; !collecting || offset < (star ? max * 5 : max); offset += limit) {
    const url = `/api/v2/item/get_ratings?filter=0&flag=1&limit=${limit}&offset=${offset}` +
      `&type=${star}&exclude_filter=1&filter_size=0&fold_filter=0&relevant_reviews=false` +
      `&request_source=2&need_translation=1&shopid=${shopid}&itemid=${itemid}`;
    const res = await xhrGet(url);
    if (res.error) throw new Error('Shopee error ' + res.error);
    const list = res.data?.ratings || [];
    const page = JSON.stringify(list.map(rating => rating.rating_id ?? rating.cmtid));
    if (!collecting && page === previousPage) break;
    previousPage = page;
    for (const [index, rating] of list.entries()) {
      if (star && rating.rating_star !== star) continue;
      const id = collecting ? String(rating.cmtid ?? '') : validRatingId(rating);
      if (!collecting && !id) continue;
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      all.push(rating);
      if (all.length === max) {
        const nextOffset = !collecting && (index + 1 < list.length || list.length === limit)
          ? offset + index + 1 : undefined;
        return { ratings: all, nextOffset };
      }
    }
    if (list.length < limit) break;
    await new Promise(r => setTimeout(r, 800 + Math.random() * 700));
  }
  return { ratings: all };
}
window.addEventListener('message', async event => {
  const isSuggestion = __SRA_CHANNEL__ === 'analyser' && event.data?.channel === 'suggestion';
  if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'SRA_FETCH' ||
    (event.data.channel !== __SRA_CHANNEL__ && !isSuggestion)) return;
  const request = event.data as PageRequest;
  if (!/^\d+$/.test(request.shopid) || !/^\d+$/.test(request.itemid) ||
    !Number.isInteger(request.star) || request.star < 0 || request.star > 5 ||
    !Number.isInteger(request.max) || request.max < 1 ||
    request.max > (request.channel === 'collector' ? COLLECTOR_REVIEW_LIMIT : request.channel === 'suggestion' ? 300 : ANALYSIS_REVIEW_LIMIT) ||
    (request.offset !== undefined && (!Number.isSafeInteger(request.offset) || request.offset < 0))) return;
  let reply: PageResult;
  const response = { type: 'SRA_RESULT', channel: request.channel, shopid: request.shopid, itemid: request.itemid, star: request.star, requestId: request.requestId } as const;
  try { reply = { ...response, ok: true, ...await fetchAllRatings(request) }; }
  catch (e) { reply = { ...response, ok: false, error: String(e) }; }
  window.postMessage(reply, location.origin);
});
