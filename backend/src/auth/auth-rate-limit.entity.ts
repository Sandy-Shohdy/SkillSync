import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('auth_rate_limits')
export class AuthRateLimit {
  @PrimaryColumn({ type: 'varchar', length: 64 })
  key: string;

  @Column({ type: 'integer' })
  attempts: number;

  @Index('auth_rate_limits_expiration')
  @Column({ type: 'timestamptz' })
  expiresAt: Date;
}
