import { Body, Controller, HttpCode, HttpException, Injectable, Post, Req, Res, UnauthorizedException, ConflictException, CanActivate, ExecutionContext, ServiceUnavailableException } from '@nestjs/common';
import { ApiBody, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { compare, hash } from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { db } from './db';
import { users } from './schema';
import { enforceRate } from './platform';

const credentials = z.strictObject({ email: z.email().max(320).transform(v => v.toLowerCase()), password: z.string().min(8).max(128) });
const secret = () => { const value = process.env.JWT_SECRET; if (!value || value.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters'); return value; };
const issueToken = (id: string) => jwt.sign({ kind: 'account' }, secret(), { subject: id, expiresIn: '1h', issuer: 'shopee-reviews-api', algorithm: 'HS256' });
const googleCredentials = z.strictObject({ access_token: z.string().min(1).max(4096) });
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpException(result.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '), 422);
  return result.data;
}
export type AuthRequest = Request & { userId: string };
@Injectable()
export class JwtGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const token = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException('Bearer token required');
    try {
      const decoded = jwt.verify(token, secret(), { algorithms: ['HS256'], issuer: 'shopee-reviews-api' });
      if (typeof decoded === 'string' || typeof decoded.sub !== 'string' || typeof decoded.exp !== 'number' || decoded.kind !== 'account') throw new Error('Invalid claims');
      req.userId = decoded.sub;
      return true;
    } catch { throw new UnauthorizedException('Invalid or expired token'); }
  }
}
@Controller('auth')
@ApiTags('auth')
export class AuthController {
  @Post('register')
  @ApiBody({ schema: { type: 'object', required: ['email', 'password'], properties: { email: { type: 'string', format: 'email' }, password: { type: 'string', minLength: 8 } } } })
  @ApiResponse({ status: 201, description: 'Created user and JWT' })
  async register(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await enforceRate(`register:${req.ip}`, 5, 60, res);
    const data = parse(credentials, body);
    try {
      const [user] = await db.insert(users).values({ email: data.email, passwordHash: await hash(data.password, 12) }).returning({ id: users.id, email: users.email });
      return { user, access_token: issueToken(user.id) };
    } catch (err) { if ((err as { code?: string }).code === '23505') throw new ConflictException('Email already registered'); throw err; }
  }
  @Post('login') @HttpCode(200)
  @ApiBody({ schema: { type: 'object', required: ['email', 'password'], properties: { email: { type: 'string' }, password: { type: 'string' } } } })
  @ApiResponse({ status: 200, description: 'JWT' })
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await enforceRate(`login:${req.ip}`, 5, 60, res);
    const data = parse(credentials, body);
    const [user] = await db.select().from(users).where(eq(users.email, data.email));
    if (!user?.passwordHash || !(await compare(data.password, user.passwordHash))) throw new UnauthorizedException('Invalid credentials');
    return { user: { id: user.id, email: user.email }, access_token: issueToken(user.id) };
  }
  @Post('google') @HttpCode(200)
  @ApiBody({ schema: { type: 'object', required: ['access_token'], properties: { access_token: { type: 'string' } } } })
  async google(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await enforceRate(`google:${req.ip}`, 10, 60, res);
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) throw new ServiceUnavailableException('Google OAuth is not configured');
    const { access_token } = parse(googleCredentials, body);
    let tokenInfo: { audience?: string; aud?: string; expires_in?: string; scope?: string; user_id?: string; sub?: string };
    let profile: { sub?: string; email?: string; email_verified?: boolean };
    try {
      const [tokenResponse, profileResponse] = await Promise.all([
        fetch(`https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(access_token)}`),
        fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${access_token}` } }),
      ]);
      if (!tokenResponse.ok || !profileResponse.ok) throw new Error('Invalid Google token');
      tokenInfo = await tokenResponse.json() as typeof tokenInfo;
      profile = await profileResponse.json() as typeof profile;
    } catch { throw new UnauthorizedException('Invalid Google token'); }
    if ((tokenInfo.audience ?? tokenInfo.aud) !== clientId || !Number.isFinite(Number(tokenInfo.expires_in)) || Number(tokenInfo.expires_in) <= 0 ||
        !tokenInfo.scope?.split(' ').includes('openid') || !profile.sub || !profile.email || !profile.email_verified ||
        ((tokenInfo.sub ?? tokenInfo.user_id) && (tokenInfo.sub ?? tokenInfo.user_id) !== profile.sub)) {
      throw new UnauthorizedException('Invalid Google identity');
    }
    const email = profile.email.toLowerCase();
    const [existing] = await db.select().from(users).where(eq(users.googleSub, profile.sub));
    if (existing) {
      // Keep the original email if the Google profile changes; sub is the stable identity.
      return { user: { id: existing.id, email: existing.email }, access_token: issueToken(existing.id) };
    }
    // An email-only account must explicitly sign in with its password; never silently link identities.
    const [sameEmail] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (sameEmail) throw new ConflictException('Email already registered. Sign in with your password.');
    try {
      const [user] = await db.insert(users).values({ email, googleSub: profile.sub }).returning({ id: users.id, email: users.email });
      return { user, access_token: issueToken(user.id) };
    } catch (err) { if ((err as { code?: string }).code === '23505') throw new ConflictException('Google account or email already registered'); throw err; }
  }
}
