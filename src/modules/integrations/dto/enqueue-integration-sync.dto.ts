import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class EnqueueIntegrationSyncDto {
  @ApiPropertyOptional({ enum: ['full', 'incremental'], default: 'full' })
  @IsOptional()
  @IsIn(['full', 'incremental'])
  jobType?: 'full' | 'incremental';

  @ApiPropertyOptional({
    description:
      'Optional resource scope for incremental contracts (e.g. contacts, invoices, jobs).',
    example: 'contacts',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  resourceScope?: string;

  @ApiPropertyOptional({
    description: 'Optional checkpoint token/cursor for phase-2 incremental sync.',
    example: 'xero:contacts:updatedAfter:2026-01-01T00:00:00Z',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  cursorCheckpoint?: string;
}
