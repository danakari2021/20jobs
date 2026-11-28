import { CURRENCIES } from '../../shared/currency';
import { parseDecimalToMinor } from '../../shared/money';
import { pool, query, queryOne, withTransaction } from '../db/pool';
import { badRequest, conflict, notFound } from '../lib/http';
import { recordAudit } from '../lib/audit';
import type { TenantRow } from './tenants';

export interface ProductDto {
  id: string;
  name: string;
  kind: string;
  description: string | null;
  sku: string | null;
  barcode: string | null;
  unit: string;
  priceMinor: string;
  costMinor: string;
  currency: string;
  taxRateBp: number;
  trackInventory: boolean;
  reorderPointMilli: string;
  isActive: boolean;
  categoryId: string | null;
  categoryName: string | null;
  attributes: Record<string, unknown>;
  qtyMilli: string;
  createdAt: string;
}

interface ProductRow {
  id: string;
  name: string;
  kind: string;
  description: string | null;
  sku: string | null;
  barcode: string | null;
  unit: string;
  price_minor: string;
  cost_minor: string;
  currency: string;
  tax_rate_bp: number;
  track_inventory: boolean;
  reorder_point_milli: string;
  is_active: boolean;
  category_id: string | null;
  category_name: string | null;
  attributes: Record<string, unknown>;
  qty_milli: string;
  created_at: string;
  total_count?: string;
}

function mapProduct(row: ProductRow): ProductDto {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    description: row.description,
    sku: row.sku,
    barcode: row.barcode,
    unit: row.unit,
    priceMinor: row.price_minor,
    costMinor: row.cost_minor,
    currency: row.currency,
    taxRateBp: row.tax_rate_bp,
    trackInventory: row.track_inventory,
    reorderPointMilli: row.reorder_point_milli,
    isActive: row.is_active,
    categoryId: row.category_id,
    categoryName: row.category_name,
    attributes: row.attributes ?? {},
    qtyMilli: row.qty_milli ?? '0',
    createdAt: row.created_at,
  };
}

const PRODUCT_SELECT = `
  SELECT p.*, c.name AS category_name,
         COALESCE((SELECT SUM(il.qty_milli) FROM inventory_levels il
                    WHERE il.product_id = p.id AND il.tenant_id = p.tenant_id
                      AND ($2::uuid IS NULL OR il.warehouse_id = $2::uuid)), 0)::text AS qty_milli,
         COUNT(*) OVER()::text AS total_count
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id`;

export interface ListProductsOptions {
  search?: string;
  categoryId?: string;
  warehouseId?: string;
  includeInactive?: boolean;
  page?: number;
  pageSize?: number;
}

export async function listProducts(tenantId: string, options: ListProductsOptions = {}) {
  const params: unknown[] = [tenantId, options.warehouseId ?? null];
  const filters: string[] = ['p.tenant_id = $1'];
  if (!options.includeInactive) filters.push('p.is_active = true');
  if (options.categoryId) {
    params.push(options.categoryId);
    filters.push(`p.category_id = $${params.length}`);
  }
  if (options.search?.trim()) {
    params.push(`%${options.search.trim()}%`);
    const idx = params.length;
    params.push(options.search.trim());
    filters.push(`(p.name ILIKE $${idx} OR p.sku ILIKE $${idx} OR p.barcode = $${params.length})`);
  }

  const pageSize = Math.min(Math.max(options.pageSize ?? 100, 1), 500);
  const page = Math.max(options.page ?? 1, 1);
  params.push(pageSize, (page - 1) * pageSize);

  const rows = await query<ProductRow>(
    `${PRODUCT_SELECT}
      WHERE ${filters.join(' AND ')}
      ORDER BY p.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return {
    items: rows.map(mapProduct),
    total: Number(rows[0]?.total_count ?? 0),
    page,
    pageSize,
  };
}

export async function getProduct(tenantId: string, productId: string): Promise<ProductDto> {
  const row = await queryOne<ProductRow>(
    `${PRODUCT_SELECT} WHERE p.tenant_id = $1 AND p.id = $3`,
    [tenantId, null, productId],
  );
  if (!row) throw notFound('PRODUCT_NOT_FOUND');
  return mapProduct(row);
}

export interface ProductInput {
  name?: string;
  kind?: 'product' | 'service';
  description?: string | null;
  sku?: string | null;
  barcode?: string | null;
  unit?: string;
  price?: string;
  cost?: string;
  taxRateBp?: number;
  trackInventory?: boolean;
  reorderPoint?: string;
  isActive?: boolean;
  categoryId?: string | null;
  attributes?: Record<string, unknown>;
}

function parseMoney(value: string, tenant: TenantRow, field: string): bigint {
  try {
    const minor = parseDecimalToMinor(value, CURRENCIES[tenant.base_currency].minorUnits);
    if (minor < 0n) throw new Error('NEGATIVE');
    return minor;
  } catch {
    throw badRequest('INVALID_AMOUNT', `${field} is not a valid ${tenant.base_currency} amount`);
  }
}

export async function createProduct(tenantId: string, tenant: TenantRow, actorId: string, input: ProductInput) {
  const name = input.name?.trim();
  if (!name) throw badRequest('NAME_REQUIRED', 'Product name is required');
  const priceMinor = parseMoney(input.price ?? '0', tenant, 'price');
  const costMinor = parseMoney(input.cost ?? '0', tenant, 'cost');
  const taxRateBp = Math.max(0, Math.min(10000, Math.trunc(input.taxRateBp ?? tenant.tax_rate_bp)));

  const productId = await withTransaction(async (db) => {
    if (input.sku?.trim()) {
      const duplicate = await db.query(
        'SELECT 1 FROM products WHERE tenant_id = $1 AND lower(sku) = lower($2)',
        [tenantId, input.sku.trim()],
      );
      if ((duplicate.rowCount ?? 0) > 0) throw conflict('SKU_EXISTS', 'This SKU is already used');
    }
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO products
         (tenant_id, category_id, kind, name, description, sku, barcode, unit, price_minor,
          cost_minor, currency, tax_rate_bp, track_inventory, reorder_point_milli, is_active, attributes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       RETURNING id`,
      [
        tenantId,
        input.categoryId ?? null,
        input.kind ?? 'product',
        name,
        input.description ?? null,
        input.sku?.trim() || null,
        input.barcode?.trim() || null,
        input.unit?.trim() || 'piece',
        priceMinor.toString(),
        costMinor.toString(),
        tenant.base_currency,
        taxRateBp,
        input.trackInventory ?? input.kind !== 'service',
        input.reorderPoint ? parseDecimalToMinor(input.reorderPoint, 3).toString() : '0',
        input.isActive ?? true,
        JSON.stringify(input.attributes ?? {}),
      ],
    );
    const createdId = inserted.rows[0].id;
    await recordAudit(db, {
      tenantId,
      actorUserId: actorId,
      action: 'product.created',
      entityType: 'product',
      entityId: createdId,
      metadata: { name, priceMinor: priceMinor.toString() },
    });
    return createdId;
  });
  return getProduct(tenantId, productId);
}

export async function updateProduct(
  tenantId: string,
  tenant: TenantRow,
  actorId: string,
  productId: string,
  input: ProductInput,
) {
  await withTransaction(async (db) => {
    const existing = await db.query('SELECT id FROM products WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [
      productId,
      tenantId,
    ]);
    if ((existing.rowCount ?? 0) === 0) throw notFound('PRODUCT_NOT_FOUND');

    if (input.sku?.trim()) {
      const duplicate = await db.query(
        'SELECT 1 FROM products WHERE tenant_id = $1 AND lower(sku) = lower($2) AND id <> $3',
        [tenantId, input.sku.trim(), productId],
      );
      if ((duplicate.rowCount ?? 0) > 0) throw conflict('SKU_EXISTS', 'This SKU is already used');
    }

    await db.query(
      `UPDATE products SET
         name = COALESCE($3, name),
         description = COALESCE($4, description),
         sku = COALESCE($5, sku),
         barcode = COALESCE($6, barcode),
         unit = COALESCE($7, unit),
         price_minor = COALESCE($8, price_minor),
         cost_minor = COALESCE($9, cost_minor),
         tax_rate_bp = COALESCE($10, tax_rate_bp),
         track_inventory = COALESCE($11, track_inventory),
         reorder_point_milli = COALESCE($12, reorder_point_milli),
         is_active = COALESCE($13, is_active),
         category_id = COALESCE($14, category_id),
         kind = COALESCE($15, kind),
         attributes = COALESCE($16, attributes),
         updated_at = now()
       WHERE id = $1 AND tenant_id = $2`,
      [
        productId,
        tenantId,
        input.name?.trim() || null,
        input.description ?? null,
        input.sku?.trim() || null,
        input.barcode?.trim() || null,
        input.unit?.trim() || null,
        input.price !== undefined ? parseMoney(input.price, tenant, 'price').toString() : null,
        input.cost !== undefined ? parseMoney(input.cost, tenant, 'cost').toString() : null,
        input.taxRateBp ?? null,
        input.trackInventory ?? null,
        input.reorderPoint !== undefined ? parseDecimalToMinor(input.reorderPoint, 3).toString() : null,
        input.isActive ?? null,
        input.categoryId ?? null,
        input.kind ?? null,
        input.attributes ? JSON.stringify(input.attributes) : null,
      ],
    );
    await recordAudit(db, {
      tenantId,
      actorUserId: actorId,
      action: 'product.updated',
      entityType: 'product',
      entityId: productId,
      metadata: { fields: Object.keys(input) },
    });
  });
  return getProduct(tenantId, productId);
}

export async function archiveProduct(tenantId: string, actorId: string, productId: string) {
  const row = await queryOne(
    `UPDATE products SET is_active = false, updated_at = now()
      WHERE id = $1 AND tenant_id = $2 RETURNING id`,
    [productId, tenantId],
  );
  if (!row) throw notFound('PRODUCT_NOT_FOUND');
  await recordAudit(pool, {
    tenantId,
    actorUserId: actorId,
    action: 'product.archived',
    entityType: 'product',
    entityId: productId,
  });
  return { ok: true };
}

export async function listCategories(tenantId: string) {
  return query<{ id: string; name: string; parent_id: string | null }>(
    'SELECT id, name, parent_id FROM categories WHERE tenant_id = $1 ORDER BY name',
    [tenantId],
  );
}

export async function createCategory(tenantId: string, name: string, parentId?: string | null) {
  if (!name.trim()) throw badRequest('NAME_REQUIRED');
  const row = await queryOne<{ id: string; name: string }>(
    'INSERT INTO categories (tenant_id, name, parent_id) VALUES ($1,$2,$3) RETURNING id, name',
    [tenantId, name.trim(), parentId ?? null],
  );
  return row;
}
