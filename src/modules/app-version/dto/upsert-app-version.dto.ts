import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  Min,
} from 'class-validator';

/**
 * Admin-only payload for creating or updating the version policy of one platform.
 * Sent against `PUT /api/app-version/:platform`.
 */
export class UpsertAppVersionDto {
  @ApiProperty({
    example: 21,
    description:
      'Numeric build number below which the client is hard-blocked. Android: `versionCode`. iOS: `CFBundleVersion`.',
    minimum: 1,
  })
  @IsInt()
  @Min(1)
  minVersionCode!: number;

  @ApiProperty({
    example: 25,
    description:
      'Latest published numeric build number. Used by the app to show "update available" prompts.',
    minimum: 1,
  })
  @IsInt()
  @Min(1)
  latestVersionCode!: number;

  @ApiPropertyOptional({
    example: '2.1.0',
    description: 'Marketing version (display only — comparisons use the numeric codes).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  minVersionName?: string;

  @ApiPropertyOptional({
    example: '2.5.3',
    description: 'Latest marketing version. Display only.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  latestVersionName?: string;

  @ApiProperty({
    example: true,
    description:
      'When true, requests below `minVersionCode` are rejected with HTTP 426 and the app must show a non-dismissible upgrade prompt.',
  })
  @IsBoolean()
  forceUpdate!: boolean;

  @ApiProperty({
    example: 'https://play.google.com/store/apps/details?id=com.tussledashboard',
    description: 'Public store URL the client should redirect the user to.',
  })
  @IsUrl({ require_protocol: true })
  @MaxLength(512)
  storeUrl!: string;

  @ApiPropertyOptional({
    example: 'Please update the app to continue.',
    description: 'Optional copy shown inside the upgrade prompt.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  message?: string;

  @ApiPropertyOptional({
    example: '- Faster sign-in\n- New dashboard widgets',
    description: 'Optional release notes shown alongside the upgrade prompt.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  releaseNotes?: string;
}
