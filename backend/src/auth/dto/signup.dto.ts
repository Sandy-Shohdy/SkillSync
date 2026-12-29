import {
  IsArray,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { UserRole } from '../../users/entities/user.entity';
import { ACCOUNT_TOKEN_PATTERN, AccountEmailDto } from './account-link.dto';

export class SignupDto extends AccountEmailDto {
  @IsString()
  @MinLength(15)
  @MaxLength(72)
  password: string;

  @IsOptional()
  @IsString()
  @Matches(ACCOUNT_TOKEN_PATTERN)
  verificationToken?: string;

  @IsString()
  @MinLength(2)
  fullName: string;

  @IsEnum(UserRole)
  role: UserRole;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  bio?: string;

  // Freelancer-only fields; ignored for customer signups.
  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  pricePerHour?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  skills?: string[];

  @IsOptional()
  @IsString()
  location?: string;
}
