import { Module } from '@nestjs/common';
import { ExternalAccountController } from './external-account.controller';
import { ExternalAccountLockService } from './external-account-lock.service';

@Module({
  controllers: [ExternalAccountController],
  providers: [ExternalAccountLockService],
  exports: [ExternalAccountLockService],
})
export class ExternalAccountModule {}
