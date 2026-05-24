import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ClientController } from './client.controller';
import { ClientService } from './client.service';

@Module({
  imports: [BillingModule],
  controllers: [ClientController],
  providers: [ClientService],
  exports: [ClientService],
})
export class ClientModule {}
