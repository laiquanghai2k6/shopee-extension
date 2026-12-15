import { Controller, Get, NotFoundException, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { AuthRequest, JwtGuard, parse } from './auth';
import { db } from './db';
import { products, recommendationProfiles } from './schema';

const itemIdSchema = z.string().regex(/^\d{1,40}$/);

@Controller('products') @ApiTags('recommendations') @ApiBearerAuth() @UseGuards(JwtGuard)
export class RecommendationProfilesController {
  @Get(':itemId/recommendation-profile')
  async getProfile(@Param('itemId') rawItemId: string, @Query('rating_count') rawRatingCount?: string,
    @Query('sample_count') rawSampleCount?: string) {
    const itemId = parse(itemIdSchema, rawItemId);
    const currentRatingCount = rawRatingCount === undefined ? undefined : parse(z.coerce.number().int().nonnegative(), rawRatingCount);
    const targetSampleCount = rawSampleCount === undefined ? undefined : parse(z.coerce.number().int().min(1).max(300), rawSampleCount);
    const [product] = await db.select().from(products).where(eq(products.itemId, itemId));
    if (!product) throw new NotFoundException('Product not found');
    const [row] = await db.select().from(recommendationProfiles).where(eq(recommendationProfiles.productId, product.id));
    if (!row) return { profile: null, cached: false };
    const ageDays = (Date.now() - row.generatedAt.getTime()) / 86_400_000;
    const baseline = row.sourceReviewCount;
    const changed = currentRatingCount !== undefined && baseline !== null && baseline > 0 &&
      Math.abs(currentRatingCount - baseline) / baseline > .2;
    const storedSampleCount = (row.profile as { scope?: { requested?: unknown } }).scope?.requested;
    const sampleChanged = targetSampleCount !== undefined && storedSampleCount !== targetSampleCount;
    if (ageDays > 14 || changed || sampleChanged) return { profile: null, cached: false, generated_at: row.generatedAt.toISOString() };
    return { profile: row.profile, embedding: row.embedding, cached: true,
      sampled_count: row.sampledCount, source_review_count: row.sourceReviewCount,
      generated_at: row.generatedAt.toISOString() };
  }
}
