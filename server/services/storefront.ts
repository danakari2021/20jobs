import {
  DEFAULT_STORE_SECTIONS,
  STORE_PAYMENT_METHODS,
  STORE_SECTIONS,
  isStorePaymentMethod,
  storeModesFor,
  type DeliveryZone,
  type PublicProduct,
  type PublicStore,
  type StoreCustomerPolicy,
  type StoreFulfillment,
  type StorePaymentMethod,
  type StorePolicies,
  type StoreSection,
  type StoreSectionKey,
  type StorefrontSettings,
} from '../../shared/storefront';
import { CURRENCIES, isCurrencyCode } from '../../shared/currency';
import { LOCALES } from '../../shared/locales';
import { getIndustry } from '../../shared/industries';
import { parseDecimalToMinor, minorToDecimalString } from '../../shared/money';
import { pool, query, queryOne, withTransaction } from '../db/pool';
import { badRequest, conflict, notFound } from '../lib/http';
import { recordAudit } from '../lib/audit';
import { slugify, type TenantRow } from './tenants';

export const DEFAULT_PAYMENT_INSTRUCTIONS: Record<StorePaymentMethod, string> = {
  cod: 'Pay the courier in cash when your order arrives.',
  pay_at_pickup: 'Pay at the counter when you collect your order.',
  bank_transfer:
    'Transfer the total to the business bank account and keep the reference. The order is confirmed after the payment is verified.',
};

const DEFAULT_FULFILLMENT: StoreFulfillment = {
  pickup: { enabled: true, location: '', instructions: '' },
  delivery: { enabled: false, minOrderMinor: '0', preparationMinutes: 45, zones: [] },
};

const DEFAULT_POLICIES: StorePolicies = { returns: '', privacy: '', terms: '' };

interface SettingsRow {
  tenant_id: string;
  slug: string;
  enabled: boolean;
  published: boolean;
  store_name: string | null;
  tagline: string | null;
  description: string | null;
  logo_url: string | null;
  cover_url: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  address: string | null;
  accent: string | null;
  theme: string;
  languages: string[];
  currencies: string[];
  layout: string;
  sections: StoreSection[];
  announcement: string | null;
  ordering_enabled: boolean;
  show_exact_stock: boolean;
  hide_out_of_stock: boolean;
  guest_checkout: boolean;
  customer_registration: string;
  payment_methods: string[];
  payment_instructions: Record<string, string>;
  fulfillment: StoreFulfillment;
  policies: StorePolicies;
  seo: { title?: string; description?: string };
  working_hours: Record<string, string>;
  published_at: string | null;
  tenant_name: string;
  tenant_slug: string;
  industry_key: string;
  base_currency: string;
  tenant_currencies: string[];
  tenant_locale: string;
  tenant_settings: Record<string, unknown>;
}

const SETTINGS_SELECT = `
  SELECT s.*, t.name AS tenant_name, t.slug AS tenant_slug, t.industry_key,
         t.base_currency, t.currencies AS tenant_currencies, t.locale AS tenant_locale,
         t.settings AS tenant_settings
    FROM storefront_settings s
    JOIN tenants t ON t.id = s.tenant_id`;

function normalizeSections(value: unknown): StoreSection[] {
  const known = new Set(STORE_SECTIONS.map((section) => section.key));
  const seen = new Set<StoreSectionKey>();
  const result: StoreSection[] = [];
  if (Array.isArray(value)) {
    for (const entry of value) {
      const key = (entry as { key?: unknown })?.key;
      if (typeof key !== 'string' || !known.has(key as StoreSectionKey) || seen.has(key as StoreSectionKey)) continue;
      seen.add(key as StoreSectionKey);
      result.push({ key: key as StoreSectionKey, visible: Boolean((entry as { visible?: unknown }).visible) });
    }
  }
  for (const section of DEFAULT_STORE_SECTIONS) {
    if (!seen.has(section.key)) result.push({ ...section });
  }
  return result;
}

function normalizeZones(value: unknown, minorUnits: number): DeliveryZone[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 30).map((entry, index) => {
    const zone = entry as Record<string, unknown>;
    const money = (input: unknown): string => {
      if (input === undefined || input === null || input === '') return '0';
      try {
        const minor = parseDecimalToMinor(String(input), minorUnits);
        return minor < 0n ? '0' : minor.toString();
      } catch {
        return '0';
      }
    };
    return {
      id: typeof zone.id === 'string' && zone.id ? zone.id : `zone-${index + 1}`,
      name: String(zone.name ?? `Zone ${index + 1}`).slice(0, 80),
      feeMinor: money(zone.feeMinor ?? zone.fee),
      minOrderMinor: money(zone.minOrderMinor ?? zone.minOrder),
      freeOverMinor: money(zone.freeOverMinor ?? zone.freeOver),
      etaMinutes: Math.max(0, Math.min(600, Math.trunc(Number(zone.etaMinutes ?? 45)) || 45)),
    };
  });
}

function normalizeFulfillment(value: unknown, minorUnits: number): StoreFulfillment {
  const input = (value ?? {}) as Record<string, unknown>;
  const pickup = (input.pickup ?? {}) as Record<string, unknown>;
  const delivery = (input.delivery ?? {}) as Record<string, unknown>;
  const money = (raw: unknown): string => {
    if (raw === undefined || raw === null || raw === '') return '0';
    try {
      const minor = parseDecimalToMinor(String(raw), minorUnits);
      return minor < 0n ? '0' : minor.toString();
    } catch {
      return '0';
    }
  };
  return {
    pickup: {
      enabled: pickup.enabled !== false,
      location: String(pickup.location ?? '').slice(0, 240),
      instructions: String(pickup.instructions ?? '').slice(0, 500),
    },
    delivery: {
      enabled: Boolean(delivery.enabled),
      minOrderMinor: money(delivery.minOrderMinor),
      preparationMinutes: Math.max(0, Math.min(600, Math.trunc(Number(delivery.preparationMinutes ?? 45)) || 45)),
      zones: normalizeZones(delivery.zones, minorUnits),
    },
  };
}

function minorUnitsFor(currency: string): number {
  return isCurrencyCode(currency) ? CURRENCIES[currency].minorUnits : 2;
}

/**
 * Stored fulfilment is already in minor units; reading it must never re-parse
 * the numbers as decimals (that would multiply every fee by the currency scale).
 */
function readFulfillment(value: unknown): StoreFulfillment {
  const input = (value ?? {}) as Record<string, unknown>;
  const pickup = (input.pickup ?? {}) as Record<string, unknown>;
  const delivery = (input.delivery ?? {}) as Record<string, unknown>;
  const zones = Array.isArray(delivery.zones) ? delivery.zones : [];
  return {
    pickup: {
      enabled: pickup.enabled !== false,
      location: String(pickup.location ?? ''),
      instructions: String(pickup.instructions ?? ''),
    },
    delivery: {
      enabled: Boolean(delivery.enabled),
      minOrderMinor: String(delivery.minOrderMinor ?? '0'),
      preparationMinutes: Math.max(0, Math.min(600, Math.trunc(Number(delivery.preparationMinutes ?? 45)) || 45)),
      zones: zones.slice(0, 30).map((entry, index) => {
        const zone = entry as Record<string, unknown>;
        return {
          id: String(zone.id ?? `zone-${index + 1}`),
          name: String(zone.name ?? ''),
          feeMinor: String(zone.feeMinor ?? '0'),
          minOrderMinor: String(zone.minOrderMinor ?? '0'),
          freeOverMinor: String(zone.freeOverMinor ?? '0'),
          etaMinutes: Math.max(0, Math.min(600, Math.trunc(Number(zone.etaMinutes ?? 45)) || 45)),
        };
      }),
    },
  };
}

function mapSettings(row: SettingsRow): StorefrontSettings {
  return {
    slug: row.slug,
    enabled: row.enabled,
    published: row.published,
    storeName: row.store_name ?? row.tenant_name,
    tagline: row.tagline ?? '',
    description: row.description ?? '',
    logoUrl: row.logo_url,
    coverUrl: row.cover_url,
    contactPhone: row.contact_phone,
    contactEmail: row.contact_email,
    address: row.address,
    accent: row.accent,
    theme: (row.theme as StorefrontSettings['theme']) ?? 'system',
    languages: row.languages ?? ['en'],
    currencies: row.currencies ?? [row.base_currency],
    layout: (row.layout as StorefrontSettings['layout']) ?? 'grid',
    sections: normalizeSections(row.sections),
    announcement: row.announcement,
    orderingEnabled: row.ordering_enabled,
    showExactStock: row.show_exact_stock,
    hideOutOfStock: row.hide_out_of_stock,
    guestCheckout: row.guest_checkout,
    customerRegistration: (row.customer_registration as StoreCustomerPolicy) ?? 'open',
    paymentMethods: (row.payment_methods ?? []).filter(isStorePaymentMethod),
    paymentInstructions: { ...DEFAULT_PAYMENT_INSTRUCTIONS, ...(row.payment_instructions ?? {}) },
    fulfillment: readFulfillment(row.fulfillment),
    policies: { ...DEFAULT_POLICIES, ...(row.policies ?? {}) },
    seoTitle: row.seo?.title ?? null,
    seoDescription: row.seo?.description ?? null,
    workingHours: row.working_hours ?? {},
    publishedAt: row.published_at,
  };
}

/** Creates the store row the first time a business opens storefront settings. */
export async function ensureStorefront(tenant: TenantRow): Promise<StorefrontSettings> {
  const existing = await queryOne<SettingsRow>(`${SETTINGS_SELECT} WHERE s.tenant_id = $1`, [tenant.id]);
  if (existing) return mapSettings(existing);

  const template = getIndustry(tenant.industry_key);
  let slug = tenant.slug;
  const taken = await queryOne<{ tenant_id: string }>(
    'SELECT tenant_id FROM storefront_settings WHERE slug = $1',
    [slug],
  );
  if (taken) slug = `${tenant.slug}-store`;
  const historical = await queryOne<{ slug: string }>('SELECT slug FROM storefront_slug_history WHERE slug = $1', [slug]);
  if (historical) slug = `${tenant.slug}-shop`;

  await query(
    `INSERT INTO storefront_settings
       (tenant_id, slug, store_name, tagline, accent, languages, currencies, sections,
        payment_methods, payment_instructions, fulfillment, policies, working_hours)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     ON CONFLICT (tenant_id) DO NOTHING`,
    [
      tenant.id,
      slug,
      tenant.name,
      '',
      template.accent,
      [tenant.locale],
      tenant.currencies,
      JSON.stringify(DEFAULT_STORE_SECTIONS),
      ['cod', 'pay_at_pickup'],
      JSON.stringify(DEFAULT_PAYMENT_INSTRUCTIONS),
      JSON.stringify(DEFAULT_FULFILLMENT),
      JSON.stringify(DEFAULT_POLICIES),
      JSON.stringify({}),
    ],
  );
  const row = await queryOne<SettingsRow>(`${SETTINGS_SELECT} WHERE s.tenant_id = $1`, [tenant.id]);
  if (!row) throw notFound('STOREFRONT_NOT_FOUND');
  return mapSettings(row);
}

export interface StorefrontSettingsInput {
  storeName?: string;
  tagline?: string;
  description?: string;
  logoUrl?: string | null;
  coverUrl?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  address?: string | null;
  accent?: string | null;
  theme?: 'light' | 'dark' | 'system';
  languages?: string[];
  currencies?: string[];
  layout?: 'grid' | 'list';
  sections?: StoreSection[];
  announcement?: string | null;
  orderingEnabled?: boolean;
  showExactStock?: boolean;
  hideOutOfStock?: boolean;
  guestCheckout?: boolean;
  customerRegistration?: StoreCustomerPolicy;
  paymentMethods?: string[];
  paymentInstructions?: Record<string, string>;
  fulfillment?: StoreFulfillment;
  policies?: StorePolicies;
  seoTitle?: string | null;
  seoDescription?: string | null;
  workingHours?: Record<string, string>;
}

export async function updateStorefront(
  tenant: TenantRow,
  actorUserId: string,
  input: StorefrontSettingsInput,
): Promise<StorefrontSettings> {
  await ensureStorefront(tenant);

  if (input.languages) {
    const valid = input.languages.filter((code) => (LOCALES as string[]).includes(code));
    if (valid.length === 0) throw badRequest('NO_LANGUAGE', 'Choose at least one store language');
    input.languages = valid;
  }
  if (input.currencies) {
    const valid = input.currencies.filter((code) => isCurrencyCode(code) && tenant.currencies.includes(code));
    if (valid.length === 0) throw badRequest('NO_CURRENCY', 'Choose a currency enabled for this business');
    if (!valid.includes(tenant.base_currency)) valid.unshift(tenant.base_currency);
    input.currencies = Array.from(new Set(valid));
  }
  if (input.paymentMethods) {
    input.paymentMethods = Array.from(new Set(input.paymentMethods.filter(isStorePaymentMethod)));
  }
  if (input.theme && !['light', 'dark', 'system'].includes(input.theme)) throw badRequest('INVALID_THEME');
  if (input.layout && !['grid', 'list'].includes(input.layout)) throw badRequest('INVALID_LAYOUT');
  if (input.customerRegistration && !['open', 'approval', 'closed'].includes(input.customerRegistration)) {
    throw badRequest('INVALID_POLICY');
  }
  if (input.accent && !/^#[0-9a-fA-F]{6}$/.test(input.accent)) throw badRequest('INVALID_COLOR');

  const fulfillment = input.fulfillment
    ? normalizeFulfillment(input.fulfillment, minorUnitsFor(tenant.base_currency))
    : null;
  if (fulfillment && !fulfillment.pickup.enabled && !fulfillment.delivery.enabled) {
    throw badRequest('NO_FULFILLMENT', 'Enable pickup or delivery so customers can receive orders');
  }
  const policies = input.policies
    ? {
        returns: String(input.policies.returns ?? '').slice(0, 4000),
        privacy: String(input.policies.privacy ?? '').slice(0, 4000),
        terms: String(input.policies.terms ?? '').slice(0, 4000),
      }
    : null;

  await query(
    `UPDATE storefront_settings SET
       store_name = COALESCE($2, store_name),
       tagline = COALESCE($3, tagline),
       description = COALESCE($4, description),
       logo_url = COALESCE($5, logo_url),
       cover_url = COALESCE($6, cover_url),
       contact_phone = COALESCE($7, contact_phone),
       contact_email = COALESCE($8, contact_email),
       address = COALESCE($9, address),
       accent = COALESCE($10, accent),
       theme = COALESCE($11, theme),
       languages = COALESCE($12, languages),
       currencies = COALESCE($13, currencies),
       layout = COALESCE($14, layout),
       sections = COALESCE($15, sections),
       announcement = COALESCE($16, announcement),
       ordering_enabled = COALESCE($17, ordering_enabled),
       show_exact_stock = COALESCE($18, show_exact_stock),
       hide_out_of_stock = COALESCE($19, hide_out_of_stock),
       guest_checkout = COALESCE($20, guest_checkout),
       customer_registration = COALESCE($21, customer_registration),
       payment_methods = COALESCE($22, payment_methods),
       payment_instructions = COALESCE($23, payment_instructions),
       fulfillment = COALESCE($24, fulfillment),
       policies = COALESCE($25, policies),
       seo = COALESCE($26, seo),
       working_hours = COALESCE($27, working_hours),
       updated_at = now()
     WHERE tenant_id = $1`,
    [
      tenant.id,
      input.storeName?.trim() || null,
      input.tagline !== undefined ? input.tagline.slice(0, 240) : null,
      input.description !== undefined ? input.description.slice(0, 4000) : null,
      input.logoUrl ?? null,
      input.coverUrl ?? null,
      input.contactPhone ?? null,
      input.contactEmail ?? null,
      input.address ?? null,
      input.accent ?? null,
      input.theme ?? null,
      input.languages ?? null,
      input.currencies ?? null,
      input.layout ?? null,
      input.sections ? JSON.stringify(normalizeSections(input.sections)) : null,
      input.announcement !== undefined ? input.announcement?.slice(0, 240) ?? null : null,
      input.orderingEnabled ?? null,
      input.showExactStock ?? null,
      input.hideOutOfStock ?? null,
      input.guestCheckout ?? null,
      input.customerRegistration ?? null,
      input.paymentMethods ?? null,
      input.paymentInstructions
        ? JSON.stringify({ ...DEFAULT_PAYMENT_INSTRUCTIONS, ...input.paymentInstructions })
        : null,
      fulfillment ? JSON.stringify(fulfillment) : null,
      policies ? JSON.stringify(policies) : null,
      input.seoTitle !== undefined || input.seoDescription !== undefined
        ? JSON.stringify({ title: input.seoTitle ?? null, description: input.seoDescription ?? null })
        : null,
      input.workingHours ? JSON.stringify(input.workingHours) : null,
    ],
  );

  await recordAudit(pool, {
    tenantId: tenant.id,
    actorUserId,
    action: 'storefront.updated',
    entityType: 'storefront',
    entityId: tenant.id,
    metadata: { fields: Object.keys(input) },
  });

  const row = await queryOne<SettingsRow>(`${SETTINGS_SELECT} WHERE s.tenant_id = $1`, [tenant.id]);
  if (!row) throw notFound('STOREFRONT_NOT_FOUND');
  return mapSettings(row);
}

export async function changeStoreSlug(tenantId: string, actorUserId: string, requested: string) {
  const slug = slugify(requested);
  if (slug.length < 3) throw badRequest('SLUG_TOO_SHORT', 'Use at least three letters or digits');
  const current = await queryOne<{ slug: string }>(
    'SELECT slug FROM storefront_settings WHERE tenant_id = $1',
    [tenantId],
  );
  if (!current) throw notFound('STOREFRONT_NOT_FOUND');
  if (current.slug === slug) return { slug };

  const clashTenant = await queryOne<{ id: string }>('SELECT id FROM tenants WHERE slug = $1 AND id <> $2', [
    slug,
    tenantId,
  ]);
  const clashStore = await queryOne<{ tenant_id: string }>(
    'SELECT tenant_id FROM storefront_settings WHERE slug = $1 AND tenant_id <> $2',
    [slug, tenantId],
  );
  const clashHistory = await queryOne<{ slug: string }>(
    'SELECT slug FROM storefront_slug_history WHERE slug = $1',
    [slug],
  );
  if (clashTenant || clashStore || clashHistory) throw conflict('SLUG_TAKEN', 'That store address is already used');

  await withTransaction(async (db) => {
    await db.query('INSERT INTO storefront_slug_history (slug, tenant_id) VALUES ($1,$2) ON CONFLICT (slug) DO NOTHING', [
      current.slug,
      tenantId,
    ]);
    await db.query('UPDATE storefront_settings SET slug = $2, updated_at = now() WHERE tenant_id = $1', [tenantId, slug]);
  });
  await recordAudit(pool, {
    tenantId,
    actorUserId,
    action: 'storefront.slug_changed',
    entityType: 'storefront',
    entityId: tenantId,
    metadata: { from: current.slug, to: slug },
  });
  return { slug };
}

export async function setPublished(tenantId: string, actorUserId: string, published: boolean) {
  const row = await queryOne<SettingsRow>(`${SETTINGS_SELECT} WHERE s.tenant_id = $1`, [tenantId]);
  if (!row) throw notFound('STOREFRONT_NOT_FOUND');
  const settings = mapSettings(row);
  if (published) {
    if (!settings.storeName.trim()) throw badRequest('STORE_NAME_REQUIRED', 'Give your store a name first');
    if (!settings.fulfillment.pickup.enabled && !settings.fulfillment.delivery.enabled) {
      throw badRequest('NO_FULFILLMENT', 'Enable pickup or delivery before publishing');
    }
    if (settings.paymentMethods.length === 0) {
      throw badRequest('NO_PAYMENT_METHOD', 'Enable at least one online payment method before publishing');
    }
    const items = await queryOne<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM storefront_items WHERE tenant_id = $1 AND is_published = true',
      [tenantId],
    );
    if (Number(items?.count ?? 0) === 0) {
      throw badRequest('NO_PUBLISHED_PRODUCTS', 'Publish at least one item before opening the store');
    }
  }
  await query(
    `UPDATE storefront_settings
        SET published = $2,
            enabled = CASE WHEN $2 THEN true ELSE enabled END,
            published_at = CASE WHEN $2 THEN now() ELSE published_at END,
            updated_at = now()
      WHERE tenant_id = $1`,
    [tenantId, published],
  );
  await recordAudit(pool, {
    tenantId,
    actorUserId,
    action: published ? 'storefront.published' : 'storefront.unpublished',
    entityType: 'storefront',
    entityId: tenantId,
  });
  return { published };
}

export async function setEnabled(tenantId: string, actorUserId: string, enabled: boolean) {
  const row = await queryOne<{ slug: string }>(
    `UPDATE storefront_settings SET enabled = $2, updated_at = now()
      WHERE tenant_id = $1 RETURNING slug`,
    [tenantId, enabled],
  );
  if (!row) throw notFound('STOREFRONT_NOT_FOUND');
  await recordAudit(pool, {
    tenantId,
    actorUserId,
    action: enabled ? 'storefront.enabled' : 'storefront.disabled',
    entityType: 'storefront',
    entityId: tenantId,
  });
  return { enabled };
}

export async function getStorefront(tenant: TenantRow) {
  return ensureStorefront(tenant);
}

interface PublicStoreRow extends SettingsRow {}

function publicStoreView(row: PublicStoreRow, categories: PublicStore['categories']): PublicStore {
  const settings = mapSettings(row);
  const instructions = (row.payment_instructions ?? {}) as Record<string, string>;
  return {
    slug: settings.slug,
    name: settings.storeName,
    tagline: settings.tagline,
    description: settings.description,
    logoUrl: settings.logoUrl,
    coverUrl: settings.coverUrl,
    accent: settings.accent ?? getIndustry(row.industry_key).accent,
    theme: settings.theme,
    languages: settings.languages,
    currencies: settings.currencies,
    baseCurrency: row.base_currency,
    layout: settings.layout,
    sections: settings.sections,
    announcement: settings.announcement,
    acceptingOrders: settings.enabled && settings.published && settings.orderingEnabled,
    orderingEnabled: settings.orderingEnabled,
    orderingClosedReason: settings.orderingEnabled ? null : 'Online ordering is paused',
    showExactStock: settings.showExactStock,
    guestCheckout: settings.guestCheckout,
    customerRegistration: settings.customerRegistration,
    paymentMethods: settings.paymentMethods.map((key) => {
      const meta = STORE_PAYMENT_METHODS.find((method) => method.key === key);
      return {
        key,
        label: meta?.label ?? key,
        instructions: instructions[key] ?? DEFAULT_PAYMENT_INSTRUCTIONS[key] ?? '',
      };
    }),
    fulfillment: settings.fulfillment,
    policies: settings.policies,
    workingHours: settings.workingHours,
    contact: {
      phone: settings.contactPhone,
      email: settings.contactEmail,
      address: settings.address,
    },
    modes: storeModesFor(row.industry_key),
    industryKey: row.industry_key,
    seo: {
      title: settings.seoTitle ?? `${settings.storeName} — online store`,
      description: settings.seoDescription ?? settings.tagline ?? settings.description.slice(0, 160),
    },
    categories,
  };
}

async function categoriesFor(tenantId: string): Promise<PublicStore['categories']> {
  return query<{ id: string; name: string; count: string }>(
    `SELECT c.id, c.name, COUNT(*)::text AS count
       FROM storefront_items si
       JOIN products p ON p.id = si.product_id AND p.tenant_id = si.tenant_id
       JOIN categories c ON c.id = p.category_id
      WHERE si.tenant_id = $1 AND si.is_published = true AND p.is_active = true
      GROUP BY c.id, c.name
      ORDER BY c.name`,
    [tenantId],
  ).then((rows) => rows.map((row) => ({ id: row.id, name: row.name, count: Number(row.count) })));
}

/**
 * Resolves a public store by slug. An old slug returns a redirect target so a
 * renamed store never breaks a shared link.
 */
export async function resolvePublicStore(slug: string): Promise<{ row: SettingsRow; redirectTo?: string }> {
  const row = await queryOne<PublicStoreRow>(`${SETTINGS_SELECT} WHERE s.slug = $1`, [slug]);
  if (row) {
    if (!row.enabled || !row.published) throw notFound('STORE_NOT_FOUND');
    return { row };
  }
  const old = await queryOne<{ tenant_id: string }>('SELECT tenant_id FROM storefront_slug_history WHERE slug = $1', [slug]);
  if (old) {
    const current = await queryOne<{ slug: string }>(
      'SELECT slug FROM storefront_settings WHERE tenant_id = $1',
      [old.tenant_id],
    );
    if (current) return { row: null as never, redirectTo: current.slug };
  }
  throw notFound('STORE_NOT_FOUND');
}

export async function publicStore(slug: string): Promise<PublicStore | { redirectTo: string }> {
  const resolved = await resolvePublicStore(slug);
  if (resolved.redirectTo) return { redirectTo: resolved.redirectTo };
  const row = resolved.row;
  return publicStoreView(row, await categoriesFor(row.tenant_id));
}

/** Staff preview: the same public projection, even before publishing. */
export async function previewStore(tenant: TenantRow): Promise<PublicStore> {
  const row = await queryOne<PublicStoreRow>(`${SETTINGS_SELECT} WHERE s.tenant_id = $1`, [tenant.id]);
  if (!row) {
    await ensureStorefront(tenant);
    const created = await queryOne<PublicStoreRow>(`${SETTINGS_SELECT} WHERE s.tenant_id = $1`, [tenant.id]);
    if (!created) throw notFound('STOREFRONT_NOT_FOUND');
    return publicStoreView(created, await categoriesFor(tenant.id));
  }
  return publicStoreView(row, await categoriesFor(tenant.id));
}

function whitelistAttributes(attributes: Record<string, unknown> | null): Record<string, string | number | boolean> {
  const blocked = new Set([
    'cost',
    'costMinor',
    'costPrice',
    'supplier',
    'supplierId',
    'margin',
    'profit',
    'purchasePrice',
    'wholesalePrice',
    'internal',
  ]);
  const output: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(attributes ?? {})) {
    if (blocked.has(key) || key.startsWith('_')) continue;
    if (typeof value === 'string' && value.length <= 500) output[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) output[key] = value;
    else if (typeof value === 'boolean') output[key] = value;
  }
  return output;
}

function imageList(attributes: Record<string, unknown> | null, primary: string | null): string[] {
  const images = Array.isArray(attributes?.images)
    ? (attributes?.images as unknown[]).filter((value): value is string => typeof value === 'string').slice(0, 8)
    : [];
  if (primary && !images.includes(primary)) images.unshift(primary);
  return images;
}

interface CatalogRow {
  id: string;
  name: string;
  description: string | null;
  public_description: string | null;
  kind: string;
  unit: string;
  price_minor: string;
  currency: string;
  category_id: string | null;
  category_name: string | null;
  attributes: Record<string, unknown> | null;
  image_url: string | null;
  is_featured: boolean;
  badge: string | null;
  qty_milli: string;
  track_inventory: boolean;
}

function mapPublicProduct(row: CatalogRow, rowSettings: SettingsRow): PublicProduct {
  const attributes = row.attributes ?? {};
  const settings = mapSettings(rowSettings);
  const qty = BigInt(row.qty_milli ?? '0');
  const tracked = row.track_inventory;
  const available = !tracked || qty > 0n;
  const compareAt = attributes.compareAtMinor;
  return {
    id: row.id,
    name: row.name,
    description: row.public_description ?? row.description ?? null,
    kind: row.kind === 'service' ? 'service' : 'product',
    unit: row.unit,
    priceMinor: row.price_minor,
    compareAtMinor:
      typeof compareAt === 'string' || typeof compareAt === 'number' ? String(compareAt) : null,
    currency: row.currency,
    imageUrl: row.image_url ?? imageList(attributes, null)[0] ?? null,
    images: imageList(attributes, row.image_url),
    categoryId: row.category_id,
    categoryName: row.category_name,
    available,
    qtyMilli: settings.showExactStock && tracked ? qty.toString() : null,
    attributes: whitelistAttributes(attributes),
    modes: storeModesFor(rowSettings.industry_key),
    featured: row.is_featured,
  };
}

const CATALOG_SELECT = `
  SELECT p.id, p.name, p.description, si.public_description, p.kind, p.unit,
         p.price_minor::text, p.currency, p.category_id, c.name AS category_name,
         p.attributes, si.image_url, si.is_featured, si.badge, p.track_inventory,
         COALESCE((SELECT SUM(il.qty_milli) FROM inventory_levels il
                    WHERE il.product_id = p.id AND il.tenant_id = p.tenant_id), 0)::text AS qty_milli
    FROM storefront_items si
    JOIN products p ON p.id = si.product_id AND p.tenant_id = si.tenant_id
    LEFT JOIN categories c ON c.id = p.category_id`;

export interface CatalogOptions {
  categoryId?: string;
  search?: string;
  kind?: 'product' | 'service';
  featured?: boolean;
  sort?: 'popular' | 'new';
  limit?: number;
  page?: number;
}

export async function publicCatalog(slug: string, options: CatalogOptions = {}) {
  const resolved = await resolvePublicStore(slug);
  if (!resolved.row) throw notFound('STORE_NOT_FOUND');
  const row = resolved.row;
  const settings = mapSettings(row);
  const params: unknown[] = [row.tenant_id];
  const filters = ['si.tenant_id = $1', 'si.is_published = true', 'p.is_active = true'];
  if (options.categoryId) {
    params.push(options.categoryId);
    filters.push(`p.category_id = $${params.length}::uuid`);
  }
  if (options.kind) {
    params.push(options.kind);
    filters.push(`p.kind = $${params.length}`);
  }
  if (options.featured) filters.push('si.is_featured = true');
  if (options.search?.trim()) {
    params.push(`%${options.search.trim()}%`);
    filters.push(`(p.name ILIKE $${params.length} OR p.sku ILIKE $${params.length})`);
  }
  if (settings.hideOutOfStock) filters.push('(p.track_inventory = false OR COALESCE((SELECT SUM(il.qty_milli) FROM inventory_levels il WHERE il.product_id = p.id AND il.tenant_id = p.tenant_id), 0) > 0)');

  const pageSize = Math.min(Math.max(options.limit ?? 60, 1), 100);
  const page = Math.max(options.page ?? 1, 1);
  params.push(pageSize, (page - 1) * pageSize);
  const order =
    options.sort === 'popular'
      ? `ORDER BY (SELECT COALESCE(SUM(sl.qty_milli), 0) FROM sale_lines sl
                    JOIN sales s ON s.id = sl.sale_id
                   WHERE sl.product_id = p.id AND s.tenant_id = p.tenant_id AND s.status = 'completed') DESC,
                  si.sort_order ASC`
      : 'ORDER BY si.is_featured DESC, si.sort_order ASC, p.created_at DESC';
  const rows = await query<CatalogRow>(
    `${CATALOG_SELECT}
      WHERE ${filters.join(' AND ')}
      ${order}
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { items: rows.map((item) => mapPublicProduct(item, row)), page, pageSize };
}

export async function publicProduct(slug: string, productId: string) {
  const resolved = await resolvePublicStore(slug);
  if (!resolved.row) throw notFound('STORE_NOT_FOUND');
  const row = resolved.row;
  const product = await queryOne<CatalogRow>(
    `${CATALOG_SELECT} WHERE si.tenant_id = $1 AND si.product_id = $2 AND si.is_published = true AND p.is_active = true`,
    [row.tenant_id, productId],
  );
  if (!product) throw notFound('PRODUCT_NOT_FOUND');
  const related = product.category_id
    ? await query<CatalogRow>(
        `${CATALOG_SELECT}
          WHERE si.tenant_id = $1 AND si.is_published = true AND p.is_active = true
            AND p.category_id = $2 AND p.id <> $3
          ORDER BY si.sort_order ASC LIMIT 6`,
        [row.tenant_id, product.category_id, product.id],
      )
    : [];
  return {
    product: mapPublicProduct(product, row),
    related: related.map((item) => mapPublicProduct(item, row)),
  };
}

export interface PromotionRow {
  id: string;
  title: string;
  subtitle: string | null;
  body: string | null;
  image_url: string | null;
  code: string | null;
  kind: string;
  value_bp: number;
  value_minor: string;
  min_order_minor: string;
  starts_at: string | null;
  ends_at: string | null;
  is_active: boolean;
  sort_order: number;
}

export async function listPromotions(tenantId: string): Promise<PromotionRow[]> {
  return query<PromotionRow>(
    `SELECT id, title, subtitle, body, image_url, code, kind, value_bp,
            value_minor::text, min_order_minor::text, starts_at, ends_at, is_active, sort_order
       FROM storefront_promotions WHERE tenant_id = $1 ORDER BY sort_order, created_at DESC`,
    [tenantId],
  );
}

export async function publicPromotions(tenantId: string) {
  const rows = await query<PromotionRow>(
    `SELECT id, title, subtitle, body, image_url, code, kind, value_bp,
            value_minor::text, min_order_minor::text, starts_at, ends_at, is_active, sort_order
       FROM storefront_promotions
      WHERE tenant_id = $1 AND is_active = true
        AND (starts_at IS NULL OR starts_at <= now())
        AND (ends_at IS NULL OR ends_at >= now())
      ORDER BY sort_order, created_at DESC`,
    [tenantId],
  );
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    subtitle: row.subtitle,
    body: row.body,
    imageUrl: row.image_url,
    code: row.code,
    kind: row.kind,
    valueBp: row.value_bp,
    valueMinor: row.value_minor,
    minOrderMinor: row.min_order_minor,
  }));
}

export interface StoreProductRow {
  id: string;
  name: string;
  kind: string;
  sku: string | null;
  price_minor: string;
  currency: string;
  is_active: boolean;
  category_name: string | null;
  qty_milli: string;
  is_published: boolean;
  is_featured: boolean;
  badge: string | null;
  image_url: string | null;
  public_description: string | null;
}

export async function listStoreProducts(tenantId: string): Promise<StoreProductRow[]> {
  return query<StoreProductRow>(
    `SELECT p.id, p.name, p.kind, p.sku, p.price_minor::text, p.currency, p.is_active,
            c.name AS category_name,
            COALESCE((SELECT SUM(il.qty_milli) FROM inventory_levels il
                       WHERE il.product_id = p.id AND il.tenant_id = p.tenant_id), 0)::text AS qty_milli,
            COALESCE(si.is_published, false) AS is_published,
            COALESCE(si.is_featured, false) AS is_featured,
            si.badge, si.image_url, si.public_description
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN storefront_items si ON si.product_id = p.id AND si.tenant_id = p.tenant_id
      WHERE p.tenant_id = $1
      ORDER BY COALESCE(si.is_published, false) DESC, p.name`,
    [tenantId],
  );
}

export async function setStoreProduct(
  tenantId: string,
  actorUserId: string,
  productId: string,
  input: { isPublished?: boolean; isFeatured?: boolean; badge?: string | null; imageUrl?: string | null; publicDescription?: string | null },
) {
  const product = await queryOne<{ id: string }>('SELECT id FROM products WHERE id = $1 AND tenant_id = $2', [
    productId,
    tenantId,
  ]);
  if (!product) throw notFound('PRODUCT_NOT_FOUND');
  await query(
    `INSERT INTO storefront_items (tenant_id, product_id, is_published, is_featured, badge, image_url, public_description)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (tenant_id, product_id) DO UPDATE SET
       is_published = COALESCE($3, storefront_items.is_published),
       is_featured = COALESCE($4, storefront_items.is_featured),
       badge = COALESCE($5, storefront_items.badge),
       image_url = COALESCE($6, storefront_items.image_url),
       public_description = COALESCE($7, storefront_items.public_description),
       updated_at = now()`,
    [
      tenantId,
      productId,
      input.isPublished ?? false,
      input.isFeatured ?? false,
      input.badge?.slice(0, 40) ?? null,
      input.imageUrl ?? null,
      input.publicDescription?.slice(0, 2000) ?? null,
    ],
  );
  await recordAudit(pool, {
    tenantId,
    actorUserId,
    action: 'storefront.item_updated',
    entityType: 'product',
    entityId: productId,
    metadata: input as Record<string, unknown>,
  });
  return { ok: true };
}

export interface PromotionInput {
  title?: string;
  subtitle?: string | null;
  body?: string | null;
  imageUrl?: string | null;
  code?: string | null;
  kind?: 'banner' | 'percent' | 'amount' | 'free_delivery';
  valueBp?: number;
  value?: string;
  minOrder?: string;
  startsAt?: string | null;
  endsAt?: string | null;
  isActive?: boolean;
  sortOrder?: number;
}

export async function savePromotion(
  tenant: TenantRow,
  actorUserId: string,
  promotionId: string | null,
  input: PromotionInput,
) {
  const tenantId = tenant.id;
  const minorUnits = minorUnitsFor(tenant.base_currency);
  const kind = input.kind ?? 'banner';
  if (!['banner', 'percent', 'amount', 'free_delivery'].includes(kind)) throw badRequest('INVALID_KIND');
  const valueBp = Math.max(0, Math.min(10000, Math.trunc(input.valueBp ?? 0)));
  const parseMoney = (value: string | undefined): string => {
    if (!value) return '0';
    try {
      const minor = parseDecimalToMinor(value, minorUnits);
      return (minor < 0n ? 0n : minor).toString();
    } catch {
      throw badRequest('INVALID_AMOUNT');
    }
  };
  const valueMinor = parseMoney(input.value);
  const minOrderMinor = parseMoney(input.minOrder);
  const code = input.code?.trim().toUpperCase().slice(0, 24) || null;

  if (promotionId) {
    const updated = await queryOne<{ id: string }>(
      `UPDATE storefront_promotions SET
         title = COALESCE($3, title), subtitle = COALESCE($4, subtitle), body = COALESCE($5, body),
         image_url = COALESCE($6, image_url), code = COALESCE($7, code), kind = COALESCE($8, kind),
         value_bp = COALESCE($9, value_bp), value_minor = COALESCE($10, value_minor),
         min_order_minor = COALESCE($11, min_order_minor), starts_at = COALESCE($12, starts_at),
         ends_at = COALESCE($13, ends_at), is_active = COALESCE($14, is_active),
         sort_order = COALESCE($15, sort_order), updated_at = now()
       WHERE id = $1 AND tenant_id = $2 RETURNING id`,
      [
        promotionId,
        tenantId,
        input.title?.slice(0, 160) ?? null,
        input.subtitle ?? null,
        input.body ?? null,
        input.imageUrl ?? null,
        code,
        kind,
        valueBp,
        valueMinor,
        minOrderMinor,
        input.startsAt ?? null,
        input.endsAt ?? null,
        input.isActive ?? null,
        input.sortOrder ?? null,
      ],
    );
    if (!updated) throw notFound('PROMOTION_NOT_FOUND');
    return { id: updated.id };
  }

  if (!input.title?.trim()) throw badRequest('TITLE_REQUIRED');
  const created = await queryOne<{ id: string }>(
    `INSERT INTO storefront_promotions
       (tenant_id, title, subtitle, body, image_url, code, kind, value_bp, value_minor,
        min_order_minor, starts_at, ends_at, is_active, sort_order)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [
      tenantId,
      input.title.trim().slice(0, 160),
      input.subtitle ?? null,
      input.body ?? null,
      input.imageUrl ?? null,
      code,
      kind,
      valueBp,
      valueMinor,
      minOrderMinor,
      input.startsAt ?? null,
      input.endsAt ?? null,
      input.isActive ?? true,
      input.sortOrder ?? 0,
    ],
  );
  await recordAudit(pool, {
    tenantId,
    actorUserId,
    action: 'storefront.promotion_created',
    entityType: 'promotion',
    entityId: created?.id ?? null,
  });
  return { id: created?.id };
}

export async function deletePromotion(tenantId: string, promotionId: string) {
  const row = await queryOne<{ id: string }>(
    'DELETE FROM storefront_promotions WHERE id = $1 AND tenant_id = $2 RETURNING id',
    [promotionId, tenantId],
  );
  if (!row) throw notFound('PROMOTION_NOT_FOUND');
  return { ok: true };
}

export async function storefrontOverview(tenantId: string) {
  const counts = await queryOne<{
    published: string;
    products: string;
    pending: string;
    today_orders: string;
    today_revenue: string;
  }>(
    `SELECT
       (SELECT COUNT(*) FROM storefront_items WHERE tenant_id = $1 AND is_published = true)::text AS published,
       (SELECT COUNT(*) FROM products WHERE tenant_id = $1 AND is_active = true)::text AS products,
       (SELECT COUNT(*) FROM sales WHERE tenant_id = $1 AND source_channel <> 'POS' AND status = 'pending')::text AS pending,
       (SELECT COUNT(*) FROM sales WHERE tenant_id = $1 AND source_channel <> 'POS' AND created_at >= CURRENT_DATE)::text AS today_orders,
       (SELECT COALESCE(SUM(total_minor), 0) FROM sales WHERE tenant_id = $1 AND source_channel <> 'POS' AND created_at >= CURRENT_DATE AND status <> 'cancelled')::text AS today_revenue`,
    [tenantId],
  );
  return {
    publishedItems: Number(counts?.published ?? 0),
    totalProducts: Number(counts?.products ?? 0),
    pendingOrders: Number(counts?.pending ?? 0),
    todayOrders: Number(counts?.today_orders ?? 0),
    todayRevenueMinor: counts?.today_revenue ?? '0',
  };
}

export interface StoreContext {
  settings: StorefrontSettings;
  tenantId: string;
  tenantName: string;
  baseCurrency: string;
  industryKey: string;
  tenantSettings: Record<string, unknown>;
}

/** Everything the public commerce engine needs, with the store's own settings. */
export async function storeContext(slug: string): Promise<StoreContext | { redirectTo: string }> {
  const resolved = await resolvePublicStore(slug);
  if (resolved.redirectTo) return { redirectTo: resolved.redirectTo };
  const row = resolved.row;
  return {
    settings: mapSettings(row),
    tenantId: row.tenant_id,
    tenantName: row.tenant_name,
    baseCurrency: row.base_currency,
    industryKey: row.industry_key,
    tenantSettings: row.tenant_settings,
  };
}

/** Public booking resources: only an opaque id and the display name. */
export async function publicStaff(tenantId: string) {
  return query<{ id: string; name: string }>(
    `SELECT u.id, u.full_name AS name
       FROM memberships m
       JOIN users u ON u.id = m.user_id
      WHERE m.tenant_id = $1 AND m.status = 'active' AND m.user_id IS NOT NULL
        AND m.role IN ('owner', 'admin', 'branch_manager', 'salesperson', 'technician')
      ORDER BY u.full_name`,
    [tenantId],
  );
}

export { minorToDecimalString, CURRENCIES };
