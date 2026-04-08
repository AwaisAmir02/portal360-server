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
import { CommunicationService } from './communication.service';
import { AddFolderMemberDto } from './dto/add-folder-member.dto';
import { CreateCommunicationFileDto } from './dto/create-communication-file.dto';
import { CreateFolderDto } from './dto/create-folder.dto';
import { UpdateCommunicationFolderDto } from './dto/update-folder.dto';

@ApiTags('File Center')
@ApiBearerAuth('access-token')
@Controller('communication')
export class CommunicationController {
  constructor(private readonly communication: CommunicationService) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('folders')
  @ApiOperation({
    summary: 'List communication folders for the current client',
  })
  listFolders(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('entityId') entityId?: string,
  ) {
    return this.communication.listFolders(actor, entityId);
  }

  @Roles(UserRole.USER)
  @Post('folders')
  @ApiOperation({ summary: 'Create a folder' })
  createFolder(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateFolderDto,
  ) {
    return this.communication.createFolder(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('folders/:folderId')
  @ApiOperation({ summary: 'Folder detail (members, creator, file count)' })
  getFolder(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
  ) {
    return this.communication.getFolderDetail(actor, folderId);
  }

  @Roles(UserRole.USER)
  @Patch('folders/:folderId')
  @ApiOperation({ summary: 'Update folder name / description' })
  updateFolder(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
    @Body() dto: UpdateCommunicationFolderDto,
  ) {
    return this.communication.updateFolder(actor, folderId, dto);
  }

  @Roles(UserRole.USER)
  @Delete('folders/:folderId')
  @ApiOperation({ summary: 'Archive folder (soft delete / isActive=false)' })
  archiveFolder(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
  ) {
    return this.communication.archiveFolder(actor, folderId);
  }

  @Roles(UserRole.USER)
  @Post('folders/:folderId/members')
  @ApiOperation({ summary: 'Add or update a folder member' })
  addMember(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
    @Body() dto: AddFolderMemberDto,
  ) {
    return this.communication.addMember(actor, folderId, dto);
  }

  @Roles(UserRole.USER)
  @Delete('folders/:folderId/members/:userId')
  @ApiOperation({ summary: 'Remove a folder member' })
  removeMember(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
    @Param('userId') userId: string,
  ) {
    return this.communication.removeMember(actor, folderId, userId);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('folders/:folderId/files')
  @ApiOperation({ summary: 'List files in a folder' })
  listFiles(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
  ) {
    return this.communication.listFiles(actor, folderId);
  }

  @Roles(UserRole.USER)
  @Post('folders/:folderId/files')
  @ApiOperation({
    summary: 'Register a file (metadata + URL; upload elsewhere)',
  })
  addFile(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
    @Body() dto: CreateCommunicationFileDto,
  ) {
    return this.communication.addFile(actor, folderId, dto);
  }

  @Roles(UserRole.USER)
  @Post('folders/:folderId/files/upload')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 50_000_000 } }),
  )
  @ApiOperation({
    summary: 'Upload a file directly into a shared communication folder',
  })
  uploadFile(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.communication.uploadFile(actor, folderId, file);
  }

  @Roles(UserRole.USER)
  @Delete('folders/:folderId/files/:fileId')
  @ApiOperation({
    summary: 'Remove file metadata row (does not delete remote blob)',
  })
  removeFile(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('folderId') folderId: string,
    @Param('fileId') fileId: string,
  ) {
    return this.communication.removeFile(actor, folderId, fileId);
  }
}
