import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { UsersService } from './users.service';
import { UpdateProfileDto } from './dto/update-profile.dto';

@ApiTags('Users')
@ApiBearerAuth('access-token')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Current user profile' })
  @ApiResponse({
    status: 200,
    schema: {
      example: {
        success: true,
        message: 'Success',
        data: {
          id: 'usr_1',
          email: 'jane@acme.com',
          role: 'USER',
          clientId: 'clt_1',
          fullName: 'Jane Doe',
          profileCompleted: true,
          isActive: true,
        },
      },
    },
  })
  getMe(@CurrentUser() user: AuthenticatedUser) {
    return this.usersService.getProfile(user.userId);
  }

  @Patch('profile')
  @ApiOperation({
    summary: 'Complete or update profile',
    description:
      'Updates profile fields after onboarding. When all required fields are set, `profileCompleted` becomes `true`.',
  })
  @ApiResponse({
    status: 200,
    schema: {
      example: {
        success: true,
        message: 'Success',
        data: {
          id: 'usr_1',
          email: 'jane@acme.com',
          fullName: 'Jane Doe',
          profileCompleted: true,
          role: 'USER',
          clientId: 'clt_1',
        },
      },
    },
  })
  updateProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.usersService.updateProfile(user.userId, dto);
  }

  @Post('profile-image/upload')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 20_000_000 } }),
  )
  @ApiOperation({ summary: 'Upload profile image to secure storage' })
  uploadProfileImage(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.usersService.uploadProfileImage(user.userId, file);
  }

  @Roles(UserRole.ADMIN)
  @Get()
  @ApiOperation({
    summary: 'List users (platform admin)',
    description: 'Returns up to 500 users across all clients.',
  })
  list() {
    return this.usersService.listAllForAdmin();
  }

  @Roles(UserRole.ADMIN)
  @Delete(':id')
  @ApiOperation({ summary: 'Deactivate user (soft delete)' })
  @ApiParam({ name: 'id', description: 'Target user id' })
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.usersService.softDeleteUser(user, id);
  }
}
