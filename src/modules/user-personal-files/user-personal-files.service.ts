import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { StoredAssetResourceType, type Prisma } from '@prisma/client';
import { InjectQueue } from '@nestjs/bullmq';
import * as bcrypt from 'bcrypt';
import { Queue } from 'bullmq';
import { createHash, randomBytes, randomInt } from 'crypto';
import { StorageService } from '../../storage/storage.service';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { PrismaService } from '../../prisma/prisma.service';
import { QUEUE_EMAIL } from '../../queue/queue.constants';
import type { EmailJobData } from '../../queue/processors/email.processor';
import { RedisService } from '../../redis/redis.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreatePersonalFolderDto } from './dto/create-personal-folder.dto';
import { BatchDeleteFilesDto } from './dto/batch-delete-files.dto';
import { CreatePersonalFileDto } from './dto/create-personal-file.dto';
import { MovePersonalFolderDto } from './dto/move-personal-folder.dto';
import { SensitiveDeleteDto } from './dto/sensitive-delete.dto';
import { UpdatePersonalFileDto } from './dto/update-personal-file.dto';
import { UpdatePersonalFolderDto } from './dto/update-personal-folder.dto';
import { CreateShareLinkDto } from './dto/create-share-link.dto';

const ALLOWED_COLORS = new Set([
  'slate',
  'orange',
  'red',
  'amber',
  'emerald',
  'violet',
]);
const MAX_FOLDER_DEPTH = 12;
const DELETE_OTP_TTL = 600;

@Injectable()
export class UserPersonalFilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
    private readonly planLimits: PlanLimitsService,
    @Optional()
    @InjectQueue(QUEUE_EMAIL)
    private readonly emailQueue?: Queue<EmailJobData>,
  ) {}

  private normalizeColor(key?: string): string {
    if (!key || !ALLOWED_COLORS.has(key)) return 'slate';
    return key;
  }

  private hashDeleteOtp(code: string): string {
    return createHash('sha256').update(`userfiles:del:${code}`).digest('hex');
  }

  private redisDeleteOtpKey(userId: string): string {
    return `userfiles:delotp:${userId}`;
  }

  async sendDeleteOtp(actor: AuthenticatedUser) {
    const user = await this.prisma.user.findUnique({
      where: { id: actor.userId },
    });
    if (!user?.isActive) {
      throw new UnauthorizedException();
    }
    const code = `${randomInt(100000, 1000000)}`;
    await this.redis.setex(
      this.redisDeleteOtpKey(actor.userId),
      DELETE_OTP_TTL,
      this.hashDeleteOtp(code),
    );
    if (this.emailQueue) {
      await this.emailQueue.add('auth_otp', {
        to: user.email,
        subject: 'Your Portal360 file delete code',
        template: 'auth_otp',
        payload: { code, expiresInMinutes: DELETE_OTP_TTL / 60 },
      });
    }
    return { sent: Boolean(this.emailQueue) };
  }

  private async verifySensitiveDelete(
    actor: AuthenticatedUser,
    dto: SensitiveDeleteDto,
  ): Promise<void> {
    const pw = dto.password?.trim();
    const otp = dto.otp?.trim();
    if (!pw && !otp) {
      throw new BadRequestException('password or otp is required');
    }
    if (pw) {
      const user = await this.prisma.user.findUnique({
        where: { id: actor.userId },
      });
      if (!user) throw new UnauthorizedException();
      const ok = await bcrypt.compare(pw, user.passwordHash);
      if (!ok) throw new BadRequestException('Incorrect password');
      return;
    }
    if (otp) {
      const key = this.redisDeleteOtpKey(actor.userId);
      const stored = await this.redis.get(key);
      if (!stored) {
        throw new BadRequestException('Code expired or not requested');
      }
      if (stored !== this.hashDeleteOtp(otp)) {
        throw new BadRequestException('Invalid code');
      }
      await this.redis.del(key);
    }
  }

  private async folderDepth(
    userId: string,
    parentId: string | null,
  ): Promise<number> {
    if (!parentId) return 0;
    let depth = 0;
    let cur: { parentId: string | null } | null =
      await this.prisma.userPersonalFolder.findFirst({
        where: { id: parentId, userId },
      });
    while (cur) {
      depth += 1;
      if (!cur.parentId) break;
      cur = await this.prisma.userPersonalFolder.findFirst({
        where: { id: cur.parentId, userId },
      });
    }
    return depth;
  }

  private async isDescendant(
    userId: string,
    ancestorId: string,
    maybeDescendantId: string,
  ): Promise<boolean> {
    let cur: string | null = maybeDescendantId;
    const seen = new Set<string>();
    while (cur) {
      if (cur === ancestorId) return true;
      if (seen.has(cur)) break;
      seen.add(cur);
      const row: { parentId: string | null } | null =
        await this.prisma.userPersonalFolder.findFirst({
          where: { id: cur, userId },
          select: { parentId: true },
        });
      cur = row?.parentId ?? null;
    }
    return false;
  }

  private estimateFileBytes(dto: CreatePersonalFileDto): number {
    if (dto.sizeBytes != null && dto.sizeBytes >= 0) return dto.sizeBytes;
    const url = dto.fileUrl?.trim() ?? '';
    if (url.startsWith('data:')) {
      const i = url.indexOf(',');
      const b64 = i >= 0 ? url.slice(i + 1) : '';
      return Math.floor((b64.length * 3) / 4);
    }
    return 0;
  }

  private async attachStoredAsset(
    fileUrl: string,
    resourceId: string,
  ): Promise<void> {
    const assetId = this.storage.assetIdFromUrl(fileUrl);
    if (!assetId) return;
    await this.storage.attachResource(assetId, resourceId);
  }

  private async collectFolderTreeIds(
    userId: string,
    rootId: string,
  ): Promise<string[]> {
    const folders = await this.prisma.userPersonalFolder.findMany({
      where: { userId },
      select: { id: true, parentId: true },
    });
    const ids = new Set<string>([rootId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const folder of folders) {
        if (
          folder.parentId &&
          ids.has(folder.parentId) &&
          !ids.has(folder.id)
        ) {
          ids.add(folder.id);
          changed = true;
        }
      }
    }
    return [...ids];
  }

  private async deactivateStoredUrls(urls: Array<string | null | undefined>) {
    for (const url of urls) {
      await this.storage.deactivateAssetByUrl(url);
    }
  }

  private async createResolvedFileRow(
    actor: AuthenticatedUser,
    folderId: string,
    dto: CreatePersonalFileDto,
  ) {
    const resolved = await this.storage.resolveInputUrl({
      fileUrl: dto.fileUrl.trim(),
      fileName: dto.fileName.trim(),
      mimeType: dto.mimeType?.trim() || null,
      sizeBytes: dto.sizeBytes ?? null,
      clientId: actor.clientId,
      ownerUserId: actor.userId,
      resourceType: StoredAssetResourceType.USER_PERSONAL_FILE,
      metadata: { folderId },
      scope: `file-center-${folderId}`,
      cloneExistingAsset: true,
    });
    const row = await this.prisma.userPersonalFile.create({
      data: {
        userId: actor.userId,
        folderId,
        fileName: resolved.fileName,
        fileUrl: resolved.fileUrl,
        mimeType: resolved.mimeType,
        sizeBytes: resolved.sizeBytes,
      },
    });
    await this.attachStoredAsset(row.fileUrl, row.id);
    return row;
  }

  /** Tenant File Center storage vs plan — reusable for workspace + lightweight GET. */
  async getStorageUsageSnapshot(actor: AuthenticatedUser) {
    if (!actor.clientId) {
      return {
        usedBytes: 0,
        limitBytes: null as number | null,
        planName: null as string | null,
        planCode: null as string | null,
        subscriptionStatus: null as string | null,
        limitLabel: null as string | null,
        percentUsed: null as number | null,
      };
    }
    const u = await this.planLimits.getStorageUsageForClient(actor.clientId);
    const percentUsed =
      u.limitBytes != null && u.limitBytes > 0
        ? Math.min(100, Math.round((u.usedBytes / u.limitBytes) * 100))
        : null;
    return { ...u, percentUsed };
  }

  async getWorkspace(actor: AuthenticatedUser) {
    const [folders, files, usage] = await Promise.all([
      this.prisma.userPersonalFolder.findMany({
        where: { userId: actor.userId },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.userPersonalFile.findMany({
        where: { userId: actor.userId },
        orderBy: { createdAt: 'desc' },
      }),
      this.getStorageUsageSnapshot(actor),
    ]);
    return { folders, files, usage };
  }

  async createShareLink(
    actor: AuthenticatedUser,
    fileId: string,
    dto: CreateShareLinkDto,
  ) {
    const file = await this.prisma.userPersonalFile.findFirst({
      where: { id: fileId, userId: actor.userId },
    });
    if (!file) throw new NotFoundException('File not found');
    if (file.fileUrl.startsWith('data:')) {
      throw new BadRequestException(
        'Hosted file URLs only — inline uploads cannot be shared as a small link. Use a cloud link instead.',
      );
    }
    const token = randomBytes(24).toString('base64url');
    const ttlDays = Math.min(Math.max(dto.ttlDays ?? 7, 1), 30);
    const ttlSec = ttlDays * 86400;
    const passwordHash =
      dto.password?.trim() && dto.password.trim().length >= 4
        ? await bcrypt.hash(dto.password.trim(), 10)
        : null;
    await this.redis.setex(
      `userfiles:share:${token}`,
      ttlSec,
      JSON.stringify({ fileId: file.id, passwordHash }),
    );
    return {
      token,
      expiresInSeconds: ttlSec,
      requiresPassword: Boolean(passwordHash),
    };
  }

  async resolveShare(token: string, password?: string) {
    const raw = await this.redis.get(`userfiles:share:${token}`);
    if (!raw) {
      throw new NotFoundException('Link expired or invalid');
    }
    const data = JSON.parse(raw) as {
      fileId: string;
      passwordHash: string | null;
    };
    const file = await this.prisma.userPersonalFile.findUnique({
      where: { id: data.fileId },
    });
    if (!file) {
      throw new NotFoundException('File no longer available');
    }
    if (data.passwordHash) {
      const pw = password?.trim();
      if (!pw || !(await bcrypt.compare(pw, data.passwordHash))) {
        throw new UnauthorizedException('Invalid or missing password');
      }
    }
    if (file.fileUrl.startsWith('data:')) {
      throw new BadRequestException(
        'This file cannot be opened via share link',
      );
    }
    return {
      fileName: file.fileName,
      fileUrl: file.fileUrl,
      mimeType: file.mimeType,
    };
  }

  async createFolder(actor: AuthenticatedUser, dto: CreatePersonalFolderDto) {
    const parentId = dto.parentId?.trim() || null;
    if (parentId) {
      const parent = await this.prisma.userPersonalFolder.findFirst({
        where: { id: parentId, userId: actor.userId },
      });
      if (!parent) throw new NotFoundException('Parent folder not found');
      const d = await this.folderDepth(actor.userId, parentId);
      if (d >= MAX_FOLDER_DEPTH) {
        throw new BadRequestException('Folder nesting limit reached');
      }
    }
    return this.prisma.userPersonalFolder.create({
      data: {
        userId: actor.userId,
        parentId,
        name: dto.name.trim(),
        colorKey: this.normalizeColor(dto.colorKey),
        tags: dto.tags?.length
          ? dto.tags.map((t) => t.trim()).filter(Boolean)
          : [],
      },
    });
  }

  async updateFolder(
    actor: AuthenticatedUser,
    folderId: string,
    dto: UpdatePersonalFolderDto,
  ) {
    const row = await this.prisma.userPersonalFolder.findFirst({
      where: { id: folderId, userId: actor.userId },
    });
    if (!row) throw new NotFoundException('Folder not found');
    return this.prisma.userPersonalFolder.update({
      where: { id: folderId },
      data: {
        ...(dto.name != null ? { name: dto.name.trim() } : {}),
        ...(dto.colorKey != null
          ? { colorKey: this.normalizeColor(dto.colorKey) }
          : {}),
        ...(dto.tags != null
          ? {
              tags: dto.tags.map((t) => t.trim()).filter(Boolean),
            }
          : {}),
        ...(dto.isFavorite != null ? { isFavorite: dto.isFavorite } : {}),
      },
    });
  }

  async moveFolder(
    actor: AuthenticatedUser,
    folderId: string,
    dto: MovePersonalFolderDto,
  ) {
    const row = await this.prisma.userPersonalFolder.findFirst({
      where: { id: folderId, userId: actor.userId },
    });
    if (!row) throw new NotFoundException('Folder not found');
    const newParentId =
      dto.parentId === undefined ? row.parentId : dto.parentId?.trim() || null;
    if (newParentId === folderId) {
      throw new BadRequestException('Cannot move folder into itself');
    }
    if (newParentId) {
      const parent = await this.prisma.userPersonalFolder.findFirst({
        where: { id: newParentId, userId: actor.userId },
      });
      if (!parent) throw new NotFoundException('Target parent not found');
      const wouldCycle = await this.isDescendant(
        actor.userId,
        folderId,
        newParentId,
      );
      if (wouldCycle) {
        throw new BadRequestException('Cannot move folder into its descendant');
      }
      const d = await this.folderDepth(actor.userId, newParentId);
      const subtreeExtra = await this.maxDescendantDepth(
        actor.userId,
        folderId,
      );
      if (d + 1 + subtreeExtra > MAX_FOLDER_DEPTH) {
        throw new BadRequestException('Folder nesting limit reached');
      }
    }
    return this.prisma.userPersonalFolder.update({
      where: { id: folderId },
      data: { parentId: newParentId },
    });
  }

  /** Max depth of descendants (0 = leaf). */
  private async maxDescendantDepth(
    userId: string,
    folderId: string,
  ): Promise<number> {
    const children = await this.prisma.userPersonalFolder.findMany({
      where: { userId, parentId: folderId },
      select: { id: true },
    });
    if (children.length === 0) return 0;
    let max = 0;
    for (const c of children) {
      const sub = await this.maxDescendantDepth(userId, c.id);
      max = Math.max(max, 1 + sub);
    }
    return max;
  }

  async duplicateFolder(actor: AuthenticatedUser, folderId: string) {
    const row = await this.prisma.userPersonalFolder.findFirst({
      where: { id: folderId, userId: actor.userId },
    });
    if (!row) throw new NotFoundException('Folder not found');
    /** Place duplicate next to the original (same parent). */
    const parentId = row.parentId;

    return this.prisma.$transaction(async (tx) => {
      return this.duplicateTree(
        tx,
        actor.userId,
        actor.clientId,
        folderId,
        parentId,
      );
    });
  }

  private async duplicateTree(
    tx: Prisma.TransactionClient,
    userId: string,
    clientId: string | null,
    sourceId: string,
    newParentId: string | null,
  ) {
    const src = await tx.userPersonalFolder.findFirst({
      where: { id: sourceId, userId },
      include: { files: true },
    });
    if (!src) throw new NotFoundException('Folder not found');

    const copy = await tx.userPersonalFolder.create({
      data: {
        userId,
        parentId: newParentId,
        name: `${src.name} (copy)`,
        colorKey: src.colorKey,
        tags: src.tags,
        isFavorite: false,
        sortOrder: src.sortOrder,
      },
    });

    for (const f of src.files) {
      const nextUrl = await this.storage.cloneAssetByUrl(f.fileUrl, {
        clientId,
        ownerUserId: userId,
        resourceType: StoredAssetResourceType.USER_PERSONAL_FILE,
        metadata: { sourceFileId: f.id, duplicatedFromFolderId: sourceId },
      });
      const createdFile = await tx.userPersonalFile.create({
        data: {
          userId,
          folderId: copy.id,
          fileName: f.fileName,
          fileUrl: nextUrl,
          mimeType: f.mimeType,
          sizeBytes: f.sizeBytes,
        },
      });
      await this.attachStoredAsset(createdFile.fileUrl, createdFile.id);
    }

    const children = await tx.userPersonalFolder.findMany({
      where: { userId, parentId: sourceId },
    });
    for (const ch of children) {
      await this.duplicateTree(tx, userId, clientId, ch.id, copy.id);
    }

    return copy;
  }

  async deleteFolder(
    actor: AuthenticatedUser,
    folderId: string,
    dto: SensitiveDeleteDto,
  ) {
    await this.verifySensitiveDelete(actor, dto);
    const row = await this.prisma.userPersonalFolder.findFirst({
      where: { id: folderId, userId: actor.userId },
    });
    if (!row) throw new NotFoundException('Folder not found');
    const folderIds = await this.collectFolderTreeIds(actor.userId, folderId);
    const files = await this.prisma.userPersonalFile.findMany({
      where: { userId: actor.userId, folderId: { in: folderIds } },
      select: { fileUrl: true },
    });
    await this.deactivateStoredUrls(files.map((file) => file.fileUrl));
    await this.prisma.userPersonalFolder.delete({ where: { id: folderId } });
    return { ok: true };
  }

  async createFile(
    actor: AuthenticatedUser,
    folderId: string,
    dto: CreatePersonalFileDto,
  ) {
    const folder = await this.prisma.userPersonalFolder.findFirst({
      where: { id: folderId, userId: actor.userId },
    });
    if (!folder) throw new NotFoundException('Folder not found');
    const add = this.estimateFileBytes(dto);
    if (actor.clientId && add > 0) {
      await this.planLimits.assertCanAddPersonalFileStorage(
        actor.clientId,
        add,
      );
    }
    return this.createResolvedFileRow(actor, folderId, dto);
  }

  async uploadFile(
    actor: AuthenticatedUser,
    folderId: string,
    file: Express.Multer.File,
  ) {
    const folder = await this.prisma.userPersonalFolder.findFirst({
      where: { id: folderId, userId: actor.userId },
    });
    if (!folder) throw new NotFoundException('Folder not found');
    if (!file?.buffer?.length) {
      throw new BadRequestException('File is required');
    }
    if (actor.clientId && file.size > 0) {
      await this.planLimits.assertCanAddPersonalFileStorage(
        actor.clientId,
        file.size,
      );
    }
    const uploaded = await this.storage.uploadBuffer({
      buffer: file.buffer,
      fileName: file.originalname,
      mimeType: file.mimetype || null,
      clientId: actor.clientId,
      ownerUserId: actor.userId,
      resourceType: StoredAssetResourceType.USER_PERSONAL_FILE,
      metadata: { folderId, source: 'multipart-upload' },
      scope: `file-center-${folderId}`,
    });
    const row = await this.prisma.userPersonalFile.create({
      data: {
        userId: actor.userId,
        folderId,
        fileName: uploaded.fileName,
        fileUrl: uploaded.fileUrl,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
      },
    });
    await this.attachStoredAsset(row.fileUrl, row.id);
    return row;
  }

  async createFilesBatch(
    actor: AuthenticatedUser,
    folderId: string,
    files: CreatePersonalFileDto[],
  ) {
    const folder = await this.prisma.userPersonalFolder.findFirst({
      where: { id: folderId, userId: actor.userId },
    });
    if (!folder) throw new NotFoundException('Folder not found');
    const total = files.reduce((s, f) => s + this.estimateFileBytes(f), 0);
    if (actor.clientId && total > 0) {
      await this.planLimits.assertCanAddPersonalFileStorage(
        actor.clientId,
        total,
      );
    }
    for (const dto of files) {
      await this.createResolvedFileRow(actor, folderId, dto);
    }
    return { count: files.length };
  }

  async deleteFilesBatch(actor: AuthenticatedUser, dto: BatchDeleteFilesDto) {
    await this.verifySensitiveDelete(actor, {
      password: dto.password,
      otp: dto.otp,
    });
    const unique = [...new Set(dto.fileIds)];
    const rows = await this.prisma.userPersonalFile.findMany({
      where: { userId: actor.userId, id: { in: unique } },
      select: { id: true, fileUrl: true },
    });
    if (rows.length !== unique.length) {
      throw new BadRequestException('One or more files were not found');
    }
    await this.deactivateStoredUrls(rows.map((row) => row.fileUrl));
    await this.prisma.userPersonalFile.deleteMany({
      where: { userId: actor.userId, id: { in: unique } },
    });
    return { ok: true, deleted: unique.length };
  }

  async updateFile(
    actor: AuthenticatedUser,
    fileId: string,
    dto: UpdatePersonalFileDto,
  ) {
    const row = await this.prisma.userPersonalFile.findFirst({
      where: { id: fileId, userId: actor.userId },
    });
    if (!row) throw new NotFoundException('File not found');

    const nextFolderId = dto.folderId?.trim();
    if (nextFolderId && nextFolderId !== row.folderId) {
      const folder = await this.prisma.userPersonalFolder.findFirst({
        where: { id: nextFolderId, userId: actor.userId },
      });
      if (!folder) throw new NotFoundException('Target folder not found');
    }

    const fileName = dto.fileName?.trim();
    if (dto.fileName != null && !fileName) {
      throw new BadRequestException('File name is required');
    }

    return this.prisma.userPersonalFile.update({
      where: { id: fileId },
      data: {
        ...(fileName ? { fileName } : {}),
        ...(nextFolderId ? { folderId: nextFolderId } : {}),
      },
    });
  }

  async deleteFile(
    actor: AuthenticatedUser,
    fileId: string,
    dto: SensitiveDeleteDto,
  ) {
    await this.verifySensitiveDelete(actor, dto);
    const row = await this.prisma.userPersonalFile.findFirst({
      where: { id: fileId, userId: actor.userId },
    });
    if (!row) throw new NotFoundException('File not found');
    await this.storage.deactivateAssetByUrl(row.fileUrl);
    await this.prisma.userPersonalFile.delete({ where: { id: fileId } });
    return { ok: true };
  }

  async listFiles(actor: AuthenticatedUser, search?: string) {
    return this.prisma.userPersonalFile.findMany({
      where: {
        userId: actor.userId,
        ...(search?.trim()
          ? { fileName: { contains: search.trim(), mode: 'insensitive' } }
          : {}),
      },
      include: {
        folder: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }
}
