import { IsString, IsNotEmpty, IsHexColor, IsEnum, IsOptional, IsArray } from 'class-validator';
import { TagModule } from '@prisma/client';
import { PartialType } from '@nestjs/swagger';

export class CreateTagDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsHexColor()
  color: string;

  @IsEnum(TagModule)
  module: TagModule;

  @IsString()
  @IsOptional()
  description?: string;
}

export class UpdateTagDto extends PartialType(CreateTagDto) {}

export class AssignTagsDto {
  @IsString()
  @IsNotEmpty()
  recordId: string;

  @IsArray()
  @IsString({ each: true })
  tagIds: string[];

  @IsEnum(TagModule)
  module: TagModule;
}
