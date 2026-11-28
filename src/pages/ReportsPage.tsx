import { useState } from 'react';
import { downloadCsv, apiGet, ApiError } from '../api/client';
import { useLoader } from '../hooks/useLoader';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import type { ProfitReport, ReportData, TrialBalanceData } from '../types';
import { Badge, Button, Card, EmptyState, Field, Input, Money, PageHeader, Qty, Spinner } from '../components/ui';
import { BarList } from '../components/charts';

type Group = 'day' | 'product' | 'method' | 'branch';

function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString().slice(0, 10);
}

export function ReportsPage() {
  const { tenant, can, toast } = useApp();
  const { t, intlLocale } = useI18n();
  const currency = tenant?.baseCurrency ?? 'USD';
  const [from, setFrom] = useState(isoDaysAgo(29));
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [groupBy, setGroupBy] = useState<Group>('day');

  const { data, loading } = useLoader(
    () => apiGet<ReportData>(`/reports/sales?groupBy=${groupBy}&from=${from}&to=${to}`),
    [tenant?.id, groupBy, from, to],
  );
  const { data: profit } = useLoader(
    () => apiGet<ProfitReport>(`/reports/profit?from=${from}&to=${to}`),
    [tenant?.id, from, to],
  );
  const { data: balance } = useLoader(
    () => (can('accounting:read') ? apiGet<TrialBalanceData>(`/reports/trial-balance?from=${from}&to=${to}`) : Promise.resolve(null)),
    [tenant?.id, from, to],
  );

  const rows = data?.rows ?? [];
  const label = (row: Record<string, string>) =>
    groupBy === 'method' ? t(`payment.${row.label}` as never) : row.label;

  async function exportCsv() {
    try {
      await downloadCsv(`/reports/export?groupBy=${groupBy}&from=${from}&to=${to}`, `sales-${groupBy}-${to}.csv`);
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    }
  }

  return (
    <div className="page">
      <PageHeader
        title={t('reports.title')}
        subtitle={t('reports.subtitle')}
        actions={
          <Button onClick={() => void exportCsv()}>⤓ {t('reports.exportCsv')}</Button>
        }
      />

      <Card className="row wrap" style={{ gap: 12 }}>
        <Field label={t('sales.from')} className="grow">
          <Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </Field>
        <Field label={t('sales.to')} className="grow">
          <Input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </Field>
        <div className="tabs" style={{ alignSelf: 'flex-end' }}>
          {(['day', 'product', 'method', 'branch'] as Group[]).map((group) => (
            <button
              key={group}
              className="tab"
              data-active={groupBy === group}
              onClick={() => setGroupBy(group)}
            >
              {t(`reports.${group}` as never)}
            </button>
          ))}
        </div>
      </Card>

      {profit ? (
        <Card className="stack">
          <div className="row-between">
            <div className="eyebrow">{t('reports.profitTitle')}</div>
            <Badge tone={profit.dataQuality.costDataComplete ? 'positive' : 'warning'}>
              {profit.dataQuality.costDataComplete
                ? t('reports.balanced')
                : t('reports.costIncomplete')}
            </Badge>
          </div>
          <div className="kpi-grid">
            <div className="kpi">
              <span className="kpi-label">{t('reports.netSales')}</span>
              <span className="kpi-value">
                <Money minor={profit.summary.netSalesMinor} currency={currency} />
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">{t('reports.cogs')}</span>
              <span className="kpi-value">
                <Money minor={profit.summary.cogsMinor} currency={currency} />
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">{t('reports.grossProfit')}</span>
              <span className="kpi-value">
                <Money minor={profit.summary.grossProfitMinor} currency={currency} />
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">{t('reports.operatingExpenses')}</span>
              <span className="kpi-value">
                <Money minor={profit.summary.operatingExpensesMinor} currency={currency} />
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">{t('reports.netProfit')}</span>
              <span
                className="kpi-value"
                style={{ color: BigInt(profit.summary.netProfitMinor) < 0n ? 'var(--danger)' : 'var(--positive)' }}
              >
                <Money minor={profit.summary.netProfitMinor} currency={currency} />
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">{t('reports.margin')}</span>
              <span className="kpi-value">{(profit.summary.marginBp / 100).toFixed(1)}%</span>
            </div>
          </div>
        </Card>
      ) : null}

      {loading && !data ? (
        <Spinner label={t('state.loading')} />
      ) : data ? (
        <>
          <div className="kpi-grid">
            <div className="kpi">
              <span className="kpi-label">{t('reports.revenue')}</span>
              <span className="kpi-value">
                <Money minor={data.summary.revenueMinor} currency={currency} />
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">{t('reports.profit')}</span>
              <span className="kpi-value">
                <Money minor={data.summary.grossProfitMinor} currency={currency} />
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">{t('reports.tax')}</span>
              <span className="kpi-value">
                <Money minor={data.summary.taxMinor} currency={currency} />
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">{t('reports.discount')}</span>
              <span className="kpi-value">
                <Money minor={data.summary.discountMinor} currency={currency} />
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">{t('reports.count')}</span>
              <span className="kpi-value">{data.summary.salesCount}</span>
            </div>
          </div>

          <div className="grid-2">
            <Card style={{ padding: 0 }}>
              {rows.length === 0 ? (
                <EmptyState icon="📈" title={t('reports.noData')} />
              ) : (
                <div className="table-wrap">
                  <table className="table table-mobile">
                    <thead>
                      <tr>
                        <th>{t(`reports.${groupBy}` as never)}</th>
                        {groupBy === 'product' ? <th className="num">{t('reports.quantity')}</th> : null}
                        {groupBy !== 'product' ? <th className="num">{t('reports.count')}</th> : null}
                        <th className="num">{t('reports.revenue')}</th>
                        {groupBy === 'product' ? <th className="num">{t('reports.profit')}</th> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, index) => (
                        <tr key={`${row.label}-${index}`}>
                          <td className="strong">{label(row)}</td>
                          {groupBy === 'product' ? (
                            <td className="num">
                              <Qty milli={row.qtyMilli ?? '0'} />
                            </td>
                          ) : (
                            <td className="num">{row.count ?? '—'}</td>
                          )}
                          <td className="num">
                            <Money minor={row.revenue ?? '0'} currency={currency} />
                          </td>
                          {groupBy === 'product' ? (
                            <td className="num muted">
                              <Money minor={(BigInt(row.revenue ?? '0') - BigInt(row.cost ?? '0')).toString()} currency={currency} />
                            </td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <Card className="stack">
              <div className="eyebrow">{t('reports.summary')}</div>
              {rows.length === 0 ? (
                <EmptyState title={t('reports.noData')} />
              ) : (
                <BarList
                  rows={rows.slice(0, 8).map((row) => ({
                    label: label(row),
                    value: Number(row.revenue ?? 0),
                    formatted: `${new Intl.NumberFormat(intlLocale).format(Number(row.revenue ?? 0) / 100)} ${currency}`,
                  }))}
                />
              )}
            </Card>
          </div>
        </>
      ) : null}

      {balance ? (
        <Card className="stack">
          <div className="row-between">
            <div>
              <div className="eyebrow">{t('reports.trialBalance')}</div>
              <div className="small muted">
                {t('reports.debit')}: <Money minor={balance.totalDebitMinor} currency={currency} /> ·{' '}
                {t('reports.credit')}: <Money minor={balance.totalCreditMinor} currency={currency} />
              </div>
            </div>
            <Badge tone={balance.balanced ? 'positive' : 'danger'}>
              {balance.balanced ? t('reports.balanced') : t('reports.unbalanced')}
            </Badge>
          </div>
          <div className="table-wrap">
            <table className="table table-mobile">
              <thead>
                <tr>
                  <th>{t('reports.account')}</th>
                  <th className="num">{t('reports.debit')}</th>
                  <th className="num">{t('reports.credit')}</th>
                  <th className="num">{t('reports.balance')}</th>
                </tr>
              </thead>
              <tbody>
                {balance.items.map((account) => (
                  <tr key={account.code}>
                    <td>
                      <span className="mono small faint">{account.code}</span> {account.name}
                    </td>
                    <td className="num">
                      <Money minor={account.debitMinor} currency={currency} />
                    </td>
                    <td className="num">
                      <Money minor={account.creditMinor} currency={currency} />
                    </td>
                    <td className="num">
                      <Money minor={account.balanceMinor} currency={currency} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
