import { useState } from 'react';
import { minorToDecimalString } from '../../shared/money';
import { CURRENCIES, type CurrencyCode } from '../../shared/currency';
import { apiGet, apiPost, ApiError } from '../api/client';
import { useLoader } from '../hooks/useLoader';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import type { AgingRow, PartyLedgerEntry } from '../types';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  Money,
  PageHeader,
  Select,
  Spinner,
} from '../components/ui';

type PartyType = 'customer' | 'supplier';

export function FinancePage() {
  const { tenant, can, toast } = useApp();
  const { t, intlLocale } = useI18n();
  const currency = (tenant?.baseCurrency ?? 'USD') as CurrencyCode;
  const [type, setType] = useState<PartyType>('customer');
  const [search, setSearch] = useState('');

  const [addOpen, setAddOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<AgingRow | null>(null);
  const [ledgerTarget, setLedgerTarget] = useState<AgingRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [partyForm, setPartyForm] = useState({ name: '', phone: '', creditLimit: '' });
  const [payForm, setPayForm] = useState({ amount: '', currency: currency as string, method: 'cash' });

  const { data, loading, reload } = useLoader(
    () => apiGet<{ items: AgingRow[] }>(`/parties/aging?type=${type}`),
    [tenant?.id, type],
  );
  const { data: ledger } = useLoader(
    () =>
      ledgerTarget
        ? apiGet<{ party: { name: string; balanceMinor: string }; entries: PartyLedgerEntry[] }>(
            `/parties/${type}/${ledgerTarget.id}/ledger`,
          )
        : Promise.resolve(null),
    [tenant?.id, type, ledgerTarget?.id],
  );

  const rows = (data?.items ?? []).filter((row) =>
    search.trim() ? row.name.toLowerCase().includes(search.trim().toLowerCase()) : true,
  );
  const totalOutstanding = (data?.items ?? []).reduce((sum, row) => sum + BigInt(row.balanceMinor), 0n);
  const totalOverdue = (data?.items ?? []).reduce((sum, row) => sum + BigInt(row.overdueMinor), 0n);

  const formatDate = (value: string) => new Intl.DateTimeFormat(intlLocale, { dateStyle: 'short' }).format(new Date(value));

  async function createParty() {
    setBusy(true);
    setError(null);
    try {
      await apiPost(type === 'customer' ? '/customers' : '/suppliers', {
        name: partyForm.name.trim(),
        phone: partyForm.phone.trim() || null,
        creditLimit: type === 'customer' ? partyForm.creditLimit.trim() || '0' : undefined,
      });
      toast('success', t('finance.partyCreated'));
      setAddOpen(false);
      setPartyForm({ name: '', phone: '', creditLimit: '' });
      reload();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function recordPayment() {
    if (!payTarget) return;
    setBusy(true);
    setError(null);
    try {
      await apiPost('/parties/payments', {
        partyType: type,
        partyId: payTarget.id,
        amount: payForm.amount,
        currency: payForm.currency,
        method: payForm.method,
      });
      toast('success', t('finance.paymentRecorded'));
      setPayTarget(null);
      setPayForm({ amount: '', currency, method: 'cash' });
      reload();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  const canWriteParty = type === 'customer' ? can('customers:write') : can('suppliers:write');

  return (
    <div className="page">
      <PageHeader
        title={t('finance.title')}
        subtitle={t('finance.subtitle')}
        actions={
          canWriteParty ? (
            <Button variant="primary" onClick={() => { setError(null); setAddOpen(true); }}>
              + {type === 'customer' ? t('finance.addCustomer') : t('finance.addSupplier')}
            </Button>
          ) : null
        }
      />

      <Card className="row wrap" style={{ gap: 12 }}>
        <div className="tabs">
          <button className="tab" data-active={type === 'customer'} onClick={() => setType('customer')}>
            {t('finance.customers')}
          </button>
          <button className="tab" data-active={type === 'supplier'} onClick={() => setType('supplier')}>
            {t('finance.suppliers')}
          </button>
        </div>
        <Input
          value={search}
          placeholder={t('action.search')}
          onChange={(event) => setSearch(event.target.value)}
          style={{ maxWidth: 240 }}
          aria-label={t('action.search')}
        />
        <div className="row" style={{ gap: 18, marginInlineStart: 'auto' }}>
          <div className="stack" style={{ gap: 2 }}>
            <span className="tiny faint">{t('finance.balance')}</span>
            <span className="strong">
              <Money minor={totalOutstanding} currency={currency} />
            </span>
          </div>
          <div className="stack" style={{ gap: 2 }}>
            <span className="tiny faint">{t('finance.overdue')}</span>
            <span className="strong" style={{ color: totalOverdue > 0n ? 'var(--danger)' : undefined }}>
              <Money minor={totalOverdue} currency={currency} />
            </span>
          </div>
        </div>
      </Card>

      <Card style={{ padding: 0 }}>
        {loading && !data ? (
          <Spinner label={t('state.loading')} />
        ) : rows.length === 0 ? (
          <EmptyState icon="📒" title={t('finance.noParties')} />
        ) : (
          <div className="table-wrap">
            <table className="table table-mobile">
              <thead>
                <tr>
                  <th>{t('finance.name')}</th>
                  <th className="num">{t('finance.balance')}</th>
                  <th className="num">{t('finance.current')}</th>
                  <th className="num" data-hide="mobile">
                    {t('finance.days30')}
                  </th>
                  <th className="num" data-hide="mobile">
                    {t('finance.days60')}
                  </th>
                  <th className="num" data-hide="mobile">
                    {t('finance.over60')}
                  </th>
                  <th>{t('products.status')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const balance = BigInt(row.balanceMinor);
                  return (
                    <tr key={row.id}>
                      <td>
                        <div className="strong small">{row.name}</div>
                        <div className="tiny faint">{row.phone ?? '—'}</div>
                      </td>
                      <td className="num">
                        <Money minor={row.balanceMinor} currency={currency} />
                      </td>
                      <td className="num muted">
                        <Money minor={row.currentMinor} currency={currency} />
                      </td>
                      <td className="num muted" data-hide="mobile">
                        <Money minor={row.days1to30Minor} currency={currency} />
                      </td>
                      <td className="num muted" data-hide="mobile">
                        <Money minor={row.days31to60Minor} currency={currency} />
                      </td>
                      <td className="num muted" data-hide="mobile">
                        <Money minor={row.over60Minor} currency={currency} />
                      </td>
                      <td>
                        {BigInt(row.overdueMinor) > 0n ? (
                          <Badge tone="danger">{t('finance.overdue')}</Badge>
                        ) : balance > 0n ? (
                          <Badge tone="warning">{t('finance.openInvoices')}</Badge>
                        ) : (
                          <Badge tone="positive">{t('finance.settled')}</Badge>
                        )}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setLedgerTarget(row);
                            }}
                          >
                            {t('finance.ledger')}
                          </Button>
                          {can('finance:write') && balance > 0n ? (
                            <Button
                              size="sm"
                              onClick={() => {
                                setError(null);
                                setPayTarget(row);
                                setPayForm({
                                  amount: minorToDecimalString(balance, CURRENCIES[currency].minorUnits),
                                  currency,
                                  method: 'cash',
                                });
                              }}
                            >
                              {t('finance.recordPayment')}
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Add party */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={type === 'customer' ? t('finance.addCustomer') : t('finance.addSupplier')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>
              {t('action.cancel')}
            </Button>
            <Button variant="primary" onClick={() => void createParty()} disabled={busy || !partyForm.name.trim()}>
              {busy ? t('state.saving') : t('action.save')}
            </Button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <Field label={t('finance.name')}>
            <Input value={partyForm.name} onChange={(event) => setPartyForm({ ...partyForm, name: event.target.value })} />
          </Field>
          <Field label={t('finance.phone')}>
            <Input
              value={partyForm.phone}
              dir="ltr"
              onChange={(event) => setPartyForm({ ...partyForm, phone: event.target.value })}
            />
          </Field>
          {type === 'customer' ? (
            <Field label={t('finance.creditLimit')} hint={t('common.optional')}>
              <Input
                value={partyForm.creditLimit}
                inputMode="decimal"
                dir="ltr"
                placeholder="0"
                onChange={(event) => setPartyForm({ ...partyForm, creditLimit: event.target.value })}
              />
            </Field>
          ) : null}
          {error ? <div className="error-text">{error}</div> : null}
        </div>
      </Modal>

      {/* Record payment */}
      <Modal
        open={Boolean(payTarget)}
        onClose={() => setPayTarget(null)}
        title={t('finance.recordPayment')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPayTarget(null)}>
              {t('action.cancel')}
            </Button>
            <Button variant="primary" onClick={() => void recordPayment()} disabled={busy || !payForm.amount}>
              {busy ? t('state.saving') : t('action.save')}
            </Button>
          </>
        }
      >
        {payTarget ? (
          <div className="stack" style={{ gap: 12 }}>
            <div className="row-between small">
              <span className="strong">{payTarget.name}</span>
              <span className="muted">
                {t('finance.balance')}: <Money minor={payTarget.balanceMinor} currency={currency} />
              </span>
            </div>
            <Field label={type === 'customer' ? t('finance.paymentAmount') : t('finance.paymentMade')}>
              <Input
                value={payForm.amount}
                inputMode="decimal"
                dir="ltr"
                onChange={(event) => setPayForm({ ...payForm, amount: event.target.value })}
              />
            </Field>
            <div className="row wrap" style={{ gap: 12 }}>
              <Field label={t('common.currency')} className="grow">
                <Select value={payForm.currency} onChange={(event) => setPayForm({ ...payForm, currency: event.target.value })}>
                  {(tenant?.currencies ?? [currency]).map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('expenses.method')} className="grow">
                <Select value={payForm.method} onChange={(event) => setPayForm({ ...payForm, method: event.target.value })}>
                  {(tenant?.paymentMethods ?? ['cash']).map((method) => (
                    <option key={method} value={method}>
                      {t(`payment.${method}` as never)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {error ? <div className="error-text">{error}</div> : null}
          </div>
        ) : null}
      </Modal>

      {/* Statement */}
      <Modal
        open={Boolean(ledgerTarget)}
        onClose={() => setLedgerTarget(null)}
        title={t('finance.ledger')}
        wide
        footer={
          <Button variant="ghost" onClick={() => setLedgerTarget(null)}>
            {t('action.close')}
          </Button>
        }
      >
        {ledger ? (
          <div className="stack" style={{ gap: 10 }}>
            <div className="row-between small">
              <span className="strong">{ledger.party.name}</span>
              <span className="muted">
                {t('finance.balance')}: <Money minor={ledger.party.balanceMinor} currency={currency} />
              </span>
            </div>
            {ledger.entries.length === 0 ? (
              <EmptyState title={t('finance.noEntries')} />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t('inventory.when')}</th>
                      <th>{t('inventory.movementKind')}</th>
                      <th>{t('finance.dueOn')}</th>
                      <th className="num">{t('expenses.amount')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.entries.map((entry) => {
                      const amount = BigInt(entry.amountMinor);
                      return (
                        <tr key={entry.id}>
                          <td className="small muted">{formatDate(entry.createdAt)}</td>
                          <td>
                            <Badge tone={amount < 0n ? 'positive' : 'warning'}>
                              {entry.entryType === 'payment' ? t('finance.payment') : t('finance.invoice')}
                            </Badge>
                            {entry.memo ? <div className="tiny faint">{entry.memo}</div> : null}
                          </td>
                          <td className="small muted">{entry.dueDate ? formatDate(entry.dueDate) : '—'}</td>
                          <td className="num">
                            <Money minor={entry.amountMinor} currency={currency} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <Spinner label={t('state.loading')} />
        )}
      </Modal>
    </div>
  );
}
