import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CURRENCIES, type CurrencyCode } from '../../shared/currency';
import {
  allocate,
  convertMinor,
  minorToDecimalString,
  mulQty,
  parseDecimalToMinor,
  parseQtyMilli,
  taxOf,
} from '../../shared/money';
import { DEFERRED_METHODS, type PaymentMethodKey } from '../../shared/permissions';
import { getIndustry } from '../../shared/industries';
import { apiGet, apiPost, ApiError } from '../api/client';
import { useLoader } from '../hooks/useLoader';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import type { CashSessionView, Customer, ExchangeRate, Product, SaleDetail } from '../types';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, Money, Qty, Select, Spinner } from '../components/ui';

interface CartLine {
  productId: string;
  name: string;
  unit: string;
  basePriceMinor: string;
  taxRateBp: number;
  qty: string;
  discount: string;
  stockMilli: string;
  trackInventory: boolean;
}

interface Tender {
  method: PaymentMethodKey;
  amount: string;
}

const DEFERRED = new Set<string>(DEFERRED_METHODS);

function safeMinor(value: string, dp: number): bigint {
  if (!value.trim()) return 0n;
  try {
    const minor = parseDecimalToMinor(value, dp);
    return minor > 0n ? minor : 0n;
  } catch {
    return 0n;
  }
}

export function PosPage() {
  const { tenant, branches, can, toast } = useApp();
  const { t, locale, intlLocale } = useI18n();
  const template = getIndustry(tenant?.industryKey);
  const baseCurrency = (tenant?.baseCurrency ?? 'USD') as CurrencyCode;
  const branch = branches.find((item) => item.is_default) ?? branches[0];
  const warehouseId = branch?.warehouses?.[0]?.id;

  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [cart, setCart] = useState<CartLine[]>(() => {
    try {
      const raw = localStorage.getItem(`erp.cart.${tenant?.id}`);
      return raw ? (JSON.parse(raw) as CartLine[]) : [];
    } catch {
      return [];
    }
  });
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const idempotencyRef = useRef<string | null>(null);
  const [orderDiscount, setOrderDiscount] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>(baseCurrency);
  const [tenders, setTenders] = useState<Tender[]>([{ method: 'cash', amount: '' }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ sale: SaleDetail; changeMinor: string } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const saleDp = CURRENCIES[currency].minorUnits;

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    try {
      localStorage.setItem(`erp.cart.${tenant?.id}`, JSON.stringify(cart));
    } catch {
      /* storage full — the cart still works in memory */
    }
  }, [cart, tenant?.id]);

  const { data: productData, loading: productsLoading, reload: reloadProducts } = useLoader(
    () =>
      apiGet<{ items: Product[] }>(
        `/products?pageSize=200${debounced ? `&search=${encodeURIComponent(debounced)}` : ''}`,
      ),
    [tenant?.id, debounced],
  );
  const { data: rateData } = useLoader(
    () => apiGet<{ items: ExchangeRate[] }>('/tenants/current/rates'),
    [tenant?.id],
  );
  const { data: customerData } = useLoader(
    () => (can('customers:read') ? apiGet<{ items: Customer[] }>('/customers') : Promise.resolve(null)),
    [tenant?.id],
  );
  const { data: register } = useLoader(
    () =>
      branch?.id
        ? apiGet<CashSessionView>(`/cash/sessions/current?branchId=${branch.id}`)
        : Promise.resolve(null),
    [tenant?.id, branch?.id],
  );

  const rate = useMemo(() => {
    if (currency === baseCurrency) return { num: 1n, scale: 1n };
    const found = (rateData?.items ?? []).find(
      (item) => item.base_currency === baseCurrency && item.quote_currency === currency,
    );
    return found ? { num: BigInt(found.rate_num), scale: BigInt(found.rate_scale) } : null;
  }, [rateData, currency, baseCurrency]);

  const unitPrice = (line: CartLine): bigint => {
    const base = BigInt(line.basePriceMinor);
    if (!rate || currency === baseCurrency) return base;
    return convertMinor(base, baseCurrency, currency, rate.num, rate.scale);
  };

  const totals = useMemo(() => {
    const computed = cart.map((line) => {
      const price = unitPrice(line);
      const qtyMilli = (() => {
        try {
          return parseQtyMilli(line.qty || '0');
        } catch {
          return 0n;
        }
      })();
      const gross = mulQty(price, qtyMilli);
      let discount = safeMinor(line.discount, saleDp);
      if (discount > gross) discount = gross;
      const net = gross - discount;
      const tax = taxOf(net, line.taxRateBp);
      return { gross, discount, net, tax, total: net + tax };
    });

    const subtotal = computed.reduce((sum, line) => sum + line.gross, 0n);
    let discount = computed.reduce((sum, line) => sum + line.discount, 0n);
    const extra = safeMinor(orderDiscount, saleDp);
    if (extra > 0n) {
      const shares = allocate(
        extra,
        computed.map((line) => line.gross - line.discount),
      );
      computed.forEach((line, index) => {
        const share = shares[index];
        if (share > 0n) {
          line.discount += share;
          const net = line.gross - line.discount;
          line.tax = taxOf(net, cart[index].taxRateBp);
          line.total = net + line.tax;
        }
      });
      discount = computed.reduce((sum, line) => sum + line.discount, 0n);
    }

    const tax = computed.reduce((sum, line) => sum + line.tax, 0n);
    const total = computed.reduce((sum, line) => sum + line.total, 0n);
    return { computed, subtotal, discount, tax, total };
  }, [cart, currency, rate, orderDiscount, saleDp]);

  // Resolve tenders: an empty amount means "the rest".
  const resolvedTenders = useMemo(() => {
    let remaining = totals.total;
    return tenders
      .map((tender) => {
        const amount = tender.amount.trim() ? safeMinor(tender.amount, saleDp) : remaining;
        remaining -= amount;
        return { ...tender, amountMinor: amount };
      })
      .filter((tender) => tender.amountMinor > 0n);
  }, [tenders, totals.total, saleDp]);

  const tenderedTotal = resolvedTenders
    .filter((tender) => !DEFERRED.has(tender.method))
    .reduce((sum, tender) => sum + tender.amountMinor, 0n);
  const deferredTotal = resolvedTenders
    .filter((tender) => DEFERRED.has(tender.method))
    .reduce((sum, tender) => sum + tender.amountMinor, 0n);
  const paidNow = tenderedTotal > totals.total ? totals.total : tenderedTotal;
  const change = tenderedTotal > totals.total ? tenderedTotal - totals.total : 0n;
  const remainingDue = totals.total - paidNow - deferredTotal;
  const creditAllowed = resolvedTenders.some((tender) => DEFERRED.has(tender.method));

  function addToCart(product: Product) {
    if (product.trackInventory && BigInt(product.qtyMilli) <= 0n) {
      toast('error', t('pos.outOfStock'));
      return;
    }
    setCart((current) => {
      const existing = current.find((line) => line.productId === product.id);
      if (existing) {
        return current.map((line) =>
          line.productId === product.id
            ? { ...line, qty: String(Number(line.qty || '0') + 1) }
            : line,
        );
      }
      return [
        ...current,
        {
          productId: product.id,
          name: product.name,
          unit: product.unit,
          basePriceMinor: product.priceMinor,
          taxRateBp: product.taxRateBp,
          qty: '1',
          discount: '',
          stockMilli: product.qtyMilli,
          trackInventory: product.trackInventory,
        },
      ];
    });
  }

  function submitSearch(event: React.FormEvent) {
    event.preventDefault();
    const term = search.trim();
    if (!term) return;
    const exact = (productData?.items ?? []).find(
      (product) => product.barcode === term || product.sku?.toLowerCase() === term.toLowerCase(),
    );
    if (exact) {
      addToCart(exact);
      setSearch('');
      searchRef.current?.focus();
    }
  }

  function updateLine(productId: string, patch: Partial<CartLine>) {
    setCart((current) => current.map((line) => (line.productId === productId ? { ...line, ...patch } : line)));
  }

  async function completeSale() {
    if (cart.length === 0) return;
    setError(null);
    if (remainingDue > 0n && !creditAllowed) {
      setError(t('pos.insufficient'));
      return;
    }
    if (!rate && currency !== baseCurrency) {
      setError(t('settings.seedWarning'));
      return;
    }
    setBusy(true);
    const idempotencyKey =
      idempotencyRef.current ??
      (typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `sale-${Date.now()}-${Math.round(Math.random() * 1e9)}`);
    idempotencyRef.current = idempotencyKey;
    try {
      const response = await apiPost<{ sale: SaleDetail; changeMinor: string }>('/sales', {
        currency,
        branchId: branch?.id,
        warehouseId,
        customerId: customerId || undefined,
        customerName: customerId ? undefined : customerName.trim() || undefined,
        idempotencyKey,
        discount: orderDiscount.trim() || undefined,
        lines: cart.map((line) => ({
          productId: line.productId,
          qty: line.qty,
          discount: line.discount.trim() || undefined,
        })),
        payments: resolvedTenders.map((tender) => ({
          method: tender.method,
          amount: minorToDecimalString(tender.amountMinor, saleDp),
        })),
      });
      setReceipt({ sale: response.sale, changeMinor: response.changeMinor });
      idempotencyRef.current = null;
      setCart([]);
      setOrderDiscount('');
      setCustomerName('');
      setCustomerId('');
      setTenders([{ method: 'cash', amount: '' }]);
      reloadProducts();
      toast('success', t('pos.saleCompleted'));
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.code === 'INSUFFICIENT_STOCK'
            ? t('pos.outOfStock')
            : caught.message
          : t('state.error'),
      );
    } finally {
      setBusy(false);
    }
  }

  const products = productData?.items ?? [];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1 className="page-title">{t('pos.title')}</h1>
          <p className="page-sub">
            {template.icon} {template.names[locale]} · {branch?.name ?? ''}
          </p>
        </div>
        <div className="row wrap">
          {tenant && tenant.currencies.length > 1 ? (
            <Select
              value={currency}
              style={{ maxWidth: 120 }}
              onChange={(event) => {
                setCurrency(event.target.value as CurrencyCode);
                setTenders([{ method: 'cash', amount: '' }]);
              }}
              aria-label={t('common.currency')}
            >
              {tenant.currencies.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </Select>
          ) : null}
          <Badge tone={register?.session ? 'positive' : 'warning'}>
            {register?.session ? t('pos.registerOpen') : t('pos.registerClosed')}
          </Badge>
          {!register?.session ? (
            <Link to="/cash" className="btn btn-sm">
              {t('pos.openRegister')}
            </Link>
          ) : null}
          <Badge tone="accent">{template.barcode ? t('pos.scanHint') : t('pos.held')}</Badge>
        </div>
      </header>

      <div className="pos-layout">
        <div className="stack">
          <form onSubmit={submitSearch} className="row">
            <Input
              ref={searchRef}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('pos.searchPlaceholder')}
              autoFocus
              aria-label={t('action.search')}
            />
            {search ? (
              <Button type="button" variant="ghost" onClick={() => setSearch('')}>
                ✕
              </Button>
            ) : null}
          </form>

          {productsLoading && products.length === 0 ? (
            <Spinner label={t('state.loading')} />
          ) : products.length === 0 ? (
            <Card>
              <EmptyState icon="🔍" title={t('pos.noProducts')} />
            </Card>
          ) : (
            <div className="product-grid">
              {products.map((product) => {
                const out = product.trackInventory && BigInt(product.qtyMilli) <= 0n;
                return (
                  <button
                    key={product.id}
                    type="button"
                    className="product-card"
                    onClick={() => addToCart(product)}
                    disabled={out}
                  >
                    <span className="product-emoji" aria-hidden>
                      {template.icon}
                    </span>
                    <span className="small strong" style={{ lineHeight: 1.25 }}>
                      {product.name}
                    </span>
                    <span className="row-between" style={{ marginTop: 'auto' }}>
                      <Money minor={product.priceMinor} currency={baseCurrency} className="strong" />
                      {product.trackInventory ? (
                        <span className="tiny faint">
                          {out ? t('pos.outOfStock') : t('pos.stockLeft', { qty: Number(BigInt(product.qtyMilli)) / 1000 })}
                        </span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <aside className="glass cart-panel">
          <div className="row-between">
            <span className="eyebrow">{t('pos.cart')}</span>
            <Badge>
              {cart.length} {t('pos.items')}
            </Badge>
          </div>

          {cart.length === 0 ? (
            <EmptyState icon="🛒" title={t('pos.emptyCart')} />
          ) : (
            <div className="stack" style={{ gap: 0 }}>
              {cart.map((line) => {
                const index = cart.indexOf(line);
                const computed = totals.computed[index];
                return (
                  <div key={line.productId} className="cart-line">
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="small strong truncate">{line.name}</div>
                      <div className="tiny faint">
                        <Money minor={unitPrice(line)} currency={currency} /> ·{' '}
                        {t(`unit.${line.unit}` as never)}
                      </div>
                      <div className="row" style={{ gap: 6, marginTop: 6 }}>
                        <div className="stepper">
                          <button
                            type="button"
                            onClick={() =>
                              updateLine(line.productId, {
                                qty: String(Math.max(0, Number(line.qty || '0') - 1)),
                              })
                            }
                            aria-label="-"
                          >
                            −
                          </button>
                          <input
                            value={line.qty}
                            inputMode="decimal"
                            onChange={(event) => updateLine(line.productId, { qty: event.target.value })}
                            aria-label={t('pos.qty')}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateLine(line.productId, { qty: String(Number(line.qty || '0') + 1) })
                            }
                            aria-label="+"
                          >
                            +
                          </button>
                        </div>
                        <Input
                          value={line.discount}
                          placeholder={t('pos.discount')}
                          inputMode="decimal"
                          style={{ maxWidth: 84, minHeight: 30, padding: '4px 8px', fontSize: 12 }}
                          onChange={(event) => updateLine(line.productId, { discount: event.target.value })}
                        />
                      </div>
                    </div>
                    <div className="stack" style={{ gap: 4, alignItems: 'flex-end' }}>
                      <Money minor={computed?.total ?? 0n} currency={currency} className="strong" />
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setCart((current) => current.filter((item) => item.productId !== line.productId))}
                        aria-label={t('action.remove')}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="totals">
            <div className="totals-row">
              <span>{t('pos.subtotal')}</span>
              <Money minor={totals.subtotal} currency={currency} />
            </div>
            <div className="totals-row">
              <span>{t('pos.discount')}</span>
              <span className="row" style={{ gap: 8 }}>
                <Input
                  value={orderDiscount}
                  placeholder="0"
                  inputMode="decimal"
                  style={{ maxWidth: 80, minHeight: 28, padding: '2px 8px', fontSize: 12, textAlign: 'end' }}
                  onChange={(event) => setOrderDiscount(event.target.value)}
                  aria-label={t('pos.orderDiscount')}
                />
                <Money minor={totals.discount} currency={currency} />
              </span>
            </div>
            <div className="totals-row">
              <span>{t('pos.tax')}</span>
              <Money minor={totals.tax} currency={currency} />
            </div>
            <div className="totals-row total">
              <span>{t('pos.total')}</span>
              <Money minor={totals.total} currency={currency} withCode />
            </div>
          </div>

          <Field label={t('pos.customerAccount')}>
            <Select value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
              <option value="">{t('pos.walkInOption')}</option>
              {(customerData?.items ?? []).map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.name}
                  {BigInt(customer.balanceMinor) > 0n ? ` · ${minorToDecimalString(BigInt(customer.balanceMinor), CURRENCIES[baseCurrency].minorUnits)}` : ''}
                </option>
              ))}
            </Select>
          </Field>
          {!customerId ? (
            <Field label={t('pos.customer')}>
              <Input
                value={customerName}
                onChange={(event) => setCustomerName(event.target.value)}
                placeholder={t('pos.walkIn')}
              />
            </Field>
          ) : null}

          <div className="stack" style={{ gap: 8 }}>
            <span className="eyebrow">{t('pos.payment')}</span>
            {tenders.map((tender, index) => (
              <div key={index} className="row">
                <Select
                  value={tender.method}
                  style={{ maxWidth: 150 }}
                  onChange={(event) =>
                    setTenders((current) =>
                      current.map((item, position) =>
                        position === index ? { ...item, method: event.target.value as PaymentMethodKey } : item,
                      ),
                    )
                  }
                >
                  {tenant?.paymentMethods.map((method) => (
                    <option key={method} value={method}>
                      {t(`payment.${method}` as never)}
                    </option>
                  ))}
                </Select>
                <Input
                  value={tender.amount}
                  placeholder={minorToDecimalString(totals.total, saleDp)}
                  inputMode="decimal"
                  onChange={(event) =>
                    setTenders((current) =>
                      current.map((item, position) =>
                        position === index ? { ...item, amount: event.target.value } : item,
                      ),
                    )
                  }
                  aria-label={t('pos.tender')}
                />
                {tenders.length > 1 ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setTenders((current) => current.filter((_, position) => position !== index))}
                  >
                    ✕
                  </Button>
                ) : null}
              </div>
            ))}
            <div className="row-between">
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  setTenders((current) => [
                    ...current,
                    { method: (tenant?.paymentMethods[0] ?? 'cash') as PaymentMethodKey, amount: '' },
                  ])
                }
              >
                + {t('pos.addPayment')}
              </Button>
              {change > 0n ? (
                <span className="small">
                  {t('pos.change')}: <Money minor={change} currency={currency} className="strong" />
                </span>
              ) : remainingDue > 0n ? (
                <span className="small" style={{ color: creditAllowed ? 'var(--warning)' : 'var(--danger)' }}>
                  {t('pos.remaining')}: <Money minor={remainingDue} currency={currency} />
                </span>
              ) : null}
            </div>
            {remainingDue > 0n && creditAllowed ? (
              <span className="hint">{t('pos.creditNote')}</span>
            ) : null}
          </div>

          {error ? <div className="error-text">{error}</div> : null}

          <Button
            variant="primary"
            block
            onClick={() => void completeSale()}
            disabled={busy || cart.length === 0 || (remainingDue > 0n && !creditAllowed)}
          >
            {busy ? t('state.saving') : `${t('pos.completeSale')} · ${minorToDecimalString(totals.total, saleDp)} ${currency}`}
          </Button>
        </aside>
      </div>

      <Modal
        open={Boolean(receipt)}
        onClose={() => setReceipt(null)}
        title={t('pos.receipt')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setReceipt(null)}>
              {t('action.close')}
            </Button>
            <Button variant="primary" onClick={() => window.print()}>
              🖨 {t('pos.printReceipt')}
            </Button>
          </>
        }
      >
        {receipt ? (
          <div className="receipt">
            <div style={{ textAlign: 'center', marginBottom: 8 }}>
              <div className="strong">{tenant?.name}</div>
              <div className="tiny">{receipt.sale.branchName}</div>
              <div className="tiny">{new Intl.DateTimeFormat(intlLocale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(receipt.sale.createdAt))}</div>
            </div>
            <div className="receipt-sep" />
            <div className="receipt-line">
              <span>{receipt.sale.number}</span>
              <span>{receipt.sale.cashierName ?? ''}</span>
            </div>
            <div className="receipt-sep" />
            {receipt.sale.lines.map((line) => (
              <div key={line.id} style={{ marginBottom: 4 }}>
                <div className="receipt-line">
                  <span className="truncate">{line.name}</span>
                  <Money minor={line.lineTotalMinor} currency={receipt.sale.currency} />
                </div>
                <div className="tiny" style={{ opacity: 0.7 }}>
                  <Qty milli={line.qtyMilli} /> × <Money minor={line.unitPriceMinor} currency={receipt.sale.currency} />
                </div>
              </div>
            ))}
            <div className="receipt-sep" />
            <div className="receipt-line">
              <span>{t('pos.subtotal')}</span>
              <Money minor={receipt.sale.subtotalMinor} currency={receipt.sale.currency} />
            </div>
            {BigInt(receipt.sale.discountMinor) > 0n ? (
              <div className="receipt-line">
                <span>{t('pos.discount')}</span>
                <Money minor={receipt.sale.discountMinor} currency={receipt.sale.currency} />
              </div>
            ) : null}
            <div className="receipt-line">
              <span>{t('pos.tax')}</span>
              <Money minor={receipt.sale.taxMinor} currency={receipt.sale.currency} />
            </div>
            <div className="receipt-line strong">
              <span>{t('pos.total')}</span>
              <Money minor={receipt.sale.totalMinor} currency={receipt.sale.currency} withCode />
            </div>
            <div className="receipt-line">
              <span>{t('pos.paid')}</span>
              <Money minor={receipt.sale.paidMinor} currency={receipt.sale.currency} />
            </div>
            {BigInt(receipt.changeMinor) > 0n ? (
              <div className="receipt-line">
                <span>{t('pos.change')}</span>
                <Money minor={receipt.changeMinor} currency={receipt.sale.currency} />
              </div>
            ) : null}
            {receipt.sale.payments.length > 0 ? (
              <>
                <div className="receipt-sep" />
                {receipt.sale.payments.map((payment) => (
                  <div key={payment.id} className="receipt-line">
                    <span>{t(`payment.${payment.method}` as never)}</span>
                    <Money minor={payment.amountMinor} currency={payment.currency} />
                  </div>
                ))}
              </>
            ) : null}
            <div className="receipt-sep" />
            <div className="tiny" style={{ textAlign: 'center' }}>
              {t('app.name')} · {t('app.tagline')}
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
