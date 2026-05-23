import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import {
  StoredAssetResourceType,
  TenantMemberKind,
  UserRole,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { assertNotClientPortal } from '../../common/utils/tenant-member-policy.util';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { WorkspacePresenceService } from '../../common/services/workspace-presence.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { QUEUE_EMAIL } from '../../queue/queue.constants';
import type { EmailJobData } from '../../queue/processors/email.processor';
import { StorageService } from '../../storage/storage.service';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { CreateTeamMemberDto } from './dto/create-team-member.dto';
import { InviteTeamDto } from './dto/invite-team.dto';

@Injectable()
export class TeamService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly planLimits: PlanLimitsService,
    private readonly redis: RedisService,
    private readonly presence: WorkspacePresenceService,
    private readonly storage: StorageService,
    @InjectQueue(QUEUE_EMAIL) private readonly emailQueue: Queue<EmailJobData>,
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

    await this.planLimits.assertCanCreateUser(actor.clientId);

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
      payload: { inviteToken: token },
      clientId: actor.clientId,
    });

    await this.redis.publishWs({
      event: 'invite_sent',
      clientId: actor.clientId,
      userId: actor.userId,
      payload: {
        title: 'Invitation sent',
        body: `Invite queued for ${email}`,
        event: 'invite_sent',
        meta: { email },
      },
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
    let profileImage: string | undefined;
    if (dto.profileImage?.trim()) {
      const resolved = await this.storage.resolveInputUrl({
        fileUrl: dto.profileImage.trim(),
        fileName: `${email}-profile.png`,
        clientId: actor.clientId,
        ownerUserId: actor.userId,
        resourceType: StoredAssetResourceType.TEAM_MEMBER_PROFILE_IMAGE,
        scope: 'team-profile-images',
        cloneExistingAsset: true,
      });
      profileImage = resolved.fileUrl;
    }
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
        profileImage,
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
    if (member.profileImage) {
      const assetId = this.storage.assetIdFromUrl(member.profileImage);
      if (assetId) {
        await this.storage.attachResource(assetId, member.id);
      }
    }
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
    const members = await this.prisma.user.findMany({
      where: { clientId: actor.clientId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        fullName: true,
        profileImage: true,
        role: true,
        memberKind: true,
        isActive: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });
    const statuses = this.presence.getStatuses(
      actor.clientId,
      members.map((member) => member.id),
    );
    return members.map((member) => ({
      ...member,
      presenceStatus: statuses[member.id] ?? 'offline',
    }));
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
