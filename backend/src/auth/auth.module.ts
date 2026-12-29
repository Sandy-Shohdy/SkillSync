import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsersModule } from '../users/users.module';
import { AuthMailService } from './auth-mail.service';
import { AuthRateLimitGuard } from './auth-rate-limit.guard';
import { AuthToken } from './auth-token.entity';
import { JwtConfigModule } from './jwt-config.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

@Module({
  imports: [UsersModule, JwtConfigModule, TypeOrmModule.forFeature([AuthToken])],
  controllers: [AuthController],
  providers: [AuthService, AuthRateLimitGuard, AuthMailService],
})
export class AuthModule {}
