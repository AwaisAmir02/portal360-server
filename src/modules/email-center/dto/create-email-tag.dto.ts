import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsHexColor, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateEmailTagDto {
  @ApiProperty()
  @IsString()
  @MaxLength(50)
  name!: string;

  @ApiPropertyOptional({ default: '#8b5cf6' })
  @IsOptional()
  @IsHexColor()
  color?: string;
}

export class UpdateEmailTagDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsHexColor()
  color?: string;
}
