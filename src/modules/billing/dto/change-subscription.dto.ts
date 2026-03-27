import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';

export class ChangeSubscriptionDto {
  @ApiProperty({ example: 'clxxxxxxxxxxxxxxxxxxxxxxxx' })
  @IsString()
  @MinLength(10)
  @MaxLength(40)
  planId!: string;

  @ApiProperty({ enum: ['monthly', 'annual'], example: 'monthly' })
  @IsString()
  @IsIn(['monthly', 'annual'])
  billingInterval!: 'monthly' | 'annual';
}
