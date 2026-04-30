import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { VerifimeService } from './verifime.service';
import { ConnectVerifimeDto } from './dto/connect-verifime.dto';
import { CalculatePriceDto } from './dto/calculate-price.dto';
import { CreateOrderDto } from './dto/create-order.dto';
import { SaveSelectionDto } from './dto/save-selection.dto';

@ApiTags('VerifiMe — KYC/AML')
@Controller('verifime')
export class VerifimeController {
  constructor(private readonly verifimeService: VerifimeService) {}

  @Get('pricing')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({ summary: 'Get all verification types with current pricing' })
  getPricing() {
    return this.verifimeService.getPricing();
  }

  @Get('connection')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({ summary: 'Check if VerifiMe is connected for this organisation' })
  getConnection(@CurrentUser() actor: AuthenticatedUser) {
    return this.verifimeService.getConnection(actor);
  }

  @Post('connect')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({ summary: 'Connect VerifiMe to this organisation' })
  connectVerifiMe(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: ConnectVerifimeDto,
  ) {
    return this.verifimeService.connectVerifiMe(actor, dto);
  }

  @Post('calculate-price')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({ summary: 'Calculate total cost for selected verification types' })
  calculatePrice(@Body() dto: CalculatePriceDto) {
    return this.verifimeService.calculatePrice(dto);
  }

  @Post('order')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({ summary: 'Create order, charge via SaaS Admin, and send VerifiMe invite' })
  createOrder(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateOrderDto,
  ) {
    return this.verifimeService.createOrder(actor, dto);
  }

  @Get('orders/:crmEntityId')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({ summary: 'Get all VerifiMe orders for a CRM entity' })
  getClientOrders(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('crmEntityId') crmEntityId: string,
  ) {
    return this.verifimeService.getClientOrders(actor, crmEntityId);
  }

  @Get('order/:orderId/status')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({ summary: 'Get status of a specific VerifiMe order' })
  getOrderStatus(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('orderId') orderId: string,
  ) {
    return this.verifimeService.getOrderStatus(actor, orderId);
  }

  @Post('analyze-pdf')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({ summary: 'AI analyses uploaded PDF and suggests verification types' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('document', {
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  analyzePdf(@UploadedFile() file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('No document uploaded');
    }
    return this.verifimeService.analyzePdf(file.buffer, file.originalname);
  }

  @Post('save-selection')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({ summary: 'Save user verification selection after AI suggestion' })
  saveSelection(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: SaveSelectionDto,
  ) {
    return this.verifimeService.saveSelection(actor, dto);
  }

  @Public()
  @SkipThrottle()
  @Post('webhook')
  @ApiOperation({ summary: 'VerifiMe webhook (public — HMAC verified internally)' })
  handleWebhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers() headers: Record<string, string>,
    @Body() body: Record<string, unknown>,
  ) {
    if (!req.rawBody) {
      throw new BadRequestException('Raw body required for webhook verification');
    }
    return this.verifimeService.handleWebhook(req.rawBody, headers, body);
  }
}
