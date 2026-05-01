import { Injectable } from '@nestjs/common';
import {
  BlobServiceClient,
  BlobSASPermissions,
  StorageSharedKeyCredential,
  generateBlobSASQueryParameters,
} from '@azure/storage-blob';
import { randomUUID } from 'crypto';
import * as path from 'path';

export const CONTAINER_ORIGINAL = process.env.AZURE_ESIGN_CONTAINER_ORIGINAL || 'esign-originals';
export const CONTAINER_SIGNED   = process.env.AZURE_ESIGN_CONTAINER_SIGNED   || 'esign-signed';

@Injectable()
export class ESignStorageService {
  private readonly blobClient: BlobServiceClient;
  private readonly accountName: string;
  private readonly accountKey: string;

  constructor() {
    const connStr = process.env.AZURE_STORAGE_CONNECTION_STRING;
    if (!connStr) throw new Error('AZURE_STORAGE_CONNECTION_STRING not set');

    const accountName = connStr.match(/AccountName=([^;]+)/)?.[1];
    const accountKey  = connStr.match(/AccountKey=([^;]+)/)?.[1];
    if (!accountName || !accountKey) {
      throw new Error('Cannot extract credentials from AZURE_STORAGE_CONNECTION_STRING');
    }

    this.blobClient  = BlobServiceClient.fromConnectionString(connStr);
    this.accountName = accountName;
    this.accountKey  = accountKey;
  }

  private async ensureContainer(containerName: string, isPublic = false) {
    const container = this.blobClient.getContainerClient(containerName);
    if (isPublic) {
      await container.createIfNotExists({ access: 'blob' });
    } else {
      await container.createIfNotExists();
    }
    return container;
  }

  private async uploadPdfBuffer(
    buffer: Buffer,
    originalName: string,
    containerName: string,
    isPublic = false,
  ): Promise<{ blobName: string; url: string }> {
    const ext       = path.extname(originalName) || '.pdf';
    const blobName  = `${randomUUID()}${ext}`;
    const container = await this.ensureContainer(containerName, isPublic);
    const blockBlob = container.getBlockBlobClient(blobName);
    await blockBlob.upload(buffer, buffer.length, {
      blobHTTPHeaders: { blobContentType: 'application/pdf' },
    });
    return { blobName, url: blockBlob.url };
  }

  async uploadOriginalPdf(buffer: Buffer, fileName: string) {
    return this.uploadPdfBuffer(buffer, fileName, CONTAINER_ORIGINAL, false);
  }

  async uploadSignedPdf(buffer: Buffer, fileName: string) {
    return this.uploadPdfBuffer(buffer, fileName, CONTAINER_SIGNED, false);
  }

  async downloadBlob(containerName: string, blobName: string): Promise<Buffer> {
    const container = this.blobClient.getContainerClient(containerName);
    const download  = await container.getBlockBlobClient(blobName).download(0);
    if (!download.readableStreamBody) {
      throw new Error(`Blob not readable: ${containerName}/${blobName}`);
    }
    const chunks: Buffer[] = [];
    for await (const chunk of download.readableStreamBody) {
      if (Buffer.isBuffer(chunk)) {
        chunks.push(chunk);
      } else if (typeof chunk === 'string') {
        chunks.push(Buffer.from(chunk, 'utf8'));
      } else {
        chunks.push(Buffer.from(chunk as Uint8Array));
      }
    }
    return Buffer.concat(chunks);
  }

  async generateSasUrl(
    containerName: string,
    blobName: string,
    expiryMinutes = 60,
  ): Promise<string> {
    const sharedKeyCredential = new StorageSharedKeyCredential(this.accountName, this.accountKey);
    const expiresOn = new Date(Date.now() + expiryMinutes * 60 * 1000);
    const sasToken  = generateBlobSASQueryParameters(
      {
        containerName,
        blobName,
        permissions: BlobSASPermissions.parse('r'),
        expiresOn,
      },
      sharedKeyCredential,
    ).toString();
    return `https://${this.accountName}.blob.core.windows.net/${containerName}/${blobName}?${sasToken}`;
  }

  async deleteBlob(containerName: string, blobName: string): Promise<void> {
    const container = this.blobClient.getContainerClient(containerName);
    await container.getBlockBlobClient(blobName).deleteIfExists();
  }
}
