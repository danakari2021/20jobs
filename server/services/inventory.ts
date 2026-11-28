import type { PoolClient } from 'pg';
import { parseQtyMilli } from '../../shared/money';
import { pool, query, queryOne, withTransaction } from '../db/pool';
import { badRequest, conflict, notFound } from '../lib/http';
import { recordAudit } from '../lib/audit';

export interface StockMovementDto {
  id: string;
  kind: string;
  qtyMilli: string;
  note: string | null;
  createdAt: string;
  productId: string;
  productName: string;
  warehouseName: string;
  actorName: string | null;
  refType: string | null;
  refId: string | null;
}

export async function listLevels(tenantId: string, warehouseId?: string) {
  return query<{
    productId: string;
    productName: string;
    sku: string | null;
    unit: string;
    warehouseId: string;
    warehouseName: string;
    qtyMilli: string;
    reorderPointMilli: string;
    priceMinor: string;
  }>(
    `SELECT p.id AS "productId", p.name AS "productName", p.sku, p.unit,
            w.id AS "warehouseId", w.name AS "warehouseName",
            il.qty_milli::text AS "qtyMilli",
            p.reorder_point_milli::text AS "reorderPointMilli",
            p.price_minor::text AS "priceMinor"
       FROM inventory_levels il
       JOIN products p ON p.id = il.product_id
       JOIN warehouses w ON w.id = il.warehouse_id
      WHERE il.tenant_id = $1 AND ($2::uuid IS NULL OR il.warehouse_id = $2::uuid)
      ORDER BY p.name`,
    [tenantId, warehouseId ?? null],
  );
}

export async function listMovements(tenantId: string, options: { productId?: string; limit?: number } = {}) {
  return query<StockMovementDto>(
    `SELECT m.id, m.kind, m.qty_milli::text AS "qtyMilli", m.note,
            m.created_at AS "createdAt", m.product_id AS "productId",
            p.name AS "productName", w.name AS "warehouseName",
            u.full_name AS "actorName", m.ref_type AS "refType", m.ref_id AS "refId"
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       JOIN warehouses w ON w.id = m.warehouse_id
       LEFT JOIN users u ON u.id = m.actor_user_id
      WHERE m.tenant_id = $1 AND ($2::uuid IS NULL OR m.product_id = $2::uuid)
      ORDER BY m.created_at DESC
      LIMIT $3`,
    [tenantId, options.productId ?? null, Math.min(options.limit ?? 100, 500)],
  );
}

/**
 * Applies a stock delta atomically. The guard lives in the upsert, so two
 * concurrent sales cannot both take the last unit below zero.
 */
export async function applyStockMovement(
  db: PoolClient,
  input: {
    tenantId: string;
    warehouseId: string;
    productId: string;
    deltaMilli: bigint;
    kind: string;
    unitCostMinor?: bigint;
    refType?: string;
    refId?: string;
    note?: string | null;
    actorUserId: string | null;
  },
): Promise<bigint> {
  const result = await db.query<{ qty_milli: string }>(
    `INSERT INTO inventory_levels (tenant_id, warehouse_id, product_id, qty_milli)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (warehouse_id, product_id) DO UPDATE
       SET qty_milli = inventory_levels.qty_milli + EXCLUDED.qty_milli,
           updated_at = now()
       WHERE inventory_levels.qty_milli + EXCLUDED.qty_milli >= 0
     RETURNING qty_milli`,
    [input.tenantId, input.warehouseId, input.productId, input.deltaMilli.toString()],
  );
  if (result.rows.length === 0) {
    throw conflict('INSUFFICIENT_STOCK', 'Not enough stock in this warehouse');
  }
  await db.query(
    `INSERT INTO stock_movements
       (tenant_id, warehouse_id, product_id, qty_milli, kind, unit_cost_minor, ref_type, ref_id, note, actor_user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      input.tenantId,
      input.warehouseId,
      input.productId,
      input.deltaMilli.toString(),
      input.kind,
      (input.unitCostMinor ?? 0n).toString(),
      input.refType ?? null,
      input.refId ?? null,
      input.note ?? null,
      input.actorUserId,
    ],
  );
  return BigInt(result.rows[0].qty_milli);
}

export async function adjustStock(
  tenantId: string,
  actorId: string,
  input: { warehouseId: string; productId: string; qty: string; note?: string },
) {
  const delta = parseQtyMilli(input.qty);
  if (delta === 0n) throw badRequest('ZERO_ADJUSTMENT', 'Adjustment cannot be zero');

  return withTransaction(async (db) => {
    const warehouse = await db.query('SELECT id FROM warehouses WHERE id = $1 AND tenant_id = $2', [
      input.warehouseId,
      tenantId,
    ]);
    if ((warehouse.rowCount ?? 0) === 0) throw notFound('WAREHOUSE_NOT_FOUND');
    const product = await db.query<{ cost_minor: string }>(
      'SELECT cost_minor FROM products WHERE id = $1 AND tenant_id = $2',
      [input.productId, tenantId],
    );
    if ((product.rowCount ?? 0) === 0) throw notFound('PRODUCT_NOT_FOUND');

    const level = await applyStockMovement(db, {
      tenantId,
      warehouseId: input.warehouseId,
      productId: input.productId,
      deltaMilli: delta,
      kind: 'adjustment',
      unitCostMinor: BigInt(product.rows[0].cost_minor),
      note: input.note ?? null,
      actorUserId: actorId,
    });

    await recordAudit(db, {
      tenantId,
      actorUserId: actorId,
      action: 'inventory.adjusted',
      entityType: 'product',
      entityId: input.productId,
      metadata: { deltaMilli: delta.toString(), warehouseId: input.warehouseId },
    });

    return { qtyMilli: level.toString() };
  });
}

export async function lowStock(tenantId: string, warehouseId?: string) {
  return query<{
    id: string;
    name: string;
    qtyMilli: string;
    reorderPointMilli: string;
    unit: string;
  }>(
    `SELECT p.id, p.name, p.unit,
            COALESCE(SUM(il.qty_milli), 0)::text AS "qtyMilli",
            p.reorder_point_milli::text AS "reorderPointMilli"
       FROM products p
       LEFT JOIN inventory_levels il
         ON il.product_id = p.id AND il.tenant_id = p.tenant_id
        AND ($2::uuid IS NULL OR il.warehouse_id = $2::uuid)
      WHERE p.tenant_id = $1 AND p.is_active = true AND p.track_inventory = true
      GROUP BY p.id
     HAVING COALESCE(SUM(il.qty_milli), 0) <= GREATEST(p.reorder_point_milli, 5000)
      ORDER BY COALESCE(SUM(il.qty_milli), 0) ASC
      LIMIT 12`,
    [tenantId, warehouseId ?? null],
  );
}

export async function defaultWarehouseForBranch(tenantId: string, branchId?: string) {
  const row = await queryOne<{ id: string; branch_id: string }>(
    `SELECT w.id, w.branch_id FROM warehouses w
      WHERE w.tenant_id = $1 AND ($2::uuid IS NULL OR w.branch_id = $2::uuid)
      ORDER BY w.is_default DESC, w.created_at ASC
      LIMIT 1`,
    [tenantId, branchId ?? null],
  );
  if (!row) throw notFound('WAREHOUSE_NOT_FOUND');
  return row;
}

export { pool };
