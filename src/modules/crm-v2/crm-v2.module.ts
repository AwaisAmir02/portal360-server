import { Module } from '@nestjs/common';
import { CrmV2Controller } from './crm-v2.controller';
import { CrmV2Service } from './crm-v2.service';

@Module({
  controllers: [CrmV2Controller],
  providers: [CrmV2Service],
  exports: [CrmV2Service],
})
export class CrmV2Module {}
