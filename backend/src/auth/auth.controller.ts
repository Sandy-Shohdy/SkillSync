import { Body, Controller, Get, Header, HttpCode, Post } from '@nestjs/common';
import { AuthService } from './auth.service';
import { LimitAuth } from './auth-rate-limit.guard';
import { AccountEmailDto, ResetPasswordDto } from './dto/account-link.dto';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Get('options')
  @Header('Cache-Control', 'no-store')
  options() {
    return this.authService.options();
  }

  @Post('signup')
  @LimitAuth('signup')
  signup(@Body() dto: SignupDto) {
    return this.authService.signup(dto);
  }

  @Post('login')
  @LimitAuth('login')
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Post('signup-link')
  @LimitAuth('signupLink')
  @HttpCode(202)
  async signupLink(@Body() dto: AccountEmailDto) {
    await this.authService.requestLink('signup', dto.email);
    return { message: 'If you can sign up with this address, we will send an email with the next step.' };
  }

  @Post('password-reset-link')
  @LimitAuth('resetLink')
  @HttpCode(202)
  async passwordResetLink(@Body() dto: AccountEmailDto) {
    await this.authService.requestLink('reset', dto.email);
    return { message: 'If this address can be used to recover an account, we will send a password reset email.' };
  }

  @Post('reset-password')
  @LimitAuth('reset')
  @HttpCode(204)
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }
}
