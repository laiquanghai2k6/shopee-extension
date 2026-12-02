import { NestFactory } from '@nestjs/core';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { json } from 'express';
import helmet from 'helmet';
import { AppModule } from './app';
import { telemetry } from './platform';

export async function bootstrap() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw Error('JWT_SECRET must contain at least 32 characters');
  if (!process.env.EXTENSION_ID || !/^[a-p]{32}$/.test(process.env.EXTENSION_ID)) throw Error('EXTENSION_ID must be the 32-character Chrome extension ID');
  if (process.env.COLLECTOR_EXTENSION_ID && !/^[a-p]{32}$/.test(process.env.COLLECTOR_EXTENSION_ID)) throw Error('COLLECTOR_EXTENSION_ID must be a 32-character Chrome extension ID');
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.use('/api/v1/reviews/archive', json({ limit: '5mb' }));
  app.use(json({ limit: '512kb' }));
  app.use(helmet());
  app.use(telemetry);
  const origins = [`chrome-extension://${process.env.EXTENSION_ID}`, ...(process.env.COLLECTOR_EXTENSION_ID ? [`chrome-extension://${process.env.COLLECTOR_EXTENSION_ID}`] : [])];
  app.enableCors({ origin: origins, methods: ['GET', 'POST', 'OPTIONS'], allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'If-None-Match', 'X-Request-Id'] });
  app.setGlobalPrefix('api/v1', { exclude: ['livez', 'readyz', 'metrics', 'docs', 'docs-json'] });
  const spec = new DocumentBuilder().setTitle('Shopee Review API').setVersion('1').addBearerAuth().build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, spec));
  await app.listen(Number(process.env.PORT ?? 8000), '0.0.0.0');
  return app;
}
if (require.main === module) bootstrap().catch(error => { console.error(error); process.exitCode = 1; });
