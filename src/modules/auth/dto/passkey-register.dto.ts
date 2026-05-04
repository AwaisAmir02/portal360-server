import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, MinLength } from 'class-validator';

export class PasskeyRegisterVerifyDto {
  /** The full PublicKeyCredential JSON from navigator.credentials.create() */
  @ApiProperty()
  @IsObject()
  credential!: Record<string, unknown>;

  @ApiPropertyOptional({ example: 'MacBook Touch ID' })
  @IsOptional()
  @IsString()
  name?: string;
}

export class PasskeyAuthVerifyDto {
  /** The full PublicKeyCredential JSON from navigator.credentials.get() */
  @ApiProperty()
  @IsObject()
  credential!: Record<string, unknown>;

  @ApiProperty({ description: 'mfaToken from POST /auth/login when mfaRequired' })
  @IsString()
  @MinLength(20)
  mfaToken!: string;
}
