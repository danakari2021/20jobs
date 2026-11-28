import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { config } from '../config';
import { pool, queryOne } from '../db/pool';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  locale: string;
  isPlatformAdmin: boolean;
}

interface SessionRow {
  session_id: string;
  user_id: string;
  email: string;
  full_name: string;
  locale: string;
  is_platform_admin: boolean;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    out[key] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

export async function createSession(userId: string, userAgent?: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + config.sessionTtlDays * 24 * 60 * 60 * 1000);
  await pool.query(
    `INSERT INTO user_sessions (user_id, token_hash, user_agent, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [userId, hashToken(token), userAgent?.slice(0, 400) ?? null, expiresAt],
  );
  return token;
}

export function setSessionCookie(res: Response, token: string): void {
  const maxAge = config.sessionTtlDays * 24 * 60 * 60;
  const parts = [
    `${config.cookieName}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  // The preview proxy terminates TLS; cookies stay plain over the sandbox hop.
  if (config.isProd) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${config.cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
  );
}

export async function resolveSession(req: Request): Promise<{ sessionId: string; user: SessionUser } | null> {
  const token = parseCookies(req.headers.cookie)[config.cookieName];
  if (!token) return null;
  const row = await queryOne<SessionRow>(
    `SELECT s.id AS session_id, u.id AS user_id, u.email, u.full_name, u.locale, u.is_platform_admin
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1
        AND s.revoked_at IS NULL
        AND s.expires_at > now()`,
    [hashToken(token)],
  );
  if (!row) return null;
  return {
    sessionId: row.session_id,
    user: {
      id: row.user_id,
      email: row.email,
      fullName: row.full_name,
      locale: row.locale,
      isPlatformAdmin: row.is_platform_admin,
    },
  };
}

export async function revokeSession(sessionId: string): Promise<void> {
  await pool.query('UPDATE user_sessions SET revoked_at = now() WHERE id = $1', [sessionId]);
}
