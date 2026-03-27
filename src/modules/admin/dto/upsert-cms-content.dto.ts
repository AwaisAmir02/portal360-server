import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpsertCmsContentDto {
  @ApiProperty({ example: 'homepage_hero' })
  @IsString()
  @MaxLength(120)
  key!: string;

  @ApiProperty({ example: 'Welcome to Portal360' })
  @IsString()
  @MaxLength(200)
  title!: string;

  @ApiProperty({ example: 'Body copy for website section' })
  @IsString()
  body!: string;

  @ApiPropertyOptional({
    description: 'null for global content, or specific client id',
  })
  @IsOptional()
  @IsString()
  clientId?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
