import { PartialType } from '@nestjs/swagger';
import { CreateCrmClientRecordDto } from './create-crm-client-record.dto';

export class UpdateCrmClientRecordDto extends PartialType(CreateCrmClientRecordDto) {}

