import { useState } from 'react';
import { apiGet, apiPost, ApiError } from '../api/client';
import { useLoader } from '../hooks/useLoader';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import type { SaleDetail, SaleListItem } from '../types';
import { Badge, Button, Card, Drawer, EmptyState, Field, Input, Money, PageHeader, Qty, Spinner } from '../components/ui';

function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString().slice(0, 10);
}

export function SalesPage() {
  const { tenant, can, toast } = useApp();
  const { t, intlLocale } = useI18n();
  const [from, setFrom] = useState(isoDaysAgo(30));
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<SaleDetail | null>(null);
  const [busy, setBusy] = useState(false);

  const { data, loading, reload } = useLoader(
    () =>
      apiGet<{ items: SaleListItem[]; total: number }>(
        `/sales?pageSize=100&from=${from}&to=${to}${status ? `&status=${status}` : ''}`,
      ),
    [tenant?.id, from, to, status],
  );

  async function openSale(id: string) {
    setSelected(id);
    setDetail(null);
    try {
      const response = await apiGet<{ sale: SaleDetail }>(`/sales/${id}`);
      setDetail(response.sale);
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
      setSelected(null);
    }
  }

  async function voidSale() {
    if (!detail) return;
    if (!window.confirm(t('sales.voidConfirm'))) return;
    setBusy(true);
    try {
      await apiPost(`/sales/${detail.id}/void`, {});
      toast('success', t('sales.voidSale'));
      setSelected(null);
      setDetail(null);
      reload();
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  const formatDate = (value: string) =>
    new Intl.DateTimeFormat(intlLocale, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));

  return (
    <div className="page">
      <PageHeader title={t('sales.title')} subtitle={t('sales.subtitle')} />

      <Card className="row wrap" style={{ gap: 12 }}>
        <Field label={t('sales.from')} className="grow">
          <Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </Field>
        <Field label={t('sales.to')} className="grow">
          <Input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </Field>
        <Field label={t('sales.status')} className="grow">
          <select className="select" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">{t('common.all')}</option>
            <option value="completed">{t('sales.completed')}</option>
            <option value="voided">{t('sales.voided')}</option>
          </select>
        </Field>
        <Badge>{data?.total ?? 0}</Badge>
      </Card>

      <Card style={{ padding: 0 }}>
        {loading && !data ? (
          <Spinner label={t('state.loading')} />
        ) : (data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="🧾" title={t('sales.noSales')} />
        ) : (
          <div className="table-wrap">
            <table className="table table-mobile">
              <thead>
                <tr>
                  <th>{t('sales.number')}</th>
                  <th>{t('sales.date')}</th>
                  <th>{t('sales.customer')}</th>
                  <th>{t('sales.cashier')}</th>
                  <th className="num">{t('sales.total')}</th>
                  <th>{t('sales.status')}</th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((sale) => (
                  <tr key={sale.id} data-clickable onClick={() => void openSale(sale.id)}>
                    <td className="mono">{sale.number}</td>
                    <td className="small muted">{formatDate(sale.createdAt)}</td>
                    <td className="small">{sale.customerName ?? t('pos.walkIn')}</td>
                    <td className="small muted" data-hide="mobile">
                      {sale.cashierName ?? '—'}
                    </td>
                    <td className="num">
                      <Money minor={sale.totalMinor} currency={sale.currency} />
                    </td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <Badge
                          tone={
                            sale.status === 'voided' || sale.status === 'cancelled'
                              ? 'danger'
                              : sale.status === 'completed'
                                ? 'positive'
                                : 'warning'
                          }
                        >
                          {sale.status.replace(/_/g, ' ')}
                        </Badge>
                        {sale.sourceChannel && sale.sourceChannel !== 'POS' ? (
                          <Badge tone="accent">online</Badge>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Drawer open={Boolean(selected)} onClose={() => setSelected(null)} title={t('sales.detail')}>
        {!detail ? (
          <Spinner label={t('state.loading')} />
        ) : (
          <div className="stack" style={{ gap: 14 }}>
            <div className="row-between">
              <div>
                <div className="strong mono">{detail.number}</div>
                <div className="tiny faint">{formatDate(detail.createdAt)}</div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <Badge
                  tone={
                    detail.status === 'voided' || detail.status === 'cancelled'
                      ? 'danger'
                      : detail.status === 'completed'
                        ? 'positive'
                        : 'warning'
                  }
                >
                  {detail.status.replace(/_/g, ' ')}
                </Badge>
                {detail.sourceChannel && detail.sourceChannel !== 'POS' ? (
                  <Badge tone="accent">online</Badge>
                ) : null}
              </div>
            </div>

            <div className="glass card stack" style={{ gap: 6 }}>
              <div className="row-between small">
                <span className="muted">{t('sales.customer')}</span>
                <span>{detail.customerName ?? t('pos.walkIn')}</span>
              </div>
              <div className="row-between small">
                <span className="muted">{t('settings.branch')}</span>
                <span>{detail.branchName}</span>
              </div>
              <div className="row-between small">
                <span className="muted">{t('sales.cashier')}</span>
                <span>{detail.cashierName ?? '—'}</span>
              </div>
              <div className="row-between small">
                <span className="muted">{t('sales.exchangeRate')}</span>
                <span className="mono">
                  1 {detail.baseCurrency} ={' '}
                  {(Number(detail.fxRateNum) / Number(detail.fxRateScale)).toLocaleString(intlLocale, {
                    maximumFractionDigits: 6,
                  })}{' '}
                  {detail.currency}
                </span>
              </div>
            </div>

            <div className="list-tight">
              <div className="eyebrow" style={{ marginBottom: 6 }}>
                {t('sales.lines')}
              </div>
              {detail.lines.map((line) => (
                <div key={line.id} className="list-row">
                  <div style={{ minWidth: 0 }}>
                    <div className="small strong truncate">{line.name}</div>
                    <div className="tiny faint">
                      <Qty milli={line.qtyMilli} /> × <Money minor={line.unitPriceMinor} currency={detail.currency} />
                      {BigInt(line.discountMinor) > 0n ? (
                        <>
                          {' '}
                          − <Money minor={line.discountMinor} currency={detail.currency} />
                        </>
                      ) : null}
                    </div>
                  </div>
                  <Money minor={line.lineTotalMinor} currency={detail.currency} />
                </div>
              ))}
            </div>

            <div className="totals">
              <div className="totals-row">
                <span>{t('pos.subtotal')}</span>
                <Money minor={detail.subtotalMinor} currency={detail.currency} />
              </div>
              <div className="totals-row">
                <span>{t('pos.discount')}</span>
                <Money minor={detail.discountMinor} currency={detail.currency} />
              </div>
              <div className="totals-row">
                <span>{t('pos.tax')}</span>
                <Money minor={detail.taxMinor} currency={detail.currency} />
              </div>
              <div className="totals-row total">
                <span>{t('pos.total')}</span>
                <Money minor={detail.totalMinor} currency={detail.currency} withCode />
              </div>
              <div className="totals-row small">
                <span>{t('sales.baseTotal')}</span>
                <Money minor={detail.totalBaseMinor} currency={detail.baseCurrency} />
              </div>
            </div>

            <div className="list-tight">
              <div className="eyebrow" style={{ marginBottom: 6 }}>
                {t('sales.payments')}
              </div>
              {detail.payments.map((payment) => (
                <div key={payment.id} className="list-row small">
                  <span>{t(`payment.${payment.method}` as never)}</span>
                  <Money minor={payment.amountMinor} currency={payment.currency} />
                </div>
              ))}
            </div>

            <div className="row wrap">
              <Button variant="ghost" onClick={() => window.print()}>
                🖨 {t('action.print')}
              </Button>
              {can('sales:void') && detail.status === 'completed' ? (
                <Button variant="danger" onClick={() => void voidSale()} disabled={busy}>
                  {t('sales.voidSale')}
                </Button>
              ) : null}
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
