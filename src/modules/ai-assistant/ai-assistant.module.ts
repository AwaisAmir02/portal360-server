import { Module } from '@nestjs/common';
import { AzureOpenAiModule } from '../../common/services/azure-openai.module';
import { TasksModule } from '../tasks/tasks.module';
import { AiAssistantController } from './ai-assistant.controller';
import { AiRestAliasController } from './ai-rest-alias.controller';
import { AiAssistantService } from './ai-assistant.service';
import { AiAssistantToolsService } from './ai-assistant-tools.service';

@Module({
  imports: [AzureOpenAiModule, TasksModule],
  controllers: [AiAssistantController, AiRestAliasController],
  providers: [AiAssistantToolsService, AiAssistantService],
})
export class AiAssistantModule {}
