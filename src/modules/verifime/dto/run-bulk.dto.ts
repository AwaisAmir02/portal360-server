import { IsArray, IsString, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class RunBulkDto {
  @ApiProperty({
    description:
      'CrmClientRecordV2 ID. All entities linked to this record and their contacts will be verified.',
  })
  @IsString()
  clientRecordId: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Check types to run. Falls back to org default checks if omitted.',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  checkTypes?: string[];
}
