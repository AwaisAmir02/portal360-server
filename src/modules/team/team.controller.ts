import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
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
import { CreateTeamMemberDto } from './dto/create-team-member.dto';
import { InviteTeamDto } from './dto/invite-team.dto';
import { TeamService } from './team.service';

@ApiTags('Team')
@ApiBearerAuth('access-token')
@Controller('team')
export class TeamController {
  constructor(private readonly teamService: TeamService) {}

  @Roles(UserRole.USER)
  @Post('invite')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Invite team member',
    description:
      'Email-only invite flow. Optional **memberKind**: `STAFF` (internal team) or `CLIENT_PORTAL` (external client portal user); same JWT role `CLIENT`. For direct account creation, use **POST /team/members**.',
  })
  @ApiResponse({
    status: 201,
    schema: {
      example: {
        success: true,
        message: 'Success',
        data: {
          invited: true,
          email: 'teammate@acme.com',
          expiresAt: '2025-01-01T00:00:00.000Z',
        },
      },
    },
  })
  invite(@CurrentUser() user: AuthenticatedUser, @Body() dto: InviteTeamDto) {
    return this.teamService.invite(user, dto);
  }

  @Roles(UserRole.USER)
  @Post('members')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create CLIENT team member directly',
    description:
      'Owner creates a CLIENT user under same clientId without invite token flow. Supports email, password, and optional profile fields.',
  })
  @ApiResponse({ status: 201, description: 'Member created' })
  createMember(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTeamMemberDto,
  ) {
    return this.teamService.createMember(user, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('members')
  @ApiOperation({
    summary: 'List users in the current client',
    description:
      'Forbidden for **CLIENT_PORTAL** accounts — portal users cannot enumerate the team.',
  })
  @ApiResponse({ status: 200, description: 'Member list' })
  members(@CurrentUser() user: AuthenticatedUser) {
    return this.teamService.listMembers(user);
  }

  @Roles(UserRole.USER)
  @Delete(':id')
  @ApiOperation({ summary: 'Remove a CLIENT team member' })
  @ApiParam({
    name: 'id',
    description: 'User id of the team member (CLIENT role)',
  })
  @ApiResponse({ status: 200, description: 'Member removed' })
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.teamService.removeMember(user, id);
  }
}
