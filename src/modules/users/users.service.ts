import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { UpdateProfileDto } from './dto/update-profile.dto';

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
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: userPublicSelect,
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return user;
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const data: Prisma.UserUpdateInput = {};
    if (dto.fullName !== undefined) {
      data.fullName = dto.fullName.trim();
    }
    if (dto.profileImage !== undefined) {
      data.profileImage = dto.profileImage.trim();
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

    return updated;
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
    return this.prisma.user.findMany({
      select: userPublicSelect,
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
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
