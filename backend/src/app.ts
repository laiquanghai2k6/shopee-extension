import 'reflect-metadata';
import { Module, Controller, Get, Res, ServiceUnavailableException } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { Response } from 'express';
import { sql } from 'drizzle-orm';
import { db } from './db';
import { redis, registry, ProblemFilter, DeprecationInterceptor } from './platform';
import { AuthController, JwtGuard } from './auth';
import { ReviewsController, ReviewsService } from './reviews';
import { AnalysesController } from './analyses';
import { ArchiveController } from './archive';
import { RecommendationProfilesController } from './recommendation-profiles';

@Controller()
class SystemController {
  @Get('/livez') live() { return { status: 'ok' }; }
  @Get('/readyz') async ready() {
    try { await Promise.all([db.execute(sql`SELECT 1`), redis.ping()]); return { status: 'ok' }; }
    catch { throw new ServiceUnavailableException('Dependency unavailable'); }
  }
  @Get('/metrics') async metrics(@Res() res: Response) { res.type(registry.contentType).send(await registry.metrics()); }
}
@Module({ controllers: [SystemController, AuthController, ReviewsController, AnalysesController, ArchiveController, RecommendationProfilesController], providers: [JwtGuard, ReviewsService, { provide: APP_FILTER, useClass: ProblemFilter }, { provide: APP_INTERCEPTOR, useClass: DeprecationInterceptor }] })
export class AppModule {}
