import type { PageRequest, PageResult, Rating } from './messages';

// This code runs in MAIN world so XHR uses the Shopee page context and cookies.
function xhrGet(url: string): Promise<{ error?: number; data?: { ratings?: Rating[] } }> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('GET', url);
    x.setRequestHeader('x-api-source', 'pc');
    x.setRequestHeader('x-shopee-language', 'vi');
    x.setRequestHeader('x-requested-with', 'XMLHttpRequest');
    x.onload = () => { try { resolve(JSON.parse(x.responseText)); } catch (e) { reject(e); } };
    x.onerror = () => reject(new Error('network'));
    x.send();
  });
}
async function fetchAllRatings(shopid: string, itemid: string, max = 200) {
  const limit = 50, all: Rating[] = [];
  for (let offset = 0; offset < max; offset += limit) {
    const url = `/api/v2/item/get_ratings?filter=0&flag=1&limit=${limit}&offset=${offset}` +
      `&type=0&exclude_filter=1&filter_size=0&fold_filter=0&relevant_reviews=false` +
      `&request_source=2&need_translation=1&shopid=${shopid}&itemid=${itemid}`;
    const res = await xhrGet(url);
    if (res.error) throw new Error('Shopee error ' + res.error);
    const list = res.data?.ratings || [];
    all.push(...list);
    if (list.length < limit) break;
    await new Promise(r => setTimeout(r, 800 + Math.random() * 700));
  }
  return all;
}
window.addEventListener('message', async event => {
  if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'SRA_FETCH') return;
  const request = event.data as PageRequest;
  if (!/^\d+$/.test(request.shopid) || !/^\d+$/.test(request.itemid)) return;
  let reply: PageResult;
  try { reply = { type: 'SRA_RESULT', shopid: request.shopid, itemid: request.itemid, ok: true, ratings: await fetchAllRatings(request.shopid, request.itemid, request.max) }; }
  catch (e) { reply = { type: 'SRA_RESULT', shopid: request.shopid, itemid: request.itemid, ok: false, error: String(e) }; }
  window.postMessage(reply, location.origin);
});
