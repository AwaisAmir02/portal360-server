import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsInt, IsOptional, IsString, Min } from 'class-validator';

export class CreateEmailRuleDto {
  @ApiProperty()
  @IsString()
  name!: string;

  @ApiProperty({
    description: 'Array of condition objects: {field, op, value}',
    example: [{ field: 'from', op: 'contains', value: 'newsletter' }],
  })
  @IsArray()
  conditions!: object[];

  @ApiProperty({
    description: 'Array of action objects: {type, value}',
    example: [{ type: 'tag', value: 'tag-id-here' }],
  })
  @IsArray()
  actions!: object[];

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  priority?: number;
}

export class UpdateEmailRuleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  conditions?: object[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  actions?: object[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  priority?: number;
}
