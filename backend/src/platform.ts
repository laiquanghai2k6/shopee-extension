import { createHash, randomUUID } from 'node:crypto';
import { ArgumentsHost, Catch, ExceptionFilter, GoneException, HttpException, Inject, Injectable, NestInterceptor, ExecutionContext, CallHandler, SetMetadata, ServiceUnavailableException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request, Response, NextFunction } from 'express';
import { Observable } from 'rxjs';
import { Counter, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import Redis from 'ioredis';

export const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: null, lazyConnect: true });
export const registry = new Registry();
collectDefaultMetrics({ register: registry });
const rate = new Counter({ name: 'http_requests_total', help: 'HTTP requests', labelNames: ['method', 'route', 'status'], registers: [registry] });
const duration = new Histogram({ name: 'http_request_duration_seconds', help: 'Request duration', labelNames: ['method', 'route', 'status'], buckets: [.01, .05, .1, .25, .5, 1, 2, 5], registers: [registry] });
const serverErrors = new Counter({ name: 'http_server_errors_total', help: 'Server errors by category', labelNames: ['route', 'reason'], registers: [registry] });

export function telemetry(req: Request, res: Response, next: NextFunction) {
  const requestId = typeof req.headers['x-request-id'] === 'string' && /^[a-zA-Z0-9-]{1,64}$/.test(req.headers['x-request-id']) ? req.headers['x-request-id'] : randomUUID();
  res.setHeader('X-Request-Id', requestId);
  res.setHeader('X-API-Version-Served', '1');
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : 'unmatched';
    const seconds = Number(process.hrtime.bigint() - start) / 1e9;
    rate.inc({ method: req.method, route, status: String(res.statusCode) });
    duration.observe({ method: req.method, route, status: String(res.statusCode) }, seconds);
    const logLine = JSON.stringify({ event: 'backend_http_request', request_id: requestId, method: req.method, route, status: res.statusCode, duration_ms: Math.round(seconds * 1000) });
    console.log(logLine);
  });
  next();
}

@Catch()
export class ProblemFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<Request>();
    const status = error instanceof HttpException ? error.getStatus() : 500;
    if (status >= 500) {
      const route = req.route?.path ? String(req.route.path) : 'unmatched';
      const reason = error instanceof ServiceUnavailableException ? 'dependency_unavailable'
        : error instanceof HttpException ? 'http_exception' : 'unexpected';
      serverErrors.inc({ route, reason });
    }
    const detail = error instanceof HttpException ? error.message : 'Internal server error';
    const title = ({ 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict', 410: 'Gone', 422: 'Unprocessable Content', 429: 'Too Many Requests' } as Record<number, string>)[status] ?? 'Internal Server Error';
    if (status >= 500) console.error(JSON.stringify({ request_id: res.getHeader('X-Request-Id'), error: error instanceof Error ? error.message : String(error) }));
    res.status(status).type('application/problem+json').json({ type: 'about:blank', title, status, detail, instance: req.originalUrl, request_id: res.getHeader('X-Request-Id') });
  }
}

type Deprecation = { sunsetDate: string; successor: string };
export const Deprecated = (sunsetDate: string, successor: string) => SetMetadata('deprecated', { sunsetDate, successor } satisfies Deprecation);
@Injectable()
export class DeprecationInterceptor implements NestInterceptor {
  constructor(@Inject(Reflector) private reflector: Reflector) {}
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const config = this.reflector.get<Deprecation>('deprecated', context.getHandler());
    if (config) {
      const res = context.switchToHttp().getResponse<Response>();
      res.setHeader('Sunset', new Date(config.sunsetDate).toUTCString());
      res.setHeader('Deprecation', 'true');
      res.setHeader('Link', `<${config.successor}>; rel="successor-version"`);
      if (Date.now() >= new Date(config.sunsetDate).getTime()) throw new GoneException('This API version has sunset');
    }
    return next.handle();
  }
}

export async function enforceRate(key: string, max: number, seconds: number, res: Response) {
  const hashed = createHash('sha256').update(key).digest('hex');
  const redisKey = `rate:${hashed}`;
  const result = await redis.eval('local n=redis.call("INCR",KEYS[1]); if n==1 then redis.call("EXPIRE",KEYS[1],ARGV[1]) end; return {n,redis.call("TTL",KEYS[1])}', 1, redisKey, String(seconds)) as number[];
  if (result[0] > max) {
    res.setHeader('Retry-After', Math.max(1, result[1]));
    throw new HttpException('Rate limit exceeded', 429);
  }
}
