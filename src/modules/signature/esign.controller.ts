import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  Req,
  Res,
  UseInterceptors,
  UploadedFile,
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
import {
  CreateDocumentDto,
  SendDocumentDto,
  SubmitSignatureDto,
  DeclineDocumentDto,
  VoidDocumentDto,
  ListDocumentsQueryDto,
  ESignConsentDto,
  AccessCodeDto,
  OtpVerifyDto,
  ExtendExpiryDto,
  DelegateDto,
  RemindSignerDto,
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

  @Post(':token/consent')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record signer consent (ETA 1999 §10)' })
  async recordConsent(
    @Param('token') token: string,
    @Body() dto: ESignConsentDto,
    @Req() req: Request,
  ) {
    return this.esignService.recordConsent(token, dto, req.ip ?? '', req.headers['user-agent'] ?? '');
  }

  @Post(':token/access-code')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify access code' })
  async verifyAccessCode(
    @Param('token') token: string,
    @Body() dto: AccessCodeDto,
    @Req() req: Request,
  ) {
    return this.esignService.verifyAccessCode(token, dto.code, req.ip ?? '');
  }

  @Post(':token/otp/request')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send SMS OTP to signer phone' })
  async requestOtp(@Param('token') token: string) {
    return this.esignService.requestOtp(token);
  }

  @Post(':token/otp/verify')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify SMS OTP code' })
  async verifyOtp(
    @Param('token') token: string,
    @Body() dto: OtpVerifyDto,
    @Req() req: Request,
  ) {
    return this.esignService.verifyOtp(token, dto.code, req.ip ?? '');
  }

  @Post(':token/delegate')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delegate signing to another recipient' })
  async delegate(
    @Param('token') token: string,
    @Body() dto: DelegateDto,
    @Req() req: Request,
  ) {
    return this.esignService.delegate(token, dto, req.ip ?? '');
  }

  @Post()
  @Roles(UserRole.USER)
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
  @Roles(UserRole.USER, UserRole.CLIENT)
  async listDocuments(
    @Query() query: ListDocumentsQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.esignService.listDocuments(query, user.userId);
  }

  @Get(':id')
  @Roles(UserRole.USER, UserRole.CLIENT)
  async getDocument(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.esignService.getDocument(id, user.userId);
  }

  @Post(':id/send')
  @Roles(UserRole.USER, UserRole.CLIENT)
  async sendDocument(
    @Param('id') id: string,
    @Body() dto: SendDocumentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.esignService.sendDocument(id, user.userId, dto.message);
  }

  @Post(':id/void')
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
  @Roles(UserRole.USER, UserRole.CLIENT)
  async sendReminder(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    const senderName = `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim();
    return this.esignService.sendReminder(id, user.userId, senderName);
  }

  @Patch(':id/expiry')
  @Roles(UserRole.USER, UserRole.CLIENT)
  @ApiOperation({ summary: 'Extend document expiry date' })
  async extendExpiry(
    @Param('id') id: string,
    @Body() dto: ExtendExpiryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.esignService.extendExpiry(id, user.userId, dto.expiresAt);
  }

  @Post(':id/remind-signer')
  @Roles(UserRole.USER, UserRole.CLIENT)
  @ApiOperation({ summary: 'Remind a specific signer' })
  async remindSigner(
    @Param('id') id: string,
    @Body() dto: RemindSignerDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const senderName = `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim();
    return this.esignService.remindSigner(id, user.userId, dto.signerId, senderName);
  }

  @Get(':id/download')
  @Roles(UserRole.USER, UserRole.CLIENT)
  async downloadSignedPdf(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser, @Res() res: Response) {
    const { buffer, documentId } = await this.esignService.downloadSignedPdf(id, user.userId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${documentId}_signed.pdf"`);
    res.send(buffer);
  }
}
