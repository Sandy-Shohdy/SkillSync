import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { MoreThan, Raw, Repository } from 'typeorm';
import { User, UserRole, toSafeUser } from '../users/entities/user.entity';
import { AccountPolicy, normalizeEmail } from './account-policy';
import { AuthMailService, MAIL_TIMEOUT_MS, type AccountLink } from './auth-mail.service';
import { AuthToken } from './auth-token.entity';
import { ResetPasswordDto } from './dto/account-link.dto';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';
import { SESSION_LIFETIME_SECONDS } from './jwt-config.module';

const SALT_ROUNDS = 10;
// Public dummy digest with the same cost as stored passwords.
const DUMMY_PASSWORD_HASH = '$2b$10$Xe2YhIrJxzS8QPTrFW5D8.W0o8UVIlKPLLoPvB.tdyQuKHMjmjobi';

const LINK_MS = 30 * 60 * 1000;
const INVALID_LINK = 'This email link is invalid or expired. Request a new link.';

function tokenDigest(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function validatePassword(password: string): void {
  if (Buffer.byteLength(password, 'utf8') > 72) {
    throw new BadRequestException('Password is too long. Use 72 bytes or fewer.');
  }
}

export interface AuthResponse {
  user: ReturnType<typeof toSafeUser>;
  accessToken: string;
  expiresAt: number;
}

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User) private readonly usersRepository: Repository<User>,
    private readonly jwtService: JwtService,
    @InjectRepository(AuthToken) private readonly tokens: Repository<AuthToken>,
    private readonly mail: AuthMailService,
    private readonly policy: AccountPolicy,
  ) {}

  async signup(dto: SignupDto): Promise<AuthResponse> {
    validatePassword(dto.password);
    const email = normalizeEmail(dto.email);
    const digest = dto.verificationToken && tokenDigest(dto.verificationToken);
    if (!this.policy.allows(email)) throw new ForbiddenException('Sign-up is by invitation only');

    if (this.mail.enabled) {
      const link = digest && await this.tokens.findOneBy({
        digest, email, purpose: 'signup', expiresAt: MoreThan(new Date()),
      });
      if (!link) throw new BadRequestException(INVALID_LINK);
    }

    if (await this.findByEmail(email)) throw new ConflictException('Email is already registered');

    const passwordHash = await bcrypt.hash(dto.password, SALT_ROUNDS);

    const user = this.usersRepository.create({
      email,
      passwordHash,
      emailVerifiedAt: this.mail.enabled ? new Date() : null,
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

    const saved = await this.usersRepository.manager.transaction(async (manager) => {
      if (this.mail.enabled && digest) {
        const used = await manager.delete(AuthToken, {
          digest, email, purpose: 'signup', expiresAt: MoreThan(new Date()),
        });
        if (used.affected !== 1) throw new BadRequestException(INVALID_LINK);
      }

      const repository = manager.getRepository(User);
      const result = await repository.createQueryBuilder()
        .insert().values(user).orIgnore().returning('id').execute();
      if (!result.raw[0]?.id) throw new ConflictException('Email is already registered');
      return repository.findOneByOrFail({ id: result.raw[0].id });
    });
    return this.buildAuthResponse(saved);
  }

  async login(dto: LoginDto): Promise<AuthResponse> {
    const user = await this.findByEmail(dto.email);
    const fits = Buffer.byteLength(dto.password, 'utf8') <= 72;
    const matchesPassword = await bcrypt.compare(fits ? dto.password : '', user?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!user || !fits || !matchesPassword || !this.policy.allows(user.email)) {
      throw new UnauthorizedException('Invalid email or password');
    }
    if (this.policy.pilotOnly && !user.emailVerifiedAt) {
      throw new ForbiddenException('Verify your email using "Forgot password?" before signing in to the pilot.');
    }

    return this.buildAuthResponse(user);
  }

  options() {
    return { emailLinks: this.mail.enabled, pilotOnly: this.policy.pilotOnly };
  }

  async requestLink(purpose: AccountLink, address: string): Promise<void> {
    this.mail.assertEnabled();
    const readyAt = performance.now() + MAIL_TIMEOUT_MS + 250;
    const email = normalizeEmail(address);
    const user = await this.findByEmail(email);
    if (this.policy.allows(email) && (purpose === 'signup' ? !user : user)) {
      const token = randomBytes(32).toString('base64url');
      await this.tokens.insert({
        digest: tokenDigest(token),
        email,
        purpose,
        userId: user?.id ?? null,
        sessionVersion: user?.sessionVersion ?? null,
        expiresAt: new Date(Date.now() + LINK_MS),
      });
      await this.mail.send(purpose, email, token);
    }
    // Keep fast no-op responses from disclosing which addresses received mail.
    await sleep(Math.max(0, readyAt - performance.now()));
  }

  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    this.mail.assertEnabled();
    validatePassword(dto.password);
    const digest = tokenDigest(dto.token);
    const link = await this.tokens.findOneBy({ digest, purpose: 'reset', expiresAt: MoreThan(new Date()) });
    if (!link?.userId || link.sessionVersion === null || !this.policy.allows(link.email)) {
      throw new BadRequestException(INVALID_LINK);
    }
    const { userId, sessionVersion } = link;
    const passwordHash = await bcrypt.hash(dto.password, SALT_ROUNDS);
    await this.usersRepository.manager.transaction(async (manager) => {
      const used = await manager.delete(AuthToken, { digest, purpose: 'reset', expiresAt: MoreThan(new Date()) });
      if (used.affected !== 1) throw new BadRequestException(INVALID_LINK);

      const updated = await manager.update(User, { id: userId, sessionVersion }, {
        passwordHash,
        emailVerifiedAt: new Date(),
        sessionVersion: sessionVersion + 1,
      });
      if (updated.affected !== 1) throw new BadRequestException(INVALID_LINK);
    });
  }

  private async findByEmail(address: string): Promise<User | null> {
    const users = await this.usersRepository.find({
      where: { email: Raw((column) => `LOWER(${column}) = :email`, { email: normalizeEmail(address) }) },
      select: { id: true, email: true, passwordHash: true, sessionVersion: true, emailVerifiedAt: true,
        fullName: true, role: true, phone: true, bio: true, avatarUrl: true, category: true,
        pricePerHour: true, skills: true, location: true, createdAt: true },
      take: 2,
    });
    if (users.length > 1) throw new ConflictException('Contact support to review this account.');
    return users[0] ?? null;
  }

  private async buildAuthResponse(user: User): Promise<AuthResponse> {
    const iat = Math.floor(Date.now() / 1000);
    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      email: user.email,
      role: user.role,
      version: user.sessionVersion ?? 0,
      iat,
    });

    return { user: toSafeUser(user), accessToken, expiresAt: (iat + SESSION_LIFETIME_SECONDS) * 1000 };
  }
}
