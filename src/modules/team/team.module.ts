import { Module } from '@nestjs/common';
import { WorkspacePresenceModule } from '../../common/services/workspace-presence.module';
import { BillingModule } from '../billing/billing.module';
import { TeamController } from './team.controller';
import { TeamService } from './team.service';

@Module({
  imports: [BillingModule, WorkspacePresenceModule],
  controllers: [TeamController],
  providers: [TeamService],
})
export class TeamModule {}
