import { IsBoolean, IsHexColor, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';

export class CreateTaskStatusDto {
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name!: string;

  @IsOptional()
  @IsString()
  color?: string;

  @IsOptional()
  @IsBoolean()
  awaitingClientApproval?: boolean;

  @IsOptional()
  @IsBoolean()
  awaitingInternalApproval?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number;
}

export class UpdateTaskStatusDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsString()
  color?: string;

  @IsOptional()
  @IsBoolean()
  awaitingClientApproval?: boolean;

  @IsOptional()
  @IsBoolean()
  awaitingInternalApproval?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number;
}

export class ReorderTaskStatusesDto {
  @IsString({ each: true })
  ids!: string[];
}
