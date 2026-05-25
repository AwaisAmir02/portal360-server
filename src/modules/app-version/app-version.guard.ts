import {
  CanActivate,
  ExecutionContext,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppPlatform } from '@prisma/client';
import type { Request } from 'express';
import { AppVersionService } from './app-version.service';
import { SKIP_APP_VERSION_CHECK_KEY } from './decorators/skip-app-version-check.decorator';

/**
 * Global guard that enforces minimum mobile-app build numbers.
 *
 * Behaviour
 * - Web traffic (no `X-Platform` / `X-App-Build` header) is **always** allowed.
 * - Routes annotated with `@SkipAppVersionCheck()` are bypassed (the
 *   `/app-version` endpoints themselves, health probes, etc.).
 * - For mobile clients we read `X-App-Build` (numeric) and compare it to the
 *   per-platform `minVersionCode`. Below threshold → HTTP **426 Upgrade
 *   Required** with a structured `FORCE_UPDATE` body the app can render.
 *
 * The guard is intentionally cheap — `AppVersionService` caches the policy in
 * memory for ~30s so we are not hitting Postgres on every request.
 */
@Injectable()
export class AppVersionGuard implements CanActivate {
  private readonly logger = new Logger(AppVersionGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly versions: AppVersionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const skip = this.reflector.getAllAndOverride<boolean>(
      SKIP_APP_VERSION_CHECK_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (skip) {
      return true;
    }

    const req = context.switchToHttp().getRequest<Request>();
    const platform = parsePlatform(req.headers['x-platform']);
    if (!platform) {
      // No platform header → web/curl/server-side traffic; nothing to enforce.
      return true;
    }

    const build = parseBuild(req.headers['x-app-build']);
    if (build === null) {
      // Mobile client must send a numeric build. Don't hard-fail here —
      // the response is still useful for older clients, just log it once.
      this.logger.debug(
        `Mobile request from ${platform} missing/invalid X-App-Build header`,
      );
      return true;
    }

    const policy = await this.versions.getPolicy(platform);
    if (!policy) {
      // No policy configured yet — fail open so the API stays usable.
      return true;
    }

    if (build < policy.minVersionCode) {
      // HTTP 426 — Upgrade Required. Not in NestJS's HttpStatus enum, use the literal.
      throw new HttpException(
        {
          code: 'FORCE_UPDATE',
          message: policy.message ?? 'Update required',
          minBuild: policy.minVersionCode,
          latestBuild: policy.latestVersionCode,
          storeUrl: policy.storeUrl,
          platform: platform.toLowerCase(),
          forceUpdate: policy.forceUpdate,
        },
        426,
      );
    }

    return true;
  }
}

function parsePlatform(raw: unknown): AppPlatform | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return null;
  const normalised = value.trim().toUpperCase();
  if (normalised === 'ANDROID') return AppPlatform.ANDROID;
  if (normalised === 'IOS') return AppPlatform.IOS;
  return null;
}

function parseBuild(raw: unknown): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return null;
  const n = Number.parseInt(value.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
