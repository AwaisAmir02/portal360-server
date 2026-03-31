import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class LinkExternalContactDto {
  @ApiProperty({ description: 'Existing CRM lead id in this tenant' })
  @IsString()
  @MinLength(1)
  crmLeadId!: string;
}
