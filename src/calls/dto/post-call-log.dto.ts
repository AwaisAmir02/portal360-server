import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import {
  PortalCallDirection,
  PortalCallKind,
  PortalCallOutcome,
} from '@prisma/client';

export class PostCallLogDto {
  @ApiProperty()
  @IsString()
  @MaxLength(80)
  roomId!: string;

  @ApiProperty({ enum: PortalCallKind })
  @IsEnum(PortalCallKind)
  kind!: PortalCallKind;

  @ApiProperty({ enum: PortalCallDirection })
  @IsEnum(PortalCallDirection)
  direction!: PortalCallDirection;

  @ApiProperty({ enum: PortalCallOutcome })
  @IsEnum(PortalCallOutcome)
  outcome!: PortalCallOutcome;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  peerName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  peerUserId?: string;

  @ApiProperty()
  @IsDateString()
  startedAt!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  endedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  durationSec?: number;

  @ApiPropertyOptional({
    description:
      'Optional CRM entity id for client-centric communication history.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  entityId?: string;
}
