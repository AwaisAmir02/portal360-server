import { ForbiddenException } from '@nestjs/common';
import { TenantMemberKind, UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface';
import type { PrismaService } from '../../prisma/prisma.service';

/**
 * Resolves tenant member kind for CLIENT users (JWT first, then DB if missing — stale tokens).
 */
export async function resolveTenantMemberKind(
  actor: AuthenticatedUser,
  prisma: PrismaService,
): Promise<TenantMemberKind | null> {
  if (actor.role !== UserRole.CLIENT) {
    return null;
  }
  if (actor.memberKind === TenantMemberKind.CLIENT_PORTAL) {
    return TenantMemberKind.CLIENT_PORTAL;
  }
  if (actor.memberKind === TenantMemberKind.STAFF) {
    return TenantMemberKind.STAFF;
  }
  const u = await prisma.user.findUnique({
    where: { id: actor.userId },
    select: { memberKind: true },
  });
  return u?.memberKind ?? TenantMemberKind.STAFF;
}

export async function isClientPortalUser(
  actor: AuthenticatedUser,
  prisma: PrismaService,
): Promise<boolean> {
  return (
    (await resolveTenantMemberKind(actor, prisma)) ===
    TenantMemberKind.CLIENT_PORTAL
  );
}

export async function assertNotClientPortal(
  actor: AuthenticatedUser,
  prisma: PrismaService,
  message = 'This action is not available for client portal accounts',
): Promise<void> {
  if (await isClientPortalUser(actor, prisma)) {
    throw new ForbiddenException(message);
  }
}
