import {
  FamilyAccess,
  FamilyAccessSchema,
} from '../core/family/schemas/family-access.schema';
import { TokenRevocationService } from './services/token-revocation.service';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, JwtSignOptions } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { PassportModule } from '@nestjs/passport';
import { ThrottlerModule } from '@nestjs/throttler';
import type { Request } from 'express';
import { clientIp } from '../common/request-context/client-ip';
import { JwtStrategy } from './strategies/jwt.strategy';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { ConsentGuard } from './guards/consent.guard';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { GoogleAuthService } from './services/google-auth.service';
import { TotpService } from './services/totp.service';
import { AdminAccessService } from './services/admin-access.service';
import { User, UserSchema } from '../core/users/schemas/user.schema';
import {
  HealthProfile,
  HealthProfileSchema,
} from '../core/health-profile/schemas/health-profile.schema';
import {
  AdminUser,
  AdminUserSchema,
} from '../core/admin-users/schemas/admin-user.schema';
import { Role, RoleSchema } from '../core/roles/schemas/role.schema';
import {
  MedicalRecord,
  MedicalRecordSchema,
} from '../core/records/schemas/medical-record.schema';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { MailModule } from '../mail/mail.module';

@Module({
  imports: [
    PassportModule,
    // Per-address limits for sign-in and public links; each route sets its own.
    // Counted per caller (clientIp), not per proxy address in front of the API.
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 120 }],
      getTracker: (req) =>
        clientIp(req as Request) ?? (req as Request).ip ?? 'unknown',
    }),
    AuditLogModule,
    MailModule,
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: HealthProfile.name, schema: HealthProfileSchema },
      // Family profiles shared with a second adult, and their permission level.
      { name: FamilyAccess.name, schema: FamilyAccessSchema },
      // Admin sign-in resolves the admin's role and permissions.
      { name: AdminUser.name, schema: AdminUserSchema },
      { name: Role.name, schema: RoleSchema },
      // Re-consent attaches the new consent to the patient's records.
      { name: MedicalRecord.name, schema: MedicalRecordSchema },
    ]),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('jwt.accessSecret'),
        signOptions: {
          expiresIn: config.get<string>('jwt.accessExpiresIn'),
        } as JwtSignOptions,
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    JwtStrategy,
    JwtAuthGuard,
    ConsentGuard,
    AuthService,
    GoogleAuthService,
    TotpService,
    AdminAccessService,
    TokenRevocationService,
  ],
  exports: [
    TokenRevocationService,
    JwtModule,
    PassportModule,
    JwtAuthGuard,
    ConsentGuard,
    MongooseModule,
    AuthService,
    TotpService,
    AdminAccessService,
  ],
})
export class AuthModule {}
