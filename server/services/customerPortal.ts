/**
 * Customer web app services. A person has ONE identity (users); every business
 * relationship is a tenant-scoped `customers` row linked by user_id, so one
 * account can shop with several businesses without ever seeing another
 * customer's or another business's private data.
 */
import { query, queryOne } from '../db/pool';
import { badRequest, notFound } from '../lib/http';

interface CustomerRow {
  id: string;
  tenant_id: string;
  user_id: string | null;
  name: string;
  phone: string | null;
  email: string | null;
}

export async function customerBusinesses(userId: string) {
  return query<{
    tenantId: string;
    customerId: string;
    name: string;
    slug: string | null;
    logoUrl: string | null;
    currency: string;
    orders: string;
    lastOrderAt: string | null;
  }>(
    `SELECT t.id AS "tenantId", c.id AS "customerId", t.name,
            s.slug, s.logo_url AS "logoUrl", t.base_currency AS currency,
            (SELECT COUNT(*) FROM sales sa WHERE sa.tenant_id = t.id AND sa.customer_id = c.id)::text AS orders,
            (SELECT MAX(sa.created_at) FROM sales sa WHERE sa.tenant_id = t.id AND sa.customer_id = c.id) AS "lastOrderAt"
       FROM customers c
       JOIN tenants t ON t.id = c.tenant_id
       LEFT JOIN storefront_settings s ON s.tenant_id = t.id
      WHERE c.user_id = $1
      ORDER BY "lastOrderAt" DESC NULLS LAST`,
    [userId],
  );
}

export async function ensureCustomer(userId: string, tenantId: string, fallbackName?: string): Promise<CustomerRow> {
  const existing = await queryOne<CustomerRow>(
    `SELECT id, tenant_id, user_id, name, phone, email FROM customers
      WHERE tenant_id = $1 AND user_id = $2`,
    [tenantId, userId],
  );
  if (existing) return existing;
  const user = await queryOne<{ full_name: string; email: string }>(
    'SELECT full_name, email FROM users WHERE id = $1',
    [userId],
  );
  if (!user) throw notFound('USER_NOT_FOUND');
  const created = await queryOne<CustomerRow>(
    `INSERT INTO customers (tenant_id, user_id, name, email, source)
     VALUES ($1,$2,$3,$4,'customer_app')
     RETURNING id, tenant_id, user_id, name, phone, email`,
    [tenantId, userId, fallbackName?.trim() || user.full_name, user.email],
  );
  if (!created) throw badRequest('CUSTOMER_CREATE_FAILED');
  return created;
}

export async function customerOrders(userId: string, tenantId?: string) {
  return query<{
    id: string;
    tenantId: string;
    storeName: string;
    storeSlug: string | null;
    number: string;
    status: string;
    paymentStatus: string;
    fulfillmentStatus: string | null;
    fulfillmentMode: string | null;
    currency: string;
    totalMinor: string;
    paidMinor: string;
    createdAt: string;
    itemCount: string;
  }>(
    `SELECT s.id, s.tenant_id AS "tenantId", t.name AS "storeName", ss.slug AS "storeSlug",
            s.number, s.status, s.payment_status AS "paymentStatus",
            s.fulfillment_status AS "fulfillmentStatus", s.fulfillment_mode AS "fulfillmentMode",
            s.currency, s.total_minor::text AS "totalMinor", s.paid_minor::text AS "paidMinor",
            s.created_at AS "createdAt",
            (SELECT COUNT(*) FROM sale_lines sl WHERE sl.sale_id = s.id)::text AS "itemCount"
       FROM sales s
       JOIN customers c ON c.id = s.customer_id
       JOIN tenants t ON t.id = s.tenant_id
       LEFT JOIN storefront_settings ss ON ss.tenant_id = s.tenant_id
      WHERE c.user_id = $1 AND ($2::uuid IS NULL OR s.tenant_id = $2::uuid)
      ORDER BY s.created_at DESC
      LIMIT 100`,
    [userId, tenantId ?? null],
  );
}

export async function customerOrderDetail(userId: string, saleId: string) {
  const order = await queryOne<{
    id: string;
    tenantId: string;
    storeName: string;
    storeSlug: string | null;
    logoUrl: string | null;
    number: string;
    status: string;
    paymentStatus: string;
    fulfillmentStatus: string | null;
    fulfillmentMode: string | null;
    currency: string;
    subtotalMinor: string;
    discountMinor: string;
    taxMinor: string;
    totalMinor: string;
    paidMinor: string;
    customerNote: string | null;
    deliveryAddress: Record<string, string> | null;
    channelMetadata: Record<string, unknown>;
    createdAt: string;
    publicToken: string | null;
  }>(
    `SELECT s.id, s.tenant_id AS "tenantId", t.name AS "storeName", ss.slug AS "storeSlug",
            ss.logo_url AS "logoUrl", s.number, s.status, s.payment_status AS "paymentStatus",
            s.fulfillment_status AS "fulfillmentStatus", s.fulfillment_mode AS "fulfillmentMode",
            s.currency, s.subtotal_minor::text AS "subtotalMinor", s.discount_minor::text AS "discountMinor",
            s.tax_minor::text AS "taxMinor", s.total_minor::text AS "totalMinor",
            s.paid_minor::text AS "paidMinor", s.customer_note AS "customerNote",
            s.delivery_address AS "deliveryAddress", s.channel_metadata AS "channelMetadata",
            s.created_at AS "createdAt", s.public_token AS "publicToken"
       FROM sales s
       JOIN customers c ON c.id = s.customer_id
       JOIN tenants t ON t.id = s.tenant_id
       LEFT JOIN storefront_settings ss ON ss.tenant_id = s.tenant_id
      WHERE s.id = $1 AND c.user_id = $2`,
    [saleId, userId],
  );
  if (!order) throw notFound('ORDER_NOT_FOUND');

  const lines = await query<{
    productId: string | null;
    name: string;
    unit: string;
    qtyMilli: string;
    unitPriceMinor: string;
    lineTotalMinor: string;
  }>(
    `SELECT product_id AS "productId", name, unit, qty_milli::text AS "qtyMilli",
            unit_price_minor::text AS "unitPriceMinor", line_total_minor::text AS "lineTotalMinor"
       FROM sale_lines WHERE sale_id = $1 ORDER BY id`,
    [saleId],
  );
  const payments = await query<{
    method: string;
    amountMinor: string;
    currency: string;
    createdAt: string;
  }>(
    `SELECT method, amount_minor::text AS "amountMinor", currency, created_at AS "createdAt"
       FROM sale_payments WHERE sale_id = $1 ORDER BY created_at`,
    [saleId],
  );
  const history = await query<{ status: string; note: string | null; at: string }>(
    `SELECT status, note, created_at AS at FROM order_status_history
      WHERE sale_id = $1 ORDER BY created_at`,
    [saleId],
  );

  return {
    ...order,
    deliveryFeeMinor: String((order.channelMetadata ?? {}).deliveryFeeMinor ?? '0'),
    paymentMethod: ((order.channelMetadata ?? {}).paymentMethod as string | undefined) ?? null,
    lines,
    payments,
    history,
    canCancel: ['pending', 'confirmed'].includes(order.status),
    canReorder: lines.some((line) => Boolean(line.productId)),
  };
}

export async function customerAddresses(userId: string, tenantId: string) {
  const customer = await ensureCustomer(userId, tenantId);
  return query<{
    id: string;
    label: string | null;
    country: string | null;
    province: string | null;
    city: string | null;
    district: string | null;
    street: string | null;
    building: string | null;
    apartment: string | null;
    landmark: string | null;
    phone: string | null;
    instructions: string | null;
    isDefault: boolean;
  }>(
    `SELECT id, label, country, province, city, district, street, building, apartment,
            landmark, phone, instructions, is_default AS "isDefault"
       FROM customer_addresses
      WHERE tenant_id = $1 AND customer_id = $2
      ORDER BY is_default DESC, created_at DESC`,
    [tenantId, customer.id],
  );
}

export interface AddressInput {
  label?: string | null;
  country?: string | null;
  province?: string | null;
  city?: string | null;
  district?: string | null;
  street?: string | null;
  building?: string | null;
  apartment?: string | null;
  landmark?: string | null;
  phone?: string | null;
  instructions?: string | null;
  isDefault?: boolean;
}

export async function saveCustomerAddress(
  userId: string,
  tenantId: string,
  addressId: string | null,
  input: AddressInput,
) {
  const customer = await ensureCustomer(userId, tenantId);
  const values = [
    input.label?.slice(0, 60) ?? null,
    input.country?.slice(0, 80) ?? null,
    input.province?.slice(0, 80) ?? null,
    input.city?.slice(0, 80) ?? null,
    input.district?.slice(0, 80) ?? null,
    input.street?.slice(0, 200) ?? null,
    input.building?.slice(0, 60) ?? null,
    input.apartment?.slice(0, 60) ?? null,
    input.landmark?.slice(0, 200) ?? null,
    input.phone?.slice(0, 40) ?? null,
    input.instructions?.slice(0, 500) ?? null,
  ];
  if (!values[5] && !values[8]) {
    throw badRequest('ADDRESS_REQUIRED', 'Add a street or a landmark');
  }
  if (input.isDefault) {
    await query('UPDATE customer_addresses SET is_default = false WHERE tenant_id = $1 AND customer_id = $2', [
      tenantId,
      customer.id,
    ]);
  }

  if (addressId) {
    const updated = await queryOne<{ id: string }>(
      `UPDATE customer_addresses SET
         label = $4, country = $5, province = $6, city = $7, district = $8, street = $9,
         building = $10, apartment = $11, landmark = $12, phone = $13, instructions = $14,
         is_default = COALESCE($15, is_default), updated_at = now()
       WHERE id = $1 AND tenant_id = $2 AND customer_id = $3 RETURNING id`,
      [addressId, tenantId, customer.id, ...values, input.isDefault ?? null],
    );
    if (!updated) throw notFound('ADDRESS_NOT_FOUND');
    return { id: updated.id };
  }
  const created = await queryOne<{ id: string }>(
    `INSERT INTO customer_addresses
       (tenant_id, customer_id, label, country, province, city, district, street, building,
        apartment, landmark, phone, instructions, is_default)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [tenantId, customer.id, ...values, input.isDefault ?? false],
  );
  if (!created) throw badRequest('ADDRESS_CREATE_FAILED');
  return { id: created.id };
}

export async function deleteCustomerAddress(userId: string, tenantId: string, addressId: string) {
  const customer = await ensureCustomer(userId, tenantId);
  const row = await queryOne<{ id: string }>(
    'DELETE FROM customer_addresses WHERE id = $1 AND tenant_id = $2 AND customer_id = $3 RETURNING id',
    [addressId, tenantId, customer.id],
  );
  if (!row) throw notFound('ADDRESS_NOT_FOUND');
  return { ok: true };
}

export async function customerFavorites(userId: string, tenantId?: string) {
  return query<{
    tenantId: string;
    storeName: string;
    storeSlug: string | null;
    productId: string;
    name: string;
    priceMinor: string;
    currency: string;
    imageUrl: string | null;
    available: boolean;
    createdAt: string;
  }>(
    `SELECT f.tenant_id AS "tenantId", t.name AS "storeName", ss.slug AS "storeSlug",
            f.product_id AS "productId", p.name, p.price_minor::text AS "priceMinor", p.currency,
            si.image_url AS "imageUrl",
            (p.track_inventory = false OR COALESCE((SELECT SUM(il.qty_milli) FROM inventory_levels il
              WHERE il.product_id = p.id AND il.tenant_id = p.tenant_id), 0) > 0) AS available,
            f.created_at AS "createdAt"
       FROM customer_favorites f
       JOIN customers c ON c.id = f.customer_id
       JOIN tenants t ON t.id = f.tenant_id
       LEFT JOIN storefront_settings ss ON ss.tenant_id = f.tenant_id
       JOIN products p ON p.id = f.product_id
       LEFT JOIN storefront_items si ON si.product_id = p.id AND si.tenant_id = f.tenant_id
      WHERE c.user_id = $1 AND ($2::uuid IS NULL OR f.tenant_id = $2::uuid)
      ORDER BY f.created_at DESC`,
    [userId, tenantId ?? null],
  );
}

export async function setFavorite(userId: string, tenantId: string, productId: string, favorite: boolean) {
  const customer = await ensureCustomer(userId, tenantId);
  const product = await queryOne<{ id: string }>(
    `SELECT p.id FROM storefront_items si
       JOIN products p ON p.id = si.product_id AND p.tenant_id = si.tenant_id
      WHERE si.tenant_id = $1 AND si.product_id = $2 AND si.is_published = true`,
    [tenantId, productId],
  );
  if (!product) throw notFound('PRODUCT_NOT_FOUND');
  if (favorite) {
    await query(
      `INSERT INTO customer_favorites (tenant_id, customer_id, product_id) VALUES ($1,$2,$3)
       ON CONFLICT DO NOTHING`,
      [tenantId, customer.id, productId],
    );
  } else {
    await query('DELETE FROM customer_favorites WHERE tenant_id = $1 AND customer_id = $2 AND product_id = $3', [
      tenantId,
      customer.id,
      productId,
    ]);
  }
  return { favorite };
}

export async function customerNotifications(userId: string, unreadOnly = false) {
  return query<{
    id: string;
    tenantId: string;
    storeName: string;
    kind: string;
    title: string;
    body: string | null;
    readAt: string | null;
    createdAt: string;
  }>(
    `SELECT n.id, n.tenant_id AS "tenantId", t.name AS "storeName", n.kind, n.title, n.body,
            n.read_at AS "readAt", n.created_at AS "createdAt"
       FROM customer_notifications n
       JOIN customers c ON c.id = n.customer_id
       JOIN tenants t ON t.id = n.tenant_id
      WHERE c.user_id = $1 AND ($2::boolean = false OR n.read_at IS NULL)
      ORDER BY n.created_at DESC
      LIMIT 100`,
    [userId, unreadOnly],
  );
}

export async function markNotificationsRead(userId: string, notificationId?: string) {
  await query(
    `UPDATE customer_notifications SET read_at = now()
      WHERE customer_id IN (SELECT id FROM customers WHERE user_id = $1)
        AND read_at IS NULL AND ($2::uuid IS NULL OR id = $2::uuid)`,
    [userId, notificationId ?? null],
  );
  return { ok: true };
}

export async function createSupportRequest(
  userId: string,
  tenantId: string,
  input: { subject: string; message: string; saleId?: string | null },
) {
  const customer = await ensureCustomer(userId, tenantId);
  const created = await queryOne<{ id: string }>(
    `INSERT INTO customer_support_requests (tenant_id, customer_id, sale_id, subject, message)
     VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [
      tenantId,
      customer.id,
      input.saleId ?? null,
      input.subject.trim().slice(0, 160),
      input.message.trim().slice(0, 4000),
    ],
  );
  if (!created) throw badRequest('SUPPORT_CREATE_FAILED');
  return { id: created.id };
}

export async function customerSupportRequests(userId: string) {
  return query<{
    id: string;
    tenantId: string;
    storeName: string;
    subject: string;
    message: string;
    status: string;
    createdAt: string;
  }>(
    `SELECT r.id, r.tenant_id AS "tenantId", t.name AS "storeName", r.subject, r.message,
            r.status, r.created_at AS "createdAt"
       FROM customer_support_requests r
       JOIN customers c ON c.id = r.customer_id
       JOIN tenants t ON t.id = r.tenant_id
      WHERE c.user_id = $1
      ORDER BY r.created_at DESC
      LIMIT 100`,
    [userId],
  );
}

export async function updateCustomerProfile(userId: string, input: { fullName?: string; phone?: string }) {
  if (input.fullName?.trim()) {
    await query('UPDATE users SET full_name = $2, updated_at = now() WHERE id = $1', [
      userId,
      input.fullName.trim().slice(0, 160),
    ]);
  }
  if (input.phone !== undefined) {
    await query('UPDATE customers SET phone = $2, updated_at = now() WHERE user_id = $1', [
      userId,
      input.phone.trim().slice(0, 40) || null,
    ]);
  }
  return { ok: true };
}
