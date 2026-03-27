import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { TenantMemberKind, UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { assertNotClientPortal } from '../../common/utils/tenant-member-policy.util';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { QUEUE_EMAIL, QUEUE_NOTIFICATION } from '../../queue/queue.constants';
import type { EmailJobData } from '../../queue/processors/email.processor';
import type { NotificationJobData } from '../../queue/processors/notification.processor';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { CreateTeamMemberDto } from './dto/create-team-member.dto';
import { InviteTeamDto } from './dto/invite-team.dto';

@Injectable()
export class TeamService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly planLimits: PlanLimitsService,
    @InjectQueue(QUEUE_EMAIL) private readonly emailQueue: Queue<EmailJobData>,
    @InjectQueue(QUEUE_NOTIFICATION)
    private readonly notificationQueue: Queue<NotificationJobData>,
  ) {}

  async invite(actor: AuthenticatedUser, dto: InviteTeamDto) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException(
        'Only the client owner can invite team members',
      );
    }
    if (!actor.clientId) {
      throw new ForbiddenException('No client context');
    }

    const email = dto.email.trim().toLowerCase();
    const existingUser = await this.prisma.user.findUnique({
      where: { email },
    });
    if (existingUser) {
      throw new ConflictException('A user with this email already exists');
    }

    const expiresAt = new Date();
    expiresAt.setUTCDate(expiresAt.getUTCDate() + 7);
    const token = randomUUID();
    const memberKind = dto.memberKind ?? TenantMemberKind.STAFF;

    await this.prisma.teamInvite.upsert({
      where: {
        clientId_email: { clientId: actor.clientId, email },
      },
      create: {
        email,
        clientId: actor.clientId,
        invitedById: actor.userId,
        memberKind,
        token,
        expiresAt,
      },
      update: {
        token,
        expiresAt,
        invitedById: actor.userId,
        memberKind,
      },
    });

    await this.emailQueue.add('team_invite', {
      to: email,
      subject: 'You are invited to Portal360',
      template: 'team_invite',
      payload: { inviteToken: token, clientId: actor.clientId },
    });

    await this.notificationQueue.add('invite_sent', {
      title: 'Invitation sent',
      body: `Invite queued for ${email}`,
      clientId: actor.clientId,
      userId: actor.userId,
      meta: { email },
    });

    return { invited: true, email, expiresAt };
  }

  async createMember(actor: AuthenticatedUser, dto: CreateTeamMemberDto) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException(
        'Only the client owner can create team members',
      );
    }
    if (!actor.clientId) {
      throw new ForbiddenException('No client context');
    }
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('A user with this email already exists');
    }
    await this.planLimits.assertCanCreateUser(actor.clientId);
    const passwordHash = await bcrypt.hash(dto.password, 12);
    const memberKind = dto.memberKind ?? TenantMemberKind.STAFF;
    const member = await this.prisma.user.create({
      data: {
        email,
        passwordHash,
        role: UserRole.CLIENT,
        memberKind,
        clientId: actor.clientId,
        fullName: dto.fullName?.trim(),
        phone: dto.phone?.trim(),
        designation: dto.designation?.trim(),
        companySize: dto.companySize?.trim(),
        country: dto.country?.trim(),
        timezone: dto.timezone?.trim(),
        dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : undefined,
        profileImage: dto.profileImage?.trim(),
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        designation: true,
        companySize: true,
        country: true,
        timezone: true,
        dateOfBirth: true,
        profileImage: true,
        profileCompleted: true,
        role: true,
        memberKind: true,
        clientId: true,
        createdAt: true,
      },
    });
    return member;
  }

  async listMembers(actor: AuthenticatedUser) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'Client portal accounts cannot list team members',
    );
    if (!actor.clientId) {
      throw new ForbiddenException('No client context');
    }
    return this.prisma.user.findMany({
      where: { clientId: actor.clientId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        fullName: true,
        role: true,
        memberKind: true,
        isActive: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async removeMember(actor: AuthenticatedUser, memberUserId: string) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException(
        'Only the client owner can remove team members',
      );
    }
    if (!actor.clientId) {
      throw new ForbiddenException('No client context');
    }
    if (memberUserId === actor.userId) {
      throw new ForbiddenException(
        'You cannot remove yourself via this endpoint',
      );
    }

    const client = await this.prisma.client.findUnique({
      where: { id: actor.clientId },
    });
    if (!client) {
      throw new NotFoundException('Client not found');
    }

    const target = await this.prisma.user.findFirst({
      where: { id: memberUserId, clientId: actor.clientId },
    });
    if (!target) {
      throw new NotFoundException('Team member not found');
    }
    if (target.id === client.ownerId) {
      throw new ForbiddenException('Cannot remove the client owner');
    }
    if (target.role !== UserRole.CLIENT) {
      throw new ForbiddenException(
        'Only CLIENT (team member) accounts can be removed here',
      );
    }

    await this.prisma.user.delete({ where: { id: memberUserId } });
    return { removed: true, id: memberUserId };
  }
}
