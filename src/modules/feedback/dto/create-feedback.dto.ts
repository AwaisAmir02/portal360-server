import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateFeedbackDto {
  @ApiProperty({ example: 'App crashes when saving a task on Safari' })
  @IsString()
  @MinLength(3)
  @MaxLength(8000)
  message!: string;

  @ApiPropertyOptional({
    example: 'bug',
    description: 'e.g. bug, feature, general',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  type?: string;

  @ApiPropertyOptional({
    description: 'Pre-uploaded image URLs (e.g. from your object storage)',
    example: ['https://cdn.example.com/shot.png'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(2048, { each: true })
  imageUrls?: string[];
}
