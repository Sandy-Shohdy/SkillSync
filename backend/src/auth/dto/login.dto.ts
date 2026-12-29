import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { AccountEmailDto } from './account-link.dto';

export class LoginDto extends AccountEmailDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(72)
  password: string;
}
