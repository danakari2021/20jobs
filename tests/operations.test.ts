import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../server/db/migrate';
import { pool, query, queryOne } from '../server/db/pool';
import { hashPassword } from '../server/lib/password';
import { createTenant, getTenant, type TenantRow } from '../server/services/tenants';
import { createProduct } from '../server/services/catalog';
import { adjustStock } from '../server/services/inventory';
import { createSale } from '../server/services/sales';
import { openSession, currentSession, addSessionMovement, closeSession } from '../server/services/cash';
import { createExpense, expenseSummary } from '../server/services/expenses';
import { aging, createParty, recordPartyPayment, partyBalance } from '../server/services/parties';
import { createPurchaseReceipt, listPurchaseReceipts } from '../server/services/purchasing';
import { profitReport } from '../server/services/reports';

const suite = process.env.DATABASE_URL ? describe : describe.skip;

suite('business operations (real Postgres)', () => {
  const suffix = Date.now().toString(36);
  let userId = '';
  let tenantId = '';
  let tenant: TenantRow;
  let branchId = '';
  let warehouseId = '';
  let productId = '';
  let customerId = '';
  let supplierId = '';
  let sessionId = '';

  beforeAll(async () => {
    await migrate();
    const user = await queryOne<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, locale)
       VALUES ($1, $2, 'Ops Tester', 'en') RETURNING id`,
      [`ops-${suffix}@example.com`, await hashPassword('Passw0rd1')],
    );
    userId = user!.id;

    const created = await createTenant(userId, {
      name: `Ops Grocery ${suffix}`,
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

    const branch = await queryOne<{ id: string }>('SELECT id FROM branches WHERE tenant_id = $1', [tenantId]);
    branchId = branch!.id;
    const warehouse = await queryOne<{ id: string }>('SELECT id FROM warehouses WHERE tenant_id = $1', [tenantId]);
    warehouseId = warehouse!.id;

    const product = await createProduct(tenantId, tenant, userId, {
      name: 'Ops Widget',
      price: '10.00',
      cost: '4.00',
      trackInventory: true,
      taxRateBp: 0,
    });
    productId = product.id;
    await adjustStock(tenantId, userId, { warehouseId, productId, qty: '20' });
  });

  afterAll(async () => {
    if (tenantId) await query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    if (userId) await query('DELETE FROM users WHERE id = $1', [userId]);
    await pool.end();
  });

  it('opens a register, tracks cash sales and expenses, and closes with a counted balance', async () => {
    const opened = await openSession(tenantId, tenant, userId, { branchId, openingCash: '50.00' });
    sessionId = opened.sessionId;

    await createSale({
      tenantId,
      tenant,
      actorUserId: userId,
      role: 'owner',
      input: {
        branchId,
        warehouseId,
        lines: [{ productId, qty: '1' }],
        payments: [{ method: 'cash', amount: '10.00' }],
      },
    });

    await createExpense({
      tenantId,
      tenant,
      actorUserId: userId,
      input: { branchId, category: 'Utilities', description: 'Electricity', amount: '3.00', method: 'cash' },
    });

    await addSessionMovement(tenantId, tenant, userId, sessionId, { kind: 'cash_out', amount: '2.00', note: 'Petty cash' });

    const current = await currentSession(tenantId, branchId);
    expect(current.session?.id).toBe(sessionId);
    // 50 opening + 10 sale − 3 expense − 2 cash out
    expect(current.totals?.expectedCashMinor).toBe('5500');
    expect(current.movements).toHaveLength(3);

    const closed = await closeSession(tenantId, tenant, userId, sessionId, { countedCash: '55.00' });
    expect(closed.expectedCashMinor).toBe('5500');
    expect(closed.differenceMinor).toBe('0');

    const summary = await expenseSummary(tenantId, {});
    expect(summary[0]?.totalBaseMinor).toBe('300');
  });

  it('tracks a customer credit sale, partial payment and aging', async () => {
    const customer = await createParty(tenantId, tenant, userId, 'customer', {
      name: 'Ahmed Customer',
      phone: '0770',
      creditLimit: '100',
    });
    customerId = customer.id!;

    await createSale({
      tenantId,
      tenant,
      actorUserId: userId,
      role: 'owner',
      input: {
        branchId,
        warehouseId,
        customerId,
        lines: [{ productId, qty: '1' }],
        payments: [{ method: 'credit', amount: '10.00' }],
      },
    });

    expect((await partyBalance(tenantId, 'customer', customerId)).toString()).toBe('1000');

    const rows = await aging(tenantId, 'customer');
    const row = rows.find((item) => item.id === customerId);
    expect(row?.balanceMinor).toBe('1000');
    // A sale due in 30 days is current, not overdue.
    expect(row?.currentMinor).toBe('1000');
    expect(row?.over60Minor).toBe('0');
    expect(row?.overdueMinor).toBe('0');

    await recordPartyPayment({
      tenantId,
      tenant,
      actorUserId: userId,
      input: { partyType: 'customer', partyId: customerId, amount: '4.00', method: 'cash' },
    });
    expect((await partyBalance(tenantId, 'customer', customerId)).toString()).toBe('600');

    await expect(
      recordPartyPayment({
        tenantId,
        tenant,
        actorUserId: userId,
        input: { partyType: 'customer', partyId: customerId, amount: '50.00', method: 'cash' },
      }),
    ).rejects.toThrow(/outstanding balance/);
  });

  it('receives stock from a supplier and keeps the payable in step', async () => {
    const supplier = await createParty(tenantId, tenant, userId, 'supplier', { name: 'Basra Supplies' });
    supplierId = supplier.id!;

    const before = await queryOne<{ qty: string }>(
      'SELECT qty_milli::text AS qty FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2',
      [productId, warehouseId],
    );

    const receipt = await createPurchaseReceipt({
      tenantId,
      tenant,
      actorUserId: userId,
      input: {
        supplierId,
        branchId,
        warehouseId,
        paidAmount: '0',
        method: 'cash',
        lines: [{ productId, qty: '5', unitCost: '3.00' }],
      },
    });
    expect(receipt.totalBaseMinor).toBe('1500');
    expect(receipt.unpaidBaseMinor).toBe('1500');
    expect((await partyBalance(tenantId, 'supplier', supplierId)).toString()).toBe('1500');

    const after = await queryOne<{ qty: string }>(
      'SELECT qty_milli::text AS qty FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2',
      [productId, warehouseId],
    );
    expect(BigInt(after!.qty) - BigInt(before!.qty)).toBe(5000n);

    const cost = await queryOne<{ cost_minor: string }>(
      'SELECT cost_minor::text FROM products WHERE id = $1',
      [productId],
    );
    expect(cost?.cost_minor).toBe('300');

    const receipts = await listPurchaseReceipts(tenantId);
    expect(receipts[0]?.number).toMatch(/^PUR-MAIN-\d{6}$/);

    await recordPartyPayment({
      tenantId,
      tenant,
      actorUserId: userId,
      input: { partyType: 'supplier', partyId: supplierId, amount: '5.00', method: 'cash' },
    });
    expect((await partyBalance(tenantId, 'supplier', supplierId)).toString()).toBe('1000');
  });

  it('never records the same sale twice for one idempotency key', async () => {
    const key = `idem-${suffix}-1`;
    const first = await createSale({
      tenantId,
      tenant,
      actorUserId: userId,
      role: 'owner',
      input: {
        branchId,
        warehouseId,
        idempotencyKey: key,
        lines: [{ productId, qty: '1' }],
        payments: [{ method: 'cash', amount: '10.00' }],
      },
    });
    const second = await createSale({
      tenantId,
      tenant,
      actorUserId: userId,
      role: 'owner',
      input: {
        branchId,
        warehouseId,
        idempotencyKey: key,
        lines: [{ productId, qty: '1' }],
        payments: [{ method: 'cash', amount: '10.00' }],
      },
    });

    expect(second.saleId).toBe(first.saleId);
    const count = await queryOne<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM sales WHERE tenant_id = $1 AND idempotency_key = $2',
      [tenantId, key],
    );
    expect(count?.count).toBe('1');
  });

  it('reports profit from the ledger with expense detail', async () => {
    const report = await profitReport(tenantId, {});
    // 3 completed sales of 10.00 → 30.00 net revenue
    expect(report.summary.netSalesMinor).toBe('3000');
    expect(report.summary.operatingExpensesMinor).toBe('300');
    expect(BigInt(report.summary.netProfitMinor)).toBe(
      BigInt(report.summary.grossProfitMinor) - BigInt(report.summary.operatingExpensesMinor),
    );
    expect(report.expenses.categories[0]?.category).toBe('Utilities');
  });
});
