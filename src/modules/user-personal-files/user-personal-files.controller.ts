import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { BatchCreatePersonalFilesDto } from './dto/batch-create-personal-files.dto';
import { BatchDeleteFilesDto } from './dto/batch-delete-files.dto';
import { CreatePersonalFileDto } from './dto/create-personal-file.dto';
import { CreateShareLinkDto } from './dto/create-share-link.dto';
import { CreatePersonalFolderDto } from './dto/create-personal-folder.dto';
import { MovePersonalFolderDto } from './dto/move-personal-folder.dto';
import { SensitiveDeleteDto } from './dto/sensitive-delete.dto';
import { UpdatePersonalFileDto } from './dto/update-personal-file.dto';
import { UpdatePersonalFolderDto } from './dto/update-personal-folder.dto';
import { UserPersonalFilesService } from './user-personal-files.service';

@ApiTags('User File Center')
@ApiBearerAuth('access-token')
@Controller('user-personal')
export class UserPersonalFilesController {
  constructor(private readonly svc: UserPersonalFilesService) {}

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Get('workspace')
  @ApiOperation({
    summary: 'Personal folders + files (flat lists for tree UI)',
  })
  workspace(@CurrentUser() actor: AuthenticatedUser) {
    return this.svc.getWorkspace(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Get('storage-usage')
  @ApiOperation({
    summary:
      'File Center storage vs plan (lightweight; use in shell / tasks header)',
  })
  storageUsage(@CurrentUser() actor: AuthenticatedUser) {
    return this.svc.getStorageUsageSnapshot(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Post('folders')
  @ApiOperation({ summary: 'Create folder (optional parent)' })
  createFolder(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreatePersonalFolderDto,
  ) {
    return this.svc.createFolder(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Patch('folders/:folderId')
  @ApiOperation({ summary: 'Rename, color, tags, favorite' })
  updateFolder(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
    @Body() dto: UpdatePersonalFolderDto,
  ) {
    return this.svc.updateFolder(actor, folderId, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Post('folders/:folderId/move')
  @ApiOperation({ summary: 'Move folder (drag-drop)' })
  moveFolder(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
    @Body() dto: MovePersonalFolderDto,
  ) {
    return this.svc.moveFolder(actor, folderId, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Post('folders/:folderId/duplicate')
  @ApiOperation({ summary: 'Deep copy folder tree (copy/paste)' })
  duplicateFolder(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
  ) {
    return this.svc.duplicateFolder(actor, folderId);
  }

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Delete('folders/:folderId')
  @ApiOperation({
    summary:
      'Delete folder tree (requires password or OTP from POST send-delete-otp)',
  })
  deleteFolder(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
    @Body() dto: SensitiveDeleteDto,
  ) {
    return this.svc.deleteFolder(actor, folderId, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Post('folders/:folderId/files')
  @ApiOperation({
    summary: 'Register a file (metadata + URL; upload to storage separately)',
  })
  createFile(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
    @Body() dto: CreatePersonalFileDto,
  ) {
    return this.svc.createFile(actor, folderId, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Post('folders/:folderId/files/upload')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 50_000_000 } }),
  )
  @ApiOperation({
    summary: 'Upload a personal file directly to secure Azure storage',
  })
  uploadFile(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.svc.uploadFile(actor, folderId, file);
  }

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Post('folders/:folderId/files/batch')
  @ApiOperation({ summary: 'Register multiple files (metadata + URLs)' })
  createFilesBatch(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
    @Body() dto: BatchCreatePersonalFilesDto,
  ) {
    return this.svc.createFilesBatch(actor, folderId, dto.files);
  }

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Post('files/batch-delete')
  @ApiOperation({
    summary: 'Delete multiple files after password or OTP verification',
  })
  deleteFilesBatch(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: BatchDeleteFilesDto,
  ) {
    return this.svc.deleteFilesBatch(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Post('files/:fileId/share')
  @ApiOperation({
    summary:
      'Create a time-limited share token (optional password). Hosted URLs only.',
  })
  createShareLink(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('fileId') fileId: string,
    @Body() dto: CreateShareLinkDto,
  ) {
    return this.svc.createShareLink(actor, fileId, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Patch('files/:fileId')
  @ApiOperation({ summary: 'Rename a file or move it to another folder' })
  updateFile(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('fileId') fileId: string,
    @Body() dto: UpdatePersonalFileDto,
  ) {
    return this.svc.updateFile(actor, fileId, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Delete('files/:fileId')
  @ApiOperation({ summary: 'Delete file row (requires password or OTP)' })
  deleteFile(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('fileId') fileId: string,
    @Body() dto: SensitiveDeleteDto,
  ) {
    return this.svc.deleteFile(actor, fileId, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Post('send-delete-otp')
  @ApiOperation({ summary: 'Email a 6-digit code for delete confirmation' })
  sendDeleteOtp(@CurrentUser() actor: AuthenticatedUser) {
    return this.svc.sendDeleteOtp(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
  @Get('files')
  @ApiOperation({ summary: 'Flat list of all personal files (for attachment picker); optional ?q= search' })
  listFiles(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('q') q?: string,
  ) {
    return this.svc.listFiles(actor, q);
  }
}
