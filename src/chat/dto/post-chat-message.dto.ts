import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class PostChatMessageDto {
  @ApiProperty({ example: 'Hello team' })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;

  @ApiPropertyOptional({
    example: 'general',
    description: 'Logical room; default `general`.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  roomKey?: string;
}
