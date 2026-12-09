import { createHash } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, Get, Headers, HttpCode, Inject, Injectable, NotFoundException, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { asc, desc, and, eq, lt, gt, or, sql, inArray } from 'drizzle-orm';
import { Request, Response } from 'express';
import { z } from 'zod';
import { AuthRequest, JwtGuard, parse } from './auth';
import { db } from './db';
import { analyses, idempotency, products, reviews } from './schema';
import { enforceRate } from './platform';
import { Queue } from 'bullmq';
import { redis } from './platform';
import { ANALYSIS_REVIEW_LIMIT, REVIEW_LIMIT_PER_STAR, productInfoSchema, type AnalysisJob } from './analysis-input';

const id = z.string().regex(/^\d{1,40}$/);
export const reviewDto = z.strictObject({
  shop_id: id, item_id: id, rating_id: id, rating_star: z.number().int().min(1).max(5),
  comment: z.string().max(5000), author_username: z.string().max(255),
  ctime: z.number().int().positive(), has_media: z.boolean(), like_count: z.number().int().min(0), variation: z.string().max(255).nullable(),
});
const ingestDto = z.strictObject({ reviews: z.array(reviewDto).min(1).max(50) }).superRefine((value, ctx) => {
  if (value.reviews.some(r => r.item_id !== value.reviews[0].item_id || r.shop_id !== value.reviews[0].shop_id)) ctx.addIssue({ code: 'custom', message: 'All reviews must belong to the same product' });
});
const analysisInput = z.strictObject({
  rating_ids: z.array(id).min(1).max(ANALYSIS_REVIEW_LIMIT).optional(),
  requested_total: z.number().int().min(1).max(ANALYSIS_REVIEW_LIMIT).optional(),
  product_title: z.string().trim().min(1).max(500).optional(),
  product_info: productInfoSchema.optional(),
});
export const queue = new Queue<AnalysisJob>('analyses', { connection: redis });

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function runIdempotent<T>(tx: Tx, userId: string, key: string | undefined, payload: unknown, work: () => Promise<{ status: number; body: T; location?: string }>) {
  if (!key) return work();
  if (!/^[\w-]{1,128}$/.test(key)) throw new BadRequestException('Invalid Idempotency-Key');
  const fingerprint = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${userId + ':' + key}, 0))`);
  const [old] = await tx.select().from(idempotency).where(and(eq(idempotency.ownerId, userId), eq(idempotency.key, key)));
  if (old && old.expiresAt > new Date()) {
    if (old.fingerprint !== fingerprint) throw new ConflictException('Idempotency-Key reused with a different payload');
    return { status: old.status, body: old.body as T, location: old.location ?? undefined };
  }
  if (old) await tx.delete(idempotency).where(and(eq(idempotency.ownerId, userId), eq(idempotency.key, key)));
  const result = await work();
  await tx.insert(idempotency).values({ ownerId: userId, key, fingerprint, status: result.status, body: result.body as object, location: result.location, expiresAt: new Date(Date.now() + 86400000) });
  return result;
}

@Injectable()
export class ReviewsService {
  async ingest(userId: string, body: unknown, key: string | undefined) {
    const data = parse(ingestDto, body);
    const unique = [...new Map(data.reviews.map(r => [r.rating_id, r])).values()];
    return db.transaction(async tx => runIdempotent(tx, userId, key, data, async () => {
      const first = unique[0];
      await tx.insert(products).values({ shopId: first.shop_id, itemId: first.item_id }).onConflictDoNothing();
      const [product] = await tx.select().from(products).where(eq(products.itemId, first.item_id));
      if (product.shopId !== first.shop_id) throw new ConflictException('Product belongs to a different shop');
      const existing = await tx.select({ ratingId: reviews.ratingId }).from(reviews).where(inArray(reviews.ratingId, unique.map(r => r.rating_id)));
      const existingSet = new Set(existing.map(r => r.ratingId));
      await tx.insert(reviews).values(unique.map(r => ({
        productId: product.id, ratingId: r.rating_id, ratingStar: r.rating_star, comment: r.comment,
        authorUsername: r.author_username, ctime: new Date(r.ctime * 1000), hasMedia: r.has_media,
        likeCount: r.like_count, variation: r.variation,
      }))).onConflictDoUpdate({ target: reviews.ratingId, set: {
        productId: sql`excluded.product_id`, ratingStar: sql`excluded.rating_star`, comment: sql`excluded.comment`,
        authorUsername: sql`excluded.author_username`, ctime: sql`excluded.ctime`, hasMedia: sql`excluded.has_media`,
        likeCount: sql`excluded.like_count`, variation: sql`excluded.variation`,
      } });
      return { status: 200, body: { accepted: unique.length - existingSet.size, duplicated: data.reviews.length - unique.length + existingSet.size } };
    }));
  }

  async list(itemId: string, raw: unknown) {
    parse(id, itemId);
    const query = parse(z.strictObject({ limit: z.coerce.number().int().min(1).max(100).default(20), cursor: z.string().max(500).optional(), rating_star: z.coerce.number().int().min(1).max(5).optional(), has_media: z.enum(['true', 'false']).optional(), sort: z.enum(['newest', 'oldest']).default('newest'), fields: z.string().max(250).optional() }), raw);
    const [product] = await db.select().from(products).where(eq(products.itemId, itemId));
    if (!product) throw new NotFoundException('Product not found');
    const allowed = ['rating_id', 'rating_star', 'comment', 'author_username', 'ctime', 'has_media', 'like_count', 'variation'];
    const fields = query.fields?.split(',') ?? allowed;
    if (fields.some(f => !allowed.includes(f)) || new Set(fields).size !== fields.length) throw new BadRequestException('Invalid fields');
    let position: { t: string; id: string } | undefined;
    if (query.cursor) {
      try {
        const decoded = JSON.parse(Buffer.from(query.cursor, 'base64url').toString()) as { t: string; id: string; sort: string };
        if (!Number.isFinite(Date.parse(decoded.t)) || !z.uuid().safeParse(decoded.id).success || decoded.sort !== query.sort) throw Error();
        position = decoded;
      } catch { throw new BadRequestException('Invalid cursor'); }
    }
    const cmp = query.sort === 'newest' ? lt : gt;
    const conditions = [eq(reviews.productId, product.id)];
    if (query.rating_star !== undefined) conditions.push(eq(reviews.ratingStar, query.rating_star));
    if (query.has_media !== undefined) conditions.push(eq(reviews.hasMedia, query.has_media === 'true'));
    if (position) conditions.push(or(cmp(reviews.ctime, new Date(position.t)), and(eq(reviews.ctime, new Date(position.t)), cmp(reviews.id, position.id)))!);
    const order = query.sort === 'newest' ? desc : asc;
    const rows = await db.select().from(reviews).where(and(...conditions)).orderBy(order(reviews.ctime), order(reviews.id)).limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    const data = page.map(r => { const full: Record<string, unknown> = { rating_id: r.ratingId, rating_star: r.ratingStar, comment: r.comment, author_username: r.authorUsername, ctime: Math.floor(r.ctime.getTime() / 1000), has_media: r.hasMedia, like_count: r.likeCount, variation: r.variation }; return Object.fromEntries(fields.map(field => [field, full[field]])); });
    const last = page.at(-1);
    const next_cursor = rows.length > query.limit && last ? Buffer.from(JSON.stringify({ t: last.ctime.toISOString(), id: last.id, sort: query.sort })).toString('base64url') : null;
    return { data, next_cursor };
  }

  async createAnalysis(userId: string, itemId: string, key: string | undefined, body?: unknown) {
    parse(id, itemId);
    const { rating_ids, requested_total: requestedTotal, product_title: productTitle, product_info: productInfo } =
      parse(analysisInput, body === undefined ? {} : body);
    const ratingIds = rating_ids && [...new Set(rating_ids)].sort();
    if (requestedTotal !== undefined && (!ratingIds || ratingIds.length > requestedTotal)) {
      throw new BadRequestException('Mẫu review phải được cung cấp và không được vượt tổng số yêu cầu.');
    }
    const [product] = await db.select().from(products).where(eq(products.itemId, itemId));
    if (!product) throw new NotFoundException('Product not found');
    if (productInfo && (productInfo.item_id !== product.itemId || productInfo.shop_id !== product.shopId)) {
      throw new BadRequestException('Thông tin trang bán không thuộc sản phẩm đang phân tích.');
    }
    const created = await db.transaction(async tx => runIdempotent(tx, userId, key, { itemId, ratingIds, productTitle, productInfo, requestedTotal }, async () => {
      if (ratingIds) {
        const found = await tx.select({ star: reviews.ratingStar }).from(reviews)
          .where(and(eq(reviews.productId, product.id), inArray(reviews.ratingId, ratingIds)));
        if (found.length !== ratingIds.length) throw new BadRequestException('Danh sách có review chưa lưu hoặc thuộc sản phẩm khác.');
        if (requestedTotal === undefined) {
          const counts = new Map<number, number>();
          for (const { star } of found) counts.set(star, (counts.get(star) ?? 0) + 1);
          if ([...counts.values()].some(count => count > REVIEW_LIMIT_PER_STAR)) {
            throw new BadRequestException(`Mỗi mức sao chỉ được có tối đa ${REVIEW_LIMIT_PER_STAR} review.`);
          }
        }
      }
      const [analysis] = await tx.insert(analyses).values({ productId: product.id, ownerId: userId }).returning();
      return { status: 202, body: { id: analysis.id, status: 'queued' }, location: `/api/v1/analyses/${analysis.id}` };
    }));
    // jobId ensures idempotent replay does not enqueue a second job
    await queue.add('analyse', { analysisId: created.body.id, ratingIds, productTitle, productInfo, requestedTotal }, { jobId: created.body.id, attempts: 3, backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: { age: 86400 } });
    return created;
  }
}

@Controller() @ApiTags('reviews', 'products') @ApiBearerAuth()
@UseGuards(JwtGuard)
export class ReviewsController {
  constructor(@Inject(ReviewsService) private readonly service: ReviewsService) {}
  @Post('reviews/ingest') @HttpCode(200)
  @ApiBody({ schema: { type: 'object', required: ['reviews'], properties: { reviews: { type: 'array', maxItems: 50, items: { type: 'object', required: ['shop_id', 'item_id', 'rating_id', 'rating_star', 'comment', 'author_username', 'ctime', 'has_media', 'like_count', 'variation'], properties: { shop_id: { type: 'string' }, item_id: { type: 'string' }, rating_id: { type: 'string' }, rating_star: { type: 'integer' }, comment: { type: 'string', maxLength: 5000 }, author_username: { type: 'string' }, ctime: { type: 'integer' }, has_media: { type: 'boolean' }, like_count: { type: 'integer' }, variation: { type: 'string', nullable: true } } } } } } })
  @ApiResponse({ status: 200, description: 'Persisted and duplicate counts' })
  async ingest(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    await enforceRate(`ingest:${req.userId}`, 120, 60, res);
    return (await this.service.ingest(req.userId, body, key)).body;
  }
  @Get('products/:itemId/reviews')
  @ApiQuery({ name: 'cursor', required: false }) @ApiQuery({ name: 'limit', required: false }) @ApiQuery({ name: 'rating_star', required: false }) @ApiQuery({ name: 'has_media', required: false }) @ApiQuery({ name: 'sort', required: false }) @ApiQuery({ name: 'fields', required: false })
  async list(@Param('itemId') itemId: string, @Query() query: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.service.list(itemId, query);
    const etag = `"${createHash('sha256').update(JSON.stringify(result)).digest('hex')}"`;
    res.setHeader('ETag', etag); res.setHeader('Cache-Control', 'private, max-age=30');
    if (req.headers['if-none-match'] === etag) { res.status(304); return; }
    return result;
  }
  @Post('products/:itemId/analyses') @HttpCode(202)
  @ApiBody({ required: false, schema: { type: 'object', properties: {
    rating_ids: { type: 'array', minItems: 1, maxItems: ANALYSIS_REVIEW_LIMIT, items: { type: 'string' } },
    requested_total: { type: 'integer', minimum: 1, maximum: ANALYSIS_REVIEW_LIMIT, description: 'Total requested by the user when supplying rating_ids' },
    product_title: { type: 'string', minLength: 1, maxLength: 500 },
    product_info: { type: 'object', required: ['shop_id', 'item_id'], properties: {
      shop_id: { type: 'string' }, item_id: { type: 'string' },
      title: { type: 'string', maxLength: 500 }, description: { type: 'string', maxLength: 6000 },
      options: { type: 'array', maxItems: 50, items: { type: 'string', maxLength: 160 } },
      price_vnd: { type: 'number', minimum: 0 }, max_price_vnd: { type: 'number', minimum: 0 },
      rating: { type: 'number', minimum: 0, maximum: 5 }, sold: { type: 'string', maxLength: 80 },
      stock: { type: 'integer', minimum: 0 },
    } },
  } } })
  @ApiResponse({ status: 202, description: 'Queued analysis; Location header points to status' })
  async analyse(@Param('itemId') itemId: string, @Req() req: AuthRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    const result = await this.service.createAnalysis(req.userId, itemId, key, body);
    res.setHeader('Location', result.location!);
    return result.body;
  }
}
