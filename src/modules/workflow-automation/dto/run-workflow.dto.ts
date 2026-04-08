import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsObject, IsOptional } from 'class-validator';

export class RunWorkflowDto {
  @ApiPropertyOptional({
    description:
      'Optional manual runtime payload passed to the workflow trigger',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  input?: Record<string, unknown>;
}
