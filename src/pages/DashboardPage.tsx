import { Link } from 'react-router-dom';
import { formatMinor } from '../../shared/money';
import type { CurrencyCode } from '../../shared/currency';
import { apiGet } from '../api/client';
import { useLoader } from '../hooks/useLoader';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import { getIndustry } from '../../shared/industries';
import type { DashboardData, ExchangeRate } from '../types';
import { Badge, Button, Card, EmptyState, Kpi, Money, PageHeader, Qty, Spinner } from '../components/ui';
import { BarList, Donut, TrendChart } from '../components/charts';

export function DashboardPage() {
  const { tenant, can } = useApp();
  const { t, locale, intlLocale } = useI18n();
  const template = getIndustry(tenant?.industryKey);
  const currency = tenant?.baseCurrency ?? 'USD';

  const { data, loading } = useLoader(
    () => apiGet<DashboardData>('/dashboard?days=14'),
    [tenant?.id],
  );
  const { data: rates } = useLoader(
    () => apiGet<{ items: ExchangeRate[] }>('/tenants/current/rates'),
    [tenant?.id],
  );

  const metrics = template.metrics;
  const hasSeedRate = (rates?.items ?? []).some((rate) => rate.source === 'seed');

  const formatDate = (value: string) =>
    new Intl.DateTimeFormat(intlLocale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(
      new Date(value),
    );

  const paymentSlices = (data?.paymentMix ?? []).map((row) => ({
    label: t(`payment.${row.method}` as never),
    value: Number(row.amount),
    formatted: formatMinor(BigInt(row.amount), currency as CurrencyCode, { locale: intlLocale }),
  }));

  return (
    <div className="page">
      <PageHeader
        title={t('dashboard.title')}
        subtitle={`${template.icon} ${template.names[locale]} · ${t('dashboard.subtitle')}`}
        actions={
          <>
            {can('sales:create') ? (
              <Link to="/pos" className="btn btn-primary">
                🧾 {t('action.newSale')}
              </Link>
            ) : null}
            {can('products:write') ? (
              <Link to="/products" className="btn">
                + {t('dashboard.addProduct')}
              </Link>
            ) : null}
          </>
        }
      />

      {hasSeedRate ? (
        <div className="banner">
          <span aria-hidden>⚠️</span>
          <span className="grow">{t('dashboard.seedWarning')}</span>
          {can('settings:write') ? (
            <Link to="/settings" className="btn btn-sm">
              {t('nav.settings')}
            </Link>
          ) : null}
        </div>
      ) : null}

      {loading && !data ? (
        <Spinner label={t('state.loading')} />
      ) : !data ? (
        <Card>
          <EmptyState title={t('state.error')} hint={t('action.retry')} />
        </Card>
      ) : (
        <>
          <div className="kpi-grid">
            {metrics.includes('revenue') ? (
              <Kpi
                label={t('dashboard.todayRevenue')}
                icon="💵"
                value={<Money minor={data.today.revenueMinor} currency={currency} />}
              />
            ) : null}
            {metrics.includes('salesCount') ? (
              <Kpi label={t('dashboard.todaySales')} icon="🧾" value={data.today.salesCount} />
            ) : null}
            {metrics.includes('grossProfit') ? (
              <Kpi
                label={t('dashboard.grossProfit')}
                icon="📈"
                value={<Money minor={data.today.grossProfitMinor} currency={currency} />}
              />
            ) : null}
            {metrics.includes('avgBasket') ? (
              <Kpi
                label={t('dashboard.avgBasket')}
                icon="🧺"
                value={<Money minor={data.today.avgBasketMinor} currency={currency} />}
              />
            ) : null}
            {can('accounting:read') ? (
              <Kpi
                label={t('dashboard.receivables')}
                icon="⏳"
                value={<Money minor={data.receivablesMinor} currency={currency} />}
                tone={BigInt(data.receivablesMinor) > 0n ? 'warning' : undefined}
              />
            ) : null}
          </div>

          <div className="grid-2">
            {metrics.includes('revenue') ? (
              <Card className="stack">
                <div className="row-between">
                  <div>
                    <div className="eyebrow">{t('dashboard.salesTrend')}</div>
                    <div className="small muted">{t('dashboard.lastDays', { days: 14 })}</div>
                  </div>
                  <Badge tone="accent">{currency}</Badge>
                </div>
                <TrendChart data={data.series} />
              </Card>
            ) : null}

            {metrics.includes('paymentMix') && paymentSlices.length > 0 ? (
              <Card className="stack">
                <div className="eyebrow">{t('dashboard.paymentMix')}</div>
                <Donut
                  slices={paymentSlices}
                  centerLabel={t('reports.count')}
                  centerValue={String(data.today.salesCount)}
                />
              </Card>
            ) : null}
          </div>

          <div className="grid-2">
            {metrics.includes('topProducts') ? (
              <Card className="stack">
                <div className="eyebrow">{t('dashboard.topProducts')}</div>
                {data.topProducts.length === 0 ? (
                  <EmptyState icon="🛍️" title={t('dashboard.noSalesYet')} />
                ) : (
                  <BarList
                    rows={data.topProducts.map((row) => ({
                      label: row.name,
                      value: Number(row.revenue),
                      formatted: `${new Intl.NumberFormat(intlLocale).format(Number(row.revenue) / 100)} ${currency}`,
                    }))}
                  />
                )}
              </Card>
            ) : null}

            {metrics.includes('lowStock') ? (
              <Card className="stack">
                <div className="row-between">
                  <div className="eyebrow">{t('dashboard.lowStock')}</div>
                  <Link to="/inventory" className="small muted">
                    {t('nav.inventory')} →
                  </Link>
                </div>
                {data.lowStock.length === 0 ? (
                  <EmptyState icon="✅" title={t('dashboard.lowStockEmpty')} />
                ) : (
                  <div className="list-tight">
                    {data.lowStock.map((item) => (
                      <div key={item.id} className="list-row">
                        <span className="truncate">{item.name}</span>
                        <span className="row" style={{ gap: 8 }}>
                          <Qty milli={item.qtyMilli} unit={t(`unit.${item.unit}` as never)} />
                          <Badge tone={BigInt(item.qtyMilli) <= 0n ? 'danger' : 'warning'}>
                            {BigInt(item.qtyMilli) <= 0n ? t('inventory.out') : t('inventory.low')}
                          </Badge>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            ) : null}
          </div>

          {metrics.includes('recentSales') ? (
            <Card className="stack" style={{ gap: 12 }}>
              <div className="row-between">
                <div className="eyebrow">{t('dashboard.recentSales')}</div>
                <Link to="/sales" className="small muted">
                  {t('nav.sales')} →
                </Link>
              </div>
              {data.recentSales.length === 0 ? (
                <EmptyState
                  icon="🧾"
                  title={t('dashboard.noSalesYet')}
                  action={
                    can('sales:create') ? (
                      <Link to="/pos" className="btn btn-primary btn-sm">
                        {t('action.newSale')}
                      </Link>
                    ) : null
                  }
                />
              ) : (
                <div className="table-wrap">
                  <table className="table table-mobile">
                    <thead>
                      <tr>
                        <th>{t('sales.number')}</th>
                        <th>{t('sales.date')}</th>
                        <th>{t('sales.customer')}</th>
                        <th className="num">{t('sales.total')}</th>
                        <th>{t('sales.status')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recentSales.map((sale) => (
                        <tr key={sale.id}>
                          <td className="mono">{sale.number}</td>
                          <td className="small muted" data-hide="mobile">
                            {formatDate(sale.createdAt)}
                          </td>
                          <td className="small">{sale.customerName ?? t('pos.walkIn')}</td>
                          <td className="num">
                            <Money minor={sale.totalMinor} currency={sale.currency} />
                          </td>
                          <td>
                            <Badge tone={sale.status === 'voided' ? 'danger' : 'positive'}>
                              {sale.status === 'voided' ? t('sales.voided') : t('sales.completed')}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          ) : null}

          <Card className="row wrap" style={{ justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div className="eyebrow">{t('dashboard.quickActions')}</div>
              <div className="small muted">{t('dashboard.subtitle')}</div>
            </div>
            <div className="row wrap">
              {can('sales:create') ? (
                <Link to="/pos" className="btn btn-primary btn-sm">
                  {t('action.newSale')}
                </Link>
              ) : null}
              {can('reports:read') ? (
                <Link to="/reports" className="btn btn-sm">
                  {t('dashboard.viewReports')}
                </Link>
              ) : null}
              {can('settings:write') ? (
                <Link to="/settings" className="btn btn-sm">
                  {t('nav.settings')}
                </Link>
              ) : null}
              <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>
                {t('action.refresh')}
              </Button>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
