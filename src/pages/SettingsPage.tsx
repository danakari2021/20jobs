import { useEffect, useState } from 'react';
import { INDUSTRIES } from '../../shared/industries';
import { LOCALE_LABELS, LOCALES, type Locale } from '../../shared/locales';
import { ROLES, type Role } from '../../shared/permissions';
import { CURRENCIES, type CurrencyCode } from '../../shared/currency';
import { apiGet, apiPatch, apiPost, ApiError } from '../api/client';
import { useLoader } from '../hooks/useLoader';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import type { AuditEvent, ExchangeRate, Member } from '../types';
import { Badge, Button, Card, EmptyState, Field, Input, Money, PageHeader, Select, Spinner, Switch } from '../components/ui';

type Tab = 'business' | 'currencies' | 'payments' | 'staff' | 'branches' | 'industry' | 'audit';

export function SettingsPage() {
  const { tenant, role, can, branches, refresh, setLocale, toast } = useApp();
  const { t, locale, intlLocale } = useI18n();
  const [tab, setTab] = useState<Tab>('business');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: '',
    legalName: '',
    taxRateBp: 0,
    invoicePrefix: 'INV',
    deliveryEnabled: false,
    locale: 'en' as Locale,
  });
  const [paymentMethods, setPaymentMethods] = useState<string[]>([]);
  const [rateForm, setRateForm] = useState({ baseCurrency: 'USD', quoteCurrency: 'IQD', rate: '' });
  const [invite, setInvite] = useState({ email: '', role: 'cashier' as Role });

  useEffect(() => {
    if (!tenant) return;
    setForm({
      name: tenant.name,
      legalName: tenant.legalName ?? '',
      taxRateBp: tenant.taxRateBp,
      invoicePrefix: tenant.invoicePrefix,
      deliveryEnabled: tenant.deliveryEnabled,
      locale: (tenant.locale as Locale) ?? 'en',
    });
    setPaymentMethods(tenant.paymentMethods);
    setRateForm({
      baseCurrency: tenant.baseCurrency,
      quoteCurrency: tenant.currencies.find((code) => code !== tenant.baseCurrency) ?? 'USD',
      rate: '',
    });
  }, [tenant]);

  const { data: rateData, reload: reloadRates } = useLoader(
    () => apiGet<{ items: ExchangeRate[] }>('/tenants/current/rates'),
    [tenant?.id],
  );
  const { data: memberData, reload: reloadMembers } = useLoader(
    () => (can('staff:manage') ? apiGet<{ items: Member[] }>('/tenants/current/members') : Promise.resolve(null)),
    [tenant?.id],
  );
  const { data: auditData } = useLoader(
    () => (can('accounting:read') ? apiGet<{ items: AuditEvent[] }>('/tenants/current/audit') : Promise.resolve(null)),
    [tenant?.id],
  );

  async function saveBusiness() {
    setBusy(true);
    setError(null);
    try {
      await apiPatch('/tenants/current', {
        name: form.name.trim(),
        legalName: form.legalName.trim() || null,
        taxRateBp: form.taxRateBp,
        invoicePrefix: form.invoicePrefix,
        deliveryEnabled: form.deliveryEnabled,
        locale: form.locale,
      });
      await refresh();
      toast('success', t('settings.saved'));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function savePayments() {
    setBusy(true);
    try {
      await apiPatch('/tenants/current', { paymentMethods });
      await refresh();
      toast('success', t('settings.saved'));
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function saveIndustry(industryKey: string) {
    setBusy(true);
    try {
      await apiPatch('/tenants/current', { industryKey });
      await refresh();
      toast('success', t('settings.saved'));
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function addRate() {
    setBusy(true);
    setError(null);
    try {
      await apiPost('/tenants/current/rates', {
        baseCurrency: rateForm.baseCurrency,
        quoteCurrency: rateForm.quoteCurrency,
        rate: rateForm.rate,
      });
      setRateForm({ ...rateForm, rate: '' });
      reloadRates();
      toast('success', t('settings.saved'));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function inviteMember() {
    setBusy(true);
    setError(null);
    try {
      await apiPost('/tenants/current/members', { email: invite.email.trim(), role: invite.role });
      setInvite({ email: '', role: 'cashier' });
      reloadMembers();
      toast('success', t('settings.addMember'));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function changeRole(member: Member, nextRole: string) {
    try {
      await apiPatch(`/tenants/current/members/${member.id}`, { role: nextRole });
      reloadMembers();
      toast('success', t('settings.saved'));
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    }
  }

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: 'business', label: t('settings.business') },
    { key: 'currencies', label: t('settings.currencies') },
    { key: 'payments', label: t('settings.payments') },
    ...(can('staff:manage') ? [{ key: 'staff' as Tab, label: t('settings.staff') }] : []),
    { key: 'branches', label: t('settings.branches') },
    { key: 'industry', label: t('settings.industry') },
    ...(can('accounting:read') ? [{ key: 'audit' as Tab, label: t('settings.audit') }] : []),
  ];

  const readOnly = !can('settings:write');

  return (
    <div className="page">
      <PageHeader
        title={t('settings.title')}
        subtitle={t('settings.subtitle')}
        actions={<Badge tone="accent">{role ? t(`role.${role}` as never) : ''}</Badge>}
      />

      <Card className="row wrap" style={{ gap: 6 }}>
        <div className="tabs">
          {tabs.map((item) => (
            <button key={item.key} className="tab" data-active={tab === item.key} onClick={() => setTab(item.key)}>
              {item.label}
            </button>
          ))}
        </div>
      </Card>

      {error ? <div className="error-text">{error}</div> : null}

      {tab === 'business' ? (
        <Card className="stack">
          <div className="form-grid">
            <Field label={t('onboard.businessName')}>
              <Input
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                disabled={readOnly}
              />
            </Field>
            <Field label={t('onboard.legalName')}>
              <Input
                value={form.legalName}
                onChange={(event) => setForm({ ...form, legalName: event.target.value })}
                disabled={readOnly}
              />
            </Field>
            <Field label={`${t('settings.taxRate')} (%)`}>
              <Input
                type="number"
                min={0}
                max={100}
                step="0.01"
                value={String(form.taxRateBp / 100)}
                onChange={(event) => setForm({ ...form, taxRateBp: Math.round(Number(event.target.value || 0) * 100) })}
                disabled={readOnly}
                dir="ltr"
              />
            </Field>
            <Field label={t('settings.invoicePrefix')}>
              <Input
                value={form.invoicePrefix}
                onChange={(event) => setForm({ ...form, invoicePrefix: event.target.value.toUpperCase() })}
                maxLength={8}
                disabled={readOnly}
                dir="ltr"
              />
            </Field>
            <Field label={t('onboard.locale')}>
              <Select
                value={form.locale}
                onChange={(event) => setForm({ ...form, locale: event.target.value as Locale })}
                disabled={readOnly}
              >
                {LOCALES.map((code) => (
                  <option key={code} value={code}>
                    {LOCALE_LABELS[code].native}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('common.currency')} hint={t('settings.baseCurrencyLocked')}>
              <Input value={`${tenant?.baseCurrency} · ${CURRENCIES[(tenant?.baseCurrency ?? 'USD') as CurrencyCode].name}`} readOnly disabled />
            </Field>
          </div>
          <Switch
            checked={form.deliveryEnabled}
            onChange={(value) => setForm({ ...form, deliveryEnabled: value })}
            label={t('settings.delivery')}
            disabled={readOnly}
          />
          {!readOnly ? (
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button variant="primary" onClick={() => void saveBusiness()} disabled={busy}>
                {busy ? t('state.saving') : t('action.save')}
              </Button>
            </div>
          ) : null}
        </Card>
      ) : null}

      {tab === 'currencies' ? (
        <div className="grid-2">
          <Card className="stack">
            <div className="eyebrow">{t('settings.currencies')}</div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t('common.currency')}</th>
                    <th className="num">{t('settings.rate')}</th>
                    <th>{t('settings.source')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(rateData?.items ?? []).map((rate) => (
                    <tr key={rate.id}>
                      <td className="mono small">
                        {rate.base_currency} → {rate.quote_currency}
                      </td>
                      <td className="num mono">
                        {(Number(rate.rate_num) / Number(rate.rate_scale)).toLocaleString(intlLocale, {
                          maximumFractionDigits: 6,
                        })}
                      </td>
                      <td>
                        <Badge tone={rate.source === 'seed' ? 'warning' : 'positive'}>{rate.source}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="hint">{t('settings.seedWarning')}</p>
          </Card>

          {!readOnly ? (
            <Card className="stack">
              <div className="eyebrow">{t('settings.addRate')}</div>
              <div className="form-grid">
                <Field label={t('onboard.baseCurrency')}>
                  <Select
                    value={rateForm.baseCurrency}
                    onChange={(event) => setRateForm({ ...rateForm, baseCurrency: event.target.value })}
                  >
                    {(tenant?.currencies ?? []).map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('onboard.extraCurrencies')}>
                  <Select
                    value={rateForm.quoteCurrency}
                    onChange={(event) => setRateForm({ ...rateForm, quoteCurrency: event.target.value })}
                  >
                    {(tenant?.currencies ?? []).map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('settings.rate')} hint="1 base = ? quote">
                  <Input
                    value={rateForm.rate}
                    onChange={(event) => setRateForm({ ...rateForm, rate: event.target.value })}
                    inputMode="decimal"
                    dir="ltr"
                  />
                </Field>
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <Button variant="primary" onClick={() => void addRate()} disabled={busy || !rateForm.rate}>
                  {t('settings.addRate')}
                </Button>
              </div>
            </Card>
          ) : null}
        </div>
      ) : null}

      {tab === 'payments' ? (
        <Card className="stack">
          <div className="eyebrow">{t('settings.paymentMethods')}</div>
          <div className="row wrap">
            {tenant?.paymentMethods.map((method) => (
              <span key={method} className="chip" data-active="true">
                {t(`payment.${method}` as never)}
              </span>
            ))}
          </div>
          <div className="row wrap">
            {(['cash', 'card', 'transfer', 'wallet', 'credit', 'installment', 'cod', 'gift_card', 'crypto'] as const).map(
              (method) => (
                <button
                  key={method}
                  type="button"
                  className="chip"
                  data-active={paymentMethods.includes(method)}
                  disabled={readOnly}
                  onClick={() =>
                    setPaymentMethods((current) =>
                      current.includes(method) ? current.filter((item) => item !== method) : [...current, method],
                    )
                  }
                >
                  {t(`payment.${method}` as never)}
                </button>
              ),
            )}
          </div>
          {!readOnly ? (
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button variant="primary" onClick={() => void savePayments()} disabled={busy || paymentMethods.length === 0}>
                {busy ? t('state.saving') : t('action.save')}
              </Button>
            </div>
          ) : null}
        </Card>
      ) : null}

      {tab === 'staff' ? (
        <div className="grid-2">
          <Card className="stack">
            <div className="eyebrow">{t('settings.staff')}</div>
            {!memberData ? (
              <Spinner />
            ) : memberData.items.length === 0 ? (
              <EmptyState title={t('state.empty')} />
            ) : (
              <div className="list-tight">
                {memberData.items.map((member) => (
                  <div key={member.id} className="list-row">
                    <div style={{ minWidth: 0 }}>
                      <div className="small strong truncate">{member.full_name ?? member.email}</div>
                      <div className="tiny faint truncate">{member.email}</div>
                    </div>
                    <div className="row" style={{ gap: 8 }}>
                      {member.status === 'invited' ? <Badge tone="warning">{t('settings.invited')}</Badge> : null}
                      {member.role === 'owner' || !can('staff:manage') ? (
                        <Badge>{t(`role.${member.role}` as never)}</Badge>
                      ) : (
                        <Select
                          value={member.role}
                          style={{ maxWidth: 170 }}
                          onChange={(event) => void changeRole(member, event.target.value)}
                        >
                          {ROLES.map((item) => (
                            <option key={item} value={item}>
                              {t(`role.${item}` as never)}
                            </option>
                          ))}
                        </Select>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="stack">
            <div className="eyebrow">{t('settings.addMember')}</div>
            <Field label={t('common.email')}>
              <Input
                value={invite.email}
                onChange={(event) => setInvite({ ...invite, email: event.target.value })}
                placeholder="name@business.com"
                dir="ltr"
              />
            </Field>
            <Field label={t('settings.role')}>
              <Select
                value={invite.role}
                onChange={(event) => setInvite({ ...invite, role: event.target.value as Role })}
              >
                {ROLES.filter((item) => item !== 'owner').map((item) => (
                  <option key={item} value={item}>
                    {t(`role.${item}` as never)}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button variant="primary" onClick={() => void inviteMember()} disabled={busy || !invite.email}>
                {t('settings.addMember')}
              </Button>
            </div>
          </Card>
        </div>
      ) : null}

      {tab === 'branches' ? (
        <Card className="stack">
          {branches.map((branch) => (
            <div key={branch.id} className="glass card stack" style={{ gap: 8 }}>
              <div className="row-between">
                <div>
                  <div className="strong">{branch.name}</div>
                  <div className="tiny faint mono">{branch.code}</div>
                </div>
                {branch.is_default ? <Badge tone="accent">★</Badge> : null}
              </div>
              <div className="row wrap">
                {branch.warehouses.map((warehouse) => (
                  <span key={warehouse.id} className="chip" style={{ cursor: 'default' }}>
                    🏬 {warehouse.name} · {warehouse.code}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </Card>
      ) : null}

      {tab === 'industry' ? (
        <Card className="stack">
          <p className="hint">{t('settings.industryHint')}</p>
          <div className="industry-grid">
            {INDUSTRIES.map((industry) => (
              <button
                key={industry.key}
                className="industry-card"
                data-active={tenant?.industryKey === industry.key}
                style={{ ['--ind-accent' as never]: industry.accent }}
                disabled={readOnly || busy}
                onClick={() => void saveIndustry(industry.key)}
              >
                <span className="industry-emoji">{industry.icon}</span>
                <span className="small strong">{industry.names[locale]}</span>
              </button>
            ))}
          </div>
        </Card>
      ) : null}

      {tab === 'audit' ? (
        <Card style={{ padding: 0 }}>
          {!auditData ? (
            <Spinner />
          ) : auditData.items.length === 0 ? (
            <EmptyState icon="🧾" title={t('settings.noAudit')} />
          ) : (
            <div className="table-wrap">
              <table className="table table-mobile">
                <thead>
                  <tr>
                    <th>{t('inventory.when')}</th>
                    <th>{t('inventory.movementKind')}</th>
                    <th>{t('inventory.by')}</th>
                    <th>{t('common.notes')}</th>
                  </tr>
                </thead>
                <tbody>
                  {auditData.items.map((event) => (
                    <tr key={event.id}>
                      <td className="small muted">
                        {new Intl.DateTimeFormat(intlLocale, { dateStyle: 'short', timeStyle: 'short' }).format(
                          new Date(event.createdAt),
                        )}
                      </td>
                      <td className="mono small">{event.action}</td>
                      <td className="small">{event.actorName ?? '—'}</td>
                      <td className="tiny faint truncate" style={{ maxWidth: 260 }}>
                        {JSON.stringify(event.metadata)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : null}

      {tenant ? (
        <Card className="row-between wrap" style={{ gap: 12 }}>
          <div>
            <div className="eyebrow">{t('settings.baseCurrencyLocked')}</div>
            <div className="small muted">
              {tenant.name} · {tenant.country} · {tenant.timezone}
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setLocale((tenant.locale as Locale) ?? 'en');
              toast('info', t('settings.saved'));
            }}
          >
            {t('common.language')}: {LOCALE_LABELS[(tenant.locale as Locale) ?? 'en'].native}
          </Button>
        </Card>
      ) : null}

      <Card className="row-between wrap" style={{ gap: 12 }}>
        <div className="small muted">
          {t('dashboard.subtitle')} · <Money minor="0" currency={tenant?.baseCurrency ?? 'USD'} />
        </div>
        <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>
          {t('action.refresh')}
        </Button>
      </Card>
    </div>
  );
}
