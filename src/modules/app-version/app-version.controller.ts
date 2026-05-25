import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  Put,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { AppPlatform, UserRole } from '@prisma/client';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AppVersionService } from './app-version.service';
import {
  AppVersionConfigDto,
  PlatformVersionDto,
} from './dto/app-version-response.dto';
import { UpsertAppVersionDto } from './dto/upsert-app-version.dto';
import { SkipAppVersionCheck } from './decorators/skip-app-version-check.decorator';

@ApiTags('App Version')
@Controller('app-version')
export class AppVersionController {
  constructor(private readonly service: AppVersionService) {}

  @Public()
  @SkipAppVersionCheck()
  @Get()
  @ApiOperation({
    summary: 'Get current minimum and latest version policy for both platforms',
    description:
      'Public endpoint called by the mobile app on launch. Compare `X-App-Build` against `minVersionCode` (Android) or `minBuildNumber` (iOS) to decide whether to force-update.',
  })
  @ApiOkResponse({ type: AppVersionConfigDto })
  getConfig(): Promise<AppVersionConfigDto> {
    return this.service.getConfig();
  }

  @Public()
  @SkipAppVersionCheck()
  @Get(':platform')
  @ApiOperation({
    summary: 'Get the version policy for a single platform',
  })
  @ApiParam({
    name: 'platform',
    enum: AppPlatform,
    description: 'ANDROID or IOS (case-insensitive on the wire)',
  })
  @ApiOkResponse({ type: PlatformVersionDto })
  getPlatform(
    @Param(
      'platform',
      new ParseEnumPipe(AppPlatform, {
        exceptionFactory: () =>
          new Error('platform must be one of: ANDROID, IOS'),
      }),
    )
    platform: AppPlatform,
  ): Promise<PlatformVersionDto> {
    return this.service.getPlatform(platform);
  }

  @Roles(UserRole.ADMIN)
  @ApiBearerAuth('access-token')
  @SkipAppVersionCheck()
  @Put(':platform')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Create or update the version policy for a platform (admin only)',
  })
  @ApiParam({ name: 'platform', enum: AppPlatform })
  @ApiBody({ type: UpsertAppVersionDto })
  @ApiOkResponse({ type: PlatformVersionDto })
  upsert(
    @Param('platform', new ParseEnumPipe(AppPlatform)) platform: AppPlatform,
    @Body() dto: UpsertAppVersionDto,
  ): Promise<PlatformVersionDto> {
    return this.service.upsert(platform, dto);
  }
}
