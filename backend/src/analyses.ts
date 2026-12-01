import { Controller, ForbiddenException, Get, Injectable, NotFoundException, Param, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiResponse, ApiTags } from '@nestjs/swagger';
import { eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { Response } from 'express';
import { db } from './db';
import { analyses, reviews } from './schema';
import { AuthRequest, JwtGuard, parse } from './auth';
import { z } from 'zod';

export interface AiClient {
  analyse(reviews: { rating_id: string; rating_star: number; comment: string }[]): Promise<{ sentiment: string; fake_score: number; evidence: string[] }>;
}
@Injectable()
export class MockAiClient implements AiClient {
  async analyse(rows: { rating_id: string; rating_star: number; comment: string }[]) {
    const avg = rows.length ? rows.reduce((total, r) => total + r.rating_star, 0) / rows.length : 0;
    return { sentiment: rows.length === 0 ? 'unknown' : avg >= 4 ? 'positive' : avg <= 2 ? 'negative' : 'mixed', fake_score: 0, evidence: rows.slice(0, 5).map(r => r.rating_id) };
  }
}
export class HttpAiClient implements AiClient {
  constructor(private readonly url: string, private readonly token: string) {}
  async analyse(rows: { rating_id: string; rating_star: number; comment: string }[]) {
    const response = await fetch(this.url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` }, body: JSON.stringify({ reviews: rows }), signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error(`AI service returned ${response.status}`);
    return parse(z.strictObject({ sentiment: z.string(), fake_score: z.number().min(0).max(1), evidence: z.array(z.string()) }), await response.json());
  }
}

@Controller('analyses') @ApiTags('analyses') @ApiBearerAuth() @UseGuards(JwtGuard)
export class AnalysesController {
  @Get(':id')
  @ApiResponse({ status: 200, description: 'Analysis status and result (owner only)' })
  async get(@Param('id') id: string, @Req() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    parse(z.uuid(), id);
    const [row] = await db.select().from(analyses).where(eq(analyses.id, id));
    if (!row) throw new NotFoundException('Analysis not found');
    if (row.ownerId !== req.userId) throw new ForbiddenException('Not the owner of this analysis');
    const result = { id: row.id, status: row.status, result: row.result };
    const etag = `"${createHash('sha256').update(JSON.stringify(result)).digest('hex')}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', row.status === 'done' ? 'private, max-age=30' : 'private, no-store');
    if (req.headers['if-none-match'] === etag) { res.status(304); return; }
    return result;
  }
}
