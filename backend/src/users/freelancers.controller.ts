import { Controller, Get, Header, UseGuards } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User, UserRole } from './entities/user.entity';
import { JwtAuthGuard, PublicOutsidePilot } from '../auth/jwt-auth.guard';
import { AccountPolicy } from '../auth/account-policy';

function toPublicFreelancer(user: User) {
  return {
    id: user.id,
    fullName: user.fullName,
    avatarUrl: user.avatarUrl ?? null,
    category: user.category ?? null,
    pricePerHour: user.pricePerHour ?? null,
    bio: user.bio ?? null,
    skills: user.skills ?? null,
    location: user.location ?? null,
    createdAt: user.createdAt,
  };
}

@Controller('freelancers')
export class FreelancersController {
  constructor(
    @InjectRepository(User) private readonly usersRepository: Repository<User>,
    private readonly policy: AccountPolicy,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @PublicOutsidePilot()
  @UseGuards(JwtAuthGuard)
  async findAll() {
    const freelancers = await this.usersRepository.find({
      where: { role: UserRole.FREELANCER },
      order: { createdAt: 'DESC' },
    });
    return freelancers.filter((user) => this.policy.canUseAccount(user)).map(toPublicFreelancer);
  }
}
