import 'reflect-metadata';
import { Worker } from 'bullmq';
import { eq } from 'drizzle-orm';
import { db, pool } from './db';
import { analyses, reviews } from './schema';
import { MockAiClient, AiClient, HttpAiClient } from './analyses';
import { redis } from './platform';

const ai: AiClient = process.env.AI_SERVICE_URL && process.env.AI_SERVICE_TOKEN ? new HttpAiClient(process.env.AI_SERVICE_URL, process.env.AI_SERVICE_TOKEN) : new MockAiClient();
const worker = new Worker('analyses', async job => {
  const [analysis] = await db.select().from(analyses).where(eq(analyses.id, job.data.analysisId));
  if (!analysis || analysis.status === 'done') return;
  await db.update(analyses).set({ status: 'running' }).where(eq(analyses.id, analysis.id));
  try {
    const rows = await db.select({ rating_id: reviews.ratingId, rating_star: reviews.ratingStar, comment: reviews.comment }).from(reviews).where(eq(reviews.productId, analysis.productId)).limit(500);
    const result = await ai.analyse(rows);
    await db.update(analyses).set({ status: 'done', result }).where(eq(analyses.id, analysis.id));
  } catch (error) {
    await db.update(analyses).set({ status: job.attemptsMade + 1 >= (job.opts.attempts ?? 1) ? 'failed' : 'queued' }).where(eq(analyses.id, analysis.id));
    throw error;
  }
}, { connection: redis, concurrency: 3 });
worker.on('failed', (job, error) => console.error(JSON.stringify({ job_id: job?.id, error: error.message })));
process.on('SIGTERM', async () => { await worker.close(); await redis.quit(); await pool.end(); process.exit(0); });
