import type { PoolClient } from 'pg';
import { CURRENCIES, isCurrencyCode, type CurrencyCode } from '../../shared/currency';
import { getIndustry, type IndustryTemplate } from '../../shared/industries';
import { PAYMENT_METHODS, type PaymentMethodKey } from '../../shared/permissions';
import { pool, query, queryOne, withTransaction } from '../db/pool';
import { badRequest, conflict, forbidden, notFound } from '../lib/http';
import { recordAudit } from '../lib/audit';
import { RATE_SCALE, seedAccounts, seedCatalog, seedRates } from './seed';

export interface TenantRow {
  id: string;
  slug: string;
  name: string;
  legal_name: string | null;
  industry_key: string;
  country: string;
  timezone: string;
  locale: string;
  base_currency: CurrencyCode;
  currencies: CurrencyCode[];
  tax_rate_bp: number;
  invoice_prefix: string;
  payment_methods: PaymentMethodKey[];
  delivery_enabled: boolean;
  branding: Record<string, unknown>;
  settings: Record<string, unknown>;
  status: string;
  onboarding_complete: boolean;
  created_at: string;
}

export interface MembershipRow {
  id: string;
  tenant_id: string;
  role: string;
  branch_id: string | null;
  status: string;
  tenant_name: string;
  tenant_slug: string;
  industry_key: string;
  base_currency: string;
  locale: string;
  onboarding_complete: boolean;
}

export function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{Letter}\p{Number}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return base || 'business';
}

async function uniqueSlug(db: PoolClient, name: string): Promise<string> {
  const base = slugify(name);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
    const existing = await db.query('SELECT 1 FROM tenants WHERE slug = $1', [candidate]);
    if (existing.rowCount === 0) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}

export interface BranchInput {
  name: string;
  code?: string;
  address?: string;
  phone?: string;
  warehouses?: Array<{ name: string; code?: string }>;
}

export interface CreateTenantInput {
  name: string;
  legalName?: string;
  industryKey: string;
  country: string;
  timezone: string;
  locale: string;
  baseCurrency: string;
  currencies: string[];
  taxRateBp?: number;
  invoicePrefix?: string;
  paymentMethods: string[];
  deliveryEnabled?: boolean;
  branches?: BranchInput[];
  starterCatalog?: boolean;
  staff?: Array<{ email: string; fullName?: string; role: string }>;
  branding?: Record<string, unknown>;
  settings?: Record<string, unknown>;
}

export async function createTenant(
  userId: string,
  input: CreateTenantInput,
): Promise<{ tenantId: string; slug: string }> {
  const template = getIndustry(input.industryKey);
  if (!input.industryKey || getIndustry(input.industryKey).key !== input.industryKey) {
    throw badRequest('UNKNOWN_INDUSTRY', 'Unknown industry template');
  }
  if (!isCurrencyCode(input.baseCurrency)) {
    throw badRequest('INVALID_CURRENCY', 'Base currency is not supported');
  }
  const baseCurrency: CurrencyCode = input.baseCurrency;
  const currencies = Array.from(
    new Set([baseCurrency, ...input.currencies.filter(isCurrencyCode)]),
  ) as CurrencyCode[];
  if (currencies.length === 0) throw badRequest('INVALID_CURRENCY');

  const paymentMethods = input.paymentMethods.filter((method): method is PaymentMethodKey =>
    (PAYMENT_METHODS as readonly string[]).includes(method),
  );
  if (paymentMethods.length === 0) throw badRequest('NO_PAYMENT_METHOD');

  const taxRateBp = Math.max(0, Math.min(10000, Math.trunc(input.taxRateBp ?? 0)));
  const branches = input.branches?.length
    ? input.branches
    : [{ name: 'Main branch', code: 'MAIN', warehouses: [{ name: 'Main warehouse', code: 'MAIN' }] }];

  return withTransaction(async (db) => {
    const slug = await uniqueSlug(db, input.name);
    const tenant = await db.query<{ id: string }>(
      `INSERT INTO tenants
         (slug, name, legal_name, industry_key, country, timezone, locale, base_currency,
          currencies, tax_rate_bp, invoice_prefix, payment_methods, delivery_enabled,
          branding, settings, onboarding_complete)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,true)
       RETURNING id`,
      [
        slug,
        input.name.trim(),
        input.legalName?.trim() || null,
        template.key,
        input.country,
        input.timezone,
        input.locale,
        baseCurrency,
        currencies,
        taxRateBp,
        (input.invoicePrefix?.trim() || 'INV').toUpperCase().slice(0, 8),
        paymentMethods,
        input.deliveryEnabled ?? template.delivery,
        JSON.stringify(input.branding ?? {}),
        JSON.stringify({ ...(input.settings ?? {}), starterCatalog: Boolean(input.starterCatalog) }),
      ],
    );
    const tenantId = tenant.rows[0].id;

    await db.query(
      `INSERT INTO memberships (tenant_id, user_id, email, full_name, role, status)
       VALUES ($1, $2, (SELECT email FROM users WHERE id = $2), (SELECT full_name FROM users WHERE id = $2), 'owner', 'active')`,
      [tenantId, userId],
    );

    let defaultWarehouseId = '';
    for (const [index, branch] of branches.entries()) {
      const code = (branch.code?.trim() || `B${index + 1}`).toUpperCase().slice(0, 12);
      const branchRow = await db.query<{ id: string }>(
        `INSERT INTO branches (tenant_id, name, code, address, phone, is_default)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [tenantId, branch.name.trim(), code, branch.address ?? null, branch.phone ?? null, index === 0],
      );
      const warehouses = branch.warehouses?.length
        ? branch.warehouses
        : [{ name: `${branch.name} warehouse`, code }];
      for (const [wIndex, warehouse] of warehouses.entries()) {
        const warehouseRow = await db.query<{ id: string }>(
          `INSERT INTO warehouses (tenant_id, branch_id, name, code, is_default)
           VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [
            tenantId,
            branchRow.rows[0].id,
            warehouse.name.trim(),
            (warehouse.code?.trim() || `${code}${wIndex + 1}`).toUpperCase().slice(0, 12),
            wIndex === 0,
          ],
        );
        if (index === 0 && wIndex === 0) defaultWarehouseId = warehouseRow.rows[0].id;
      }
      if (index === 0) {
        await db.query(
          `INSERT INTO document_sequences (tenant_id, branch_id, doc_type, next_value)
           VALUES ($1, $2, 'sale', 1)`,
          [tenantId, branchRow.rows[0].id],
        );
      }
    }

    await seedAccounts(db, tenantId);
    await seedRates(db, tenantId, currencies, userId);

    if (input.starterCatalog) {
      const usdRate = await db.query<{ rate_num: string; rate_scale: string }>(
        `SELECT rate_num, rate_scale FROM exchange_rates
          WHERE tenant_id = $1 AND base_currency = 'USD' AND quote_currency = $2
          ORDER BY effective_at DESC LIMIT 1`,
        [tenantId, baseCurrency],
      );
      const rateNum = usdRate.rows[0] ? BigInt(usdRate.rows[0].rate_num) : RATE_SCALE;
      const rateScale = usdRate.rows[0] ? BigInt(usdRate.rows[0].rate_scale) : RATE_SCALE;
      await seedCatalog(db, {
        tenantId,
        baseCurrency,
        template,
        rateNum,
        rateScale,
      });
    }

    if (input.staff?.length) {
      for (const member of input.staff) {
        const email = member.email.trim().toLowerCase();
        if (!email) continue;
        const existingUser = await db.query<{ id: string }>('SELECT id FROM users WHERE lower(email) = $1', [email]);
        await db.query(
          `INSERT INTO memberships (tenant_id, user_id, email, full_name, role, status)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT DO NOTHING`,
          [
            tenantId,
            existingUser.rows[0]?.id ?? null,
            email,
            member.fullName ?? null,
            member.role,
            existingUser.rows[0] ? 'active' : 'invited',
          ],
        );
      }
    }

    await recordAudit(db, {
      tenantId,
      actorUserId: userId,
      action: 'tenant.created',
      entityType: 'tenant',
      entityId: tenantId,
      metadata: { industry: template.key, baseCurrency, defaultWarehouseId },
    });

    return { tenantId, slug };
  });
}

export async function listMemberships(userId: string): Promise<MembershipRow[]> {
  return query<MembershipRow>(
    `SELECT m.id, m.tenant_id, m.role, m.branch_id, m.status,
            t.name AS tenant_name, t.slug AS tenant_slug, t.industry_key,
            t.base_currency, t.locale, t.onboarding_complete
       FROM memberships m
       JOIN tenants t ON t.id = m.tenant_id
      WHERE m.user_id = $1 AND m.status = 'active' AND t.status = 'active'
      ORDER BY t.created_at ASC`,
    [userId],
  );
}

export async function getMembership(
  tenantId: string,
  userId: string,
): Promise<{ membership: { id: string; role: string; branchId: string | null }; tenant: TenantRow }> {
  const row = await queryOne<MembershipRow & { branch_id: string | null }>(
    `SELECT m.id, m.tenant_id, m.role, m.branch_id, m.status
       FROM memberships m
      WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.status = 'active'`,
    [tenantId, userId],
  );
  if (!row) throw forbidden('NOT_A_MEMBER', 'You are not a member of this business');
  const tenant = await getTenant(tenantId);
  return { membership: { id: row.id, role: row.role, branchId: row.branch_id }, tenant };
}

export async function getTenant(tenantId: string): Promise<TenantRow> {
  const tenant = await queryOne<TenantRow>('SELECT * FROM tenants WHERE id = $1', [tenantId]);
  if (!tenant) throw notFound('TENANT_NOT_FOUND');
  return tenant;
}

export async function listBranches(tenantId: string) {
  return query(
    `SELECT b.id, b.name, b.code, b.address, b.phone, b.is_default,
            COALESCE(json_agg(json_build_object('id', w.id, 'name', w.name, 'code', w.code, 'isDefault', w.is_default)
                     ORDER BY w.created_at) FILTER (WHERE w.id IS NOT NULL), '[]') AS warehouses
       FROM branches b
       LEFT JOIN warehouses w ON w.branch_id = b.id
      WHERE b.tenant_id = $1
      GROUP BY b.id
      ORDER BY b.is_default DESC, b.created_at ASC`,
    [tenantId],
  );
}

export interface UpdateTenantInput {
  name?: string;
  legalName?: string | null;
  industryKey?: string;
  locale?: string;
  timezone?: string;
  taxRateBp?: number;
  invoicePrefix?: string;
  currencies?: string[];
  baseCurrency?: CurrencyCode;
  paymentMethods?: string[];
  deliveryEnabled?: boolean;
  branding?: Record<string, unknown>;
  settings?: Record<string, unknown>;
}

/**
 * Industry changes are additive: the template key changes which modules and
 * fields are shown, never which records exist.
 */
export async function updateTenant(
  tenantId: string,
  userId: string,
  input: UpdateTenantInput,
): Promise<TenantRow> {
  return withTransaction(async (db) => {
    const current = await db.query<TenantRow>('SELECT * FROM tenants WHERE id = $1 FOR UPDATE', [tenantId]);
    const tenant = current.rows[0];
    if (!tenant) throw notFound('TENANT_NOT_FOUND');

    if (input.industryKey && input.industryKey !== tenant.industry_key) {
      if (getIndustry(input.industryKey).key !== input.industryKey) {
        throw badRequest('UNKNOWN_INDUSTRY');
      }
    }

    let baseCurrency = tenant.base_currency;
    if (input.baseCurrency && input.baseCurrency !== tenant.base_currency) {
      const posted = await db.query(
        'SELECT 1 FROM sales WHERE tenant_id = $1 AND status = $2 LIMIT 1',
        [tenantId, 'completed'],
      );
      if ((posted.rowCount ?? 0) > 0) {
        throw conflict(
          'BASE_CURRENCY_LOCKED',
          'The accounting currency cannot change after transactions have been posted',
        );
      }
      if (!isCurrencyCode(input.baseCurrency)) throw badRequest('INVALID_CURRENCY');
      baseCurrency = input.baseCurrency;
      const products = await db.query('SELECT 1 FROM products WHERE tenant_id = $1 LIMIT 1', [tenantId]);
      if ((products.rowCount ?? 0) > 0) {
        throw conflict(
          'CURRENCY_HAS_CATALOG',
          'Remove or re-price products before changing the accounting currency',
        );
      }
    }

    const currencies = input.currencies
      ? (Array.from(new Set([baseCurrency, ...input.currencies.filter(isCurrencyCode)])) as CurrencyCode[])
      : tenant.currencies;

    const paymentMethods = input.paymentMethods
      ? input.paymentMethods.filter((m): m is PaymentMethodKey =>
          (PAYMENT_METHODS as readonly string[]).includes(m),
        )
      : tenant.payment_methods;

    const updated = await db.query<TenantRow>(
      `UPDATE tenants SET
         name = COALESCE($2, name),
         legal_name = COALESCE($3, legal_name),
         industry_key = COALESCE($4, industry_key),
         locale = COALESCE($5, locale),
         timezone = COALESCE($6, timezone),
         tax_rate_bp = COALESCE($7, tax_rate_bp),
         invoice_prefix = COALESCE($8, invoice_prefix),
         base_currency = $9,
         currencies = $10,
         payment_methods = $11,
         delivery_enabled = COALESCE($12, delivery_enabled),
         branding = COALESCE($13, branding),
         settings = COALESCE($14, settings),
         updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [
        tenantId,
        input.name ?? null,
        input.legalName ?? null,
        input.industryKey ?? null,
        input.locale ?? null,
        input.timezone ?? null,
        input.taxRateBp ?? null,
        input.invoicePrefix ? input.invoicePrefix.toUpperCase().slice(0, 8) : null,
        baseCurrency,
        currencies,
        paymentMethods,
        input.deliveryEnabled ?? null,
        input.branding ? JSON.stringify(input.branding) : null,
        input.settings ? JSON.stringify(input.settings) : null,
      ],
    );

    if (baseCurrency !== tenant.base_currency) {
      await seedRates(db, tenantId, currencies, userId);
    }

    await recordAudit(db, {
      tenantId,
      actorUserId: userId,
      action: 'tenant.updated',
      entityType: 'tenant',
      entityId: tenantId,
      metadata: { fields: Object.keys(input) },
    });

    return updated.rows[0];
  });
}

export async function listMembers(tenantId: string) {
  return query(
    `SELECT m.id, m.email, m.full_name, m.role, m.status, m.branch_id,
            m.user_id, m.created_at, b.name AS branch_name
       FROM memberships m
       LEFT JOIN branches b ON b.id = m.branch_id
      WHERE m.tenant_id = $1
      ORDER BY CASE m.role WHEN 'owner' THEN 0 ELSE 1 END, m.created_at`,
    [tenantId],
  );
}

export async function inviteMember(
  tenantId: string,
  actorId: string,
  input: { email: string; fullName?: string; role: string },
) {
  const email = input.email.trim().toLowerCase();
  const existingUser = await queryOne<{ id: string }>('SELECT id FROM users WHERE lower(email) = $1', [email]);
  const existingMember = await queryOne('SELECT 1 FROM memberships WHERE tenant_id = $1 AND lower(email) = $2', [
    tenantId,
    email,
  ]);
  if (existingMember) throw conflict('MEMBER_EXISTS', 'This person is already a member');
  const row = await queryOne(
    `INSERT INTO memberships (tenant_id, user_id, email, full_name, role, status)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, email, role, status`,
    [tenantId, existingUser?.id ?? null, email, input.fullName ?? null, input.role, existingUser ? 'active' : 'invited'],
  );
  await recordAudit(pool, {
    tenantId,
    actorUserId: actorId,
    action: 'member.invited',
    entityType: 'membership',
    entityId: (row as { id: string } | null)?.id ?? null,
    metadata: { role: input.role },
  });
  return row;
}

export async function updateMemberRole(
  tenantId: string,
  memberId: string,
  actorId: string,
  role: string,
) {
  const member = await queryOne<{ id: string; role: string; user_id: string | null }>(
    'SELECT id, role, user_id FROM memberships WHERE id = $1 AND tenant_id = $2',
    [memberId, tenantId],
  );
  if (!member) throw notFound('MEMBER_NOT_FOUND');
  if (member.role === 'owner') throw conflict('OWNER_IMMUTABLE', 'The owner role cannot be changed');
  const row = await queryOne(
    'UPDATE memberships SET role = $1 WHERE id = $2 RETURNING id, email, role, status',
    [role, memberId],
  );
  await recordAudit(pool, {
    tenantId,
    actorUserId: actorId,
    action: 'member.role_changed',
    entityType: 'membership',
    entityId: memberId,
    metadata: { from: member.role, to: role },
  });
  return row;
}

export async function exchangeRates(tenantId: string) {
  return query(
    `SELECT DISTINCT ON (base_currency, quote_currency)
            id, base_currency, quote_currency, rate_num, rate_scale, effective_at, source
       FROM exchange_rates
      WHERE tenant_id = $1
      ORDER BY base_currency, quote_currency, effective_at DESC`,
    [tenantId],
  );
}

export async function addExchangeRate(
  tenantId: string,
  userId: string,
  input: { baseCurrency: string; quoteCurrency: string; rate: string; source?: string },
) {
  if (!isCurrencyCode(input.baseCurrency) || !isCurrencyCode(input.quoteCurrency)) {
    throw badRequest('INVALID_CURRENCY');
  }
  if (input.baseCurrency === input.quoteCurrency) throw badRequest('SAME_CURRENCY');
  const rateNumber = Number(input.rate);
  if (!Number.isFinite(rateNumber) || rateNumber <= 0) throw badRequest('INVALID_RATE');
  // Store the operator's decimal at 12 significant digits of precision.
  const rateNum = BigInt(Math.round(rateNumber * Number(RATE_SCALE)));
  const row = await queryOne(
    `INSERT INTO exchange_rates
       (tenant_id, base_currency, quote_currency, rate_num, rate_scale, source, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING id, base_currency, quote_currency, rate_num, rate_scale, effective_at, source`,
    [
      tenantId,
      input.baseCurrency,
      input.quoteCurrency,
      rateNum.toString(),
      RATE_SCALE.toString(),
      input.source ?? 'manual',
      userId,
    ],
  );
  await recordAudit(pool, {
    tenantId,
    actorUserId: userId,
    action: 'exchange_rate.created',
    entityType: 'exchange_rate',
    entityId: (row as { id: string } | null)?.id ?? null,
    metadata: { pair: `${input.baseCurrency}/${input.quoteCurrency}` },
  });
  return row;
}

/** Latest rate for a pair, used to snapshot a transaction. */
export async function latestRate(
  tenantId: string,
  base: string,
  quote: string,
): Promise<{ num: bigint; scale: bigint; source: string } | null> {
  const row = await queryOne<{ rate_num: string; rate_scale: string; source: string }>(
    `SELECT rate_num, rate_scale, source FROM exchange_rates
      WHERE tenant_id = $1 AND base_currency = $2 AND quote_currency = $3
      ORDER BY effective_at DESC LIMIT 1`,
    [tenantId, base, quote],
  );
  if (!row) return null;
  return { num: BigInt(row.rate_num), scale: BigInt(row.rate_scale), source: row.source };
}

export { CURRENCIES };
