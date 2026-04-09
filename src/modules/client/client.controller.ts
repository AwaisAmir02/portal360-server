import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { ClientService } from './client.service';
import { CreateClientDto } from './dto/create-client.dto';
import { UpdateClientDto } from './dto/update-client.dto';

@ApiTags('Client')
@ApiBearerAuth('access-token')
@Controller('client')
export class ClientController {
  constructor(private readonly clientService: ClientService) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('me')
  @ApiOperation({
    summary: 'Current client (tenant)',
    description:
      'Returns the **Client** record for the authenticated tenant (USER or CLIENT roles).',
  })
  @ApiResponse({
    status: 200,
    description: 'Client with subscription',
    schema: {
      example: {
        success: true,
        message: 'Success',
        data: {
          id: 'clt_1',
          name: 'Acme Inc',
          slug: 'acme-inc',
          ownerId: 'usr_owner',
          subscription: { status: 'TRIALING', plan: { code: 'free' } },
        },
      },
    },
  })
  getMe(@CurrentUser() user: AuthenticatedUser) {
    return this.clientService.getMe(user);
  }

  @Roles(UserRole.USER)
  @Patch()
  @ApiOperation({
    summary: 'Update company (tenant) details',
    description:
      'Only the **USER** (tenant owner) can update organization branding and metadata.',
  })
  @ApiResponse({ status: 200, description: 'Client updated' })
  update(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateClientDto) {
    return this.clientService.updateCompany(user, dto);
  }

  @Roles(UserRole.USER)
  @Post('logo/upload')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 20_000_000 } }),
  )
  @ApiOperation({
    summary: 'Upload company logo to secure storage',
  })
  uploadLogo(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.clientService.uploadLogo(user, file);
  }

  @Roles(UserRole.USER)
  @Post('create')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create client for owner',
    description:
      'Use when a **USER** exists without a `clientId` (recovery path). Normal signups use **POST /auth/register**.',
  })
  @ApiResponse({
    status: 201,
    description: 'Client created and linked',
  })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateClientDto) {
    return this.clientService.create(user, dto);
  }
}
