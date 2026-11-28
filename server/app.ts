import express from 'express';
import { attachAuth } from './middleware/auth';
import { errorMiddleware } from './lib/http';
import { authRoutes } from './routes/auth.routes';
import { tenantRoutes } from './routes/tenant.routes';
import { catalogRoutes } from './routes/catalog.routes';
import { inventoryRoutes } from './routes/inventory.routes';
import { salesRoutes } from './routes/sales.routes';
import { reportRoutes } from './routes/report.routes';
import { cashRoutes } from './routes/cash.routes';
import { expenseRoutes } from './routes/expense.routes';
import { partyRoutes } from './routes/party.routes';
import { purchaseRoutes } from './routes/purchase.routes';
import { storefrontRoutes } from './routes/storefront.routes';
import { storeRoutes } from './routes/store.routes';
import { customerRoutes } from './routes/customer.routes';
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
  // Specific mounts first: the tenant-scoped routers below apply requireAuth to
  // every /api path, so public and customer routes must be reached before them.
  app.use('/api/storefront', storefrontRoutes);
  app.use('/api/customer', customerRoutes);
  app.use('/api/public', storeRoutes);
  app.use('/api', catalogRoutes);
  app.use('/api', inventoryRoutes);
  app.use('/api', salesRoutes);
  app.use('/api', reportRoutes);
  app.use('/api', cashRoutes);
  app.use('/api', expenseRoutes);
  app.use('/api', partyRoutes);
  app.use('/api', purchaseRoutes);

  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown endpoint', details: null } });
  });
  app.use(errorMiddleware);
  return app;
}
