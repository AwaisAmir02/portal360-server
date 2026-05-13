import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AzureOpenAiModule } from '../../common/services/azure-openai.module';
import { ImportController } from './import.controller';
import { ImportService } from './import.service';

@Module({
  imports: [PrismaModule, AzureOpenAiModule],
  controllers: [ImportController],
  providers: [ImportService],
  exports: [ImportService],
})
export class ImportModule {}
