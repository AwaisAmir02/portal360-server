import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class RunWorkflowPromptDto {
  @ApiProperty({
    example:
      'Create a task called Review BAS in Portal 360 / Q2 Delivery Board worksheet due tomorrow',
  })
  @IsString()
  @MaxLength(6000)
  prompt!: string;

  @ApiPropertyOptional({
    description: 'When true, return the interpreted plan without executing it',
  })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;

  @ApiPropertyOptional({
    description:
      'When set, create_task automations target this worksheet (name "this sheet" in prompt)',
  })
  @IsOptional()
  @IsString()
  worksheetId?: string;

  @ApiPropertyOptional({
    description: 'Human-readable worksheet name to bind create_task to this sheet',
  })
  @IsOptional()
  @IsString()
  worksheetName?: string;
}
