import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { PublicFileShareController } from './public-file-share.controller';
import { UserPersonalFilesController } from './user-personal-files.controller';
import { UserPersonalFilesService } from './user-personal-files.service';

@Module({
  imports: [BillingModule],
  controllers: [UserPersonalFilesController, PublicFileShareController],
  providers: [UserPersonalFilesService],
})
export class UserPersonalFilesModule {}
