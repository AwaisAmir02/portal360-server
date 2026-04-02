import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { MulterModule } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';

import { ESignController } from './esign.controller';
import { ESignService } from './esign.service';
import { ESignEmailService } from './esign-email.service';
import { ESignStorageService } from './esign-storage.service';
import { ESignPdfService } from './esign-pdf.service';
import { PrismaModule } from '../../prisma/prisma.module';

@Module({
  imports: [
    PrismaModule,
    JwtModule.register({
      secret: process.env.JWT_ACCESS_SECRET,
    }),
    MulterModule.register({
      storage: memoryStorage(),
      limits: { fileSize: 20 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        if (file.mimetype === 'application/pdf') return cb(null, true);
        cb(new Error('Only PDF files are allowed'), false);
      },
    }),
  ],
  controllers: [ESignController],
  providers: [ESignService, ESignEmailService, ESignStorageService, ESignPdfService],
  exports: [ESignService],
})
export class ESignModule {}
