import { ApiProperty } from '@nestjs/swagger';
import { CrmLeadStatus } from '@prisma/client';
import { IsArray, IsEnum, IsString } from 'class-validator';

export class ReorderCrmLeadsDto {
  @ApiProperty({ enum: CrmLeadStatus })
  @IsEnum(CrmLeadStatus)
  status!: CrmLeadStatus;

  @ApiProperty({
    description: 'Lead ids in display order (top to bottom) for this column',
    type: [String],
  })
  @IsArray()
  @IsString({ each: true })
  orderedIds!: string[];
}
