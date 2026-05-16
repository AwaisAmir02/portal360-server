import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthXeroService } from './auth-xero.service';
import { AuthXeroOAuthService } from './auth-xero-oauth.service';
import { AuthXeroOAuthStateService } from './auth-xero-oauth-state.service';
import { AuthXeroRootController } from './auth-xero-root.controller';
import { JwtAccessStrategy } from './strategies/jwt-access.strategy';
import { SmsService } from '../../common/services/sms.service';
import { EmailModule } from '../../email/email.module';
import { RedisModule } from '../../redis/redis.module';
import { BillingModule } from '../billing/billing.module';

@Module({
  imports: [
    EmailModule,
    RedisModule,
    BillingModule,
    IntegrationsModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('jwt.accessSecret'),
        signOptions: {
          expiresIn: (config.get<string>('jwt.accessExpiresIn') ?? '7d') as any,
        },
      }),
    }),
  ],
  controllers: [AuthController, AuthXeroRootController],
  providers: [
    AuthService,
    AuthXeroService,
    AuthXeroOAuthService,
    AuthXeroOAuthStateService,
    JwtAccessStrategy,
    SmsService,
  ],
  exports: [AuthService, AuthXeroService, SmsService],
})
export class AuthModule {}
