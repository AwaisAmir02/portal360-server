import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

/** No body needed — email is taken from the JWT. Kept as a DTO for Swagger consistency. */
export class MfaSendEmailDto {
  @ApiProperty({ required: false, description: 'Unused — email from JWT' })
  @IsOptional()
  @IsString()
  _unused?: string;
}
