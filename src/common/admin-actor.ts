import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

/** The signed-in admin, as the admin services need them. */
export interface AdminActor {
  id: string;
  perms: readonly string[];
  ip?: string;
}

export const adminActor = (user: JwtPayload, ip?: string): AdminActor => ({
  id: user.sub,
  perms: user.perms ?? [],
  ip,
});
