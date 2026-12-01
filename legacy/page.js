function xhrGet(url) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("GET", url);
    x.setRequestHeader("x-api-source", "pc");
    x.setRequestHeader("x-shopee-language", "vi");
    x.setRequestHeader("x-requested-with", "XMLHttpRequest");
    x.onload = () => { try { resolve(JSON.parse(x.responseText)); } catch (e) { reject(e); } };
    x.onerror = () => reject(new Error("network"));
    x.send();
  });
}

async function fetchAllRatings(shopid, itemid, max = 200) {
  const limit = 50, all = [];
  for (let offset = 0; offset < max; offset += limit) {
    const url = `/api/v2/item/get_ratings?filter=0&flag=1&limit=${limit}&offset=${offset}` +
      `&type=0&exclude_filter=1&filter_size=0&fold_filter=0&relevant_reviews=false` +
      `&request_source=2&need_translation=1&shopid=${shopid}&itemid=${itemid}`;
    const res = await xhrGet(url);
    if (res.error) throw new Error("Shopee error " + res.error);
    const list = res.data?.ratings || [];
    all.push(...list);
    if (list.length < limit) break;
    await new Promise(r => setTimeout(r, 800 + Math.random() * 700)); // tránh bị chặn
  }
  return all;
}

window.addEventListener("message", async (e) => {
  if (e.source !== window || e.data?.type !== "SRA_FETCH") return;
  try {
    const ratings = await fetchAllRatings(e.data.shopid, e.data.itemid, e.data.max);
    window.postMessage({ type: "SRA_RESULT", ok: true, ratings }, "*");
  } catch (err) {
    window.postMessage({ type: "SRA_RESULT", ok: false, error: String(err) }, "*");
  }
});