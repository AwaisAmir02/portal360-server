import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AzureOpenAiService } from './azure-openai.service';

@Module({
  imports: [PrismaModule],
  providers: [AzureOpenAiService],
  exports: [AzureOpenAiService],
})
export class AzureOpenAiModule {}
