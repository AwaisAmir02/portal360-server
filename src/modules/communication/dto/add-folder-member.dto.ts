import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class AddFolderMemberDto {
  @ApiProperty({ description: 'User id in the same client' })
  @IsString()
  @MinLength(1)
  userId!: string;

  @ApiPropertyOptional({ example: 'viewer' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  role?: string;
}
