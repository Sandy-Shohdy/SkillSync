import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isEmail } from 'class-validator';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

@Injectable()
export class AccountPolicy {
  private readonly invited: Set<string> | undefined;

  constructor(config: ConfigService) {
    const raw = config.get<string>('PILOT_INVITED_EMAILS')?.trim();
    const flag = config.get<string>('PILOT_ONLY');
    if (flag && flag !== 'true' && flag !== 'false') {
      throw new Error('PILOT_ONLY must be true or false');
    }
    if (raw) {
      const emails = raw.split(',').map(normalizeEmail);
      if (emails.some((email) => !isEmail(email))) {
        throw new Error('PILOT_INVITED_EMAILS must contain only comma-separated email addresses');
      }
      this.invited = new Set(emails);
    }
    if (flag === 'true' && !this.invited) this.invited = new Set();
  }

  get pilotOnly(): boolean {
    return this.invited !== undefined;
  }

  get hasInvites(): boolean {
    return Boolean(this.invited?.size);
  }

  allows(email: string): boolean {
    return this.invited?.has(normalizeEmail(email)) ?? true;
  }

  canUseAccount(user: { email: string; emailVerifiedAt: Date | null }): boolean {
    return !this.pilotOnly || (Boolean(user.emailVerifiedAt) && this.allows(user.email));
  }
}
