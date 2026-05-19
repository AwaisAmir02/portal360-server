import { Module } from '@nestjs/common';
import { AzureOpenAiModule } from '../../common/services/azure-openai.module';
import { ProposalsController } from './proposals.controller';
import { ProposalsService } from './proposals.service';

@Module({
  imports: [AzureOpenAiModule],
  controllers: [ProposalsController],
  providers: [ProposalsService],
})
export class ProposalsModule {}
