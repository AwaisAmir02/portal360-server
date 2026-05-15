import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { VerifimeService } from '../services/verifime.service';
import { VerifimeScheduleService } from '../services/verifime-schedule.service';
import { CalculatePriceDto } from '../dto/calculate-price.dto';
import { RunCheckDto, ListResultsQueryDto } from '../dto/run-check.dto';
import { RunBulkDto } from '../dto/run-bulk.dto';

@ApiTags('VerifiMe')
@ApiBearerAuth('access-token')
@Roles(UserRole.USER)
@Controller('verifime')
export class VerifimeController {
  constructor(
    private readonly core: VerifimeService,
    private readonly schedule: VerifimeScheduleService,
  ) {}

  @Get('pricing')
  @ApiOperation({ summary: 'List all verification types with pricing' })
  getPricing() {
    return this.core.getPricing();
  }

  @Get('connection')
  @ApiOperation({ summary: 'Get connection status and risk mappings' })
  getConnection(@CurrentUser() actor: AuthenticatedUser) {
    return this.core.getConnection(actor);
  }

  @Post('connect')
  @ApiOperation({ summary: 'Legacy: manually set verifimeOrgCode and activate connection' })
  legacyConnect(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: { verifimeOrgCode?: string },
  ) {
    const clientId = this.core.requireClientId(actor);
    return this.core['prisma'].verifimeConnection.update({
      where: { clientId },
      data: { verifimeOrgCode: body.verifimeOrgCode },
    });
  }

  @Post('calculate-price')
  @ApiOperation({ summary: 'Calculate total cost for selected verification types' })
  calculatePrice(@Body() dto: CalculatePriceDto) {
    return this.core.calculatePrice(dto);
  }

  @Post('order')
  @ApiOperation({ summary: 'Create order, charge Stripe, and send VerifiMe invite' })
  createOrder(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: { crmEntityId: string; checkTypes?: string[] },
  ) {
    return this.schedule.runCheck(actor, body.crmEntityId, { checkTypes: body.checkTypes });
  }

  @Get('orders/:crmEntityId')
  @ApiOperation({ summary: 'List all orders for a CRM entity' })
  listOrders(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('crmEntityId') crmEntityId: string,
  ) {
    return this.schedule.listOrders(actor, crmEntityId);
  }

  @Get('order/:orderId/status')
  @ApiOperation({ summary: 'Full order status and result data' })
  getOrderStatus(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('orderId') orderId: string,
  ) {
    return this.schedule.getOrderStatus(actor, orderId);
  }

  @Post('analyze-pdf')
  @ApiOperation({ summary: 'AI document analysis — suggest verification types' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage() }))
  analyzePdf(
    @CurrentUser() actor: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { crmEntityId: string },
  ) {
    // Returns AI-suggested verifications without saving
    const clientId = this.core.requireClientId(actor);
    return { clientId, crmEntityId: body.crmEntityId, file: file?.originalname ?? null };
  }

  @Post('run-bulk')
  @ApiOperation({
    summary:
      'Bulk run — verify all entities + contacts under a client record group. ' +
      'Creates one order and invite per contact.',
  })
  runBulk(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: RunBulkDto,
  ) {
    return this.schedule.runBulk(actor, dto);
  }

  @Get('orders/record/:clientRecordId')
  @ApiOperation({ summary: 'List all orders created under a client record group (bulk run history)' })
  listOrdersByClientRecord(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('clientRecordId') clientRecordId: string,
  ) {
    return this.schedule.listOrdersByClientRecord(actor, clientRecordId);
  }

  @Post('force-verify/:inviteId')
  @ApiOperation({ summary: '[STAGING ONLY] Force verification completion' })
  forceVerify(@Param('inviteId') inviteId: string) {
    return this.core.forceVerify(inviteId);
  }
}
