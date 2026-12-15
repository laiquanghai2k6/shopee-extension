import type { ProductInfo, PdpRecommendation, PdpRecommendationCapture, Recommendation, RecommendationCapture } from './messages';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function label(value: unknown, limit: number) {
  return typeof value === 'string' ? value.trim().slice(0, limit) || undefined : undefined;
}

function productImage(value: unknown) {
  const image = typeof value === 'string' ? value.trim()
    : label(record(value).image_url ?? record(value).url ?? record(value).image, 500);
  if (!image) return undefined;
  if (/^https?:\/\//i.test(image)) return image;
  if (image.startsWith('//')) return `https:${image}`;
  const imagePath = image.replace(/^\/?file\//, '');
  return imagePath ? `https://down-vn.img.susercontent.com/file/${imagePath}` : undefined;
}

function number(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function readProduct(json: unknown): ProductInfo | undefined {
  const data = record(record(json).data);
  const item = record(data.item);
  const shop_id = String(item.shop_id ?? '');
  const item_id = String(item.item_id ?? '');
  if (!/^\d{1,40}$/.test(shop_id) || !/^\d{1,40}$/.test(item_id)) return;

  const review = record(data.product_review);
  const pricing = record(record(data.product_price).price);
  const min = number(pricing.min_value) ?? number(item.price_min);
  const max = number(pricing.max_value) ?? number(item.price_max);
  const range = min !== undefined && max !== undefined && max > min;
  const price = range ? min : number(pricing.single_value) ?? number(item.price) ?? min;
  const variation = record(data.product_variation);
  const tiers = variation.tier_variations ?? item.tier_variations;
  const options = Array.isArray(tiers) ? [...new Set(tiers.flatMap(tier => {
    const names = record(tier).options;
    return Array.isArray(names) ? names.flatMap(name => {
      const option = label(typeof name === 'string' ? name : record(name).name, 160);
      return option ? [option] : [];
    }) : [];
  }))].slice(0, 50) : [];
  const rating = number(review.rating_star);
  const reviewCounts = Array.isArray(review.rating_count) ? review.rating_count as unknown[]
    : Array.isArray(review.rating_count_by_star) ? review.rating_count_by_star as unknown[] : [];
  const ratingCount = reviewCounts.length >= 6 ? number(reviewCounts[0]) : number(review.rating_count);
  const stockData = record(data.stock);
  const stock = number(data.stock) ?? number(stockData.total_stock) ?? number(item.stock);
  const sold = review.sold_count_display;

  return {
    shop_id, item_id,
    title: label(item.title ?? item.name, 500),
    description: label(item.description ?? data.description, 6000),
    options: options.length ? options : undefined,
    price_vnd: price === undefined ? undefined : price / 100_000,
    max_price_vnd: range ? max / 100_000 : undefined,
    rating: rating !== undefined && rating <= 5 ? rating : undefined,
    rating_count: ratingCount,
    star_counts: reviewCounts.length >= 6 ? Object.fromEntries(reviewCounts.slice(1, 6).map((count, index) => [String(index + 1), number(count) ?? 0]))
      : reviewCounts.length === 5 ? Object.fromEntries(reviewCounts.map((count, index) => [String(index + 1), number(count) ?? 0])) : undefined,
    sold: label(typeof sold === 'number' && Number.isFinite(sold) ? String(sold) : sold, 80),
    stock: Number.isSafeInteger(stock) ? stock : undefined,
  };
}

export function observeProduct() {
  const target = '/api/v4/pdp/get_pc';
  const recommendationTarget = '/api/v4/recommend/recommend_v2';
  const pdpRecommendationTarget = '/api/v4/recommend/pdp_recommend';
  const isProduct = (url: string) => {
    if (!url.includes(target)) return false;
    try {
      const parsed = new URL(url, location.href);
      return parsed.origin === location.origin && parsed.pathname === target;
    } catch {
      return false;
    }
  };
  function publish(json: unknown) {
    const product = readProduct(json);
    if (product) window.postMessage({ type: 'SRA_PRODUCT', product }, location.origin);
  }
  function publishRecommendations(json: unknown, source: 'same_shop' | 'pdp') {
    const data = record(record(json).data);
    if (!Array.isArray(data.units)) return;
    const recommendations: Recommendation[] = data.units.flatMap((unit: unknown) => {
      const item = record(record(unit).item);
      const info = record(item.item_data);
      const displayed = record(item.item_card_displayed_asset);
      const shop_id = String(info.shopid ?? info.shop_id ?? '');
      const item_id = String(info.itemid ?? info.item_id ?? '');
      if (!/^\d{1,40}$/.test(shop_id) || !/^\d{1,40}$/.test(item_id)) return [];
      const counts = Array.isArray(record(info.item_rating).rating_count)
        ? record(info.item_rating).rating_count as unknown[] : [];
      const rating_count = counts.length === 6 ? number(counts[0])
        : counts.length ? counts.reduce((sum: number, count) => sum + (number(count) ?? 0), 0) : undefined;
      const star_counts = counts.length >= 6
        ? Object.fromEntries(counts.slice(1, 6).map((count, index) => [String(index + 1), number(count) ?? 0])) : undefined;
      const rawPrice = number(record(info.item_card_display_price).price) ?? number(record(displayed.display_price).price);
      const image = [displayed.image, Array.isArray(displayed.images) ? displayed.images[0] : undefined,
        info.image, Array.isArray(info.images) ? info.images[0] : undefined, info.cover_image]
        .map(productImage).find((candidate): candidate is string => Boolean(candidate));
      const title = label(displayed.name ?? info.name ?? info.title, 500) ?? `Sản phẩm #${item_id}`;
      const rating = number(record(info.item_rating).rating_star);
      const sold = label(record(info.item_card_display_sold_count).text ?? record(displayed.sold_count).text, 80);
      const base = { shop_id, item_id, title, image,
        price_vnd: rawPrice === undefined ? undefined : rawPrice / 100_000,
        rating: rating !== undefined && rating <= 5 ? rating : undefined, rating_count, star_counts, sold };
      if (source === 'same_shop') return [base];
      const assetFlags = record(displayed.icon_in_image);
      const adsText = String(record(assetFlags.ads_text).text ?? assetFlags.ads_text ?? '');
      const itemData = record(unit);
      const shopName = label(record(info.shop_data).shop_name, 200);
      return [{ ...base, is_ad: adsText.toLowerCase() === 'ad', is_virtual: Number(itemData.ctx_item_type) === 2, shop_name: shopName }];
    });
    const capture: RecommendationCapture | PdpRecommendationCapture = source === 'same_shop'
      ? { type: 'SRA_RECOMMENDATIONS', recommendations }
      : { type: 'SRA_PDP_RECOMMENDATIONS', recommendations: recommendations as PdpRecommendation[] };
    window.postMessage(capture, location.origin);
  }

  const originalFetch = window.fetch;
  window.fetch = async function (this: Window, ...args: Parameters<typeof fetch>) {
    const response = await originalFetch.apply(this, args);
    if (response.ok && isProduct(response.url)) void response.clone().json().then(publish).catch(() => {});
    if (response.ok && response.url.includes(recommendationTarget)) void response.clone().json().then(json => publishRecommendations(json, 'same_shop')).catch(() => {});
    if (response.ok && response.url.includes(pdpRecommendationTarget)) void response.clone().json().then(json => publishRecommendations(json, 'pdp')).catch(() => {});
    return response;
  };

  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, ...args: Parameters<XMLHttpRequest['send']>) {
    const onLoadEnd = () => {
      if (this.status < 200 || this.status >= 300) return;
      try {
        const isRecommendation = this.responseURL.includes(recommendationTarget);
        const isPdpRecommendation = this.responseURL.includes(pdpRecommendationTarget);
        if (!isRecommendation && !isPdpRecommendation && !isProduct(this.responseURL)) return;
        const json = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
        if (isRecommendation) publishRecommendations(json, 'same_shop');
        else if (isPdpRecommendation) publishRecommendations(json, 'pdp');
        else publish(json);
      } catch {
        // The shop can return a non-JSON response.
      }
    };
    this.addEventListener('loadend', onLoadEnd, { once: true });
    try {
      originalSend.apply(this, args);
    } catch (error) {
      this.removeEventListener('loadend', onLoadEnd);
      throw error;
    }
  };
}
