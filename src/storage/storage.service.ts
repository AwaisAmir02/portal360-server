import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BlobServiceClient,
  StorageSharedKeyCredential,
} from '@azure/storage-blob';
import { Prisma, StoredAsset, StoredAssetResourceType } from '@prisma/client';
import { randomBytes } from 'crypto';
import {
  decryptStoredFileBuffer,
  encryptStoredFileBuffer,
} from '../common/crypto/file-storage.crypto';
import { PrismaService } from '../prisma/prisma.service';

type UploadBufferInput = {
  buffer: Buffer;
  fileName: string;
  mimeType?: string | null;
  clientId?: string | null;
  ownerUserId?: string | null;
  resourceType: StoredAssetResourceType;
  resourceId?: string | null;
  metadata?: Prisma.InputJsonValue;
  scope: string;
};

type ResolveUrlInput = {
  fileUrl: string;
  fileName: string;
  mimeType?: string | null;
  sizeBytes?: number | null;
  clientId?: string | null;
  ownerUserId?: string | null;
  resourceType: StoredAssetResourceType;
  resourceId?: string | null;
  metadata?: Prisma.InputJsonValue;
  scope: string;
  cloneExistingAsset?: boolean;
};

type ResolveLiveAssetUrlInput = {
  fileUrl?: string | null;
  resourceType: StoredAssetResourceType;
  resourceId: string;
  clientId?: string | null;
  ownerUserId?: string | null;
};

type StoredUploadResult = {
  asset: StoredAsset;
  fileUrl: string;
  fileName: string;
  mimeType: string | null;
  sizeBytes: number;
};

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function sanitizeSegment(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 120) || 'item'
  );
}

function sanitizeFileName(value: string): string {
  return (
    value
      .trim()
      .replace(/[^\w.-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 180) || 'file'
  );
}

@Injectable()
export class StorageService {
  private blobServiceClient: BlobServiceClient | null = null;
  private containerInitPromise: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private get storageAccountName(): string {
    return (
      this.config.get<string>('storage.accountName') ??
      process.env.AZURE_STORAGE_ACCOUNT ??
      ''
    ).trim();
  }

  private get storageAccountKey(): string {
    return (
      this.config.get<string>('storage.accountKey') ??
      process.env.AZURE_STORAGE_KEY ??
      ''
    ).trim();
  }

  private get containerName(): string {
    return (
      this.config.get<string>('storage.container') ??
      process.env.AZURE_CONTAINER ??
      ''
    ).trim();
  }

  private get publicBaseUrl(): string {
    return (
      this.config.get<string>('storage.publicBaseUrl') ??
      process.env.API_PUBLIC_URL ??
      ''
    )
      .trim()
      .replace(/\/$/, '');
  }

  private get encryptionKey(): string {
    return (
      this.config.get<string>('storage.encryptionKey') ??
      process.env.FILE_ENCRYPTION_KEY ??
      process.env.INTEGRATION_ENCRYPTION_KEY ??
      ''
    ).trim();
  }

  private ensureConfigured(): void {
    if (
      !this.storageAccountName ||
      !this.storageAccountKey ||
      !this.containerName
    ) {
      throw new InternalServerErrorException(
        'Azure storage is not configured. Set AZURE_STORAGE_ACCOUNT, AZURE_STORAGE_KEY, and AZURE_CONTAINER.',
      );
    }
    if (!this.encryptionKey) {
      throw new InternalServerErrorException(
        'Secure file storage is not configured. Set FILE_ENCRYPTION_KEY (64 hex chars).',
      );
    }
  }

  private getBlobServiceClient(): BlobServiceClient {
    this.ensureConfigured();
    if (!this.blobServiceClient) {
      this.blobServiceClient = new BlobServiceClient(
        `https://${this.storageAccountName}.blob.core.windows.net`,
        new StorageSharedKeyCredential(
          this.storageAccountName,
          this.storageAccountKey,
        ),
      );
    }
    return this.blobServiceClient;
  }

  private async ensureContainer(): Promise<void> {
    if (!this.containerInitPromise) {
      this.containerInitPromise = (async () => {
        const container = this.getBlobServiceClient().getContainerClient(
          this.containerName,
        );
        await container.createIfNotExists();
      })().catch((error) => {
        this.containerInitPromise = null;
        throw error;
      });
    }
    await this.containerInitPromise;
  }

  private containerClient() {
    return this.getBlobServiceClient().getContainerClient(this.containerName);
  }

  private buildBlobPath(input: UploadBufferInput): string {
    const now = new Date();
    const year = String(now.getUTCFullYear());
    const month = String(now.getUTCMonth() + 1).padStart(2, '0');
    const scope = sanitizeSegment(input.scope);
    const client = sanitizeSegment(input.clientId ?? 'global');
    const owner = sanitizeSegment(input.ownerUserId ?? 'shared');
    const suffix = randomBytes(8).toString('hex');
    const fileName = sanitizeFileName(input.fileName);
    return [
      'clients',
      client,
      'users',
      owner,
      scope,
      year,
      month,
      `${Date.now()}-${suffix}-${fileName}`,
    ].join('/');
  }

  private generateDownloadToken(): string {
    return randomBytes(24).toString('base64url');
  }

  private parseDataUrl(value: string): {
    buffer: Buffer;
    mimeType: string | null;
  } {
    const trimmed = value.trim();
    const match =
      /^data:([^;,]+)?(?:;charset=[^;,]+)?(;base64)?,([\s\S]+)$/i.exec(trimmed);
    if (!match) {
      throw new BadRequestException('Invalid data URL');
    }
    const mimeType = match[1]?.trim() || null;
    const rawPayload = match[3] ?? '';
    const buffer = match[2]
      ? Buffer.from(rawPayload, 'base64')
      : Buffer.from(decodeURIComponent(rawPayload), 'utf8');
    return { buffer, mimeType };
  }

  assetPath(asset: Pick<StoredAsset, 'id' | 'downloadToken'>): string {
    return `/api/storage/assets/${asset.id}/${asset.downloadToken}`;
  }

  assetUrl(asset: Pick<StoredAsset, 'id' | 'downloadToken'>): string {
    const path = this.assetPath(asset);
    return this.publicBaseUrl ? `${this.publicBaseUrl}${path}` : path;
  }

  assetIdFromUrl(fileUrl?: string | null): string | null {
    const raw = fileUrl?.trim();
    if (!raw) return null;
    const patterns = [
      /\/api\/storage\/assets\/([^/]+)\/[^/?#]+/i,
      /^storage:asset:([^:]+):/i,
    ];
    for (const pattern of patterns) {
      const match = pattern.exec(raw);
      if (match?.[1]) return match[1];
    }
    try {
      const parsed = new URL(raw);
      const match = /\/api\/storage\/assets\/([^/]+)\/[^/]+/i.exec(
        parsed.pathname,
      );
      return match?.[1] ?? null;
    } catch {
      return null;
    }
  }

  async uploadBuffer(input: UploadBufferInput): Promise<StoredUploadResult> {
    this.ensureConfigured();
    await this.ensureContainer();

    const encrypted = encryptStoredFileBuffer(input.buffer, this.encryptionKey);
    const blobPath = this.buildBlobPath(input);
    const blockBlobClient = this.containerClient().getBlockBlobClient(blobPath);
    await blockBlobClient.uploadData(encrypted, {
      blobHTTPHeaders: {
        blobContentType: 'application/octet-stream',
      },
      metadata: {
        portal360: 'secure',
        scope: sanitizeSegment(input.scope),
      },
    });

    const asset = await this.prisma.storedAsset.create({
      data: {
        clientId: input.clientId ?? null,
        ownerUserId: input.ownerUserId ?? null,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        blobPath,
        downloadToken: this.generateDownloadToken(),
        originalFileName: input.fileName.trim(),
        mimeType: input.mimeType?.trim() || null,
        sizeBytes: input.buffer.length,
        metadata: input.metadata ?? {},
      },
    });

    return {
      asset,
      fileUrl: this.assetUrl(asset),
      fileName: asset.originalFileName,
      mimeType: asset.mimeType,
      sizeBytes: asset.sizeBytes ?? input.buffer.length,
    };
  }

  async uploadDataUrl(
    fileUrl: string,
    input: Omit<UploadBufferInput, 'buffer'>,
  ): Promise<StoredUploadResult> {
    const parsed = this.parseDataUrl(fileUrl);
    return this.uploadBuffer({
      ...input,
      buffer: parsed.buffer,
      mimeType: input.mimeType?.trim() || parsed.mimeType,
    });
  }

  async resolveInputUrl(input: ResolveUrlInput): Promise<{
    fileUrl: string;
    fileName: string;
    mimeType: string | null;
    sizeBytes: number | null;
  }> {
    const raw = input.fileUrl.trim();
    if (raw.startsWith('data:')) {
      const uploaded = await this.uploadDataUrl(raw, {
        fileName: input.fileName,
        mimeType: input.mimeType,
        clientId: input.clientId,
        ownerUserId: input.ownerUserId,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        metadata: input.metadata,
        scope: input.scope,
      });
      return {
        fileUrl: uploaded.fileUrl,
        fileName: uploaded.fileName,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
      };
    }

    const existingAssetId = this.assetIdFromUrl(raw);
    if (existingAssetId && input.cloneExistingAsset) {
      const cloned = await this.cloneAsset(existingAssetId, {
        clientId: input.clientId,
        ownerUserId: input.ownerUserId,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        metadata: input.metadata,
      });
      return {
        fileUrl: this.assetUrl(cloned),
        fileName: cloned.originalFileName,
        mimeType: cloned.mimeType,
        sizeBytes: cloned.sizeBytes ?? null,
      };
    }

    if (!isHttpUrl(raw)) {
      throw new BadRequestException(
        'fileUrl must be an http(s) URL or data URL',
      );
    }

    return {
      fileUrl: raw,
      fileName: input.fileName.trim(),
      mimeType: input.mimeType?.trim() || null,
      sizeBytes: input.sizeBytes ?? null,
    };
  }

  async cloneAsset(
    assetId: string,
    overrides: {
      clientId?: string | null;
      ownerUserId?: string | null;
      resourceType?: StoredAssetResourceType;
      resourceId?: string | null;
      metadata?: Prisma.InputJsonValue;
    } = {},
  ): Promise<StoredAsset> {
    const asset = await this.prisma.storedAsset.findUnique({
      where: { id: assetId },
    });
    if (!asset) {
      throw new NotFoundException('Stored asset not found');
    }
    return this.prisma.storedAsset.create({
      data: {
        clientId: overrides.clientId ?? asset.clientId,
        ownerUserId: overrides.ownerUserId ?? asset.ownerUserId,
        resourceType: overrides.resourceType ?? asset.resourceType,
        resourceId: overrides.resourceId ?? null,
        blobPath: asset.blobPath,
        downloadToken: this.generateDownloadToken(),
        originalFileName: asset.originalFileName,
        mimeType: asset.mimeType,
        sizeBytes: asset.sizeBytes,
        metadata: overrides.metadata ?? asset.metadata ?? {},
      },
    });
  }

  async cloneAssetByUrl(
    fileUrl: string,
    overrides: {
      clientId?: string | null;
      ownerUserId?: string | null;
      resourceType?: StoredAssetResourceType;
      resourceId?: string | null;
      metadata?: Prisma.InputJsonValue;
    } = {},
  ): Promise<string> {
    const assetId = this.assetIdFromUrl(fileUrl);
    if (!assetId) return fileUrl;
    const cloned = await this.cloneAsset(assetId, overrides);
    return this.assetUrl(cloned);
  }

  async attachResource(assetId: string, resourceId: string): Promise<void> {
    await this.prisma.storedAsset.update({
      where: { id: assetId },
      data: { resourceId },
    });
  }

  async deactivateAssetByUrl(fileUrl?: string | null): Promise<void> {
    const assetId = this.assetIdFromUrl(fileUrl);
    if (!assetId) return;
    await this.prisma.storedAsset.updateMany({
      where: { id: assetId },
      data: { isActive: false },
    });
  }

  async resolveLiveAssetUrl(
    input: ResolveLiveAssetUrlInput,
  ): Promise<string | null> {
    const raw = input.fileUrl?.trim();
    if (!raw) return null;

    const assetId = this.assetIdFromUrl(raw);
    if (!assetId) return raw;

    const current = await this.prisma.storedAsset.findUnique({
      where: { id: assetId },
      select: { id: true, downloadToken: true, isActive: true },
    });
    if (current?.isActive && raw.includes(`/${current.downloadToken}`)) {
      return raw;
    }

    const latest = await this.prisma.storedAsset.findFirst({
      where: {
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        isActive: true,
        ...(input.clientId !== undefined ? { clientId: input.clientId } : {}),
        ...(input.ownerUserId !== undefined
          ? { ownerUserId: input.ownerUserId }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, downloadToken: true },
    });

    return latest ? this.assetUrl(latest) : null;
  }

  async openAsset(
    assetId: string,
    downloadToken: string,
  ): Promise<{ fileName: string; mimeType: string | null; buffer: Buffer }> {
    this.ensureConfigured();
    const asset = await this.prisma.storedAsset.findFirst({
      where: {
        id: assetId,
        downloadToken,
        isActive: true,
      },
    });
    if (!asset) {
      throw new NotFoundException('File not found');
    }
    const blob = await this.containerClient()
      .getBlockBlobClient(asset.blobPath)
      .downloadToBuffer();
    const buffer = decryptStoredFileBuffer(blob, this.encryptionKey);
    return {
      fileName: asset.originalFileName,
      mimeType: asset.mimeType,
      buffer,
    };
  }
}
