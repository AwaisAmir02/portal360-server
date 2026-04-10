import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiOkResponse,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { IntegrationProvider, UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { EnqueueIntegrationSyncDto } from './dto/enqueue-integration-sync.dto';
import { SyncedDataPageDto } from './mapping/dto/integration-sync-response.dto';
import { IntegrationsService } from './integrations.service';

function parseProviderParam(raw: string): IntegrationProvider {
  const p = raw.toUpperCase();
  if (
    p === 'XERO' ||
    p === 'MYOB' ||
    p === 'QUICKBOOKS' ||
    p === 'GMAIL' ||
    p === 'OUTLOOK'
  ) {
    return p as IntegrationProvider;
  }
  throw new BadRequestException(
    `Invalid provider: ${raw} (use XERO, MYOB, QUICKBOOKS, GMAIL, or OUTLOOK)`,
  );
}

@ApiTags('Integrations')
@ApiBearerAuth('access-token')
@Controller('integrations')
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Roles(UserRole.USER)
  @Get()
  @ApiOperation({
    summary: 'List integration connections for current client (no secrets)',
  })
  @ApiResponse({ status: 200, description: 'Connections returned' })
  list(@CurrentUser() actor: AuthenticatedUser) {
    return this.integrations.listForClient(actor);
  }

  @Roles(UserRole.USER)
  @Get('synced-data')
  @ApiOperation({
    summary:
      'List synced external records (paginated). Each row includes `payload` (raw) and `summary` (normalized label/status/amount for UI).',
  })
  @ApiQuery({ name: 'provider', required: true, example: 'XERO' })
  @ApiQuery({ name: 'resourceType', required: true, example: 'Contacts' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'pageSize', required: false, example: 50 })
  @ApiQuery({ name: 'q', required: false, example: 'acme' })
  @ApiQuery({
    name: 'sortBy',
    required: false,
    enum: ['updatedAt', 'label', 'status', 'amount'],
  })
  @ApiQuery({ name: 'sortDir', required: false, enum: ['asc', 'desc'] })
  @ApiOkResponse({
    type: SyncedDataPageDto,
    description: 'Paged synced records with summary + optional typed detail',
  })
  listSyncedData(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('provider') providerRaw: string,
    @Query('resourceType') resourceType: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('q') q?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortDir') sortDir?: string,
  ) {
    if (!resourceType?.trim()) {
      throw new BadRequestException('Query parameter resourceType is required');
    }
    const p = parseProviderParam(providerRaw ?? '');
    if (p === 'GMAIL' || p === 'OUTLOOK') {
      throw new BadRequestException(
        'Synced external records are not available for Gmail or Outlook.',
      );
    }
    return this.integrations.listSyncedRecords(
      actor,
      p,
      resourceType.trim(),
      page ? Number.parseInt(page, 10) || 1 : 1,
      pageSize ? Number.parseInt(pageSize, 10) || 50 : 50,
      {
        q: q?.trim() || undefined,
        sortBy:
          sortBy === 'label' ||
          sortBy === 'status' ||
          sortBy === 'amount' ||
          sortBy === 'updatedAt'
            ? sortBy
            : undefined,
        sortDir: sortDir === 'asc' || sortDir === 'desc' ? sortDir : undefined,
      },
    );
  }

  @Roles(UserRole.USER)
  @Delete(':provider')
  @ApiOperation({ summary: 'Disconnect an integration for the current client' })
  @ApiParam({
    name: 'provider',
    enum: ['XERO', 'MYOB', 'QUICKBOOKS', 'GMAIL', 'OUTLOOK'],
  })
  @ApiResponse({ status: 200, description: 'Disconnect result' })
  disconnect(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('provider') provider: string,
  ) {
    return this.integrations.disconnect(actor, parseProviderParam(provider));
  }

  @Roles(UserRole.USER)
  @Post(':provider/sync')
  @ApiOperation({
    summary:
      'Run accounting sync: queues a BullMQ job when Redis is configured; otherwise runs a full sync inline (same as post-OAuth).',
  })
  @ApiParam({ name: 'provider', enum: ['XERO', 'MYOB', 'QUICKBOOKS'] })
  @ApiBody({ type: EnqueueIntegrationSyncDto, required: false })
  @ApiResponse({
    status: 200,
    description:
      '`queued: true` when a worker job was added; `ranInline: true` when sync completed in this process (no Redis).',
  })
  enqueueSync(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('provider') provider: string,
    @Body() body: EnqueueIntegrationSyncDto,
  ) {
    const p = parseProviderParam(provider);
    if (p === 'GMAIL' || p === 'OUTLOOK') {
      throw new BadRequestException(
        'Background sync is not used for Gmail or Outlook (use mailbox send API instead).',
      );
    }
    const jobType = body?.jobType ?? 'full';
    return this.integrations.enqueueSync(actor, p, jobType, {
      resourceScope: body?.resourceScope?.trim() || undefined,
      cursorCheckpoint: body?.cursorCheckpoint?.trim() || undefined,
    });
  }
}
