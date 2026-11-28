import { useState } from 'react';
import { apiGet, apiPost, ApiError } from '../api/client';
import { useLoader } from '../hooks/useLoader';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import type { Expense } from '../types';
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

const CATEGORY_SUGGESTIONS = ['Rent', 'Utilities', 'Salaries', 'Transport', 'Supplies', 'Maintenance', 'Marketing'];

function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString().slice(0, 10);
}

export function ExpensesPage() {
  const { tenant, can, toast } = useApp();
  const { t, intlLocale } = useI18n();
  const currency = tenant?.baseCurrency ?? 'USD';
  const [from, setFrom] = useState(isoDaysAgo(29));
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    category: '',
    description: '',
    amount: '',
    currency,
    method: 'cash',
    spentAt: new Date().toISOString().slice(0, 10),
  });

  const { data, loading, reload } = useLoader(
    () => apiGet<{ items: Expense[] }>(`/expenses?from=${from}&to=${to}`),
    [tenant?.id, from, to],
  );
  const { data: summary, reload: reloadSummary } = useLoader(
    () => apiGet<{ items: Array<{ category: string; totalBaseMinor: string; count: string }> }>(`/expenses/summary?from=${from}&to=${to}`),
    [tenant?.id, from, to],
  );

  const total = (summary?.items ?? []).reduce((sum, row) => sum + BigInt(row.totalBaseMinor), 0n);
  const formatDate = (value: string) => new Intl.DateTimeFormat(intlLocale, { dateStyle: 'short' }).format(new Date(value));

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await apiPost('/expenses', {
        category: form.category.trim(),
        description: form.description.trim(),
        amount: form.amount,
        currency: form.currency,
        method: form.method,
        spentAt: form.spentAt,
      });
      toast('success', t('expenses.created'));
      setOpen(false);
      setForm({ ...form, category: '', description: '', amount: '' });
      reload();
      reloadSummary();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <PageHeader
        title={t('expenses.title')}
        subtitle={t('expenses.subtitle')}
        actions={
          can('expenses:write') ? (
            <Button variant="primary" onClick={() => { setError(null); setOpen(true); }}>
              + {t('expenses.new')}
            </Button>
          ) : null
        }
      />

      <Card className="row wrap" style={{ gap: 12 }}>
        <Field label={t('sales.from')} className="grow">
          <Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </Field>
        <Field label={t('sales.to')} className="grow">
          <Input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </Field>
        <div className="stack" style={{ gap: 2, alignSelf: 'flex-end' }}>
          <span className="tiny faint">{t('expenses.total')}</span>
          <span className="strong">
            <Money minor={total} currency={currency} />
          </span>
        </div>
      </Card>

      <div className="grid-2">
        <Card style={{ padding: 0 }}>
          {loading && !data ? (
            <Spinner label={t('state.loading')} />
          ) : (data?.items.length ?? 0) === 0 ? (
            <EmptyState icon="💸" title={t('expenses.empty')} />
          ) : (
            <div className="table-wrap">
              <table className="table table-mobile">
                <thead>
                  <tr>
                    <th>{t('expenses.date')}</th>
                    <th>{t('expenses.category')}</th>
                    <th>{t('expenses.method')}</th>
                    <th className="num">{t('expenses.amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data?.items.map((expense) => (
                    <tr key={expense.id}>
                      <td className="small muted">{formatDate(expense.spentAt)}</td>
                      <td>
                        <div className="strong small">{expense.category}</div>
                        <div className="tiny faint">{expense.description}</div>
                      </td>
                      <td>
                        <Badge>{t(`payment.${expense.method}` as never)}</Badge>
                      </td>
                      <td className="num">
                        <Money minor={expense.amountMinor} currency={expense.currency} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="stack">
          <div className="eyebrow">{t('expenses.byCategory')}</div>
          {(summary?.items.length ?? 0) === 0 ? (
            <EmptyState title={t('expenses.empty')} />
          ) : (
            summary?.items.map((row) => {
              const share = total > 0n ? Number((BigInt(row.totalBaseMinor) * 100n) / total) : 0;
              return (
                <div key={row.category} className="stack" style={{ gap: 4 }}>
                  <div className="row-between small">
                    <span className="strong">{row.category}</span>
                    <Money minor={row.totalBaseMinor} currency={currency} />
                  </div>
                  <div
                    style={{
                      height: 6,
                      borderRadius: 99,
                      background: 'var(--surface-2)',
                      overflow: 'hidden',
                    }}
                  >
                    <div style={{ width: `${share}%`, height: '100%', background: 'var(--accent)' }} />
                  </div>
                </div>
              );
            })
          )}
        </Card>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('expenses.new')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t('action.cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={() => void submit()}
              disabled={busy || !form.category.trim() || !form.description.trim() || !form.amount}
            >
              {busy ? t('state.saving') : t('action.save')}
            </Button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <Field label={t('expenses.category')}>
            <Input
              list="expense-categories"
              value={form.category}
              onChange={(event) => setForm({ ...form, category: event.target.value })}
            />
            <datalist id="expense-categories">
              {CATEGORY_SUGGESTIONS.map((category) => (
                <option key={category} value={category} />
              ))}
            </datalist>
          </Field>
          <Field label={t('expenses.description')}>
            <Input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
          </Field>
          <div className="row wrap" style={{ gap: 12 }}>
            <Field label={t('expenses.amount')} className="grow">
              <Input
                value={form.amount}
                inputMode="decimal"
                dir="ltr"
                onChange={(event) => setForm({ ...form, amount: event.target.value })}
              />
            </Field>
            <Field label={t('common.currency')}>
              <Select value={form.currency} onChange={(event) => setForm({ ...form, currency: event.target.value })}>
                {(tenant?.currencies ?? [currency]).map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="row wrap" style={{ gap: 12 }}>
            <Field label={t('expenses.method')} className="grow">
              <Select value={form.method} onChange={(event) => setForm({ ...form, method: event.target.value })}>
                {(tenant?.paymentMethods ?? ['cash']).map((method) => (
                  <option key={method} value={method}>
                    {t(`payment.${method}` as never)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('expenses.date')} className="grow">
              <Input type="date" value={form.spentAt} onChange={(event) => setForm({ ...form, spentAt: event.target.value })} />
            </Field>
          </div>
          {error ? <div className="error-text">{error}</div> : null}
        </div>
      </Modal>
    </div>
  );
}
