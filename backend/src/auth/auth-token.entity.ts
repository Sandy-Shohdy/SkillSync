import { Column, Entity, Index, PrimaryColumn } from 'typeorm';
import type { AccountLink } from './auth-mail.service';

@Entity('auth_tokens')
export class AuthToken {
  @PrimaryColumn({ type: 'varchar', length: 64 })
  digest: string;

  @Column({ type: 'varchar' })
  purpose: AccountLink;

  @Column()
  email: string;

  @Index('auth_tokens_expiration')
  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ type: 'integer', nullable: true })
  sessionVersion: number | null;
}
