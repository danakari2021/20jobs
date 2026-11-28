import express from 'express';
import { attachAuth } from './middleware/auth';
import { errorMiddleware } from './lib/http';
import { authRoutes } from './routes/auth.routes';
import { tenantRoutes } from './routes/tenant.routes';
import { catalogRoutes } from './routes/catalog.routes';
import { inventoryRoutes } from './routes/inventory.routes';
import { salesRoutes } from './routes/sales.routes';
import { reportRoutes } from './routes/report.routes';
import { pool } from './db/pool';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  app.use(attachAuth);

  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/tenants', tenantRoutes);
  app.use('/api', catalogRoutes);
  app.use('/api', inventoryRoutes);
  app.use('/api', salesRoutes);
  app.use('/api', reportRoutes);

  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown endpoint', details: null } });
  });
  app.use(errorMiddleware);
  return app;
}
