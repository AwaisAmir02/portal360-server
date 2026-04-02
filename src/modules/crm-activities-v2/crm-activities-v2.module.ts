import { Module } from '@nestjs/common';
import { CrmActivitiesV2Controller } from './crm-activities-v2.controller';
import { CrmActivitiesV2Service } from './crm-activities-v2.service';

@Module({
  controllers: [CrmActivitiesV2Controller],
  providers: [CrmActivitiesV2Service],
  exports: [CrmActivitiesV2Service],
})
export class CrmActivitiesV2Module {}
