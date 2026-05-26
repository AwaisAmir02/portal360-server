import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** Per-platform shape returned by `GET /api/app-version`. */
export class PlatformVersionDto {
  @ApiProperty({ example: 21 })
  minVersionCode!: number;

  @ApiProperty({ example: 25 })
  latestVersionCode!: number;

  @ApiPropertyOptional({ example: '2.1.0' })
  minVersionName?: string | null;

  @ApiPropertyOptional({ example: '2.5.3' })
  latestVersionName?: string | null;

  @ApiProperty({ example: true })
  forceUpdate!: boolean;

  @ApiPropertyOptional({
    example: 'https://play.google.com/store/apps/details?id=com.tussledashboard',
  })
  storeUrl?: string | null;

  @ApiPropertyOptional({ example: 'Please update the app to continue.' })
  message?: string | null;

  @ApiPropertyOptional({ example: '- Faster sign-in\n- Bug fixes' })
  releaseNotes?: string | null;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}

/** Combined response of `GET /api/app-version` (no platform path param). */
export class AppVersionConfigDto {
  @ApiProperty({ type: () => PlatformVersionDto, nullable: true })
  android!: PlatformVersionDto | null;

  @ApiProperty({ type: () => PlatformVersionDto, nullable: true })
  ios!: PlatformVersionDto | null;

  @ApiPropertyOptional({
    description: 'Top-level message; falls back to the per-platform message when null.',
    example: 'Please update the app to continue.',
  })
  message?: string | null;
}

/** Body of the HTTP 426 returned by the version check guard. */
export class ForceUpdateErrorDto {
  @ApiProperty({ example: 'FORCE_UPDATE' })
  code!: string;

  @ApiProperty({ example: 'Update required' })
  message!: string;

  @ApiProperty({ example: 21 })
  minBuild!: number;

  @ApiProperty({
    example: 'https://play.google.com/store/apps/details?id=com.tussledashboard',
  })
  storeUrl!: string;

  @ApiProperty({ example: 'android' })
  platform!: 'android' | 'ios';
}
