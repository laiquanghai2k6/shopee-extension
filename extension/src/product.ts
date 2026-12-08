import type { ProductInfo } from './messages';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function label(value: unknown, limit: number) {
  return typeof value === 'string' ? value.trim().slice(0, limit) || undefined : undefined;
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
    sold: label(typeof sold === 'number' && Number.isFinite(sold) ? String(sold) : sold, 80),
    stock: Number.isSafeInteger(stock) ? stock : undefined,
  };
}

export function observeProduct() {
  const target = '/api/v4/pdp/get_pc';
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

  const originalFetch = window.fetch;
  window.fetch = async function (this: Window, ...args: Parameters<typeof fetch>) {
    const response = await originalFetch.apply(this, args);
    if (response.ok && isProduct(response.url)) void response.clone().json().then(publish).catch(() => {});
    return response;
  };

  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, ...args: Parameters<XMLHttpRequest['send']>) {
    const onLoadEnd = () => {
      if (this.status < 200 || this.status >= 300 || !isProduct(this.responseURL)) return;
      try {
        if (this.responseType === 'json') publish(this.response);
        else if (!this.responseType || this.responseType === 'text') publish(JSON.parse(this.responseText));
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
