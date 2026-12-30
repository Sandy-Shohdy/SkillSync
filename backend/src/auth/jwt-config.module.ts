import { Module } from '@nestjs/common';
import { JwtModule, JwtModuleOptions } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AccountPolicy } from './account-policy';

export const SESSION_LIFETIME_SECONDS = 2 * 24 * 60 * 60;

export function jwtOptions(secret: string | undefined): JwtModuleOptions {
  if (!secret || Buffer.byteLength(secret.trim(), 'utf8') < 32) {
    throw new Error('JWT_SECRET must be a randomly generated secret of at least 32 bytes');
  }
  const issuer = 'skillsync-api';
  const audience = 'skillsync-web';
  return {
    secret,
    signOptions: { algorithm: 'HS256', issuer, audience, expiresIn: SESSION_LIFETIME_SECONDS },
    verifyOptions: { algorithms: ['HS256'], issuer, audience },
  };
}

@Module({
  imports: [
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => jwtOptions(config.get<string>('JWT_SECRET')),
    }),
  ],
  providers: [AccountPolicy],
  exports: [JwtModule, AccountPolicy],
})
export class JwtConfigModule {}
