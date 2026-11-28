import type { NextFunction, Request, Response } from 'express';
import type { Permission } from '../../shared/permissions';
import { can, type Role } from '../../shared/permissions';
import { forbidden, badRequest, unauthorized } from '../lib/http';
import { resolveSession, type SessionUser } from '../lib/session';
import { getMembership, type TenantRow } from '../services/tenants';

export interface RequestAuth {
  sessionId: string;
  user: SessionUser;
  membership?: { id: string; role: Role; branchId: string | null };
  tenant?: TenantRow;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: RequestAuth;
    }
  }
}

export async function attachAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const session = await resolveSession(req);
    if (session) {
      req.auth = { sessionId: session.sessionId, user: session.user };
    }
    next();
  } catch (error) {
    next(error);
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) return next(unauthorized());
  next();
}

/**
 * Resolves the active tenant from the request header and verifies the caller's
 * membership server-side. A client-supplied tenant id is never trusted alone.
 */
export async function resolveTenant(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.auth) throw unauthorized();
    const tenantId = String(req.header('x-tenant-id') ?? '').trim();
    if (!tenantId) throw badRequest('TENANT_REQUIRED', 'Select a business first');
    const { membership, tenant } = await getMembership(tenantId, req.auth.user.id);
    req.auth.membership = { id: membership.id, role: membership.role as Role, branchId: membership.branchId };
    req.auth.tenant = tenant;
    next();
  } catch (error) {
    next(error);
  }
}

export function requirePermission(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const role = req.auth?.membership?.role;
    if (!role) return next(forbidden('NO_MEMBERSHIP'));
    if (!can(role, permission)) return next(forbidden('PERMISSION_DENIED', `Missing ${permission}`));
    next();
  };
}

export function auth(req: Request): RequestAuth & { tenant: TenantRow; membership: NonNullable<RequestAuth['membership']> } {
  if (!req.auth?.tenant || !req.auth.membership) throw unauthorized();
  return req.auth as RequestAuth & {
    tenant: TenantRow;
    membership: NonNullable<RequestAuth['membership']>;
  };
}
