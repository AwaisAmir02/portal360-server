import { Module } from '@nestjs/common';
import { CrmModule } from '../crm/crm.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { PiIntelligenceController } from './pi-intelligence.controller';
import { PiIntelligenceRepository } from './pi-intelligence.repository';
import { PiIntelligenceService } from './pi-intelligence.service';

@Module({
  imports: [CrmModule, IntegrationsModule],
  controllers: [PiIntelligenceController],
  providers: [PiIntelligenceRepository, PiIntelligenceService],
})
export class PiIntelligenceModule {}
