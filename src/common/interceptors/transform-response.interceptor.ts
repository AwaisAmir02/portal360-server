import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { ApiResponse } from '../interfaces/api-response.interface';

const STORAGE_ASSET_PATH = '/api/storage/assets/';

function normalizeStorageAssetUrl(value: string): string {
  if (!value.includes(STORAGE_ASSET_PATH)) {
    return value;
  }

  if (value.startsWith(STORAGE_ASSET_PATH)) {
    return value;
  }

  try {
    const parsed = new URL(value);
    const markerIndex = parsed.pathname
      .toLowerCase()
      .indexOf(STORAGE_ASSET_PATH);
    if (markerIndex >= 0) {
      return `${parsed.pathname.slice(markerIndex)}${parsed.search}${parsed.hash}`;
    }
  } catch {
    // Fall through to plain substring extraction.
  }

  const markerIndex = value.toLowerCase().indexOf(STORAGE_ASSET_PATH);
  return markerIndex >= 0 ? value.slice(markerIndex) : value;
}

function normalizeAssetUrls(data: unknown): unknown {
  if (typeof data === 'string') {
    return normalizeStorageAssetUrl(data);
  }

  if (
    data == null ||
    data instanceof Date ||
    Buffer.isBuffer(data) ||
    typeof data !== 'object'
  ) {
    return data;
  }

  if (Array.isArray(data)) {
    return data.map((item) => normalizeAssetUrls(item));
  }

  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, normalizeAssetUrls(value)]),
  );
}

@Injectable()
export class TransformResponseInterceptor implements NestInterceptor {
  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<ApiResponse<unknown>> {
    return next.handle().pipe(
      map((data: unknown) => ({
        success: true,
        message: 'Success',
        data: data === undefined ? null : normalizeAssetUrls(data),
      })),
    );
  }
}
