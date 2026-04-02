import { Module } from '@nestjs/common';
import { CrmSettingsV2Controller } from './crm-settings-v2.controller';
import { CrmSettingsV2Service } from './crm-settings-v2.service';

@Module({
  controllers: [CrmSettingsV2Controller],
  providers: [CrmSettingsV2Service],
  exports: [CrmSettingsV2Service],
})
export class CrmSettingsV2Module {}
