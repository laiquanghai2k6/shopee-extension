import 'reflect-metadata';
import { Worker } from 'bullmq';
import { and, eq, desc, inArray } from 'drizzle-orm';
import { db, pool } from './db';
import { analyses, reviews } from './schema';
import { AiClient, HttpAiClient } from './analyses';
import { redis } from './platform';
import { ANALYSIS_REVIEW_LIMIT, REVIEW_LIMIT_PER_STAR, type AnalysisJob } from './analysis-input';

if (!process.env.AI_SERVICE_URL || !process.env.AI_SERVICE_TOKEN) throw Error('AI_SERVICE_URL and AI_SERVICE_TOKEN are required for real analysis');
const ai: AiClient = new HttpAiClient(process.env.AI_SERVICE_URL, process.env.AI_SERVICE_TOKEN);
const worker = new Worker<AnalysisJob>('analyses', async job => {
  const [analysis] = await db.select().from(analyses).where(eq(analyses.id, job.data.analysisId));
  if (!analysis || analysis.status === 'done') return;
  await db.update(analyses).set({ status: 'running' }).where(eq(analyses.id, analysis.id));
  try {
    const { ratingIds, productTitle, productInfo, requestedTotal } = job.data;
    const selectReviews = () => db.select({
      rating_id: reviews.ratingId, rating_star: reviews.ratingStar, comment: reviews.comment,
      ctime: reviews.ctime, has_media: reviews.hasMedia, like_count: reviews.likeCount,
    }).from(reviews);
    const rows = ratingIds
      ? await selectReviews().where(and(eq(reviews.productId, analysis.productId), inArray(reviews.ratingId, ratingIds)))
        .orderBy(desc(reviews.ctime), desc(reviews.id)).limit(ANALYSIS_REVIEW_LIMIT)
      : (await Promise.all([1, 2, 3, 4, 5].map(star => selectReviews()
        .where(and(eq(reviews.productId, analysis.productId), eq(reviews.ratingStar, star)))
        .orderBy(desc(reviews.ctime), desc(reviews.id)).limit(REVIEW_LIMIT_PER_STAR)))).flat();
    if (ratingIds && rows.length !== ratingIds.length) throw Error('The analysis review set is incomplete');
    const result = await ai.analyse(
      rows.map(row => ({ ...row, comment: row.comment.slice(0, 1200), ctime: Math.floor(row.ctime.getTime() / 1000) })),
      productInfo?.title ?? productTitle,
    );
    await db.update(analyses).set({ status: 'done', result: {
      ...result, product_info: productInfo, requested_total: requestedTotal,
    } }).where(eq(analyses.id, analysis.id));
  } catch (error) {
    await db.update(analyses).set({ status: job.attemptsMade + 1 >= (job.opts.attempts ?? 1) ? 'failed' : 'queued' }).where(eq(analyses.id, analysis.id));
    throw error;
  }
}, { connection: redis, concurrency: 1 });
worker.on('failed', (job, error) => console.error(JSON.stringify({ job_id: job?.id, error: error.message })));
process.on('SIGTERM', async () => { await worker.close(); await redis.quit(); await pool.end(); process.exit(0); });
