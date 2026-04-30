import { TenantMemberKind, UserRole } from '@prisma/client';

/** Attached to `request.user` after JWT validation */
export interface AuthenticatedUser {
  userId: string;
  email: string;
  clientId: string | null;
  role: UserRole;
  memberKind?: TenantMemberKind | null;
  firstName?: string | null;
  lastName?: string | null;
}
