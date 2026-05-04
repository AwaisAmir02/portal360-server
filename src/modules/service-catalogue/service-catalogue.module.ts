import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { ServiceCatalogueController } from './service-catalogue.controller';
import { ServiceCatalogueService } from './service-catalogue.service';

@Module({
  imports: [PrismaModule],
  controllers: [ServiceCatalogueController],
  providers: [ServiceCatalogueService],
  exports: [ServiceCatalogueService],
})
export class ServiceCatalogueModule {}
