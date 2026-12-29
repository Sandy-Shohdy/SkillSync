import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { AccountPolicy } from './account-policy';

const OUTSIDE_PILOT = Symbol('public-outside-pilot');
export const PublicOutsidePilot = () => SetMetadata(OUTSIDE_PILOT, true);

export interface JwtPayload {
  sub: string;
  email: string;
  role: string;
  version: number;
}

export type AuthedRequest = Request & { user: JwtPayload };

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly database: DataSource,
    private readonly policy: AccountPolicy,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    if (!this.policy.pilotOnly && this.reflector.get(OUTSIDE_PILOT, context.getHandler())) {
      return true;
    }
    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length)
      : undefined;

    if (!token) {
      throw new UnauthorizedException('Please sign in first.');
    }

    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(token);
    } catch (error) {
      if (!(error instanceof Error) ||
          !['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)) throw error;
      throw new UnauthorizedException('Invalid or expired token');
    }
    if (!Number.isInteger(payload.version) || typeof payload.sub !== 'string') {
      throw new UnauthorizedException('Invalid or expired token');
    }
    const user = await this.database.getRepository(User).findOne({
      where: { id: payload.sub, sessionVersion: payload.version },
      select: { id: true, email: true, role: true, emailVerifiedAt: true },
    });
    if (!user || !this.policy.canUseAccount(user)) {
      throw new UnauthorizedException('This session is no longer valid. Sign in again.');
    }
    request.user = { sub: user.id, email: user.email, role: user.role, version: payload.version };
    return true;
  }
}
