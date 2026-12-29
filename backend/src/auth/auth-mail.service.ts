import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountPolicy } from './account-policy';

export type AccountLink = 'signup' | 'reset';
export const MAIL_TIMEOUT_MS = 3000;

@Injectable()
export class AuthMailService {
  private readonly logger = new Logger(AuthMailService.name);
  private readonly sender?: { key: string; from: string; origin: string };

  constructor(config: ConfigService, policy: AccountPolicy) {
    const key = config.get<string>('RESEND_API_KEY')?.trim();
    const from = config.get<string>('AUTH_EMAIL_FROM')?.trim();
    const origin = config.get<string>('AUTH_WEB_ORIGIN')?.trim();
    if (!key && !from && !origin && !policy.hasInvites) return;
    if (!key || !from || !origin) {
      throw new Error('Set RESEND_API_KEY, AUTH_EMAIL_FROM and AUTH_WEB_ORIGIN together (required for the pilot)');
    }
    const url = new URL(origin);
    const localHttp = config.get('NODE_ENV') !== 'production' &&
      url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((!localHttp && url.protocol !== 'https:') || origin.replace(/\/$/, '') !== url.origin) {
      throw new Error('AUTH_WEB_ORIGIN must be the frontend HTTPS origin (loopback HTTP is allowed locally)');
    }
    this.sender = { key, from, origin: url.origin };
  }

  get enabled(): boolean {
    return this.sender !== undefined;
  }

  assertEnabled(): void {
    if (!this.enabled) {
      throw new ServiceUnavailableException('Email links are not available in this environment');
    }
  }

  async send(purpose: AccountLink, email: string, token: string): Promise<void> {
    if (!this.sender) throw new ServiceUnavailableException('Email links are not available');
    const { key, from, origin } = this.sender;
    const url = new URL(purpose === 'signup' ? '/signup' : '/reset-password', origin);
    url.hash = new URLSearchParams({ token, ...(purpose === 'signup' ? { email } : {}) }).toString();
    const subject = purpose === 'signup' ? 'Verify your SkillSync email' : 'Reset your SkillSync password';
    try {
      const result = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from,
          to: [email],
          subject,
          text: `${subject}:\n${url}\n\nThis link is valid once for 30 minutes. If you did not ask for it, ignore this email.`,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
      });
      if (!result.ok) {
        this.logger.error(`Account email provider rejected a ${purpose} message (HTTP ${result.status})`);
      }
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof DOMException)) throw error;
      this.logger.error(`Account email provider was unreachable while sending a ${purpose} message`);
    }
  }
}
