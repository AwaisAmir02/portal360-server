import { SetMetadata } from '@nestjs/common';
import { UserRole } from '@prisma/client';

export const ROLES_KEY = 'roles';

/** Restrict route to one or more {@link UserRole} values. */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
