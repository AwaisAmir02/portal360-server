import { IsInt, IsObject, Min, Max } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateProgramDto {
  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  step: number;

  @ApiProperty({ type: Object })
  @IsObject()
  stepData: Record<string, unknown>;
}
