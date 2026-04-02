import { PartialType } from '@nestjs/swagger';
import { CreateCrmV2ContactDto } from './create-crm-v2-contact.dto';

export class UpdateCrmV2ContactDto extends PartialType(CreateCrmV2ContactDto) {}

