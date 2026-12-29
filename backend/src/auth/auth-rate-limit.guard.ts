import {
  CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable,
  ServiceUnavailableException, SetMetadata, UseGuards, applyDecorators,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { isEmail } from 'class-validator';
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import type { Request, Response } from 'express';
import { DataSource } from 'typeorm';
import { normalizeEmail } from './account-policy';

export const AUTH_LIMITS = {
  login: { ip: 30, email: 10, seconds: 900 },
  signup: { ip: 10, email: 5, seconds: 900 },
  signupLink: { ip: 15, email: 3, seconds: 900 },
  resetLink: { ip: 15, email: 3, seconds: 900 },
  reset: { ip: 15, email: 0, seconds: 900 },
};

const LIMIT = Symbol('auth-limit');

export function LimitAuth(action: keyof typeof AUTH_LIMITS) {
  return applyDecorators(SetMetadata(LIMIT, action), UseGuards(AuthRateLimitGuard));
}

@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  private readonly secret: string;

  constructor(
    private readonly database: DataSource,
    private readonly reflector: Reflector,
    config: ConfigService,
  ) {
    this.secret = config.getOrThrow<string>('JWT_SECRET');
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const action = this.reflector.get<keyof typeof AUTH_LIMITS>(LIMIT, context.getHandler());
    const limits = AUTH_LIMITS[action];
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    response.setHeader('Cache-Control', 'no-store');
    // Vercel overwrites this header. Never use forwarded headers on direct hosts.
    const ip = process.env.VERCEL === '1'
      ? request.get('x-vercel-forwarded-for')
      : request.socket.remoteAddress;
    if (!ip || !isIP(ip)) {
      throw new ServiceUnavailableException('Cannot establish the source of this request');
    }

    await this.consume(`${action}:ip:${ip}`, limits.ip, limits.seconds, response);
    const email: unknown = request.body?.email;
    if (limits.email && typeof email === 'string' && email.length <= 254 && isEmail(email.trim())) {
      await this.consume(`${action}:email:${normalizeEmail(email)}`, limits.email, limits.seconds, response);
    }
    return true;
  }

  private async consume(scope: string, limit: number, seconds: number, response: Response) {
    const key = createHmac('sha256', this.secret).update(scope).digest('hex');
    const [bucket]: { attempts: number; retry: number }[] = await this.database.query(
      `INSERT INTO auth_rate_limits ("key", attempts, "expiresAt")
       VALUES ($1, 1, statement_timestamp() + $2 * interval '1 second')
       ON CONFLICT ("key") DO UPDATE SET
         attempts = CASE WHEN auth_rate_limits."expiresAt" <= statement_timestamp()
           THEN 1 ELSE LEAST(auth_rate_limits.attempts + 1, $3 + 1) END,
         "expiresAt" = CASE WHEN auth_rate_limits."expiresAt" <= statement_timestamp()
           THEN EXCLUDED."expiresAt" ELSE auth_rate_limits."expiresAt" END
       RETURNING attempts, GREATEST(1, CEIL(EXTRACT(EPOCH FROM ("expiresAt" - statement_timestamp()))))::int AS retry`,
      [key, seconds, limit],
    );
    if (bucket.attempts > limit) {
      response.setHeader('Retry-After', bucket.retry);
      throw new HttpException(`Too many attempts. Try again in ${bucket.retry} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
