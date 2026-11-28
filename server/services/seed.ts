import type { PoolClient } from 'pg';
import { CURRENCIES, type CurrencyCode } from '../../shared/currency';
import { convertMinor, parseDecimalToMinor, roundHalfUpDiv } from '../../shared/money';
import type { IndustryTemplate } from '../../shared/industries';

export const RATE_SCALE = 1_000_000_000n;

export const CHART_OF_ACCOUNTS: Array<{ code: string; name: string; type: string }> = [
  { code: '1000', name: 'Cash on hand', type: 'asset' },
  { code: '1010', name: 'Bank & card settlements', type: 'asset' },
  { code: '1100', name: 'Accounts receivable', type: 'asset' },
  { code: '1200', name: 'Inventory', type: 'asset' },
  { code: '2000', name: 'Accounts payable', type: 'liability' },
  { code: '2100', name: 'Gift cards & store credit', type: 'liability' },
  { code: '2200', name: 'Tax payable', type: 'liability' },
  { code: '3000', name: "Owner's equity", type: 'equity' },
  { code: '4000', name: 'Sales revenue', type: 'income' },
  { code: '5000', name: 'Cost of goods sold', type: 'expense' },
  { code: '5100', name: 'Operating expenses', type: 'expense' },
];

export async function seedAccounts(db: PoolClient, tenantId: string): Promise<void> {
  for (const account of CHART_OF_ACCOUNTS) {
    await db.query(
      `INSERT INTO accounts (tenant_id, code, name, type, is_system)
       VALUES ($1, $2, $3, $4, true)
       ON CONFLICT (tenant_id, code) DO NOTHING`,
      [tenantId, account.code, account.name, account.type],
    );
  }
}

/**
 * Reference rates used ONLY to seed a new business so it can transact on day
 * one. They are stored as ordinary manual rates (source = 'seed') and the UI
 * asks the owner to review them before relying on them.
 */
const USD_PER_UNIT: Record<CurrencyCode, [bigint, bigint]> = {
  USD: [1n, 1n],
  IQD: [1n, 1320n],
  IRR: [1n, 42000n],
};

export function seedRate(base: CurrencyCode, quote: CurrencyCode): { num: bigint; scale: bigint } {
  const [baseNum, baseDen] = USD_PER_UNIT[base];
  const [quoteNum, quoteDen] = USD_PER_UNIT[quote];
  // quote per 1 base = (usdPerBase) / (usdPerQuote)
  const num = roundHalfUpDiv(RATE_SCALE * baseNum * quoteDen, baseDen * quoteNum);
  return { num, scale: RATE_SCALE };
}

export async function seedRates(
  db: PoolClient,
  tenantId: string,
  currencies: CurrencyCode[],
  userId: string,
): Promise<void> {
  for (const base of currencies) {
    for (const quote of currencies) {
      if (base === quote) continue;
      const { num, scale } = seedRate(base, quote);
      await db.query(
        `INSERT INTO exchange_rates
           (tenant_id, base_currency, quote_currency, rate_num, rate_scale, source, created_by)
         VALUES ($1, $2, $3, $4, $5, 'seed', $6)`,
        [tenantId, base, quote, num.toString(), scale.toString(), userId],
      );
    }
  }
}

export interface SeedCatalogOptions {
  tenantId: string;
  baseCurrency: CurrencyCode;
  template: IndustryTemplate;
  rateNum: bigint;
  rateScale: bigint;
}

/**
 * Optional starter catalog. These are ordinary editable products (never
 * fabricated sales), seeded at approximate reference prices.
 */
export async function seedCatalog(db: PoolClient, options: SeedCatalogOptions): Promise<void> {
  const { tenantId, baseCurrency, template, rateNum, rateScale } = options;
  for (const [index, [en, fa, ckb, ar, usd, unit]] of template.starter.entries()) {
    const usdMinor = parseDecimalToMinor(String(usd), CURRENCIES.USD.minorUnits);
    const priceMinor = convertMinor(usdMinor, 'USD', baseCurrency, rateNum, rateScale);
    const costMinor = roundHalfUpDiv(priceMinor * 65n, 100n);
    const sku = `${template.key.slice(0, 3).toUpperCase()}-${(index + 1).toString().padStart(3, '0')}`;
    await db.query(
      `INSERT INTO products
         (tenant_id, kind, name, sku, unit, price_minor, cost_minor, currency, tax_rate_bp,
          track_inventory, reorder_point_milli, attributes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10, $11)`,
      [
        tenantId,
        template.term === 'services' ? 'service' : 'product',
        en,
        sku,
        unit ?? 'piece',
        priceMinor.toString(),
        costMinor.toString(),
        baseCurrency,
        template.term === 'services' ? false : true,
        template.term === 'services' ? '0' : '5000',
        JSON.stringify({ starter: { fa, ckb, ar } }),
      ],
    );
  }
}
