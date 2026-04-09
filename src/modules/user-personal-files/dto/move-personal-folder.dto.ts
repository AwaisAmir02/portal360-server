import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class MovePersonalFolderDto {
  @ApiPropertyOptional({
    description: 'New parent folder id, or null for root',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  parentId?: string | null;
}
