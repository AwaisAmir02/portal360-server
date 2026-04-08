import { Module } from '@nestjs/common';
import { WorkspacePresenceService } from './workspace-presence.service';

@Module({
  providers: [WorkspacePresenceService],
  exports: [WorkspacePresenceService],
})
export class WorkspacePresenceModule {}
