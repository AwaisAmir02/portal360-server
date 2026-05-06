import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { StorageService } from './storage.service';

function contentDispositionFileName(fileName: string): string {
  return encodeURIComponent(fileName).replace(/['()]/g, escape);
}

@ApiTags('Storage')
@Controller('storage')
export class StorageController {
  constructor(private readonly storage: StorageService) {}

  @Public()
  @Get('assets/:assetId/:token')
  @ApiOperation({
    summary: 'Download a stored encrypted asset by opaque token',
  })
  async download(
    @Param('assetId') assetId: string,
    @Param('token') token: string,
    @Query('download') download: string | undefined,
    @Res() res: Response,
  ) {
    const file = await this.storage.openAsset(assetId, token);
    const contentType = file.mimeType?.trim() || 'application/octet-stream';

    // Viewable inline types — browser can render these natively
    const isViewable =
      contentType.startsWith('image/') ||
      contentType === 'application/pdf' ||
      contentType.startsWith('text/') ||
      contentType === 'application/json';

    // Force download only when ?download=1 is explicitly passed
    const dispositionType = download === '1' ? 'attachment' : isViewable ? 'inline' : 'attachment';

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(file.buffer.length));
    res.setHeader(
      'Content-Disposition',
      `${dispositionType}; filename*=UTF-8''${contentDispositionFileName(file.fileName)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(file.buffer);
  }
}
