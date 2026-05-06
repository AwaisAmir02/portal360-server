import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString } from 'class-validator';

export class ChangeBillingModeDto {
  @ApiProperty({
    description: 'Billing mode for the task',
    enum: ['time', 'value', 'no_billing'],
    example: 'time',
  })
  @IsString()
  @IsNotEmpty()
  @IsIn(['time', 'value', 'no_billing'])
  billingMode: 'time' | 'value' | 'no_billing';
}
