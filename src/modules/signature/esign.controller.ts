import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Query,
  Req,
  Res,
  UseInterceptors,
  UploadedFile,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Request, Response } from 'express';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiConsumes,
  ApiParam,
} from '@nestjs/swagger';

import { ESignService } from './esign.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import {
  CreateDocumentDto,
  SendDocumentDto,
  SubmitSignatureDto,
  DeclineDocumentDto,
  VoidDocumentDto,
  ListDocumentsQueryDto,
} from './dto/esign.dto';

import type { AuthenticatedUser } from 'src/common/interfaces/authenticated-user.interface';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Public } from 'src/common/decorators/public.decorator';
import { UserRole } from '@prisma/client';

@ApiTags('eSign')
@ApiBearerAuth('access-token')
@Controller('esign')
export class ESignController {
  constructor(private readonly esignService: ESignService) {}

  @Get('sign/:token')
  @Public()
  @ApiOperation({ summary: 'Get public signing info by token (no auth)' })
  @ApiParam({ name: 'token', description: 'JWT signer token from email link' })
  async getPublicSigningInfo(@Param('token') token: string, @Req() req: Request) {
    const ip = req.ip ?? '';
    return this.esignService.getPublicSigningInfo(token, ip);
  }

  @Post(':token/sign')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit signature for a document (no auth)' })
  async submitSignature(
    @Param('token') token: string,
    @Body() dto: SubmitSignatureDto,
    @Req() req: Request,
  ) {
    const ip = req.ip ?? '';
    const userAgent = req.headers['user-agent'] ?? '';
    return this.esignService.submitSignature(token, dto, ip, userAgent);
  }

  @Post(':token/decline')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Decline to sign a document (no auth)' })
  async declineDocument(
    @Param('token') token: string,
    @Body() dto: DeclineDocumentDto,
    @Req() req: Request,
  ) {
    const ip = req.ip ?? '';
    return this.esignService.declineDocument(token, dto.reason ?? '', ip);
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  @Roles(UserRole.USER, UserRole.CLIENT)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create eSign document (upload PDF)' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('pdf', {
      storage: memoryStorage(),
      limits: { fileSize: 20 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        if (file.mimetype === 'application/pdf') return cb(null, true);
        cb(new Error('Only PDF files are allowed'), false);
      },
    }),
  )
  async createDocument(
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: CreateDocumentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.esignService.createDocument(
      dto,
      file,
      user.userId,
      user.clientId ?? ''
    );
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  @Roles(UserRole.USER, UserRole.CLIENT)
  async listDocuments(
    @Query() query: ListDocumentsQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.esignService.listDocuments(query, user.userId);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @Roles(UserRole.USER, UserRole.CLIENT)
  async getDocument(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.esignService.getDocument(id, user.userId);
  }

  @Post(':id/send')
  @UseGuards(JwtAuthGuard)
  @Roles(UserRole.USER, UserRole.CLIENT)
  async sendDocument(
    @Param('id') id: string,
    @Body() dto: SendDocumentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.esignService.sendDocument(id, user.userId, dto.message);
  }

  @Post(':id/void')
  @UseGuards(JwtAuthGuard)
  @Roles(UserRole.USER, UserRole.CLIENT)
  async voidDocument(
    @Param('id') id: string,
    @Body() dto: VoidDocumentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.esignService.voidDocument(
      id,
      user.userId,
      user.email,
      user.firstName ?? '',
      user.lastName ?? '',
      dto.reason,
    );
  }

  @Post(':id/remind')
  @UseGuards(JwtAuthGuard)
  @Roles(UserRole.USER, UserRole.CLIENT)
  async sendReminder(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    const senderName = `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim();
    return this.esignService.sendReminder(id, user.userId, senderName);
  }

  @Get(':id/download')
  @UseGuards(JwtAuthGuard)
  @Roles(UserRole.USER, UserRole.CLIENT)
  async downloadSignedPdf(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser, @Res() res: Response) {
    const { buffer, documentId } = await this.esignService.downloadSignedPdf(id, user.userId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${documentId}_signed.pdf"`);
    res.send(buffer);
  }
}