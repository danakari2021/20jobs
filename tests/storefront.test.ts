import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../server/db/migrate';
import { pool, query, queryOne } from '../server/db/pool';
import { hashPassword } from '../server/lib/password';
import { addExchangeRate, createTenant, getTenant, type TenantRow } from '../server/services/tenants';
import { createProduct } from '../server/services/catalog';
import { adjustStock } from '../server/services/inventory';
import {
  ensureStorefront,
  publicCatalog,
  publicStore,
  setPublished,
  setStoreProduct,
  storeContext,
  updateStorefront,
  type StoreContext,
} from '../server/services/storefront';
import {
  addCartItem,
  cartView,
  checkout,
  collectOrderPayment,
  createAppointment,
  createQuoteRequest,
  getOrderByToken,
  listOnlineOrders,
  resolveCart,
  setCartOptions,
  updateOrderStatus,
} from '../server/services/commerce';
import { customerOrderDetail, customerOrders } from '../server/services/customerPortal';

const suite = process.env.DATABASE_URL ? describe : describe.skip;

suite('storefront and online orders (real Postgres)', () => {
  const suffix = Date.now().toString(36);
  let userId = '';
  let otherUserId = '';
  let tenantId = '';
  let tenant: TenantRow;
  let warehouseId = '';
  let riceId = '';
  let hiddenId = '';
  let serviceId = '';
  let slug = '';
  let ctx: StoreContext;
  let firstOrderId = '';
  let firstOrderToken = '';

  beforeAll(async () => {
    await migrate();
    const owner = await queryOne<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, locale)
       VALUES ($1,$2,'Store Owner','en') RETURNING id`,
      [`store-${suffix}@example.com`, await hashPassword('Passw0rd1')],
    );
    userId = owner!.id;
    const other = await queryOne<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, locale)
       VALUES ($1,$2,'Other Shopper','en') RETURNING id`,
      [`shopper-${suffix}@example.com`, await hashPassword('Passw0rd1')],
    );
    otherUserId = other!.id;

    const created = await createTenant(userId, {
      name: `Store Grocery ${suffix}`,
      industryKey: 'grocery',
      country: 'IQ',
      timezone: 'Asia/Baghdad',
      locale: 'en',
      baseCurrency: 'USD',
      currencies: ['USD', 'IQD'],
      paymentMethods: ['cash', 'credit'],
      starterCatalog: false,
    });
    tenantId = created.tenantId;
    tenant = await getTenant(tenantId);
    const warehouse = await queryOne<{ id: string }>('SELECT id FROM warehouses WHERE tenant_id = $1', [tenantId]);
    warehouseId = warehouse!.id;
    await addExchangeRate(tenantId, userId, { baseCurrency: 'USD', quoteCurrency: 'IQD', rate: '1310' });

    const rice = await createProduct(tenantId, tenant, userId, {
      name: 'Basmati rice 5kg',
      price: '10.00',
      cost: '4.00',
      trackInventory: true,
      categoryId: null,
    });
    riceId = rice.id;
    await adjustStock(tenantId, userId, { warehouseId, productId: riceId, qty: '50' });

    const hidden = await createProduct(tenantId, tenant, userId, {
      name: 'Unpublished item',
      price: '99.00',
      cost: '80.00',
      trackInventory: false,
    });
    hiddenId = hidden.id;

    const service = await createProduct(tenantId, tenant, userId, {
      name: 'Haircut',
      kind: 'service',
      price: '15.00',
      trackInventory: false,
      attributes: { durationMinutes: 45 },
    });
    serviceId = service.id;

    const settings = await ensureStorefront(tenant);
    slug = settings.slug;

    await setStoreProduct(tenantId, userId, riceId, {
      isPublished: true,
      isFeatured: true,
      imageUrl: 'https://example.com/rice.jpg',
      badge: 'Fresh',
    });
    await setStoreProduct(tenantId, userId, serviceId, { isPublished: true });
    // hiddenId is intentionally never published.

    await updateStorefront(tenant, userId, {
      storeName: `Store Grocery ${suffix}`,
      tagline: 'Daily fresh groceries',
      accent: '#3ddc97',
      languages: ['en', 'ar'],
      currencies: ['USD', 'IQD'],
      paymentMethods: ['cod', 'pay_at_pickup', 'bank_transfer'],
      guestCheckout: true,
      sections: [
        { key: 'cover', visible: true },
        { key: 'featured', visible: true },
      ],
      fulfillment: {
        pickup: { enabled: true, location: 'Main street 1', instructions: 'Ring the bell' },
        delivery: {
          enabled: true,
          minOrderMinor: '5.00',
          preparationMinutes: 30,
          zones: [
            {
              id: 'zone-center',
              name: 'City centre',
              feeMinor: '2.00',
              minOrderMinor: '5.00',
              freeOverMinor: '50.00',
              etaMinutes: 30,
            },
          ],
        },
      },
      policies: { returns: 'Returns within 3 days', privacy: 'No data sold', terms: 'Standard terms' },
    });
    await setPublished(tenantId, userId, true);

    const context = await storeContext(slug);
    if ('redirectTo' in context) throw new Error('store did not resolve');
    ctx = context;
  });

  afterAll(async () => {
    if (tenantId) await query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    if (userId) await query('DELETE FROM users WHERE id = $1', [userId]);
    if (otherUserId) await query('DELETE FROM users WHERE id = $1', [otherUserId]);
    await pool.end();
  });

  it('publishes a public store that never exposes cost or unpublished items', async () => {
    const store = await publicStore(slug);
    if ('redirectTo' in store) throw new Error('unexpected redirect');
    expect(store.slug).toBe(slug);
    expect(store.acceptingOrders).toBe(true);
    expect(store.paymentMethods.map((method) => method.key)).toContain('cod');
    expect(store.fulfillment.delivery.zones[0]?.feeMinor).toBe('200');

    const catalog = await publicCatalog(slug);
    const names = catalog.items.map((item) => item.name);
    expect(names).toContain('Basmati rice 5kg');
    expect(names).not.toContain('Unpublished item');
    const rice = catalog.items.find((item) => item.id === riceId)!;
    expect(rice).not.toHaveProperty('costMinor');
    expect(JSON.stringify(rice)).not.toContain('4.00');
    expect(rice.priceMinor).toBe('1000');
    expect(rice.available).toBe(true);
  });

  it('keeps a per-business cart with server prices and a delivery fee', async () => {
    const { cart } = await resolveCart(ctx, null, null);
    const added = await addCartItem(ctx, cart.guest_token, null, { productId: riceId, qty: '2' });
    expect(added.subtotalMinor).toBe('2000');
    expect(added.totalMinor).toBe('2000');

    const withDelivery = await setCartOptions(ctx, cart.guest_token, null, {
      fulfillmentMode: 'delivery',
      zoneId: 'zone-center',
    });
    expect(withDelivery.deliveryFeeMinor).toBe('200');
    expect(withDelivery.totalMinor).toBe('2200');

    // The client cannot inject a price: the cart stores catalogue prices only.
    const stored = await queryOne<{ unit_price_minor: string }>(
      'SELECT unit_price_minor::text FROM cart_items WHERE cart_id = $1 AND product_id = $2',
      [cart.id, riceId],
    );
    expect(stored?.unit_price_minor).toBe('1000');
  });

  it('creates exactly one order for a repeated checkout and commits stock', async () => {
    const before = await queryOne<{ qty: string }>(
      'SELECT qty_milli::text AS qty FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2',
      [riceId, warehouseId],
    );
    const { cart } = await resolveCart(ctx, null, null);
    await addCartItem(ctx, cart.guest_token, null, { productId: riceId, qty: '2' });

    const key = `store-checkout-${suffix}`;
    const first = await checkout({
      slug,
      cartToken: cart.guest_token,
      user: null,
      input: {
        guest: { name: 'Guest Buyer', phone: '07701234567' },
        fulfillmentMode: 'pickup',
        paymentMethod: 'cod',
        idempotencyKey: key,
      },
    });
    firstOrderToken = first.token;
    const second = await checkout({
      slug,
      cartToken: cart.guest_token,
      user: null,
      input: {
        guest: { name: 'Guest Buyer', phone: '07701234567' },
        fulfillmentMode: 'pickup',
        paymentMethod: 'cod',
        idempotencyKey: key,
      },
    });

    expect(second.duplicate).toBe(true);
    expect(second.order.number).toBe(first.order.number);
    expect(first.order.status).toBe('pending');
    expect(first.order.paymentStatus).toBe('unpaid');
    expect(first.order.totalMinor).toBe('2000');

    const count = await queryOne<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM sales WHERE tenant_id = $1 AND idempotency_key = $2',
      [tenantId, key],
    );
    expect(count?.count).toBe('1');

    const sale = await queryOne<{ id: string }>('SELECT id FROM sales WHERE tenant_id = $1 AND public_token = $2', [
      tenantId,
      firstOrderToken,
    ]);
    firstOrderId = sale!.id;

    const after = await queryOne<{ qty: string }>(
      'SELECT qty_milli::text AS qty FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2',
      [riceId, warehouseId],
    );
    expect(BigInt(before!.qty) - BigInt(after!.qty)).toBe(2000n);

    const reservations = await queryOne<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM inventory_reservations WHERE sale_id = $1 AND status = 'committed'",
      [firstOrderId],
    );
    expect(reservations?.count).toBe('1');
  });

  it('shows the order in the admin queue and lets the customer track it', async () => {
    const orders = await listOnlineOrders(tenantId);
    expect(orders.map((order) => order.id)).toContain(firstOrderId);
    expect(orders[0]?.sourceChannel).not.toBe('POS');

    const tracked = await getOrderByToken(firstOrderToken);
    expect(tracked.number).toBeDefined();
    expect(tracked.paymentStatus).toBe('unpaid');
    expect(tracked.lines[0]?.name).toBe('Basmati rice 5kg');

    await updateOrderStatus(tenantId, { userId, kind: 'staff' }, firstOrderId, 'confirmed', 'Accepted');
    const confirmed = await getOrderByToken(firstOrderToken);
    expect(confirmed.status).toBe('confirmed');
    expect(confirmed.history.some((entry) => entry.status === 'confirmed')).toBe(true);
  });

  it('records cash-on-delivery payment against the receivable', async () => {
    const before = await queryOne<{ balance: string }>(
      `SELECT COALESCE(SUM(amount_minor),0)::text AS balance FROM party_ledger
        WHERE tenant_id = $1 AND party_type = 'customer' AND ref_id = $2`,
      [tenantId, firstOrderId],
    );
    expect(BigInt(before!.balance)).toBe(2000n);

    await collectOrderPayment(tenantId, userId, firstOrderId, 'cash');
    const sale = await queryOne<{ payment_status: string; paid_minor: string }>(
      'SELECT payment_status, paid_minor::text FROM sales WHERE id = $1',
      [firstOrderId],
    );
    expect(sale?.payment_status).toBe('paid');
    expect(sale?.paid_minor).toBe('2000');

    const balance = await queryOne<{ balance: string }>(
      `SELECT COALESCE(SUM(amount_minor),0)::text AS balance FROM party_ledger
        WHERE tenant_id = $1 AND party_type = 'customer' AND ref_id = $2`,
      [tenantId, firstOrderId],
    );
    expect(BigInt(balance!.balance)).toBe(0n);
  });

  it('cancels an order, releases stock and reverses the ledger', async () => {
    const { cart } = await resolveCart(ctx, null, null);
    await addCartItem(ctx, cart.guest_token, null, { productId: riceId, qty: '3' });
    const placed = await checkout({
      slug,
      cartToken: cart.guest_token,
      user: null,
      input: {
        guest: { name: 'Cancel Buyer', phone: '07709999999' },
        fulfillmentMode: 'pickup',
        paymentMethod: 'pay_at_pickup',
        idempotencyKey: `cancel-${suffix}`,
      },
    });
    const sale = await queryOne<{ id: string }>('SELECT id FROM sales WHERE tenant_id = $1 AND public_token = $2', [
      tenantId,
      placed.token,
    ]);
    const saleId = sale!.id;

    const before = await queryOne<{ qty: string }>(
      'SELECT qty_milli::text AS qty FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2',
      [riceId, warehouseId],
    );
    await updateOrderStatus(tenantId, { userId, kind: 'staff' }, saleId, 'cancelled', 'Out of stock today');

    const after = await queryOne<{ qty: string }>(
      'SELECT qty_milli::text AS qty FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2',
      [riceId, warehouseId],
    );
    expect(BigInt(after!.qty) - BigInt(before!.qty)).toBe(3000n);

    const cancelled = await queryOne<{ status: string }>('SELECT status FROM sales WHERE id = $1', [saleId]);
    expect(cancelled?.status).toBe('cancelled');
    const reservations = await queryOne<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM inventory_reservations WHERE sale_id = $1 AND status = 'released'",
      [saleId],
    );
    expect(reservations?.count).toBe('1');
    const ledger = await queryOne<{ balance: string }>(
      `SELECT COALESCE(SUM(amount_minor),0)::text AS balance FROM party_ledger
        WHERE tenant_id = $1 AND party_type = 'customer' AND ref_id = $2`,
      [tenantId, saleId],
    );
    expect(BigInt(ledger!.balance)).toBe(0n);
  });

  it('never oversells the last unit to two simultaneous checkouts', async () => {
    const product = await createProduct(tenantId, tenant, userId, {
      name: `Last unit ${suffix}`,
      price: '7.00',
      cost: '3.00',
      trackInventory: true,
    });
    await adjustStock(tenantId, userId, { warehouseId, productId: product.id, qty: '1' });
    await setStoreProduct(tenantId, userId, product.id, { isPublished: true });

    const cartA = await resolveCart(ctx, null, null);
    const cartB = await resolveCart(ctx, null, null);
    await addCartItem(ctx, cartA.cart.guest_token, null, { productId: product.id, qty: '1' });
    await addCartItem(ctx, cartB.cart.guest_token, null, { productId: product.id, qty: '1' });

    const attempt = (cartToken: string, key: string) =>
      checkout({
        slug,
        cartToken,
        user: null,
        input: {
          guest: { name: 'Race Buyer', phone: `0770${key.slice(-4)}` },
          fulfillmentMode: 'pickup',
          paymentMethod: 'cod',
          idempotencyKey: key,
        },
      });

    const results = await Promise.allSettled([
      attempt(String(cartA.cart.guest_token), `race-a-${suffix}`),
      attempt(String(cartB.cart.guest_token), `race-b-${suffix}`),
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const level = await queryOne<{ qty: string }>(
      'SELECT qty_milli::text AS qty FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2',
      [product.id, warehouseId],
    );
    expect(level?.qty).toBe('0');
  });

  it('applies the delivery fee, minimum order and IQD conversion on the server', async () => {
    const { cart } = await resolveCart(ctx, null, null);
    await addCartItem(ctx, cart.guest_token, null, { productId: riceId, qty: '2' });
    await setCartOptions(ctx, cart.guest_token, null, {
      fulfillmentMode: 'delivery',
      zoneId: 'zone-center',
      currency: 'IQD',
    });
    const view = await cartView(ctx, (await resolveCart(ctx, cart.guest_token, null)).cart);
    expect(view.currency).toBe('IQD');
    // 2 × 10 USD at 1310 = 26,200 IQD (26,200,000 IQD minor units, 3 decimals),
    // plus a 2 USD (2,620 IQD) delivery fee.
    expect(view.subtotalMinor).toBe('26200000');
    expect(view.deliveryFeeMinor).toBe('2620000');
    expect(view.totalMinor).toBe('28820000');

    const placed = await checkout({
      slug,
      cartToken: cart.guest_token,
      user: null,
      input: {
        guest: { name: 'Dinar Buyer', phone: '07705554444' },
        fulfillmentMode: 'delivery',
        zoneId: 'zone-center',
        address: { city: 'Baghdad', street: 'Karrada 12' },
        paymentMethod: 'bank_transfer',
        idempotencyKey: `iqd-${suffix}`,
      },
    });
    expect(placed.order.currency).toBe('IQD');
    expect(placed.order.paymentStatus).toBe('pending_verification');
    expect(placed.order.deliveryFeeMinor).toBe('2620000');
    expect(BigInt(placed.order.totalMinor)).toBe(28820000n);
  });

  it('refuses a delivery order without an address and a store below minimum', async () => {
    const cheap = await createProduct(tenantId, tenant, userId, {
      name: `Single candy ${suffix}`,
      price: '1.00',
      trackInventory: false,
    });
    await setStoreProduct(tenantId, userId, cheap.id, { isPublished: true });

    const { cart } = await resolveCart(ctx, null, null);
    await addCartItem(ctx, cart.guest_token, null, { productId: cheap.id, qty: '1' });
    await setCartOptions(ctx, cart.guest_token, null, { fulfillmentMode: 'delivery', zoneId: 'zone-center' });

    await expect(
      checkout({
        slug,
        cartToken: cart.guest_token,
        user: null,
        input: {
          guest: { name: 'Small Buyer', phone: '07701112222' },
          fulfillmentMode: 'delivery',
          zoneId: 'zone-center',
          address: { street: 'Test street' },
          paymentMethod: 'cod',
          idempotencyKey: `min-${suffix}`,
        },
      }),
    ).rejects.toThrow(/minimum order/);

    await expect(
      checkout({
        slug,
        cartToken: cart.guest_token,
        user: null,
        input: {
          guest: { name: 'No Address', phone: '07701113333' },
          fulfillmentMode: 'delivery',
          zoneId: 'zone-center',
          paymentMethod: 'cod',
          idempotencyKey: `noaddr-${suffix}`,
        },
      }),
    ).rejects.toThrow(/delivery address/);
  });

  it('prevents double-booking the same staff slot and stores quote details', async () => {
    const startsAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const first = await createAppointment(slug, {
      productId: serviceId,
      name: 'Salon Client',
      phone: '07704445555',
      staffId: userId,
      startsAt,
    });
    expect(first.token).toBeTruthy();

    await expect(
      createAppointment(slug, {
        productId: serviceId,
        name: 'Second Client',
        phone: '07704446666',
        staffId: userId,
        startsAt,
      }),
    ).rejects.toThrow(/already booked/);

    const quote = await createQuoteRequest(slug, {
      productId: riceId,
      name: 'Print Buyer',
      phone: '07707778888',
      details: { width: '200cm', height: '100cm', material: 'vinyl', quantity: '3' },
      notes: 'Deliver before Friday',
    });
    expect(quote.reference).toMatch(/^Q-/);
    const stored = await queryOne<{ payload: { details: Record<string, string> } }>(
      'SELECT payload FROM quote_requests WHERE tenant_id = $1 AND public_token = $2',
      [tenantId, quote.token],
    );
    expect(stored?.payload.details.width).toBe('200cm');
    expect(stored?.payload.details.material).toBe('vinyl');
  });

  it('keeps customer records isolated between identities', async () => {
    const ownerCustomer = await queryOne<{ id: string }>(
      'SELECT id FROM customers WHERE tenant_id = $1 AND phone = $2',
      [tenantId, '07701234567'],
    );
    expect(ownerCustomer).toBeTruthy();

    // The other user has no relationship with this business yet.
    await expect(customerOrderDetail(otherUserId, firstOrderId)).rejects.toThrow(/ORDER_NOT_FOUND/);

    await query('UPDATE customers SET user_id = $2 WHERE id = $1', [ownerCustomer!.id, otherUserId]);
    const detail = await customerOrderDetail(otherUserId, firstOrderId);
    expect(detail.number).toBeDefined();
    expect(detail.lines.length).toBeGreaterThan(0);
    const list = await customerOrders(otherUserId);
    expect(list.map((order) => order.id)).toContain(firstOrderId);
  });

  it('refuses to publish a store without any published item', async () => {
    const second = await createTenant(userId, {
      name: `Empty Store ${suffix}`,
      industryKey: 'grocery',
      country: 'IQ',
      timezone: 'Asia/Baghdad',
      locale: 'en',
      baseCurrency: 'USD',
      currencies: ['USD'],
      paymentMethods: ['cash'],
      starterCatalog: false,
    });
    try {
      const emptyTenant = await getTenant(second.tenantId);
      await ensureStorefront(emptyTenant);
      await expect(setPublished(second.tenantId, userId, true)).rejects.toThrow(/Publish at least one item/);
    } finally {
      await query('DELETE FROM tenants WHERE id = $1', [second.tenantId]);
    }
  });
});
