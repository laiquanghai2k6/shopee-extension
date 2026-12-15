import { ANALYSIS_REVIEW_LIMIT, type PageRequest, type PageResult, type ExtensionMessage, type StarFilter, type ProductCapture, type ProductInfo, type Recommendation, type RecommendationCapture, type PdpRecommendation, type PdpRecommendationCapture, type Rating } from './messages';
import { validRatingId } from './normalize';
import { sendExtensionMessage } from './runtime';

const products = new Map<string, ProductInfo>();
let recommendations: Recommendation[] = [];
let recommendationButton: HTMLButtonElement | undefined;
let recommendationStatus: HTMLDivElement | undefined;
let recommendationResults: HTMLDivElement | undefined;
let recommendationPanel: HTMLElement | undefined;
let recommendationBusy = false;
let pdpRecommendations: PdpRecommendation[] = [];
let pdpButton: HTMLButtonElement | undefined;
let pdpStatus: HTMLDivElement | undefined;
let pdpResults: HTMLDivElement | undefined;
let pdpPanel: HTMLElement | undefined;
let pdpBusy = false;
window.addEventListener('message', (event: MessageEvent<ProductCapture>) => {
  if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'SRA_PRODUCT') return;
  const product = event.data.product;
  if (typeof product?.shop_id !== 'string' || typeof product.item_id !== 'string'
      || !/^\d{1,40}$/.test(product.shop_id) || !/^\d{1,40}$/.test(product.item_id)) return;
  const key = `${product.shop_id}:${product.item_id}`;
  products.delete(key);
  products.set(key, product);
  if (products.size > 8) products.delete(products.keys().next().value!);
});

window.addEventListener('message', (event: MessageEvent<RecommendationCapture>) => {
  if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'SRA_RECOMMENDATIONS' || !Array.isArray(event.data.recommendations)) return;
  recommendations = mergeRecommendations(recommendations, event.data.recommendations);
  if (recommendationPanel) recommendationPanel.hidden = false;
  if (recommendationButton) recommendationButton.disabled = recommendationBusy;
  if (recommendationStatus && !recommendationBusy) recommendationStatus.textContent = recommendations.length
    ? `Đã nhận ${recommendations.length} sản phẩm cùng shop.` : 'Shopee chưa tải danh sách gợi ý cho trang này.';
});

window.addEventListener('message', (event: MessageEvent<PdpRecommendationCapture>) => {
  if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'SRA_PDP_RECOMMENDATIONS' || !Array.isArray(event.data.recommendations)) return;
  pdpRecommendations = mergeRecommendations(pdpRecommendations, event.data.recommendations) as PdpRecommendation[];
  if (pdpPanel) pdpPanel.hidden = false;
  if (pdpStatus && !pdpBusy) pdpStatus.textContent = pdpRecommendations.length
    ? `Đã nhận ${pdpRecommendations.length} sản phẩm “Có thể bạn cũng thích”.`
    : 'Shopee chưa trả về sản phẩm gợi ý.';
});

function mergeRecommendations<T extends Recommendation>(current: T[], incoming: T[]): T[] {
  const rows = new Map(current.map(item => [`${item.shop_id}:${item.item_id}`, item]));
  for (const item of incoming) rows.set(`${item.shop_id}:${item.item_id}`, { ...rows.get(`${item.shop_id}:${item.item_id}`), ...item });
  return [...rows.values()];
}

function getIds() {
  const match = location.pathname.match(/i\.(\d+)\.(\d+)/);
  return match ? { shopid: match[1], itemid: match[2] } : null;
}

function fetchSuggestionReviews(product: Recommendation, star: StarFilter, max: number, offset = 0): Promise<Extract<PageResult, {ok: true}>> {
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      window.removeEventListener('message', onResult);
      reject(Error('Shopee không trả lời khi lấy review.'));
    }, 90_000);
    function onResult(event: MessageEvent<PageResult>) {
      const data = event.data;
      if (event.source !== window || event.origin !== location.origin || data?.type !== 'SRA_RESULT'
        || data.channel !== 'suggestion' || data.shopid !== product.shop_id || data.itemid !== product.item_id || data.requestId !== requestId) return;
      clearTimeout(timeout);
      window.removeEventListener('message', onResult);
      if (data.ok) resolve(data); else reject(Error(data.error));
    }
    window.addEventListener('message', onResult);
    window.postMessage({ type: 'SRA_FETCH', channel: 'suggestion', shopid: product.shop_id,
      itemid: product.item_id, max, star, offset, requestId } satisfies PageRequest, location.origin);
  });
}

type CollectedSample = { ratings: Rating[]; ratingIds: string[]; perStar: Record<string, number> };
const SAMPLE_PER_STAR = 10;
const SAMPLE_TOTAL = 25;

async function collectRecommendationSample(product: Recommendation, progress: (text: string) => void): Promise<CollectedSample> {
  const groups = new Map<number, { pool: Rating[]; selected: Rating[]; ids: Set<string>; attempted: Set<string>; offset: number; exhausted: boolean }>();
  for (const star of [1, 2, 3, 4, 5]) {
    progress(`Đang lấy review ${star}★ của sản phẩm…`);
    const page = await fetchSuggestionReviews(product, star as StarFilter, SAMPLE_PER_STAR);
    const ids = new Set<string>();
    const ratings = page.ratings.filter(rating => {
      const id = validRatingId(rating);
      if (!id || ids.has(id)) return false;
      ids.add(id); return true;
    });
    groups.set(star, { pool: ratings, selected: [], ids, attempted: new Set(), offset: page.nextOffset ?? 0,
      exhausted: page.nextOffset === undefined || ratings.length < SAMPLE_PER_STAR });
    await new Promise(resolve => setTimeout(resolve, 250));
  }

  const textKeys = new Set<string>();
  const normalizeText = (rating: Rating) => String(rating.comment ?? '').toLocaleLowerCase('vi')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const quality = (rating: Rating) => {
    const comment = String(rating.comment ?? '').trim();
    const media = Boolean(rating.has_media || (Array.isArray(rating.images) && rating.images.length) || (Array.isArray(rating.videos) && rating.videos.length));
    const likes = Number(rating.like_count ?? 0);
    const time = Number(rating.ctime ?? 0);
    const verified = Boolean(rating.is_buyer || rating.is_verified_purchase || rating.verified_purchase);
    return Math.min(comment.length, 300) / 100 + (media ? 1 : 0) + Math.log1p(Math.max(0, likes)) / 3 +
      (verified ? .7 : 0) + (time > 0 ? Math.min(1, time / 2_000_000_000) : 0);
  };
  const invalidText = (rating: Rating) => {
    const text = String(rating.comment ?? '').trim();
    return text.length < 8 || /https?:\/\/|www\./i.test(text) || /^(ok|good|tot|dep|giao hang nhanh|nice)[!.\s]*$/i.test(text);
  };
  const chosen: Rating[] = [];
  function take(group: { pool: Rating[]; selected: Rating[]; attempted: Set<string> }, quota: number) {
    let added = 0;
    const remaining = group.pool.filter(rating => {
      const id = validRatingId(rating);
      return Boolean(id && !group.attempted.has(id));
    })
      .sort((a, b) => quality(b) - quality(a));
    for (const rating of remaining) {
      if (added >= quota) break;
      const id = validRatingId(rating);
      if (!id) continue;
      // Mark every inspected review, including spam and cross-star duplicates, so
      // an exhausted group cannot keep the backfill loop alive forever.
      group.attempted.add(id);
      if (invalidText(rating)) continue;
      const key = normalizeText(rating);
      if (!key || textKeys.has(key)) continue;
      if (chosen.some(previous => {
        const prior = normalizeText(previous);
        const shorter = key.length < prior.length ? key : prior;
        const longer = key.length < prior.length ? prior : key;
        return shorter.length >= 30 && longer.includes(shorter);
      })) continue;
      textKeys.add(key);
      group.selected.push(rating);
      chosen.push(rating);
      added++;
    }
    return added;
  }
  for (const group of groups.values()) take(group, SAMPLE_PER_STAR);
  let total = chosen.length;
  while (total < SAMPLE_TOTAL) {
    const available = [...groups.entries()].filter(([, group]) => !group.exhausted || group.pool.some(rating => {
      const id = validRatingId(rating);
      return Boolean(id && !group.attempted.has(id));
    }));
    if (!available.length) break;
    let remaining = SAMPLE_TOTAL - total;
    const share = Math.ceil(remaining / available.length);
    for (const [star, group] of available) {
      if (remaining <= 0) break;
      const quota = Math.min(share, remaining);
      progress(`Đang bù review còn thiếu từ nhóm ${star}★ · ${total}/${SAMPLE_TOTAL}…`);
      let added = take(group, quota);
      while (added < quota && !group.exhausted) {
        const page = await fetchSuggestionReviews(product, star as StarFilter, Math.min(100, quota - added), group.offset);
        for (const rating of page.ratings) {
          const id = validRatingId(rating);
          if (!id || group.ids.has(id)) continue;
          group.ids.add(id); group.pool.push(rating);
        }
        const previousOffset = group.offset;
        group.offset = page.nextOffset ?? group.offset;
        if (page.nextOffset === undefined || page.nextOffset <= previousOffset) group.exhausted = true;
        added += take(group, quota - added);
        if (!page.ratings.length) group.exhausted = true;
      }
      total += added;
      remaining -= added;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }

  const ratings = chosen.slice(0, SAMPLE_TOTAL);
  const ratingIds = new Set(ratings.map(validRatingId).filter((id): id is string => Boolean(id)));
  const perStar = Object.fromEntries([...groups.entries()].map(([star, group]) => [String(star), group.selected.length]));
  return { ratings, ratingIds: [...ratingIds], perStar };
}

type RecommendationAiSummary = {
  summary?: string;
  strengths?: { aspect: string; frequency: string; evidence_review_ids: string[] }[];
  weaknesses?: { aspect: string; frequency: string; evidence_review_ids: string[] }[];
  aspect_scores?: Record<string, number>;
  target_audience?: string[];
  use_cases?: string[];
  red_flags?: string[];
  best_for?: string;
  avoid_if?: string;
  evidence_reviews?: Rating[];
  sentiment_label?: string;
  weighted_sentiment?: { positive?: number; neutral?: number; negative?: number; insufficient?: number };
  sampled_star_counts?: Record<string, number>;
  scope?: { analyzed?: number; collected?: number; requested?: number; stars?: Record<string, number> };
  sentiment?: { positive?: number; neutral?: number; negative?: number; insufficient?: number };
  aspects?: { label: string; total: number; pos: number; neu: number; neg: number }[];
  issues?: { aspect: string; text: string }[];
  samples?: { positive?: string[]; negative?: string[] };
};

type CachedRecommendationProfile = { profile: RecommendationAiSummary | null; embedding?: number[] | null; cached: boolean };

async function lookupRecommendationProfile(product: Pick<Recommendation, 'item_id' | 'rating_count'>, sampleCount?: number): Promise<CachedRecommendationProfile | null> {
  try {
    const response = await sendExtensionMessage<{ ok: boolean; data?: CachedRecommendationProfile }>(
      { type: 'GET_RECOMMENDATION_PROFILE', itemid: product.item_id, ratingCount: product.rating_count, sampleCount } satisfies ExtensionMessage,
    );
    return response?.ok ? response.data ?? null : null;
  } catch { return null; }
}

async function runAiRecommendationAnalysis(product: Recommendation, sample: CollectedSample, progress: (text: string) => void): Promise<RecommendationAiSummary> {
  if (!sample.ratingIds.length) throw Error('Sản phẩm không có review hợp lệ để phân tích.');
  for (const star of [1, 2, 3, 4, 5] as const) {
    const ratings = sample.ratings.filter(rating => Number(rating.rating_star) === star);
    for (let offset = 0; offset < ratings.length; offset += 100) {
      const batch = ratings.slice(offset, offset + 100);
      if (!batch.length) continue;
      progress(`Đang lưu review ${star}★ vào máy chủ…`);
      const stored = await sendExtensionMessage<{ ok: boolean; error?: string }>(
        { type: 'SEND_REVIEWS', shopid: product.shop_id, itemid: product.item_id, star, ratings: batch } satisfies ExtensionMessage,
      );
      if (!stored?.ok) throw Error(stored?.error ?? 'Không lưu được review sản phẩm gợi ý.');
    }
  }
  progress('AI đang phân tích review…');
  const request = await sendExtensionMessage<{ ok: boolean; data?: { id: string }; error?: string }>(
    { type: 'ANALYSE_RECOMMENDATION', itemid: product.item_id, ratingIds: sample.ratingIds, requestedTotal: SAMPLE_TOTAL,
      productTitle: product.title, productInfo: { shop_id: product.shop_id, item_id: product.item_id,
        title: product.title, price_vnd: product.price_vnd, rating: product.rating, sold: product.sold,
        rating_count: product.rating_count, star_counts: product.star_counts },
      requestId: crypto.randomUUID() } satisfies ExtensionMessage,
  );
  if (!request?.ok || !request.data?.id) throw Error(request?.error ?? 'Không gửi được review cho AI.');
  for (;;) {
    const response = await sendExtensionMessage<{ ok: boolean; error?: string; data?: { status: string; analysis?: RecommendationAiSummary | null } }>(
      { type: 'GET_ANALYSIS', id: request.data.id } satisfies ExtensionMessage,
    );
    if (!response?.ok) throw Error(response?.error ?? 'Không tải được kết quả AI.');
    if (response.data?.status === 'failed') throw Error('AI phân tích thất bại.');
    if (response.data?.status === 'done') {
      if (!response.data.analysis) throw Error('AI không trả về bản tóm tắt hợp lệ.');
      return response.data.analysis;
    }
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
}

function renderSuggestion(product: Recommendation, ratings: Record<string, unknown>[], target: HTMLDivElement, analysis?: RecommendationAiSummary) {
  const stars = ratings.map(row => Number(row.rating_star)).filter(value => Number.isInteger(value) && value >= 1 && value <= 5);
  const count = stars.length;
  const mean = count ? stars.reduce((sum, star) => sum + star, 0) / count : 0;
  const positive = count ? stars.filter(star => star >= 4).length / count : 0;
  const negative = count ? stars.filter(star => star <= 2).length / count : 0;
  const bayesian = (count * mean + 20 * 4.5) / (count + 20);
  const card = document.createElement('article');
  Object.assign(card.style, { padding: '9px', marginTop: '7px', border: '1px solid #eee7df', borderRadius: '9px', background: '#fff', fontSize: '12px', lineHeight: '1.4' });
  const image = document.createElement('img');
  image.alt = '';
  image.loading = 'lazy';
  image.decoding = 'async';
  const renderedImage = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]')).find(anchor => {
    const path = anchor.pathname;
    return path.includes(`/product/${product.shop_id}/${product.item_id}`)
      || path.includes(`i.${product.shop_id}.${product.item_id}`);
  })?.querySelector('img');
  const imageSources = [product.image, renderedImage?.currentSrc, renderedImage?.src,
    renderedImage?.getAttribute('data-src')].filter((src): src is string => Boolean(src));
  if (product.image) {
    try {
      const parsed = new URL(product.image);
      if (parsed.pathname.includes('/file/')) imageSources.push(`https://cf.shopee.vn${parsed.pathname}`);
    } catch { /* Ignore malformed image URLs and keep the DOM fallback. */ }
  }
  const uniqueImageSources = [...new Set(imageSources)];
  let imageSourceIndex = 0;
  if (uniqueImageSources[0]) image.src = uniqueImageSources[0];
  Object.assign(image.style, { display: 'block', width: '100%', height: '160px', flex: '0 0 auto', objectFit: 'contain',
    borderRadius: '7px', background: '#f3efeb' });
  image.onerror = () => {
    imageSourceIndex++;
    if (uniqueImageSources[imageSourceIndex]) image.src = uniqueImageSources[imageSourceIndex];
    else image.hidden = true;
  };
  const link = document.createElement('a');
  link.href = `https://shopee.vn/product/${product.shop_id}/${product.item_id}`;
  link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = product.title;
  Object.assign(link.style, { color: '#963820', fontWeight: '700' });
  const summary = document.createElement('div');
  summary.textContent = count
    ? `${bayesian.toFixed(2)}/5 (điểm sao đã làm mượt) · ${Math.round(positive * 100)}% review 4–5★ · ${Math.round(negative * 100)}% review 1–2★ · mẫu ${count}`
    : `Không có review hợp lệ trong mẫu ${SAMPLE_TOTAL} review.`;
  const context = document.createElement('small');
  const extended = product as Partial<PdpRecommendation>;
  context.textContent = [product.rating !== undefined ? `Shopee ${product.rating.toFixed(2)}★` : '', product.rating_count ? `${product.rating_count} lượt đánh giá` : '', product.price_vnd ? `${Math.round(product.price_vnd).toLocaleString('vi-VN')}₫` : '', extended.shop_name, extended.is_ad ? 'Quảng cáo' : '', extended.is_virtual ? 'Sản phẩm ảo' : ''].filter(Boolean).join(' · ');
  const details = document.createElement('div');
  Object.assign(details.style, { display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '0' });
  details.append(link, summary, context);
  if (analysis) {
    const ai = document.createElement('section');
    Object.assign(ai.style, { marginTop: '6px', padding: '7px', borderRadius: '7px', background: '#fff7ef' });
    const sentiment = analysis.sentiment ?? {};
    const pos = sentiment.positive ?? 0;
    const neg = sentiment.negative ?? 0;
    const neu = sentiment.neutral ?? 0;
    const header = document.createElement('strong');
    header.textContent = `AI: ${pos >= neg * 1.5 ? 'Phản hồi nghiêng tích cực' : neg >= pos * 1.5 ? 'Có điểm cần cân nhắc' : 'Ý kiến còn trái chiều'} · ${analysis.scope?.analyzed ?? 0} review có nội dung`;
    ai.append(header);
    if (analysis.summary) {
      const summaryText = document.createElement('div'); summaryText.textContent = analysis.summary; ai.append(summaryText);
    }
    const strengths = analysis.strengths?.length
      ? analysis.strengths.slice(0, 3).map(item => `${item.aspect} (${item.frequency})`)
      : [...(analysis.aspects ?? [])].filter(aspect => aspect.pos > 0)
        .sort((a, b) => b.pos - a.pos).slice(0, 3).map(aspect => `${aspect.label} (${aspect.pos})`);
    const strengthsText = document.createElement('div');
    strengthsText.textContent = strengths.length
      ? `Điểm mạnh thường nhắc: ${strengths.join(' · ')}`
      : `Cảm xúc review: ${pos} tích cực · ${neu} trung tính · ${neg} tiêu cực.`;
    ai.append(strengthsText);
    if (analysis.sampled_star_counts) {
      const distribution = document.createElement('small');
      distribution.textContent = `Mẫu phân tích: ${[1, 2, 3, 4, 5].map(star => `${star}★ ${analysis.sampled_star_counts?.[String(star)] ?? 0}`).join(' · ')}`;
      ai.append(distribution);
    }
    const concerns = (analysis.issues ?? []).slice(0, 2);
    const negativeAspects = analysis.weaknesses?.length
      ? analysis.weaknesses.slice(0, 2).map(item => `${item.aspect} (${item.frequency})`)
      : [...(analysis.aspects ?? [])].filter(aspect => aspect.neg > 0)
      .sort((a, b) => b.neg - a.neg).slice(0, 2).map(aspect => `${aspect.label} (${aspect.neg})`);
    if (concerns.length || negativeAspects.length) {
      const concernText = document.createElement('div');
      concernText.textContent = concerns.length
        ? `Cần lưu ý: ${concerns.map(issue => `${issue.aspect}: ${issue.text}`).join(' · ')}`
        : `Điểm bị chê: ${negativeAspects.join(' · ')}`;
      ai.append(concernText);
    }
    if (analysis.best_for) {
      const bestFor = document.createElement('div'); bestFor.textContent = `Phù hợp: ${analysis.best_for}`; ai.append(bestFor);
    }
    if (analysis.red_flags?.length) {
      const flags = document.createElement('div'); flags.textContent = `Cảnh báo: ${analysis.red_flags.join(' · ')}`; ai.append(flags);
    }
    if ((analysis.scope?.collected ?? 0) < SAMPLE_TOTAL) {
      const coverage = document.createElement('small');
      coverage.textContent = `Chỉ lấy được ${analysis.scope?.collected ?? ratings.length}/${SAMPLE_TOTAL} review.`;
      ai.append(coverage);
    }
    details.append(ai);
  }
  const reviews = ratings.filter(row => String(row.comment ?? '').trim())
    .sort((a, b) => Number(b.ctime ?? 0) - Number(a.ctime ?? 0)).slice(0, 5);
  const reviewList = document.createElement('details');
  reviewList.open = false;
  reviewList.style.marginTop = '5px';
  const reviewHeading = document.createElement('summary');
  reviewHeading.textContent = `5 review mẫu${reviews.length < 5 ? ` (chỉ có ${reviews.length} review có nội dung)` : ''}`;
  reviewHeading.style.cursor = 'pointer';
  const list = document.createElement('ul');
  Object.assign(list.style, { margin: '4px 0 0', paddingLeft: '17px' });
  for (const review of reviews) {
    const row = document.createElement('li');
    row.style.marginTop = '4px';
    const stars = Number(review.rating_star);
    const ctime = Number(review.ctime);
    const date = Number.isFinite(ctime) && ctime > 0 ? new Date(ctime * 1000).toLocaleDateString('vi-VN') : '';
    const meta = [Number.isInteger(stars) ? `${stars}★` : '', date].filter(Boolean).join(' · ');
    row.textContent = `${meta ? `${meta}: ` : ''}${String(review.comment).trim()}`;
    list.append(row);
  }
  if (!reviews.length) {
    const row = document.createElement('li');
    row.textContent = 'Mẫu này không có review kèm nội dung văn bản.';
    list.append(row);
  }
  reviewList.append(reviewHeading, list);
  details.append(reviewList);
  Object.assign(card.style, { display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '9px' });
  card.append(image, details); target.append(card);
  return { score: bayesian, count, positive, negative };
}

async function loadRecommendationsFromPage() {
  if (recommendations.length) return;
  throw Error('Vui lòng cuộn xuống mục sản phẩm liên quan của shop để Shopee tải danh sách, rồi bấm phân tích lại.');
}

type SuggestionRelation = 'Nâng cấp' | 'Thay thế' | 'Bổ trợ';
type AnalysedSuggestion = { product: Recommendation; ratings: Rating[]; analysis: RecommendationAiSummary; sortScore: number; embedding?: number[] | null; relation?: SuggestionRelation; badges: string[]; reason: string; quality: number; similarity: number };
type SuggestionMode = 'same_shop' | 'explore';

function cosineSimilarity(left?: number[] | null, right?: number[] | null) {
  if (!left?.length || !right?.length || left.length !== right.length) return 0;
  let dot = 0, leftNorm = 0, rightNorm = 0;
  for (let i = 0; i < left.length; i++) { dot += left[i] * right[i]; leftNorm += left[i] ** 2; rightNorm += right[i] ** 2; }
  return leftNorm && rightNorm ? dot / Math.sqrt(leftNorm * rightNorm) : 0;
}

function profileQuality(product: Recommendation, profile?: RecommendationAiSummary) {
  const scores = Object.values(profile?.aspect_scores ?? {});
  if (scores.length) return scores.reduce((sum, score) => sum + score, 0) / scores.length / 5;
  return (product.rating ?? 3.5) / 5;
}

function profileSentiment(profile?: RecommendationAiSummary) {
  const sentiment = profile?.weighted_sentiment ?? profile?.sentiment ?? {};
  const positive = sentiment.positive ?? 0, negative = sentiment.negative ?? 0;
  const total = positive + negative + (sentiment.neutral ?? 0);
  return total ? (positive - negative) / total : 0;
}

function percentile(values: number[], fraction: number) {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
}

function normalizeProductText(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
}

function productCategory(title: string) {
  const value = normalizeProductText(title);
  const categories: [string, RegExp][] = [
    ['phone-case', /\b(op lung|case dien thoai|bao da dien thoai)\b/],
    ['screen-protector', /\b(kinh cuong luc|cuong luc dien thoai|mieng dan man hinh|dan man hinh)\b/],
    ['computer-mouse', /\b(chuot may tinh|chuot gaming|chuot khong day)\b/],
    ['keyboard', /\b(ban phim|keyboard)\b/],
    ['tripod', /\b(tripod|chan may|gay chup anh)\b/],
    ['memory-card', /\b(the nho|micro sd|sd card)\b/],
    ['ink', /\b(muc in|hop muc|cartridge)\b/],
    ['coffee', /\b(hat ca phe|ca phe rang|ca phe bot|coffee beans)\b/],
    ['phone', /\b(iphone|dien thoai|smartphone|samsung galaxy|oppo|xiaomi|redmi|vivo|realme)\b/],
    ['laptop', /\b(laptop|may tinh xach tay|macbook|notebook)\b/],
    ['camera', /\b(camera|may anh|action cam|go pro)\b/],
    ['printer', /\b(may in|printer)\b/],
    ['coffee-maker', /\b(may pha ca phe|may xay ca phe)\b/],
  ];
  return categories.find(([, pattern]) => pattern.test(value))?.[0];
}

function areComplementary(sourceTitle: string, candidateTitle: string) {
  const source = productCategory(sourceTitle), candidate = productCategory(candidateTitle);
  if (!source || !candidate || source === candidate) return false;
  const pairs = new Set(['phone|phone-case', 'phone|screen-protector', 'computer-mouse|laptop',
    'keyboard|laptop', 'camera|memory-card', 'camera|tripod', 'ink|printer', 'coffee|coffee-maker']);
  return pairs.has([source, candidate].sort().join('|'));
}

async function analyseSuggestionList<T extends Recommendation>(
  productsToAnalyse: T[], results: HTMLDivElement, status: HTMLDivElement,
  progressLabel: string, mode: SuggestionMode,
): Promise<{ completed: number; skipped: number; displayed: number; calibratedProfiles: number; similarityThreshold?: number; qualityUpgradeThreshold: number; similarityQuartiles?: number[]; qualityGapQuartiles?: number[] }> {
  const currentIds = getIds();
  if (!currentIds) throw Error('Hãy mở trang chi tiết sản phẩm Shopee.');
  const candidates = mergeRecommendations([], productsToAnalyse)
    .filter(item => !(item.shop_id === currentIds.shopid && item.item_id === currentIds.itemid)).slice(0, 50);
  if (!candidates.length) throw Error('Chưa có sản phẩm gợi ý nào để phân tích.');
  const session = await sendExtensionMessage<{ ok: boolean; error?: string }>({ type: 'ENSURE_SESSION' } satisfies ExtensionMessage);
  if (!session?.ok) throw Error(session?.error ?? 'Hãy đăng nhập trước khi phân tích bằng AI.');
  const sourceInfo = products.get(`${currentIds.shopid}:${currentIds.itemid}`);
  const sourceProfile = await lookupRecommendationProfile({ item_id: currentIds.itemid, rating_count: sourceInfo?.rating_count });
  const sourceEmbedding = sourceProfile?.embedding;
  const sourceQuality = profileQuality({ shop_id: currentIds.shopid, item_id: currentIds.itemid, title: sourceInfo?.title ?? '' }, sourceProfile?.profile ?? undefined);
  const ranked: AnalysedSuggestion[] = [];
  let skipped = 0;
  let nextIndex = 0;
  let finished = 0;
  async function processNextCandidate() {
    while (true) {
      const index = nextIndex++;
      if (index >= candidates.length) return;
      const product = candidates[index];
      const progress = (_step: string) => {
        status.textContent = `${progressLabel} ${finished}/${candidates.length} xong`;
      };
      try {
        let profileCache = await lookupRecommendationProfile(product, SAMPLE_TOTAL);
        let ratings: Rating[] = [];
        let analysis: RecommendationAiSummary;
        if (profileCache?.cached && profileCache.profile) {
          analysis = profileCache.profile;
          ratings = analysis.evidence_reviews ?? [];
        } else {
          const sample = await collectRecommendationSample(product, progress);
          progress(`Đã lấy ${sample.ratings.length}/${SAMPLE_TOTAL} review hợp lệ; đang gửi đi phân tích…`);
          analysis = await runAiRecommendationAnalysis(product, sample, progress);
          ratings = sample.ratings;
          profileCache = await lookupRecommendationProfile(product, SAMPLE_TOTAL);
          if (profileCache?.profile) {
            analysis = profileCache.profile;
            ratings = analysis.evidence_reviews ?? ratings;
          }
        }
        const similarity = cosineSimilarity(sourceEmbedding, profileCache?.embedding);
        const quality = profileQuality(product, analysis);
        const sentiment = profileSentiment(analysis);
        const redFlags = analysis.red_flags?.length ?? 0;
        const sortScore = mode === 'same_shop'
          ? sentiment * .5 + quality * .3 + (quality - sourceQuality) * .2 - redFlags * .08
          : similarity * .55 + quality * .25 + sentiment * .2 - redFlags * .1;
        let reason = analysis.best_for ? `Review cho thấy phù hợp với ${analysis.best_for.toLowerCase()}.` : 'Xếp hạng theo hồ sơ review và điểm sao.';
        if (mode === 'same_shop') {
          const weakness = sourceProfile?.profile?.weaknesses?.[0]?.aspect;
          const strength = analysis.strengths?.[0]?.aspect;
          const matchedStrength = weakness && analysis.strengths?.find(item => item.aspect.toLocaleLowerCase() === weakness.toLocaleLowerCase());
          if (matchedStrength) reason = `Review tích cực về ${matchedStrength.aspect.toLowerCase()} có thể bù điểm người mua chê ở sản phẩm đang xem.`;
          else if (strength) reason = `Review thường khen ${strength.toLowerCase()} (${analysis.strengths?.[0]?.frequency ?? 'được nhắc đến'}).`;
        } else if (similarity) {
          reason = `Khớp nội dung review và nhóm nhu cầu với sản phẩm đang xem (${Math.round(similarity * 100)}% tương đồng hồ sơ).`;
        }
        const qualityGap = quality - sourceQuality;
        const badges: string[] = [];
        if (qualityGap > .05) badges.push('Điểm review cao hơn');
        if (mode === 'same_shop' && sourceInfo?.price_vnd && product.price_vnd
          && product.price_vnd <= sourceInfo.price_vnd * .8 && qualityGap >= -.2) badges.push('Rẻ hơn 20%');
        ranked.push({ product, ratings, analysis, embedding: profileCache?.embedding, sortScore, reason,
          quality, similarity, badges });
      } catch (error) {
        skipped++;
        console.warn('Suggestion review analysis failed', product.item_id, error);
      }
      finished++;
      status.textContent = `${progressLabel} ${finished}/${candidates.length} xong`;
    }
  }
  // Two products overlap their Shopee fetching and backend queue wait without
  // flooding Shopee with requests or changing the per-product review target.
  await Promise.all(Array.from({ length: Math.min(2, candidates.length) }, () => processNextCandidate()));
  if (!ranked.length) throw Error('Không phân tích được sản phẩm nào. Hãy kiểm tra kết nối Shopee, đăng nhập và máy chủ AI.');
  let similarityThreshold: number | undefined;
  let qualityUpgradeThreshold = .3;
  let calibratedProfiles = 0;
  let similarityQuartiles: number[] | undefined;
  let qualityGapQuartiles: number[] | undefined;
  if (mode === 'same_shop') {
    const similarities = ranked.filter(item => Boolean(sourceEmbedding?.length && item.embedding?.length))
      .map(item => item.similarity).filter(Number.isFinite);
    calibratedProfiles = similarities.length;
    if (similarities.length) similarityQuartiles = [.25, .5, .75].map(q => percentile(similarities, q)!);
    // Use the current shop's real candidate distribution; with a small sample,
    // avoid claiming a calibrated replacement threshold.
    if (similarities.length >= 20) similarityThreshold = percentile(similarities, .75);
    if (ranked.length >= 20) {
      const positiveGaps = ranked.map(item => item.quality - sourceQuality).filter(gap => gap > 0);
      qualityGapQuartiles = [.25, .5, .75].map(q => percentile(ranked.map(item => item.quality - sourceQuality), q)!);
      qualityUpgradeThreshold = Math.max(.3, percentile(positiveGaps, .75) ?? .3);
    }
    const sourceTitle = sourceInfo?.title ?? getProductTitle();
    for (const item of ranked) {
      const weakness = sourceProfile?.profile?.weaknesses?.[0]?.aspect;
      const fixesMainWeakness = Boolean(weakness && item.analysis.strengths?.some(strength =>
        normalizeProductText(strength.aspect) === normalizeProductText(weakness)));
      if (item.quality - sourceQuality >= qualityUpgradeThreshold && fixesMainWeakness) item.relation = 'Nâng cấp';
      else if (similarityThreshold !== undefined && item.similarity >= similarityThreshold) item.relation = 'Thay thế';
      else if (areComplementary(sourceTitle ?? '', item.product.title)) item.relation = 'Bổ trợ';
      const sourceDelivery = sourceProfile?.profile?.aspect_scores?.delivery;
      const candidateDelivery = item.analysis.aspect_scores?.delivery;
      if (sourceDelivery !== undefined && candidateDelivery !== undefined && candidateDelivery > sourceDelivery + .3)
        item.badges.push('Review giao hàng tốt hơn');
      if (!item.relation) {
        item.reason = 'Chưa đủ bằng chứng để xếp quan hệ; sản phẩm được đưa xuống cuối danh sách.';
      }
    }
  }
  ranked.sort((a, b) => Number(Boolean(b.relation)) - Number(Boolean(a.relation)) || b.sortScore - a.sortScore);
  results.replaceChildren();
  const selected: AnalysedSuggestion[] = [];
  const shops = new Map<string, number>();
  const availablePrices = ranked.map(item => item.product.price_vnd).filter((price): price is number => price !== undefined && price > 0).sort((a, b) => a - b);
  const priceBands = new Set(availablePrices.map(price => price <= (availablePrices[0] ?? price) * 1.25 ? 'low'
    : price >= (availablePrices.at(-1) ?? price) * .8 ? 'high' : 'middle'));
  const priceBandCounts = new Map<string, number>();
  for (const item of ranked) {
    if (mode === 'explore' && (item.analysis.red_flags?.length ?? 0) >= 2) continue;
    if (mode === 'explore' && (shops.get(item.product.shop_id) ?? 0) >= 3) continue;
    if (mode === 'explore' && priceBands.size > 1 && item.product.price_vnd) {
      const price = item.product.price_vnd;
      const band = price <= (availablePrices[0] ?? price) * 1.25 ? 'low'
        : price >= (availablePrices.at(-1) ?? price) * .8 ? 'high' : 'middle';
      if ((priceBandCounts.get(band) ?? 0) >= Math.ceil(12 / priceBands.size)) continue;
      priceBandCounts.set(band, (priceBandCounts.get(band) ?? 0) + 1);
    }
    shops.set(item.product.shop_id, (shops.get(item.product.shop_id) ?? 0) + 1);
    selected.push(item);
    if (selected.length >= (mode === 'same_shop' ? 8 : 12)) break;
  }
  if (!selected.length && ranked.length) selected.push(...ranked.slice(0, mode === 'same_shop' ? 8 : 12));
  selected.forEach(({ product, ratings, analysis, relation, reason }, index) => {
    const title = document.createElement('strong'); title.textContent = `#${index + 1} · ${relation ?? 'Gợi ý'}`;
    results.append(title);
    if (mode === 'same_shop' && !relation) title.title = 'Chưa đủ dữ liệu để xếp vào Nâng cấp, Thay thế hoặc Bổ trợ.';
    if (mode === 'same_shop') {
      const item = selected[index];
      if (item.badges.length) {
        const badges = document.createElement('div');
        Object.assign(badges.style, { display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '3px' });
        for (const label of item.badges) {
          const badge = document.createElement('span'); badge.textContent = label;
          Object.assign(badge.style, { padding: '2px 6px', borderRadius: '999px', background: '#f1e9df', color: '#70402e', fontSize: '10px' });
          badges.append(badge);
        }
        results.append(badges);
      }
    }
    const reasonLine = document.createElement('p'); reasonLine.textContent = reason; results.append(reasonLine);
    renderSuggestion(product, ratings, results, analysis);
  });
  return { completed: ranked.length, skipped, displayed: selected.length, calibratedProfiles, similarityThreshold,
    qualityUpgradeThreshold, similarityQuartiles, qualityGapQuartiles };
}

function suggestionCompletionText(summary: Awaited<ReturnType<typeof analyseSuggestionList>>) {
  const formatQuartiles = (values?: number[]) => values?.map(value => value.toFixed(2)).join('/') ?? 'chưa đủ dữ liệu';
  const calibration = summary.calibratedProfiles >= 20
    ? ` Hiệu chỉnh ${summary.calibratedProfiles} hồ sơ (P25/P50/P75): chênh lệch điểm ${formatQuartiles(summary.qualityGapQuartiles)}; tương đồng ${formatQuartiles(summary.similarityQuartiles)}. Ngưỡng: nâng cấp ≥${summary.qualityUpgradeThreshold.toFixed(2)} và bù nhược điểm chính; thay thế ≥${summary.similarityThreshold?.toFixed(2)}.`
    : ` Chưa đủ hồ sơ có embedding để hiệu chỉnh (${summary.calibratedProfiles}/20 tối thiểu); nâng cấp vẫn cần chênh lệch ≥${summary.qualityUpgradeThreshold.toFixed(2)} và bù nhược điểm chính.`;
  return `AI đã xử lý ${summary.completed} sản phẩm, hiển thị ${summary.displayed} kết quả${summary.skipped ? `; lỗi ${summary.skipped}` : ''}.${calibration}`;
}

async function analyseRecommendations() {
  if (!recommendationButton || !recommendationStatus || !recommendationResults || recommendationBusy) return;
  if (recommendationPanel) recommendationPanel.hidden = false;
  recommendationBusy = true;
  recommendationButton.disabled = true;
  recommendationResults.replaceChildren();
  try {
    await loadRecommendationsFromPage();
    const summary = await analyseSuggestionList(recommendations, recommendationResults, recommendationStatus, 'Phân tích cùng shop', 'same_shop');
    recommendationStatus.textContent = suggestionCompletionText(summary);
  } catch (error) {
    recommendationStatus.textContent = error instanceof Error ? error.message : 'Không thể phân tích review gợi ý.';
  } finally {
    recommendationBusy = false;
    recommendationButton.disabled = false;
    recommendationButton.textContent = 'Phân tích sản phẩm cùng shop';
  }
}

async function analysePdpRecommendations() {
  if (!pdpButton || !pdpStatus || !pdpResults || pdpBusy) return;
  if (pdpPanel) pdpPanel.hidden = false;
  pdpBusy = true;
  pdpButton.disabled = true;
  pdpResults.replaceChildren();
  try {
    if (!pdpRecommendations.length) throw Error('Vui lòng cuộn xuống mục “Có thể bạn cũng thích” để Shopee tải danh sách, rồi bấm phân tích lại.');
    const summary = await analyseSuggestionList(pdpRecommendations, pdpResults, pdpStatus, 'Phân tích gợi ý', 'same_shop');
    pdpStatus.textContent = suggestionCompletionText(summary);
  } catch (error) {
    pdpStatus.textContent = error instanceof Error ? error.message : 'Không thể lấy review sản phẩm gợi ý.';
  } finally {
    pdpBusy = false;
    pdpButton.disabled = false;
  }
}

function getProductTitle() {
  const title = document.querySelector('h1')?.textContent?.trim()
    || document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content.trim();
  if (title && !/^shopee(?:\s+việt nam)?$/i.test(title)) return title.slice(0, 500);

  const slug = location.pathname.match(/\/([^/]+)-i\.\d+\.\d+\/?$/)?.[1];
  if (!slug) return undefined;
  try {
    return decodeURIComponent(slug).replaceAll('-', ' ').trim().slice(0, 500) || undefined;
  } catch {
    return undefined;
  }
}

const analysisStars = [5, 4, 3, 2, 1] as const;
type ProductIds = NonNullable<ReturnType<typeof getIds>>;
type AnalysisReply = { ok: boolean; error?: string; data?: { status: string; result?: {
  counts: { positive: number; neutral: number; negative: number };
} | null } };
type AnalysisControls = {
  ids: ProductIds;
  panel: HTMLDivElement;
  analyse: HTMLButtonElement;
  total: HTMLInputElement;
  open: HTMLButtonElement;
  status: HTMLDivElement;
  readyId?: string;
};
let controls: AnalysisControls | undefined;

function isCurrent(view: AnalysisControls) {
  const ids = getIds();
  return view.panel.isConnected && ids?.shopid === view.ids.shopid && ids.itemid === view.ids.itemid;
}

function showResult(view: AnalysisControls, id?: string) {
  view.readyId = id;
  view.open.hidden = !id;
  view.open.style.display = id ? '' : 'none';
}

async function readAnalysis(id: string) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      sendExtensionMessage<AnalysisReply>({ type: 'GET_ANALYSIS', id } satisfies ExtensionMessage),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(Error('Không tải được trạng thái phân tích.')), 15000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function followAnalysis(id: string, view: AnalysisControls) {
  while (isCurrent(view)) {
    const response = await readAnalysis(id);
    if (!isCurrent(view)) return;
    if (!response?.ok) throw Error(response?.error ?? 'Không tải được kết quả.');
    if (response.data?.status === 'failed') throw Error('Phân tích thất bại. Hãy thử lại.');
    if (response.data?.status === 'done') {
      if (!response.data.result?.counts) throw Error('Kết quả cũ hoặc không hợp lệ. Hãy phân tích lại.');
      const { analysisId, lastItemId, analysisByItem } = await chrome.storage.local.get(['analysisId', 'lastItemId', 'analysisByItem']);
      const productAnalysis = (analysisByItem as Record<string, { id?: string }> | undefined)?.[view.ids.itemid]?.id;
      if (isCurrent(view) && (productAnalysis === id || (!productAnalysis && analysisId === id && lastItemId === view.ids.itemid))) showResult(view, id);
      return;
    }
    view.analyse.textContent = response.data?.status === 'running' ? 'AI đang phân tích review…' : 'Đang chờ AI phân tích…';
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
}

async function runAnalysis(view: AnalysisControls, action: () => Promise<void>, label: string) {
  if (view.analyse.disabled || !isCurrent(view)) return;
  showResult(view);
  view.status.textContent = '';
  view.analyse.disabled = true;
  view.total.disabled = true;
  view.analyse.style.cursor = 'wait';
  view.analyse.setAttribute('aria-busy', 'true');
  view.analyse.textContent = label;
  try {
    await action();
  } catch (error) {
    if (isCurrent(view)) view.status.textContent = error instanceof Error ? error.message : 'Không tải được kết quả.';
  } finally {
    view.analyse.disabled = false;
    view.total.disabled = false;
    view.analyse.style.cursor = 'pointer';
    view.analyse.removeAttribute('aria-busy');
    view.analyse.textContent = 'Phân tích sản phẩm';
  }
}

async function restoreAnalysis(view: AnalysisControls) {
  if (!globalThis.chrome?.runtime?.id) return;
  try {
    const { lastItemId, analysisId, analysisByItem, cachedAnalysis, email } =
      await chrome.storage.local.get(['lastItemId', 'analysisId', 'analysisByItem', 'cachedAnalysis', 'email']);
    if (!isCurrent(view) || view.analyse.disabled) return;
    const productAnalysis = (analysisByItem as Record<string, { id?: string }> | undefined)?.[view.ids.itemid]?.id;
    const currentAnalysisId = productAnalysis ?? (lastItemId === view.ids.itemid ? analysisId : undefined);
    if (!currentAnalysisId) {
      showResult(view);
      return;
    }
    if (view.readyId === currentAnalysisId) return;
    if (cachedAnalysis?.email === email && cachedAnalysis?.data?.id === currentAnalysisId && cachedAnalysis.data.status === 'done') {
      view.status.textContent = '';
      showResult(view, currentAnalysisId);
      return;
    }
    await runAnalysis(view, () => followAnalysis(currentAnalysisId, view), 'Đang tải trạng thái phân tích…');
  } catch (error) {
    if (isCurrent(view)) view.status.textContent = error instanceof Error ? error.message : 'Không tải được kết quả.';
  }
}

async function analyseProduct(view: AnalysisControls, requestedTotal: number) {
  const { ids, analyse } = view;
  const session = await sendExtensionMessage<{ ok: boolean; error?: string }>({ type: 'ENSURE_SESSION' } satisfies ExtensionMessage);
  if (!session?.ok) throw Error(session?.error ?? 'Không kết nối được API.');
  if (!isCurrent(view)) return;
  const ratingIds = new Set<string>();
  const productTitle = getProductTitle();
  let available = analysisStars.map(star => ({ star, offset: 0, collected: 0 }));
  while (ratingIds.size < requestedTotal && available.length) {
    const missing = requestedTotal - ratingIds.size;
    const quota = Math.floor(missing / available.length);
    const remainder = missing % available.length;
    const next: typeof available = [];
    available.sort((a, b) => a.collected - b.collected || b.star - a.star);
    for (const [index, group] of available.entries()) {
      const { star, offset } = group;
      const max = quota + Number(index < remainder);
      if (max === 0) {
        next.push(group);
        continue;
      }
      analyse.textContent = `Đang lấy review ${star}★ · ${ratingIds.size}/${requestedTotal}`;
      const { ratings, nextOffset } = await fetchStar(ids, star, max, offset);
      if (!isCurrent(view)) return;
      const uniqueRatings = ratings.filter(rating => {
        const id = validRatingId(rating);
        return id && !ratingIds.has(id);
      });
      const before = ratingIds.size;
      if (uniqueRatings.length) {
        analyse.textContent = `Đang lưu ${uniqueRatings.length} review ${star}★`;
        const stored = await sendExtensionMessage<{ ok: boolean; ratingIds?: string[]; error?: string }>(
          { type: 'SEND_REVIEWS', ...ids, star, ratings: uniqueRatings } satisfies ExtensionMessage,
        );
        if (!isCurrent(view)) return;
        if (!stored?.ok || !stored.ratingIds) throw Error(stored?.error ?? 'Không lưu được nhóm review.');
        for (const id of stored.ratingIds) ratingIds.add(id);
      }
      if (nextOffset !== undefined && nextOffset > offset) {
        next.push({ star, offset: nextOffset, collected: group.collected + ratingIds.size - before });
      }
    }
    available = next;
  }
  if (!ratingIds.size) throw Error('Sản phẩm không có review hợp lệ để phân tích.');
  analyse.textContent = 'Đang gửi yêu cầu phân tích…';
  const analysis = await sendExtensionMessage<{ ok: boolean; data?: { id: string }; error?: string }>(
    { type: 'ANALYSE', itemid: ids.itemid, ratingIds: [...ratingIds], requestedTotal, productTitle,
      productInfo: products.get(`${ids.shopid}:${ids.itemid}`), requestId: crypto.randomUUID() } satisfies ExtensionMessage,
  );
  if (!analysis?.ok || !analysis.data?.id) throw Error(analysis?.error ?? 'Không tạo được lượt phân tích.');
  await followAnalysis(analysis.data.id, view);
}

function ensureButtons() {
  if (!document.body) return;
  if (controls && isCurrent(controls)) return;
  controls?.panel.remove();
  controls = undefined;
  recommendations = [];
  pdpRecommendations = [];
  recommendationButton = undefined;
  recommendationStatus = undefined;
  recommendationResults = undefined;
  recommendationPanel?.remove();
  recommendationPanel = undefined;
  pdpButton = undefined;
  pdpStatus = undefined;
  pdpResults = undefined;
  pdpPanel?.remove();
  pdpPanel = undefined;
  const ids = getIds();
  if (!ids) return;

  const panel = document.createElement('div');
  panel.id = 'sra-controls';
  Object.assign(panel.style, { position: 'fixed', right: '22px', bottom: '82px', zIndex: '2147483647',
    display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '8px', maxWidth: '250px',
    fontFamily: 'system-ui, sans-serif', fontSize: '13px' });
  const analyse = document.createElement('button');
  analyse.id = 'sra-analyse';
  analyse.type = 'button';
  analyse.textContent = 'Phân tích sản phẩm';
  const open = document.createElement('button');
  open.id = 'sra-open-popup';
  open.type = 'button';
  open.textContent = 'Đã phân tích xong';
  open.title = 'Mở báo cáo phân tích';
  for (const button of [analyse, open]) {
    Object.assign(button.style, { padding: '11px 16px', border: '1px solid #d94123', borderRadius: '10px',
      boxShadow: '0 4px 16px rgba(137,52,26,.20)', cursor: 'pointer', fontWeight: '700', fontSize: '13px' });
  }
  Object.assign(analyse.style, { background: '#ee4d2d', color: '#fff' });
  Object.assign(open.style, { background: '#fff', color: '#be3820' });
  const status = document.createElement('div');
  status.setAttribute('role', 'status');
  Object.assign(status.style, { color: '#a32f19', background: '#fff', textAlign: 'right' });

  const suggest = document.createElement('button');
  suggest.type = 'button';
  suggest.textContent = 'Phân tích sản phẩm cùng shop';
  suggest.disabled = false;
  Object.assign(suggest.style, { padding: '10px 14px', border: '1px solid #dedbd7', borderRadius: '10px',
    boxShadow: '0 4px 16px rgba(40,30,20,.12)', cursor: 'pointer', fontWeight: '700', fontSize: '12px',
    color: '#74301e', background: '#fff' });
  const suggestPanel = document.createElement('section');
  suggestPanel.hidden = true;
  Object.assign(suggestPanel.style, { position: 'fixed', right: '22px', top: '90px', zIndex: '2147483646',
    width: 'min(360px, calc(100vw - 30px))', maxHeight: '60vh', overflow: 'auto', padding: '10px',
    border: '1px solid #eee3d8', borderRadius: '12px', boxShadow: '0 6px 22px rgba(40,30,20,.15)',
    background: '#fffaf6', fontFamily: 'system-ui, sans-serif', fontSize: '12px' });
  const suggestStatus = document.createElement('div');
  suggestStatus.setAttribute('role', 'status');
  suggestStatus.textContent = 'Bấm để tải sản phẩm cùng shop và phân tích review.';
  const suggestResults = document.createElement('div');
  suggestPanel.append(suggestStatus, suggestResults);
  document.body.append(suggestPanel);
  recommendationButton = suggest;
  recommendationStatus = suggestStatus;
  recommendationResults = suggestResults;
  recommendationPanel = suggestPanel;
  suggest.onclick = () => { void analyseRecommendations(); };

  const pdpSuggest = document.createElement('button');
  pdpSuggest.type = 'button';
  pdpSuggest.textContent = 'Phân tích gợi ý sản phẩm';
  Object.assign(pdpSuggest.style, { padding: '10px 14px', border: '1px solid #dedbd7', borderRadius: '10px',
    boxShadow: '0 4px 16px rgba(40,30,20,.12)', cursor: 'pointer', fontWeight: '700', fontSize: '12px',
    color: '#74301e', background: '#fff' });
  const pdpSuggestPanel = document.createElement('section');
  pdpSuggestPanel.hidden = !pdpRecommendations.length;
  Object.assign(pdpSuggestPanel.style, { position: 'fixed', left: '22px', top: '90px', zIndex: '2147483646',
    width: 'min(360px, calc(100vw - 30px))', maxHeight: '60vh', overflow: 'auto', padding: '10px',
    border: '1px solid #eee3d8', borderRadius: '12px', boxShadow: '0 6px 22px rgba(40,30,20,.15)',
    background: '#fffaf6', fontFamily: 'system-ui, sans-serif', fontSize: '12px' });
  const pdpSuggestStatus = document.createElement('div');
  pdpSuggestStatus.setAttribute('role', 'status');
  pdpSuggestStatus.textContent = pdpRecommendations.length
    ? `Đã nhận ${pdpRecommendations.length} sản phẩm “Có thể bạn cũng thích”.`
    : 'Nếu chưa có dữ liệu, hãy cuộn xuống mục “Có thể bạn cũng thích” rồi bấm phân tích.';
  const pdpSuggestResults = document.createElement('div');
  pdpSuggestPanel.append(pdpSuggestStatus, pdpSuggestResults);
  document.body.append(pdpSuggestPanel);
  pdpButton = pdpSuggest;
  pdpStatus = pdpSuggestStatus;
  pdpResults = pdpSuggestResults;
  pdpPanel = pdpSuggestPanel;
  pdpSuggest.onclick = () => { void analysePdpRecommendations(); };

  const label = document.createElement('label');
  label.textContent = 'Tổng số review';
  Object.assign(label.style, { display: 'flex', alignItems: 'center', gap: '8px', padding: '7px 10px',
    background: '#fff', color: '#28251f', border: '1px solid #dedbd7', borderRadius: '10px' });
  const total = document.createElement('input');
  total.type = 'number';
  total.min = '1';
  total.max = String(ANALYSIS_REVIEW_LIMIT);
  total.step = '1';
  total.required = true;
  total.value = '500';
  Object.assign(total.style, { width: '76px', padding: '4px 6px', color: '#28251f',
    background: '#fff', border: '1px solid #dedbd7', borderRadius: '5px' });
  label.append(total);

  const view: AnalysisControls = { ids, panel, analyse, total, open, status };
  controls = view;
  showResult(view);
  panel.append(status, open, suggest, pdpSuggest, label, analyse);
  document.body.appendChild(panel);
  analyse.onclick = () => {
    if (!total.reportValidity()) return;
    const requestedTotal = total.valueAsNumber;
    void runAnalysis(view, () => analyseProduct(view, requestedTotal), 'Đang kết nối…');
  };
  open.onclick = async () => {
    if (!view.readyId || open.disabled || !isCurrent(view)) return;
    open.disabled = true;
    const label = open.textContent;
    open.textContent = 'Đang mở tiện ích…';
    view.status.textContent = '';
    try {
      const response = await sendExtensionMessage<{ ok: boolean; error?: string }>(
        { type: 'OPEN_POPUP', id: view.readyId } satisfies ExtensionMessage,
      );
      if (!response?.ok) throw Error(response?.error ?? 'Không mở được tiện ích.');
    } catch (error) {
      if (isCurrent(view)) view.status.textContent = error instanceof Error ? error.message : 'Không mở được tiện ích.';
    } finally {
      open.disabled = false;
      open.textContent = label;
    }
  };
  void restoreAnalysis(view);
}

function fetchStar(ids: ProductIds, star: StarFilter, max: number, offset: number) {
  const requestId = crypto.randomUUID();
  return new Promise<Extract<PageResult, {ok: true}>>((resolve, reject) => {
    const timeout = setTimeout(() => {
      window.removeEventListener('message', onResult);
      reject(Error(`Hết thời gian lấy review ${star}★. Hãy thử lại.`));
    }, 300_000);
    function onResult(event: MessageEvent<PageResult>) {
      const data = event.data;
      if (event.source !== window || event.origin !== location.origin || data?.type !== 'SRA_RESULT'
        || data.channel !== 'analyser' || data.shopid !== ids.shopid || data.itemid !== ids.itemid || data.star !== star || data.requestId !== requestId) return;
      clearTimeout(timeout);
      window.removeEventListener('message', onResult);
      if (data.ok) resolve(data);
      else reject(Error(`Lỗi lấy review ${star}★. ${data.error}`));
    }
    window.addEventListener('message', onResult);
    window.postMessage({ type: 'SRA_FETCH', channel: 'analyser', ...ids, max, offset, star, requestId } satisfies PageRequest, location.origin);
  });
}
function startAnalysisButton() {
  ensureButtons();
  setInterval(ensureButtons, 1000);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (controls && area === 'local' && ('analysisId' in changes || 'lastItemId' in changes || 'analysisByItem' in changes)) {
      void restoreAnalysis(controls);
    }
  });
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startAnalysisButton, { once: true });
} else {
  startAnalysisButton();
}
