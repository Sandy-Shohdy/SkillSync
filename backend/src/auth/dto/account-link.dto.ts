import { IsEmail, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export const ACCOUNT_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export class AccountEmailDto {
  @IsEmail()
  @MaxLength(254)
  email: string;
}

export class ResetPasswordDto {
  @IsString()
  @Matches(ACCOUNT_TOKEN_PATTERN)
  token: string;

  @IsString()
  @MinLength(15)
  @MaxLength(72)
  password: string;
}
