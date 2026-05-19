import { IsEnum, IsOptional, IsString, IsArray, ValidateNested, IsInt, IsObject } from 'class-validator';
import { Type } from 'class-transformer';

export enum ProposalBlockType {
  COVER = 'COVER',
  HEADING = 'HEADING',
  TEXT = 'TEXT',
  IMAGE = 'IMAGE',
  LOGO = 'LOGO',
  DIVIDER = 'DIVIDER',
  TABLE = 'TABLE',
  SPACER = 'SPACER',
}

export class CreateProposalDto {
  @IsString() title!: string;
  @IsOptional() @IsString() subtitle?: string;
  @IsOptional() @IsString() entityId?: string;
  @IsOptional() @IsObject() theme?: Record<string, unknown>;
  @IsOptional() @IsString() coverLogoUrl?: string;
}

export class UpdateProposalDto {
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() subtitle?: string;
  @IsOptional() @IsString() entityId?: string;
  @IsOptional() @IsObject() theme?: Record<string, unknown>;
  @IsOptional() @IsString() coverLogoUrl?: string;
  @IsOptional() @IsEnum(['DRAFT','SENT','ACCEPTED','REJECTED','EXPIRED']) status?: string;
}

export class ProposalBlockDto {
  @IsString() id!: string;
  @IsEnum(ProposalBlockType) type!: ProposalBlockType;
  @IsInt() position!: number;
  @IsObject() content!: Record<string, unknown>;
}

export class SaveBlocksDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProposalBlockDto)
  blocks!: ProposalBlockDto[];
}

export class AiGenerateDto {
  @IsString() prompt!: string;
  @IsOptional() @IsString() entityName?: string;
  @IsOptional() @IsString() blockType?: string;
  @IsOptional() @IsString() existingContent?: string;
}
