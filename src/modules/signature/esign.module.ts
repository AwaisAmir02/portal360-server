import { Module } from '@nestjs/common';

import { ESignController } from './esign.controller';
import { ESignService } from './esign.service';
import { ESignEmailService } from './esign-email.service';
import { ESignStorageService } from './esign-storage.service';
import { ESignPdfService } from './esign-pdf.service';
import { PrismaModule } from '../../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [ESignController],
  providers: [ESignService, ESignEmailService, ESignStorageService, ESignPdfService],
  exports: [ESignService],
})
export class ESignModule {}
