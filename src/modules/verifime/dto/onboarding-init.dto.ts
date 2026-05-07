import { IsEnum } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export enum ProgramTypeEnum {
  EXISTING = 'existing',
  NEW = 'new',
}

export class OnboardingInitDto {
  @ApiProperty({ enum: ProgramTypeEnum })
  @IsEnum(ProgramTypeEnum)
  programType: ProgramTypeEnum;
}
