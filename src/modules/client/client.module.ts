import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ClientController } from './client.controller';
import { ClientService } from './client.service';
import { EmailModule } from '../../email/email.module';

@Module({
  imports: [BillingModule, EmailModule],
  controllers: [ClientController],
  providers: [ClientService],
  exports: [ClientService],
})
export class ClientModule {}
