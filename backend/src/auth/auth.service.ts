import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { Repository } from 'typeorm';
import { User, UserRole } from '../users/entities/user.entity';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';
import { SESSION_LIFETIME_SECONDS } from './jwt-config.module';

const SALT_ROUNDS = 10;
// Public dummy digest with the same cost as stored passwords.
const DUMMY_PASSWORD_HASH = '$2b$10$Xe2YhIrJxzS8QPTrFW5D8.W0o8UVIlKPLLoPvB.tdyQuKHMjmjobi';

export type SafeUser = Omit<User, 'passwordHash'>;

export interface AuthResponse {
  user: SafeUser;
  accessToken: string;
  expiresAt: number;
}

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User) private readonly usersRepository: Repository<User>,
    private readonly jwtService: JwtService,
  ) {}

  async signup(dto: SignupDto): Promise<AuthResponse> {
    if (Buffer.byteLength(dto.password, 'utf8') > 72) {
      throw new BadRequestException('Password is too long. Use 72 bytes or fewer.');
    }

    const existing = await this.usersRepository.findOne({
      where: { email: dto.email },
    });
    if (existing) {
      throw new ConflictException('Email is already registered');
    }

    const passwordHash = await bcrypt.hash(dto.password, SALT_ROUNDS);

    const user = this.usersRepository.create({
      email: dto.email,
      passwordHash,
      fullName: dto.fullName,
      role: dto.role,
      phone: dto.phone,
      bio: dto.bio,
      // Freelancer-only fields are stored only for freelancer signups.
      category: dto.role === UserRole.FREELANCER ? dto.category : undefined,
      pricePerHour: dto.role === UserRole.FREELANCER ? dto.pricePerHour : undefined,
      skills: dto.role === UserRole.FREELANCER ? dto.skills : undefined,
      location: dto.role === UserRole.FREELANCER ? dto.location : undefined,
    });

    const saved = await this.usersRepository.save(user);
    return this.buildAuthResponse(saved);
  }

  async login(dto: LoginDto): Promise<AuthResponse> {
    const user = await this.usersRepository.findOne({
      where: { email: dto.email },
    });
    const matchesPassword = await bcrypt.compare(
      dto.password,
      user?.passwordHash ?? DUMMY_PASSWORD_HASH,
    );
    if (!user || !matchesPassword) {
      throw new UnauthorizedException('Invalid email or password');
    }

    return this.buildAuthResponse(user);
  }

  private async buildAuthResponse(user: User): Promise<AuthResponse> {
    const iat = Math.floor(Date.now() / 1000);
    const { passwordHash: _passwordHash, ...safeUser } = user;
    void _passwordHash;

    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      email: user.email,
      role: user.role,
      iat,
    });

    return { user: safeUser, accessToken, expiresAt: (iat + SESSION_LIFETIME_SECONDS) * 1000 };
  }
}
