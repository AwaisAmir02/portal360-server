import { Injectable, NotFoundException } from '@nestjs/common';
import { AppPlatform, type AppVersion } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AppVersionConfigDto,
  PlatformVersionDto,
} from './dto/app-version-response.dto';
import { UpsertAppVersionDto } from './dto/upsert-app-version.dto';

/**
 * Centralised version policy used by both the public `/app-version` endpoints
 * and the {@link AppVersionGuard}. The result is cached for a short window so
 * the guard does not hit Postgres on every authenticated request.
 */
@Injectable()
export class AppVersionService {
  private static readonly CACHE_TTL_MS = 30_000;

  private cache = new Map<AppPlatform, { value: AppVersion; expiresAt: number }>();

  constructor(private readonly prisma: PrismaService) {}

  async getConfig(): Promise<AppVersionConfigDto> {
    const [android, ios] = await Promise.all([
      this.findCached(AppPlatform.ANDROID),
      this.findCached(AppPlatform.IOS),
    ]);

    return {
      android: android ? this.toDto(android) : null,
      ios: ios ? this.toDto(ios) : null,
      message: android?.message ?? ios?.message ?? null,
    };
  }

  async getPlatform(platform: AppPlatform): Promise<PlatformVersionDto> {
    const row = await this.findCached(platform);
    if (!row) {
      throw new NotFoundException(`No version policy stored for ${platform}`);
    }
    return this.toDto(row);
  }

  async getPolicy(platform: AppPlatform): Promise<AppVersion | null> {
    return this.findCached(platform);
  }

  async upsert(
    platform: AppPlatform,
    dto: UpsertAppVersionDto,
  ): Promise<PlatformVersionDto> {
    if (dto.latestVersionCode < dto.minVersionCode) {
      throw new NotFoundException(
        'latestVersionCode must be greater than or equal to minVersionCode',
      );
    }

    const row = await this.prisma.appVersion.upsert({
      where: { platform },
      create: {
        platform,
        minVersionCode: dto.minVersionCode,
        latestVersionCode: dto.latestVersionCode,
        minVersionName: dto.minVersionName ?? null,
        latestVersionName: dto.latestVersionName ?? null,
        forceUpdate: dto.forceUpdate,
        storeUrl: dto.storeUrl,
        message: dto.message ?? null,
        releaseNotes: dto.releaseNotes ?? null,
      },
      update: {
        minVersionCode: dto.minVersionCode,
        latestVersionCode: dto.latestVersionCode,
        minVersionName: dto.minVersionName ?? null,
        latestVersionName: dto.latestVersionName ?? null,
        forceUpdate: dto.forceUpdate,
        storeUrl: dto.storeUrl,
        message: dto.message ?? null,
        releaseNotes: dto.releaseNotes ?? null,
      },
    });

    this.cache.delete(platform);
    return this.toDto(row);
  }

  private async findCached(platform: AppPlatform): Promise<AppVersion | null> {
    const cached = this.cache.get(platform);
    const now = Date.now();
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }
    const row = await this.prisma.appVersion.findUnique({ where: { platform } });
    if (row) {
      this.cache.set(platform, {
        value: row,
        expiresAt: now + AppVersionService.CACHE_TTL_MS,
      });
    }
    return row;
  }

  private toDto(row: AppVersion): PlatformVersionDto {
    return {
      minVersionCode: row.minVersionCode,
      latestVersionCode: row.latestVersionCode,
      minVersionName: row.minVersionName,
      latestVersionName: row.latestVersionName,
      forceUpdate: row.forceUpdate,
      storeUrl: row.storeUrl,
      message: row.message,
      releaseNotes: row.releaseNotes,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
