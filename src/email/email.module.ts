import { Module } from '@nestjs/common';
import { EmailService } from './email.service';
import { BrandingService } from './branding.service';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  providers: [BrandingService, EmailService],
  exports: [BrandingService, EmailService],
})
export class EmailModule {}
