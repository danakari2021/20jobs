import { useMemo, useState } from 'react';
import { apiGet, apiPost, ApiError } from '../api/client';
import { useLoader } from '../hooks/useLoader';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import type { CashSession, CashSessionView } from '../types';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Money,
  PageHeader,
  Select,
  Spinner,
} from '../components/ui';

interface CloseResult {
  expectedCashMinor: string;
  countedCashMinor: string;
  differenceMinor: string;
}

export function CashPage() {
  const { tenant, branches, toast } = useApp();
  const { t, intlLocale } = useI18n();
  const currency = tenant?.baseCurrency ?? 'USD';

  const defaultBranch = useMemo(
    () => branches.find((branch) => branch.is_default) ?? branches[0],
    [branches],
  );
  const [branchChoice, setBranchChoice] = useState('');
  const branchId = branchChoice || defaultBranch?.id || '';

  const [openForm, setOpenForm] = useState({ registerName: '', openingCash: '' });
  const [closeForm, setCloseForm] = useState({ countedCash: '', note: '' });
  const [movement, setMovement] = useState<{ kind: 'cash_in' | 'cash_out'; amount: string; note: string }>({
    kind: 'cash_in',
    amount: '',
    note: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [closed, setClosed] = useState<CloseResult | null>(null);

  const { data, loading, reload } = useLoader(
    () => apiGet<CashSessionView>(`/cash/sessions/current${branchId ? `?branchId=${branchId}` : ''}`),
    [tenant?.id, branchId],
  );
  const { data: history, reload: reloadHistory } = useLoader(
    () => apiGet<{ items: CashSession[] }>('/cash/sessions?limit=20'),
    [tenant?.id],
  );

  const session = data?.session ?? null;
  const formatDate = (value: string) =>
    new Intl.DateTimeFormat(intlLocale, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      toast('success', success);
      reload();
      reloadHistory();
      return true;
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t('state.error'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function openRegister() {
    const done = await run(
      () =>
        apiPost('/cash/sessions/open', {
          branchId,
          registerName: openForm.registerName.trim() || undefined,
          openingCash: openForm.openingCash.trim() || '0',
        }),
      t('cash.opened'),
    );
    if (done) setOpenForm({ registerName: '', openingCash: '' });
  }

  async function closeRegister() {
    if (!session) return;
    setClosed(null);
    setBusy(true);
    setError(null);
    try {
      const result = await apiPost<CloseResult>(`/cash/sessions/${session.id}/close`, {
        countedCash: closeForm.countedCash,
        note: closeForm.note.trim() || undefined,
      });
      setClosed(result);
      setCloseForm({ countedCash: '', note: '' });
      toast('success', t('cash.closed'));
      reload();
      reloadHistory();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function addMovement() {
    if (!session) return;
    const done = await run(
      () =>
        apiPost(`/cash/sessions/${session.id}/movements`, {
          kind: movement.kind,
          amount: movement.amount,
          note: movement.note.trim() || undefined,
        }),
      t('cash.movements'),
    );
    if (done) setMovement({ ...movement, amount: '', note: '' });
  }

  return (
    <div className="page">
      <PageHeader
        title={t('cash.title')}
        subtitle={t('cash.subtitle')}
        actions={
          branches.length > 1 ? (
            <Select
              value={branchId}
              onChange={(event) => setBranchChoice(event.target.value)}
              style={{ maxWidth: 220 }}
              aria-label={t('cash.branch')}
            >
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </Select>
          ) : null
        }
      />

      {loading && !data ? (
        <Spinner label={t('state.loading')} />
      ) : session ? (
        <>
          <div className="kpi-grid">
            <div className="kpi">
              <div className="row-between">
                <span className="kpi-label">{t('cash.openingCash')}</span>
                <Badge tone="accent">{session.registerName}</Badge>
              </div>
              <span className="kpi-value">
                <Money minor={session.openingCashMinor} currency={currency} />
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">{t('cash.net')}</span>
              <span className="kpi-value">
                <Money minor={data?.totals?.netMinor ?? '0'} currency={currency} />
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">{t('cash.expected')}</span>
              <span className="kpi-value">
                <Money minor={data?.totals?.expectedCashMinor ?? '0'} currency={currency} />
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">{t('cash.movements')}</span>
              <span className="kpi-value">{data?.totals?.movementCount ?? 0}</span>
            </div>
          </div>

          <div className="grid-2">
            <Card className="stack">
              <div className="row-between">
                <div className="eyebrow">{t('cash.movements')}</div>
                <span className="tiny faint">
                  {t('cash.since')} {formatDate(session.openedAt)} · {session.openedByName ?? '—'}
                </span>
              </div>
              {(data?.movements.length ?? 0) === 0 ? (
                <EmptyState icon="💵" title={t('cash.noMovements')} />
              ) : (
                <div className="table-wrap">
                  <table className="table table-mobile">
                    <thead>
                      <tr>
                        <th>{t('inventory.when')}</th>
                        <th>{t('inventory.movementKind')}</th>
                        <th className="num">{t('common.total')}</th>
                        <th>{t('inventory.by')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data?.movements.map((entry) => {
                        const amount = BigInt(entry.amountBaseMinor);
                        return (
                          <tr key={entry.id}>
                            <td className="small muted">{formatDate(entry.createdAt)}</td>
                            <td>
                              <Badge tone={amount < 0n ? 'warning' : 'positive'}>{entry.kind.replace('_', ' ')}</Badge>
                              {entry.note ? <div className="tiny faint">{entry.note}</div> : null}
                            </td>
                            <td className="num" style={{ color: amount < 0n ? 'var(--danger)' : 'var(--positive)' }}>
                              <Money minor={entry.amountBaseMinor} currency={currency} />
                            </td>
                            <td className="small muted" data-hide="mobile">
                              {entry.actorName ?? '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="row wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
                <Field label={t('inventory.movementKind')}>
                  <Select
                    value={movement.kind}
                    onChange={(event) => setMovement({ ...movement, kind: event.target.value as 'cash_in' | 'cash_out' })}
                  >
                    <option value="cash_in">{t('cash.cashIn')}</option>
                    <option value="cash_out">{t('cash.cashOut')}</option>
                  </Select>
                </Field>
                <Field label={t('expenses.amount')} className="grow">
                  <Input
                    value={movement.amount}
                    inputMode="decimal"
                    dir="ltr"
                    onChange={(event) => setMovement({ ...movement, amount: event.target.value })}
                  />
                </Field>
                <Field label={t('inventory.note')} className="grow">
                  <Input value={movement.note} onChange={(event) => setMovement({ ...movement, note: event.target.value })} />
                </Field>
                <Button variant="primary" onClick={() => void addMovement()} disabled={busy || !movement.amount}>
                  {t('action.save')}
                </Button>
              </div>
            </Card>

            <Card className="stack">
              <div className="eyebrow">{t('cash.closeTitle')}</div>
              <p className="small muted">{t('cash.openHint')}</p>
              <Field label={t('cash.countedCash')}>
                <Input
                  value={closeForm.countedCash}
                  inputMode="decimal"
                  dir="ltr"
                  onChange={(event) => setCloseForm({ ...closeForm, countedCash: event.target.value })}
                />
              </Field>
              <Field label={t('inventory.note')}>
                <Input value={closeForm.note} onChange={(event) => setCloseForm({ ...closeForm, note: event.target.value })} />
              </Field>
              {error ? <div className="error-text">{error}</div> : null}
              <Button variant="primary" onClick={() => void closeRegister()} disabled={busy || !closeForm.countedCash}>
                {busy ? t('state.saving') : t('cash.close')}
              </Button>

              {closed ? (
                <div className="stack" style={{ gap: 6, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                  <div className="row-between small">
                    <span className="muted">{t('cash.expected')}</span>
                    <Money minor={closed.expectedCashMinor} currency={currency} />
                  </div>
                  <div className="row-between small">
                    <span className="muted">{t('cash.countedCash')}</span>
                    <Money minor={closed.countedCashMinor} currency={currency} />
                  </div>
                  <div className="row-between small strong">
                    <span>{BigInt(closed.differenceMinor) < 0n ? t('cash.shortage') : t('cash.overage')}</span>
                    <Money minor={closed.differenceMinor} currency={currency} />
                  </div>
                </div>
              ) : null}
            </Card>
          </div>
        </>
      ) : (
        <Card className="stack">
          <EmptyState icon="🏦" title={t('cash.noSession')} hint={t('cash.openHint')} />
          <div className="row wrap" style={{ gap: 12, alignItems: 'flex-end' }}>
            <Field label={t('cash.register')} className="grow">
              <Input
                value={openForm.registerName}
                placeholder="Main register"
                onChange={(event) => setOpenForm({ ...openForm, registerName: event.target.value })}
              />
            </Field>
            <Field label={t('cash.openingCash')} className="grow">
              <Input
                value={openForm.openingCash}
                inputMode="decimal"
                dir="ltr"
                placeholder="0"
                onChange={(event) => setOpenForm({ ...openForm, openingCash: event.target.value })}
              />
            </Field>
            <Button variant="primary" onClick={() => void openRegister()} disabled={busy || !branchId}>
              {busy ? t('state.saving') : t('cash.open')}
            </Button>
          </div>
          {error ? <div className="error-text">{error}</div> : null}
        </Card>
      )}

      <Card style={{ padding: 0 }}>
        <div className="row-between" style={{ padding: '14px 16px' }}>
          <span className="eyebrow">{t('cash.history')}</span>
        </div>
        {(history?.items.length ?? 0) === 0 ? (
          <EmptyState icon="📜" title={t('cash.noSessions')} />
        ) : (
          <div className="table-wrap">
            <table className="table table-mobile">
              <thead>
                <tr>
                  <th>{t('inventory.when')}</th>
                  <th>{t('cash.register')}</th>
                  <th>{t('cash.branch')}</th>
                  <th className="num">{t('cash.openingCash')}</th>
                  <th className="num">{t('cash.expected')}</th>
                  <th className="num">{t('cash.difference')}</th>
                  <th>{t('products.status')}</th>
                </tr>
              </thead>
              <tbody>
                {history?.items.map((row) => (
                  <tr key={row.id}>
                    <td className="small muted">{formatDate(row.openedAt)}</td>
                    <td className="strong small">{row.registerName}</td>
                    <td className="small muted" data-hide="mobile">
                      {row.branchName}
                    </td>
                    <td className="num">
                      <Money minor={row.openingCashMinor} currency={currency} />
                    </td>
                    <td className="num">
                      {row.expectedCashMinor ? <Money minor={row.expectedCashMinor} currency={currency} /> : '—'}
                    </td>
                    <td className="num">
                      {row.differenceMinor ? <Money minor={row.differenceMinor} currency={currency} /> : '—'}
                    </td>
                    <td>
                      <Badge tone={row.status === 'open' ? 'positive' : 'default'}>{row.status}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
