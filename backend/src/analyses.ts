import { Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, Post, Req, Res, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiResponse, ApiTags } from '@nestjs/swagger';
import { eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { Response } from 'express';
import { db } from './db';
import { analyses } from './schema';
import { AuthRequest, JwtGuard, parse } from './auth';
import { z } from 'zod';
import { ANALYSIS_REVIEW_LIMIT } from './analysis-input';
import { enforceRate } from './platform';

const aspectResult = z.strictObject({
  counts: z.strictObject({
    negative: z.number().int().nonnegative(), neutral: z.number().int().nonnegative(),
    positive: z.number().int().nonnegative(), not_mentioned: z.number().int().nonnegative(),
  }),
  evidence: z.array(z.strictObject({
    rating_id: z.string(), label: z.enum(['negative', 'neutral', 'positive']), comment: z.string(),
  })).max(3),
});
const aspectsResult = z.record(z.enum(['price', 'quality', 'delivery', 'packaging', 'shop']), aspectResult);
const starCounts = z.record(z.enum(['1', '2', '3', '4', '5']), z.number().int().nonnegative());
const reviewFilter = z.strictObject({
  empty_count: z.number().int().nonnegative(),
  reason_counts: z.strictObject({
    different_product: z.number().int().nonnegative(),
    off_topic: z.number().int().nonnegative(),
    order_message: z.number().int().nonnegative(),
  }),
  examples: z.array(z.strictObject({
    rating_id: z.string(), comment: z.string(),
    reason: z.enum(['different_product', 'off_topic', 'order_message']),
  })).max(5),
});
const reviewRisk = z.strictObject({
  model: z.enum(['logistic', 'lightgbm']),
  review_count: z.number().int().nonnegative(),
  flagged_count: z.number().int().nonnegative(),
  examples: z.array(z.strictObject({
    rating_id: z.string(), comment: z.string(), score: z.number().min(0).max(1),
    reasons: z.array(z.enum(['duplicate_text', 'near_duplicate', 'generic_text', 'posting_burst'])).min(1),
  })).max(5),
});
const reviewRelevance = z.strictObject({
  review_count: z.number().int().nonnegative(),
  flagged_count: z.number().int().nonnegative(),
  examples: z.array(z.strictObject({
    rating_id: z.string(), comment: z.string(), score: z.number().min(0).max(1),
  })).max(5),
});
const chatReview = z.strictObject({
  rating_id: z.string().regex(/^\d{1,40}$/),
  rating_star: z.number().int().min(1).max(5).nullable(),
  comment: z.string().max(1200),
});
const chatCorpus = z.strictObject({
  product_title: z.string().max(500).nullable(),
  reviews: z.array(chatReview).max(ANALYSIS_REVIEW_LIMIT),
});
const chatRequest = z.strictObject({ question: z.string().trim().min(1).max(300) });
const chatResponse = z.strictObject({
  answer: z.string().min(1).max(2500),
  evidence: z.array(chatReview).max(4),
  mode: z.enum(['llm', 'extractive', 'statistics', 'insufficient']),
  retrieval: z.enum(['hybrid', 'lexical', 'none']),
});

export type AiResult = {
  sentiment: 'positive' | 'negative' | 'neutral' | 'mixed' | 'unknown';
  total: number;
  skipped: number;
  counts: { negative: number; neutral: number; positive: number };
  star_counts?: z.infer<typeof starCounts>;
  review_filter?: z.infer<typeof reviewFilter>;
  evidence: { rating_id: string; label: 'negative' | 'neutral' | 'positive'; comment: string }[];
  review_warnings: { warning_count: number; reason_counts: { duplicate_text: number; generic_text: number; rating_text_mismatch: number }; examples: { rating_id: string; comment: string; reasons: ('duplicate_text' | 'generic_text' | 'rating_text_mismatch')[] }[] };
  aspects?: z.infer<typeof aspectsResult>;
  review_risk?: z.infer<typeof reviewRisk>;
  review_relevance?: z.infer<typeof reviewRelevance>;
  chat_corpus?: z.infer<typeof chatCorpus>;
};
type AiReview = { rating_id: string; rating_star: number; comment: string;
  ctime?: number; has_media?: boolean; like_count?: number };
export interface AiClient {
  analyse(reviews: AiReview[], productTitle?: string): Promise<AiResult>;
}
export class HttpAiClient implements AiClient {
  constructor(private readonly url: string, private readonly token: string) {}
  async analyse(rows: AiReview[], productTitle?: string) {
    const response = await fetch(this.url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` }, body: JSON.stringify({ reviews: rows, product_title: productTitle }), signal: AbortSignal.timeout(300000) });
    if (!response.ok) throw Error(`AI service returned ${response.status}`);
    return parse(z.strictObject({
      sentiment: z.enum(['positive', 'negative', 'neutral', 'mixed', 'unknown']),
      total: z.number().int().nonnegative(), skipped: z.number().int().nonnegative(),
      counts: z.strictObject({ negative: z.number().int().nonnegative(), neutral: z.number().int().nonnegative(), positive: z.number().int().nonnegative() }),
      star_counts: starCounts.optional(),
      review_filter: reviewFilter.optional(),
      evidence: z.array(z.strictObject({ rating_id: z.string(), label: z.enum(['negative', 'neutral', 'positive']), comment: z.string() })).max(6),
      aspects: aspectsResult.optional(),
      review_risk: reviewRisk.optional(),
      review_relevance: reviewRelevance.optional(),
      chat_corpus: chatCorpus.optional(),
      review_warnings: z.strictObject({
        warning_count: z.number().int().nonnegative(),
        reason_counts: z.strictObject({ duplicate_text: z.number().int().nonnegative(), generic_text: z.number().int().nonnegative(), rating_text_mismatch: z.number().int().nonnegative() }),
        examples: z.array(z.strictObject({ rating_id: z.string(), comment: z.string(), reasons: z.array(z.enum(['duplicate_text', 'generic_text', 'rating_text_mismatch'])) })).max(5),
      }),
    }), await response.json());
  }
}

@Controller('analyses') @ApiTags('analyses') @ApiBearerAuth() @UseGuards(JwtGuard)
export class AnalysesController {
  private async ownedAnalysis(id: string, userId: string) {
    parse(z.uuid(), id);
    const [row] = await db.select().from(analyses).where(eq(analyses.id, id));
    if (!row) throw new NotFoundException('Analysis not found');
    if (row.ownerId !== userId) throw new ForbiddenException('Not the owner of this analysis');
    return row;
  }

  @Get(':id')
  @ApiResponse({ status: 200, description: 'Analysis status and result (owner only)' })
  async get(@Param('id') id: string, @Req() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    const row = await this.ownedAnalysis(id, req.userId);
    const { chat_corpus, ...summary } = row.result ?? {};
    const result = { id: row.id, status: row.status, result: row.result ? summary : null, chat_available: Boolean(chat_corpus) };
    const etag = `"${createHash('sha256').update(JSON.stringify(result)).digest('hex')}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', row.status === 'done' ? 'private, max-age=30' : 'private, no-store');
    if (req.headers['if-none-match'] === etag) { res.status(304); return; }
    return result;
  }

  @Post(':id/chat') @HttpCode(200)
  @ApiBody({ schema: { type: 'object', required: ['question'], properties: { question: { type: 'string', minLength: 1, maxLength: 300 } } } })
  @ApiResponse({ status: 200, description: 'Answer with citations from this analysis snapshot' })
  async chat(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    const { question } = parse(chatRequest, body);
    await enforceRate(`chat:${req.userId}`, 12, 60, res);
    const row = await this.ownedAnalysis(id, req.userId);
    if (row.status !== 'done') throw new ConflictException('Hãy chờ phân tích hoàn tất rồi đặt câu hỏi.');
    if (!row.result?.chat_corpus) throw new ConflictException('Hãy phân tích lại sản phẩm để bật hỏi đáp.');
    const { AI_CHAT_URL: url, AI_SERVICE_TOKEN: token } = process.env;
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      if (!url || !token) throw Error('AI chat is not configured');
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ question, corpus: row.result.chat_corpus, counts: row.result.counts }),
        signal: AbortSignal.timeout(24000),
      });
      if (!response.ok) throw Error(`AI chat returned ${response.status}`);
      return chatResponse.parse(await response.json());
    } catch (error) {
      console.warn('AI chat request failed', error instanceof Error ? error.message : 'Unknown error');
      throw new ServiceUnavailableException('Hỏi đáp đang tạm gián đoạn. Vui lòng thử lại.');
    }
  }
}
