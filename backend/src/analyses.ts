import { Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, Post, Req, Res, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiResponse, ApiTags } from '@nestjs/swagger';
import { eq, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { Response } from 'express';
import { db } from './db';
import { analyses } from './schema';
import { AuthRequest, JwtGuard, parse } from './auth';
import { z } from 'zod';
import { ANALYSIS_REVIEW_LIMIT, type ProductInfo } from './analysis-input';
import { buildAnalysisSummary, buildReviewDigest } from './analysis-summary';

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
const tasteLabel = z.enum(['positive', 'negative', 'mixed']);
const tasteResult = z.strictObject({
  counts: z.record(tasteLabel, z.number().int().nonnegative()),
  evidence: z.array(z.strictObject({ rating_id: z.string(), label: tasteLabel, comment: z.string() })).max(3),
});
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
const questionText = z.string().trim().min(1).max(300);
const chatRequest = z.strictObject({ question: questionText, previous_question: questionText.optional() });
const chatResponse = z.strictObject({
  answer: z.string().min(1).max(2500),
  evidence: z.array(chatReview).max(4),
  product_evidence: z.array(z.strictObject({
    id: z.string().regex(/^P[1-9]\d*$/),
    text: z.string().min(1).max(360),
  })).max(3).optional(),
  mode: z.enum(['llm', 'extractive', 'statistics', 'insufficient', 'product']),
  retrieval: z.enum(['hybrid', 'lexical', 'analysis_flag', 'none']),
});
const count = z.number().int().nonnegative();
const sentimentCounts = z.strictObject({
  negative: count, neutral: count, positive: count, insufficient: count.optional(),
});
const sentimentByStar = z.record(z.enum(['1', '2', '3', '4', '5']), sentimentCounts);
const duplicateGroup = z.strictObject({
  id: z.string(), copies: count, topScore: z.number().min(0).max(1).nullable(), summary: z.string(),
});
const sampleTexts = z.array(z.string().max(240)).max(2);
const reportDetails = z.strictObject({
  productAspects: z.array(z.strictObject({ label: z.string(), total: count, pos: count, neu: count, neg: count })),
  issues: z.array(z.strictObject({ aspect: z.string(), text: z.string() })).max(3),
  samples: z.strictObject({ positive: sampleTexts, neutral: sampleTexts, negative: sampleTexts, insufficient: sampleTexts }),
});

export type AiResult = {
  sentiment: 'positive' | 'negative' | 'neutral' | 'mixed' | 'unknown';
  total: number;
  skipped: number;
  requested_total?: number;
  counts: z.infer<typeof sentimentCounts>;
  star_counts?: z.infer<typeof starCounts>;
  sentiment_by_star?: z.infer<typeof sentimentByStar>;
  review_filter?: z.infer<typeof reviewFilter>;
  evidence: { rating_id: string; label: 'negative' | 'neutral' | 'positive'; comment: string }[];
  review_warnings: {
    warning_count: number;
    reason_counts: { duplicate_text: number; generic_text: number; rating_text_mismatch: number };
    examples: { rating_id: string; comment: string; reasons: ('duplicate_text' | 'generic_text' | 'rating_text_mismatch')[] }[];
    generic_examples?: z.infer<typeof chatReview>[];
    rating_mismatch_examples?: z.infer<typeof chatReview>[];
    groups?: z.infer<typeof duplicateGroup>[];
  };
  aspects?: z.infer<typeof aspectsResult>;
  aspects_by_star?: Record<string, z.infer<typeof aspectsResult>>;
  taste?: z.infer<typeof tasteResult>;
  review_risk?: z.infer<typeof reviewRisk>;
  review_relevance?: z.infer<typeof reviewRelevance>;
  chat_corpus?: z.infer<typeof chatCorpus>;
  product_info?: ProductInfo;
  report_details?: z.infer<typeof reportDetails>;
  review_digest?: Record<string, unknown>;
};
type AiReview = { rating_id: string; rating_star: number; comment: string;
  ctime?: number; has_media?: boolean; like_count?: number };
export interface AiClient {
  analyse(reviews: AiReview[], productTitle?: string): Promise<AiResult>;
}
export class HttpAiClient implements AiClient {
  constructor(private readonly url: string, private readonly token: string) {}
  async analyse(rows: AiReview[], productTitle?: string) {
    const response = await fetch(this.url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` }, body: JSON.stringify({ reviews: rows, product_title: productTitle }), signal: AbortSignal.timeout(rows.length > 500 ? 1_800_000 : 300_000) });
    if (!response.ok) throw Error(`AI service returned ${response.status}`);
    return parse(z.strictObject({
      sentiment: z.enum(['positive', 'negative', 'neutral', 'mixed', 'unknown']),
      total: z.number().int().nonnegative(), skipped: z.number().int().nonnegative(),
      counts: sentimentCounts,
      star_counts: starCounts.optional(),
      sentiment_by_star: sentimentByStar.optional(),
      review_filter: reviewFilter.optional(),
      evidence: z.array(z.strictObject({ rating_id: z.string(), label: z.enum(['negative', 'neutral', 'positive']), comment: z.string() })).max(6),
      aspects: aspectsResult.optional(),
      aspects_by_star: z.record(z.enum(['1', '2', '3', '4', '5']), aspectsResult).optional(),
      taste: tasteResult.optional(),
      review_risk: reviewRisk.optional(),
      review_relevance: reviewRelevance.optional(),
      chat_corpus: chatCorpus.optional(),
      report_details: reportDetails.optional(),
      review_warnings: z.strictObject({
        warning_count: z.number().int().nonnegative(),
        reason_counts: z.strictObject({ duplicate_text: z.number().int().nonnegative(), generic_text: z.number().int().nonnegative(), rating_text_mismatch: z.number().int().nonnegative() }),
        examples: z.array(z.strictObject({ rating_id: z.string(), comment: z.string(), reasons: z.array(z.enum(['duplicate_text', 'generic_text', 'rating_text_mismatch'])) })).max(5),
        generic_examples: z.array(chatReview).max(5).optional(),
        rating_mismatch_examples: z.array(chatReview).max(4).optional(),
        groups: z.array(duplicateGroup).max(5).optional(),
      }),
    }).refine(result => Object.values(result.counts).reduce<number>((sum, value) => sum + (value ?? 0), 0) === result.total,
      'Sentiment counts must match the analyzed sample'), await response.json());
  }
}

@Controller('analyses') @ApiTags('analyses') @ApiBearerAuth() @UseGuards(JwtGuard)
export class AnalysesController {
  private checkOwner(row: { ownerId: string } | undefined, userId: string) {
    if (!row) throw new NotFoundException('Analysis not found');
    if (row.ownerId !== userId) throw new ForbiddenException('Not the owner of this analysis');
  }

  private async ownedAnalysis(id: string, userId: string) {
    parse(z.uuid(), id);
    const [row] = await db.select().from(analyses).where(eq(analyses.id, id));
    this.checkOwner(row, userId);
    return row;
  }

  @Get(':id')
  @ApiResponse({ status: 200, description: 'Analysis status and result (owner only)' })
  async get(@Param('id') id: string, @Req() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    parse(z.uuid(), id);
    const [row] = await db.select({
      id: analyses.id, ownerId: analyses.ownerId, status: analyses.status,
      result: sql<AiResult | null>`${analyses.result} - 'chat_corpus' - 'product_info' - 'review_digest'`,
      chatAvailable: sql<boolean>`coalesce(jsonb_typeof(${analyses.result}->'chat_corpus') = 'object', false)`,
    }).from(analyses).where(eq(analyses.id, id));
    this.checkOwner(row, req.userId);
    const result = {
      id: row.id, status: row.status, result: row.result, chat_available: row.chatAvailable,
      analysis: row.status === 'done' && row.result ? buildAnalysisSummary(row.result) : null,
    };
    const etag = `"${createHash('sha256').update(JSON.stringify(result)).digest('hex')}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', row.status === 'done' ? 'private, max-age=30' : 'private, no-store');
    if (req.headers['if-none-match'] === etag) { res.status(304); return; }
    return result;
  }

  @Post(':id/chat') @HttpCode(200)
  @ApiBody({ schema: { type: 'object', required: ['question'], properties: { question: { type: 'string', minLength: 1, maxLength: 300 }, previous_question: { type: 'string', maxLength: 300 } } } })
  @ApiResponse({ status: 200, description: 'Answer with citations from this analysis snapshot' })
  async chat(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    const { question, previous_question } = parse(chatRequest, body);
    const row = await this.ownedAnalysis(id, req.userId);
    if (row.status !== 'done') throw new ConflictException('Hãy chờ phân tích hoàn tất rồi đặt câu hỏi.');
    res.setHeader('Cache-Control', 'private, no-store');
    if (!row.result?.chat_corpus) throw new ConflictException('Hãy phân tích lại sản phẩm để bật hỏi đáp.');
    const { AI_CHAT_URL: url, AI_SERVICE_TOKEN: token } = process.env;
    try {
      if (!url || !token) throw Error('AI chat is not configured');
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({
          question, previous_question, corpus: row.result.chat_corpus, counts: row.result.counts,
          product_info: row.result.product_info,
          summary: {
            star_counts: row.result.star_counts,
            aspects: row.result.aspects,
            taste: row.result.taste,
            review_digest: buildReviewDigest(row.result) ?? row.result.review_digest ?? undefined,
          },
        }),
        signal: AbortSignal.timeout(100_000),
      });
      if (!response.ok) throw Error(`AI chat returned ${response.status}`);
      return chatResponse.parse(await response.json());
    } catch (error) {
      console.warn('AI chat request failed', error instanceof Error ? error.message : 'Unknown error');
      throw new ServiceUnavailableException('Hỏi đáp đang tạm gián đoạn. Vui lòng thử lại.');
    }
  }
}
