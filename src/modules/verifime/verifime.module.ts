import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AzureOpenAiModule } from '../../common/services/azure-openai.module';
import { VerifimeService } from './verifime.service';
import { VerifimeCronService } from './verifime-cron.service';
import { VerifimeController } from './verifime.controller';

@Module({
  imports: [PrismaModule, AzureOpenAiModule],
  controllers: [VerifimeController],
  providers: [VerifimeService, VerifimeCronService],
  exports: [VerifimeService],
})
export class VerifimeModule {}
