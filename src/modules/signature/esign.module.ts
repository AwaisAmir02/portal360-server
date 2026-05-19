import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { PrismaModule } from '../../prisma/prisma.module';
import { StorageModule } from '../../storage/storage.module';

import { ESignController } from './esign.controller';
import { ESignService } from './esign.service';
import { ESignEmailService } from './esign-email.service';
import { ESignStorageService } from './esign-storage.service';
import { ESignPdfService } from './esign-pdf.service';

@Module({
  imports: [
    PrismaModule,
    StorageModule,
    ConfigModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('jwt.accessSecret'),
        signOptions: { expiresIn: '30d' },
      }),
    }),
  ],
  controllers: [ESignController],
  providers: [
    ESignService,
    ESignEmailService,
    ESignStorageService,
    ESignPdfService,
  ],
  exports: [ESignService],
})
export class ESignModule {}
