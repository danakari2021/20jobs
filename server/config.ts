export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgres://erp:erp@127.0.0.1:5432/erp',
  sessionTtlDays: Number(process.env.SESSION_TTL_DAYS ?? 30),
  cookieName: 'erp_sid',
  isProd: process.env.NODE_ENV === 'production',
  /** Requests per minute per IP for the auth endpoints. */
  authRateLimit: Number(process.env.AUTH_RATE_LIMIT ?? 20),
};
