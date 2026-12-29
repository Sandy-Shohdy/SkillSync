import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from "typeorm";

export enum UserRole {
  CUSTOMER = "customer",
  FREELANCER = "freelancer",
}

@Entity("users")
@Index('users_email_case_insensitive', { synchronize: false })
export class User {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Index({ unique: true })
  @Column()
  email: string;

  @Column()
  passwordHash: string;

  @Column({ type: 'integer', default: 0, select: false })
  sessionVersion: number;

  @Column({ type: 'timestamptz', nullable: true })
  emailVerifiedAt: Date | null;

  @Column()
  fullName: string;

  @Column({ type: "enum", enum: UserRole })
  role: UserRole;

  @Column({ nullable: true })
  phone?: string;

  @Column({ type: "text", nullable: true })
  bio?: string;

  @Column({ nullable: true })
  avatarUrl?: string;

  // Stored in Postgres because serverless hosts have no persistent disk.
  // select: false keeps image bytes out of normal user queries.
  @Column({ type: "bytea", nullable: true, select: false })
  avatarData?: Buffer;

  @Column({ type: "varchar", nullable: true, select: false })
  avatarMimeType?: string;

  // Freelancer-only profile fields; left null for customers.
  @Column({ nullable: true })
  category?: string;

  @Column({ type: "int", nullable: true })
  pricePerHour?: number;

  @Column({ type: "text", array: true, nullable: true })
  skills?: string[];

  @Column({ nullable: true })
  location?: string;

  @CreateDateColumn()
  createdAt: Date;
}

export function toSafeUser(user: User) {
  const { passwordHash, sessionVersion, avatarData, avatarMimeType, ...safeUser } = user;
  void [passwordHash, sessionVersion, avatarData, avatarMimeType];
  return safeUser;
}
