import { Injectable, Logger } from '@nestjs/common';
import {
  BlobServiceClient,
  BlobSASPermissions,
  StorageSharedKeyCredential,
  generateBlobSASQueryParameters,
} from '@azure/storage-blob';
import { v4 as uuidv4 } from 'uuid';
import * as path from 'path';

export const CONTAINER_ORIGINAL = process.env.AZURE_ESIGN_CONTAINER_ORIGINAL || 'esign-originals';
export const CONTAINER_SIGNED   = process.env.AZURE_ESIGN_CONTAINER_SIGNED   || 'esign-signed';

@Injectable()
export class ESignStorageService {
  private readonly logger = new Logger(ESignStorageService.name);


  private getBlobServiceClient(): BlobServiceClient {
    const connStr = process.env.AZURE_STORAGE_CONNECTION_STRING;
    if (!connStr) throw new Error('AZURE_STORAGE_CONNECTION_STRING not set');
    return BlobServiceClient.fromConnectionString(connStr);
  }

  private getCredentials(): { accountName: string; accountKey: string } {
    const connStr = process.env.AZURE_STORAGE_CONNECTION_STRING;
    if (!connStr) throw new Error('AZURE_STORAGE_CONNECTION_STRING not set');
    const accountName = connStr.match(/AccountName=([^;]+)/)?.[1];
    const accountKey  = connStr.match(/AccountKey=([^;]+)/)?.[1];
    if (!accountName || !accountKey)
      throw new Error('Cannot extract credentials from AZURE_STORAGE_CONNECTION_STRING');
    return { accountName, accountKey };
  }

  private async ensureContainer(containerName: string, isPublic = false) {
    const client    = this.getBlobServiceClient();
    const container = client.getContainerClient(containerName);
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
    const ext          = path.extname(originalName) || '.pdf';
    const blobName     = `${uuidv4()}${ext}`;
    const container    = await this.ensureContainer(containerName, isPublic);
    const blockBlob    = container.getBlockBlobClient(blobName);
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
    const client    = this.getBlobServiceClient();
    const container = client.getContainerClient(containerName);
    const blob      = container.getBlockBlobClient(blobName);
    const download  = await blob.download(0);
    const chunks: Buffer[] = [];
    for await (const chunk of download.readableStreamBody as any) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  async generateSasUrl(
    containerName: string,
    blobName: string,
    expiryMinutes = 60,
  ): Promise<string> {
    const { accountName, accountKey } = this.getCredentials();
    const sharedKeyCredential = new StorageSharedKeyCredential(accountName, accountKey);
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
    return `https://${accountName}.blob.core.windows.net/${containerName}/${blobName}?${sasToken}`;
  }

  async deleteBlob(containerName: string, blobName: string): Promise<void> {
    const client    = this.getBlobServiceClient();
    const container = client.getContainerClient(containerName);
    await container.getBlockBlobClient(blobName).deleteIfExists();
  }
}
