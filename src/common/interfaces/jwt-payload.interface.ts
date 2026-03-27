import { TenantMemberKind, UserRole } from '@prisma/client';

export interface JwtPayload {
  sub: string;
  email: string;
  /** Null for platform ADMIN users */
  clientId: string | null;
  role: UserRole;
  /** Set for tenant CLIENT users (internal staff vs client portal). */
  memberKind?: TenantMemberKind | null;
}

export interface RefreshTokenPayload {
  sub: string;
  type: 'refresh';
  jti: string;
}
