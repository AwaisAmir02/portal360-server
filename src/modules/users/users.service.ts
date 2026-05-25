import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, StoredAssetResourceType, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { StorageService } from '../../storage/storage.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import {
  isPasswordRotationDue,
  passwordDaysRemaining,
  PASSWORD_MAX_AGE_DAYS,
} from '../auth/password-rotation';

const userPublicSelect = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  fullName: true,
  profileImage: true,
  phone: true,
  dateOfBirth: true,
  companySize: true,
  designation: true,
  country: true,
  timezone: true,
  profileCompleted: true,
  isActive: true,
  clientId: true,
  role: true,
  memberKind: true,
  passwordChangedAt: true,
  mustChangePassword: true,
  createdAt: true,
  updatedAt: true,
} as const;

type UserPublicRow = Prisma.UserGetPayload<{ select: typeof userPublicSelect }>;

function decoratePasswordRotation<T extends UserPublicRow>(user: T) {
  const due = isPasswordRotationDue(user);
  return {
    ...user,
    mustChangePassword: due,
    passwordDaysRemaining: passwordDaysRemaining(user),
    passwordMaxAgeDays: PASSWORD_MAX_AGE_DAYS,
  };
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: userPublicSelect,
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    const profileImage = await this.storage.resolveLiveAssetUrl({
      fileUrl: user.profileImage,
      resourceType: StoredAssetResourceType.USER_PROFILE_IMAGE,
      resourceId: userId,
      clientId: user.clientId,
      ownerUserId: userId,
    });
    if (profileImage !== user.profileImage) {
      await this.prisma.user.updateMany({
        where: { id: userId },
        data: { profileImage },
      });
      const refreshed = await this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: userPublicSelect,
      });
      return decoratePasswordRotation(refreshed);
    }
    return decoratePasswordRotation(user);
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const data: Prisma.UserUpdateInput = {};
    const current =
      dto.profileImage !== undefined
        ? await this.prisma.user.findUniqueOrThrow({
            where: { id: userId },
            select: { clientId: true, profileImage: true },
          })
        : null;
    if (dto.fullName !== undefined) {
      data.fullName = dto.fullName.trim();
    }
    if (dto.profileImage !== undefined) {
      const next = dto.profileImage.trim();
      if (!next) {
        data.profileImage = null;
      } else {
        const resolved = await this.storage.resolveInputUrl({
          fileUrl: next,
          fileName: `profile-${userId}.png`,
          clientId: current?.clientId ?? null,
          ownerUserId: userId,
          resourceType: StoredAssetResourceType.USER_PROFILE_IMAGE,
          resourceId: userId,
          scope: 'profile-images',
          cloneExistingAsset: true,
        });
        data.profileImage = resolved.fileUrl;
      }
    }
    if (dto.phone !== undefined) {
      data.phone = dto.phone.trim();
    }
    if (dto.dateOfBirth !== undefined) {
      data.dateOfBirth = dto.dateOfBirth ? new Date(dto.dateOfBirth) : null;
    }
    if (dto.companySize !== undefined) {
      data.companySize = dto.companySize.trim();
    }
    if (dto.designation !== undefined) {
      data.designation = dto.designation.trim();
    }
    if (dto.country !== undefined) {
      data.country = dto.country.trim();
    }
    if (dto.timezone !== undefined) {
      data.timezone = dto.timezone.trim();
    }

    if (Object.keys(data).length === 0) {
      return this.getProfile(userId);
    }

    await this.prisma.user.update({
      where: { id: userId },
      data,
    });
    if (
      dto.profileImage !== undefined &&
      current?.profileImage &&
      current.profileImage !== data.profileImage
    ) {
      await this.storage.deactivateAssetByUrl(current.profileImage);
    }

    const updated = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: userPublicSelect,
    });

    const profileCompleted = this.isProfileComplete(updated);
    if (updated.profileCompleted !== profileCompleted) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { profileCompleted },
      });
      return this.getProfile(userId);
    }

    return decoratePasswordRotation(updated);
  }

  async uploadProfileImage(userId: string, file: Express.Multer.File) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('File is required');
    }
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { clientId: true, profileImage: true },
    });
    const uploaded = await this.storage.uploadBuffer({
      buffer: file.buffer,
      fileName: file.originalname,
      mimeType: file.mimetype || null,
      clientId: user.clientId,
      ownerUserId: userId,
      resourceType: StoredAssetResourceType.USER_PROFILE_IMAGE,
      resourceId: userId,
      metadata: { source: 'multipart-upload' },
      scope: 'profile-images',
    });
    await this.prisma.user.update({
      where: { id: userId },
      data: { profileImage: uploaded.fileUrl },
    });
    await this.storage.deactivateAssetByUrl(user.profileImage);
    return this.getProfile(userId);
  }

  private isProfileComplete(u: {
    fullName: string | null;
    phone: string | null;
    dateOfBirth: Date | null;
    companySize: string | null;
    designation: string | null;
    country: string | null;
    timezone: string | null;
  }): boolean {
    return !!(
      u.fullName?.trim() &&
      u.phone?.trim() &&
      u.dateOfBirth &&
      u.companySize?.trim() &&
      u.designation?.trim() &&
      u.country?.trim() &&
      u.timezone?.trim()
    );
  }

  async listAllForAdmin() {
    const users = await this.prisma.user.findMany({
      select: userPublicSelect,
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    return users.map(decoratePasswordRotation);
  }

  async softDeleteUser(actor: AuthenticatedUser, targetId: string) {
    if (actor.role !== UserRole.ADMIN) {
      throw new ForbiddenException('Admin only');
    }
    if (actor.userId === targetId) {
      throw new ForbiddenException('You cannot delete your own account');
    }
    const target = await this.prisma.user.findUnique({
      where: { id: targetId },
    });
    if (!target) {
      throw new NotFoundException('User not found');
    }
    await this.prisma.user.update({
      where: { id: targetId },
      data: { isActive: false },
    });
    return { deactivated: true, id: targetId };
  }
}
