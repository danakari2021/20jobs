import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../server/db/migrate';
import { pool, query, queryOne } from '../server/db/pool';
import { hashPassword } from '../server/lib/password';
import { createTenant, getTenant, type TenantRow } from '../server/services/tenants';
import { createProduct, getProduct, listProducts } from '../server/services/catalog';
import { adjustStock } from '../server/services/inventory';
import { createSale, getSale, voidSale } from '../server/services/sales';

const suite = process.env.DATABASE_URL ? describe : describe.skip;

suite('vertical slice (real Postgres)', () => {
  const suffix = Date.now().toString(36);
  let userId = '';
  let tenantId = '';
  let tenant: TenantRow;
  let productId = '';
  let warehouseId = '';
  let saleId = '';
  const extraTenants: string[] = [];

  beforeAll(async () => {
    await migrate();
    const user = await queryOne<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, locale)
       VALUES ($1, $2, 'Integration Tester', 'en') RETURNING id`,
      [`it-${suffix}@example.com`, await hashPassword('Passw0rd1')],
    );
    userId = user!.id;

    const created = await createTenant(userId, {
      name: `Test Grocery ${suffix}`,
      industryKey: 'grocery',
      country: 'IQ',
      timezone: 'Asia/Baghdad',
      locale: 'en',
      baseCurrency: 'USD',
      currencies: ['USD'],
      paymentMethods: ['cash', 'credit'],
      starterCatalog: false,
    });
    tenantId = created.tenantId;
    tenant = await getTenant(tenantId);

    const warehouse = await queryOne<{ id: string }>('SELECT id FROM warehouses WHERE tenant_id = $1', [tenantId]);
    warehouseId = warehouse!.id;

    const product = await createProduct(tenantId, tenant, userId, {
      name: 'Test Widget',
      price: '10.00',
      cost: '4.00',
      trackInventory: true,
      reorderPoint: '2',
      taxRateBp: 0,
    });
    productId = product.id;
    await adjustStock(tenantId, userId, { warehouseId, productId, qty: '20' });
  });

  afterAll(async () => {
    for (const id of extraTenants) await query('DELETE FROM tenants WHERE id = $1', [id]);
    if (tenantId) await query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    if (userId) await query('DELETE FROM users WHERE id = $1', [userId]);
    await pool.end();
  });

  it('seeds a chart of accounts and reference rates', async () => {
    const accounts = await queryOne<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM accounts WHERE tenant_id = $1',
      [tenantId],
    );
    expect(Number(accounts?.count)).toBeGreaterThanOrEqual(11);
  });

  it('records a sale, deducts stock and posts a balanced entry', async () => {
    const created = await createSale({
      tenantId,
      tenant,
      actorUserId: userId,
      role: 'owner',
      input: {
        lines: [{ productId, qty: '3' }],
        payments: [{ method: 'cash', amount: '30.00' }],
      },
    });
    saleId = created.saleId;

    const detail = await getSale(tenantId, saleId);
    expect(detail.totalMinor).toBe('3000');
    expect(detail.totalBaseMinor).toBe('3000');
    expect(detail.status).toBe('completed');
    expect(detail.number).toMatch(/^INV-MAIN-\d{6}$/);

    const level = await queryOne<{ qty_milli: string }>(
      'SELECT qty_milli::text FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2',
      [productId, warehouseId],
    );
    expect(level?.qty_milli).toBe('17000');

    const balance = await queryOne<{ debit: string; credit: string }>(
      `SELECT COALESCE(SUM(debit_minor),0)::text AS debit, COALESCE(SUM(credit_minor),0)::text AS credit
         FROM journal_lines WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(balance?.debit).toBe(balance?.credit);
    // cash 30.00 + COGS 12.00 on the debit side
    expect(balance?.debit).toBe('4200');

    const revenue = await queryOne<{ credit: string }>(
      `SELECT COALESCE(SUM(jl.credit_minor),0)::text AS credit
         FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
        WHERE jl.tenant_id = $1 AND a.code = '4000'`,
      [tenantId],
    );
    expect(revenue?.credit).toBe('3000');
  });

  it('refuses to oversell', async () => {
    await expect(
      createSale({
        tenantId,
        tenant,
        actorUserId: userId,
        role: 'owner',
        input: { lines: [{ productId, qty: '999' }], payments: [{ method: 'cash', amount: '9990.00' }] },
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
  });

  it('voids with a reversing entry instead of deleting history', async () => {
    await voidSale(tenantId, userId, saleId);
    const detail = await getSale(tenantId, saleId);
    expect(detail.status).toBe('voided');

    const level = await queryOne<{ qty_milli: string }>(
      'SELECT qty_milli::text FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2',
      [productId, warehouseId],
    );
    expect(level?.qty_milli).toBe('20000');

    const balance = await queryOne<{ debit: string; credit: string }>(
      `SELECT COALESCE(SUM(debit_minor),0)::text AS debit, COALESCE(SUM(credit_minor),0)::text AS credit
         FROM journal_lines WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(balance?.debit).toBe(balance?.credit);
  });

  it('posts customer credit as a receivable', async () => {
    const created = await createSale({
      tenantId,
      tenant,
      actorUserId: userId,
      role: 'owner',
      input: {
        lines: [{ productId, qty: '2' }],
        payments: [{ method: 'credit', amount: '20.00' }],
      },
    });
    const ar = await queryOne<{ debit: string }>(
      `SELECT COALESCE(SUM(jl.debit_minor - jl.credit_minor),0)::text AS debit
         FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
        WHERE jl.tenant_id = $1 AND a.code = '1100'`,
      [tenantId],
    );
    expect(ar?.debit).toBe('2000');
    await voidSale(tenantId, userId, created.saleId);
  });

  it('keeps tenants isolated from each other', async () => {
    const other = await createTenant(userId, {
      name: `Other Shop ${suffix}`,
      industryKey: 'fashion',
      country: 'IQ',
      timezone: 'Asia/Baghdad',
      locale: 'en',
      baseCurrency: 'USD',
      currencies: ['USD'],
      paymentMethods: ['cash'],
    });
    extraTenants.push(other.tenantId);
    const otherTenant = await getTenant(other.tenantId);
    const otherProduct = await createProduct(other.tenantId, otherTenant, userId, {
      name: 'Foreign Widget',
      price: '5.00',
    });

    const visible = await listProducts(tenantId, { pageSize: 100 });
    expect(visible.items.some((item) => item.id === otherProduct.id)).toBe(false);
    await expect(getProduct(tenantId, otherProduct.id)).rejects.toThrow();
  });

  it('snapshots the exchange rate for a multi-currency sale', async () => {
    const multi = await createTenant(userId, {
      name: `Multi Currency ${suffix}`,
      industryKey: 'mobile',
      country: 'IQ',
      timezone: 'Asia/Baghdad',
      locale: 'en',
      baseCurrency: 'USD',
      currencies: ['USD', 'IQD'],
      paymentMethods: ['cash'],
    });
    extraTenants.push(multi.tenantId);
    const multiTenant = await getTenant(multi.tenantId);
    const warehouse = await queryOne<{ id: string }>('SELECT id FROM warehouses WHERE tenant_id = $1', [
      multi.tenantId,
    ]);
    const product = await createProduct(multi.tenantId, multiTenant, userId, {
      name: 'Phone',
      price: '10.00',
      cost: '6.00',
      trackInventory: false,
    });
    await adjustStock(multi.tenantId, userId, {
      warehouseId: warehouse!.id,
      productId: product.id,
      qty: '5',
    });

    const created = await createSale({
      tenantId: multi.tenantId,
      tenant: multiTenant,
      actorUserId: userId,
      role: 'owner',
      input: {
        currency: 'IQD',
        lines: [{ productId: product.id, qty: '1' }],
        payments: [{ method: 'cash', amount: '13200.000' }],
      },
    });

    const detail = await getSale(multi.tenantId, created.saleId);
    expect(detail.currency).toBe('IQD');
    // 13,200.000 IQD in minor units, and 10.00 USD in the accounting currency
    expect(detail.totalMinor).toBe('13200000');
    expect(detail.totalBaseMinor).toBe('1000');
    expect(BigInt(detail.fxRateNum) / BigInt(detail.fxRateScale)).toBe(1320n);
  });
});
