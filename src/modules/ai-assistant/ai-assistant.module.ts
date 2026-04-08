import { Module } from '@nestjs/common';
import { AzureOpenAiModule } from '../../common/services/azure-openai.module';
import { AiAssistantController } from './ai-assistant.controller';
import { AiAssistantService } from './ai-assistant.service';

@Module({
  imports: [AzureOpenAiModule],
  controllers: [AiAssistantController],
  providers: [AiAssistantService],
})
export class AiAssistantModule {}
