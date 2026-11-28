import { Router } from 'express';
import { z } from 'zod';
import { LOCALES } from '../../shared/locales';
import { pool, queryOne } from '../db/pool';
import { badRequest, conflict, handler, HttpError, parseBody, unauthorized } from '../lib/http';
import { hashPassword, passwordProblem, verifyPassword } from '../lib/password';
import { createSession, clearSessionCookie, revokeSession, setSessionCookie } from '../lib/session';
import { rateLimit, recordAudit } from '../lib/audit';
import { requireAuth } from '../middleware/auth';
import { listMemberships } from '../services/tenants';
import { config } from '../config';

export const authRoutes = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const registerSchema = z.object({
  email: z.string().trim().min(3).max(200),
  password: z.string().min(8).max(200),
  fullName: z.string().trim().min(2).max(120),
  locale: z.string().optional(),
});

const loginSchema = z.object({
  email: z.string().trim().min(3).max(200),
  password: z.string().min(1).max(200),
});

async function mePayload(userId: string) {
  const user = await queryOne<{
    id: string;
    email: string;
    full_name: string;
    locale: string;
    is_platform_admin: boolean;
    onboarding_draft: unknown;
  }>('SELECT id, email, full_name, locale, is_platform_admin, onboarding_draft FROM users WHERE id = $1', [userId]);
  if (!user) throw unauthorized();
  const memberships = await listMemberships(userId);
  return {
    user: {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      locale: user.locale,
      isPlatformAdmin: user.is_platform_admin,
    },
    memberships: memberships.map((m) => ({
      id: m.id,
      tenantId: m.tenant_id,
      role: m.role,
      branchId: m.branch_id,
      tenantName: m.tenant_name,
      tenantSlug: m.tenant_slug,
      industryKey: m.industry_key,
      baseCurrency: m.base_currency,
      locale: m.locale,
    })),
    onboardingDraft: user.onboarding_draft ?? null,
  };
}

authRoutes.post(
  '/register',
  handler(async (req, res) => {
    const body = parseBody(registerSchema, req.body);
    const email = body.email.toLowerCase();
    if (!EMAIL_RE.test(email)) throw badRequest('INVALID_EMAIL', 'Enter a valid email address');
    if (!rateLimit(`register:${req.ip}`, config.authRateLimit)) {
      throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts, try again in a minute');
    }
    const problem = passwordProblem(body.password);
    if (problem) throw badRequest(problem, 'Use at least 8 characters with letters and numbers');

    const existing = await queryOne('SELECT 1 FROM users WHERE lower(email) = $1', [email]);
    if (existing) throw conflict('EMAIL_IN_USE', 'An account with this email already exists');

    const locale = LOCALES.includes(body.locale as never) ? body.locale : 'en';
    const created = await queryOne<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, locale)
       VALUES ($1,$2,$3,$4) RETURNING id`,
      [email, await hashPassword(body.password), body.fullName, locale],
    );
    if (!created) throw new HttpError(500, 'USER_CREATE_FAILED');

    const token = await createSession(created.id, req.headers['user-agent']);
    setSessionCookie(res, token);
    await recordAudit(pool, {
      actorUserId: created.id,
      action: 'user.registered',
      entityType: 'user',
      entityId: created.id,
    });
    res.status(201).json(await mePayload(created.id));
  }),
);

authRoutes.post(
  '/login',
  handler(async (req, res) => {
    const body = parseBody(loginSchema, req.body);
    const email = body.email.toLowerCase();
    if (!rateLimit(`login:${req.ip}:${email}`, config.authRateLimit)) {
      throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts, try again in a minute');
    }
    const user = await queryOne<{ id: string; password_hash: string }>(
      'SELECT id, password_hash FROM users WHERE lower(email) = $1',
      [email],
    );
    if (!user || !(await verifyPassword(body.password, user.password_hash))) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
    }
    const token = await createSession(user.id, req.headers['user-agent']);
    setSessionCookie(res, token);
    res.json(await mePayload(user.id));
  }),
);

authRoutes.post(
  '/logout',
  handler(async (req, res) => {
    if (req.auth) await revokeSession(req.auth.sessionId);
    clearSessionCookie(res);
    res.json({ ok: true });
  }),
);

authRoutes.get(
  '/me',
  requireAuth,
  handler(async (req, res) => {
    res.json(await mePayload(req.auth!.user.id));
  }),
);

authRoutes.patch(
  '/me',
  requireAuth,
  handler(async (req, res) => {
    const body = parseBody(
      z.object({
        fullName: z.string().trim().min(2).max(120).optional(),
        locale: z.string().optional(),
      }),
      req.body,
    );
    const locale = body.locale && LOCALES.includes(body.locale as never) ? body.locale : null;
    await pool.query(
      `UPDATE users SET full_name = COALESCE($2, full_name), locale = COALESCE($3, locale), updated_at = now()
        WHERE id = $1`,
      [req.auth!.user.id, body.fullName ?? null, locale],
    );
    res.json(await mePayload(req.auth!.user.id));
  }),
);

/** Onboarding progress survives reloads and devices, not just this browser. */
authRoutes.patch(
  '/onboarding-draft',
  requireAuth,
  handler(async (req, res) => {
    const body = parseBody(z.object({ draft: z.record(z.string(), z.unknown()).nullable() }), req.body);
    await pool.query('UPDATE users SET onboarding_draft = $2, updated_at = now() WHERE id = $1', [
      req.auth!.user.id,
      body.draft ? JSON.stringify(body.draft) : null,
    ]);
    res.json({ ok: true });
  }),
);
