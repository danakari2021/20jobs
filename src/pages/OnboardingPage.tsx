import { useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { CURRENCIES, CURRENCY_CODES, type CurrencyCode } from '../../shared/currency';
import { COUNTRIES, LOCALE_LABELS, LOCALES, type Locale } from '../../shared/locales';
import { INDUSTRIES, getIndustry } from '../../shared/industries';
import { PAYMENT_METHODS, ROLES, type PaymentMethodKey, type Role } from '../../shared/permissions';
import { apiPatch, apiPost, ApiError } from '../api/client';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import { Button, Field, Input, Select, Switch } from '../components/ui';

interface DraftBranch {
  name: string;
  code: string;
  warehouses: Array<{ name: string; code: string }>;
}

interface Draft {
  locale: Locale;
  country: string;
  timezone: string;
  baseCurrency: CurrencyCode;
  currencies: CurrencyCode[];
  industryKey: string;
  name: string;
  legalName: string;
  phone: string;
  address: string;
  branches: DraftBranch[];
  taxRateBp: number;
  invoicePrefix: string;
  paymentMethods: PaymentMethodKey[];
  deliveryEnabled: boolean;
  starterCatalog: boolean;
  staff: Array<{ email: string; fullName?: string; role: Role }>;
}

const STEPS = [
  { title: 'onboard.stepLanguage', sub: 'onboard.stepLanguageSub' },
  { title: 'onboard.stepRegion', sub: 'onboard.stepRegionSub' },
  { title: 'onboard.stepCurrency', sub: 'onboard.stepCurrencySub' },
  { title: 'onboard.stepCurrencies', sub: 'onboard.stepCurrenciesSub' },
  { title: 'onboard.stepIndustry', sub: 'onboard.stepIndustrySub' },
  { title: 'onboard.stepIdentity', sub: 'onboard.stepIdentitySub' },
  { title: 'onboard.stepBranches', sub: 'onboard.stepBranchesSub' },
  { title: 'onboard.stepPricing', sub: 'onboard.stepPricingSub' },
  { title: 'onboard.stepPayments', sub: 'onboard.stepPaymentsSub' },
  { title: 'onboard.stepDelivery', sub: 'onboard.stepDeliverySub' },
  { title: 'onboard.stepStaff', sub: 'onboard.stepStaffSub' },
  { title: 'onboard.stepReview', sub: 'onboard.stepReviewSub' },
] as const;

function defaultDraft(locale: Locale, saved: Record<string, unknown> | null): Draft {
  const base: Draft = {
    locale,
    country: 'IQ',
    timezone: 'Asia/Baghdad',
    baseCurrency: 'IQD',
    currencies: ['IQD'],
    industryKey: 'grocery',
    name: '',
    legalName: '',
    phone: '',
    address: '',
    branches: [{ name: 'Main branch', code: 'MAIN', warehouses: [{ name: 'Main warehouse', code: 'MAIN' }] }],
    taxRateBp: 0,
    invoicePrefix: 'INV',
    paymentMethods: ['cash', 'card'],
    deliveryEnabled: false,
    starterCatalog: true,
    staff: [],
  };
  if (!saved) return base;
  return { ...base, ...(saved as Partial<Draft>) };
}

export function OnboardingPage() {
  const { me, status, refresh, locale, setLocale, logout, toast } = useApp();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Draft>(() => defaultDraft(locale, me?.onboardingDraft ?? null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const template = useMemo(() => getIndustry(draft.industryKey), [draft.industryKey]);

  if (status === 'ready') return <Navigate to="/" replace />;
  if (status === 'anon') return <Navigate to="/login" replace />;

  function update(patch: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  function persistDraft(next: Draft) {
    void apiPatch('/auth/onboarding-draft', { draft: next }, { tenantId: null })
      .then(() => setSavedAt(new Date().toISOString()))
      .catch(() => undefined);
  }

  function valid(): boolean {
    if (step === 1) return Boolean(draft.country && draft.timezone);
    if (step === 4) return Boolean(draft.industryKey);
    if (step === 5) return draft.name.trim().length >= 2;
    if (step === 6) return draft.branches.length > 0 && draft.branches[0].name.trim().length > 0;
    if (step === 8) return draft.paymentMethods.length > 0;
    return true;
  }

  function goNext() {
    if (!valid()) return;
    const next = Math.min(step + 1, STEPS.length - 1);
    setStep(next);
    persistDraft(draft);
  }

  function goBack() {
    setStep((current) => Math.max(current - 1, 0));
  }

  function pickCountry(code: string) {
    const country = COUNTRIES.find((item) => item.code === code);
    if (!country) return;
    update({
      country: country.code,
      timezone: country.timezone,
      baseCurrency: country.currency,
      currencies: [country.currency],
      locale: country.locale,
    });
    setLocale(country.locale);
  }

  function pickIndustry(key: string) {
    const nextTemplate = getIndustry(key);
    update({
      industryKey: nextTemplate.key,
      paymentMethods: [...nextTemplate.payments],
      deliveryEnabled: nextTemplate.delivery,
    });
  }

  function toggleCurrency(code: CurrencyCode) {
    if (code === draft.baseCurrency) return;
    const has = draft.currencies.includes(code);
    update({ currencies: has ? draft.currencies.filter((c) => c !== code) : [...draft.currencies, code] });
  }

  function togglePayment(method: PaymentMethodKey) {
    const has = draft.paymentMethods.includes(method);
    update({
      paymentMethods: has
        ? draft.paymentMethods.filter((item) => item !== method)
        : [...draft.paymentMethods, method],
    });
  }

  function addBranch() {
    update({
      branches: [
        ...draft.branches,
        { name: '', code: `B${draft.branches.length + 1}`, warehouses: [{ name: '', code: '' }] },
      ],
    });
  }

  function updateBranch(index: number, patch: Partial<DraftBranch>) {
    update({
      branches: draft.branches.map((branch, position) => (position === index ? { ...branch, ...patch } : branch)),
    });
  }

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      await apiPost(
        '/tenants',
        {
          name: draft.name.trim(),
          legalName: draft.legalName.trim() || undefined,
          industryKey: draft.industryKey,
          country: draft.country,
          timezone: draft.timezone,
          locale: draft.locale,
          baseCurrency: draft.baseCurrency,
          currencies: draft.currencies,
          taxRateBp: draft.taxRateBp,
          invoicePrefix: draft.invoicePrefix || 'INV',
          paymentMethods: draft.paymentMethods,
          deliveryEnabled: draft.deliveryEnabled,
          starterCatalog: draft.starterCatalog,
          branches: draft.branches.map((branch, index) => ({
            name: branch.name.trim() || `Branch ${index + 1}`,
            code: branch.code || undefined,
            address: index === 0 ? draft.address || undefined : undefined,
            phone: index === 0 ? draft.phone || undefined : undefined,
            warehouses: branch.warehouses
              .filter((warehouse) => warehouse.name.trim())
              .map((warehouse) => ({ name: warehouse.name.trim(), code: warehouse.code || undefined })),
          })),
          staff: draft.staff.filter((member) => member.email.trim()),
        },
        { tenantId: null },
      );
      await refresh();
      navigate('/', { replace: true });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="onboard-wrap">
      <aside className="onboard-rail">
        <div className="brand">
          <div className="brand-mark">20</div>
          <div>
            <div className="brand-name">{t('app.name')}</div>
            <div className="brand-sub">{t('app.tagline')}</div>
          </div>
        </div>
        <div>
          {STEPS.map((item, index) => (
            <div
              key={item.title}
              className="step-item"
              data-state={index === step ? 'active' : index < step ? 'done' : 'idle'}
            >
              <span className="step-dot">{index < step ? '✓' : index + 1}</span>
              <span>{t(item.title)}</span>
            </div>
          ))}
        </div>
        <div className="sidebar-foot">
          <Button variant="ghost" size="sm" onClick={() => void logout()}>
            {t('action.logout')}
          </Button>
        </div>
      </aside>

      <main className="onboard-body">
        <div className="row-between">
          <span className="eyebrow">
            {t('onboard.step')} {step + 1} {t('onboard.of')} {STEPS.length}
          </span>
          {savedAt ? <span className="tiny faint">{t('onboard.draftSaved')}</span> : null}
        </div>
        <div className="progress">
          <div style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
        </div>

        <div className="stack" style={{ gap: 18 }}>
          <div>
            <h1 className="page-title" style={{ fontSize: 26 }}>
              {t(STEPS[step].title)}
            </h1>
            <p className="page-sub">{t(STEPS[step].sub)}</p>
          </div>

          {/* 0 — language */}
          {step === 0 ? (
            <div className="choice-grid">
              {LOCALES.map((code) => (
                <button
                  key={code}
                  type="button"
                  className="choice"
                  data-active={draft.locale === code}
                  onClick={() => {
                    update({ locale: code });
                    setLocale(code);
                  }}
                >
                  <span className="industry-emoji">{LOCALE_LABELS[code].dir === 'rtl' ? '↔' : '→'}</span>
                  <span>
                    <span className="strong" style={{ display: 'block' }}>
                      {LOCALE_LABELS[code].native}
                    </span>
                    <span className="tiny faint">{LOCALE_LABELS[code].english}</span>
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {/* 1 — region */}
          {step === 1 ? (
            <div className="form-grid">
              <Field label={t('onboard.country')}>
                <Select value={draft.country} onChange={(event) => pickCountry(event.target.value)}>
                  {COUNTRIES.map((country) => (
                    <option key={country.code} value={country.code}>
                      {country.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('onboard.timezone')}>
                <Input
                  value={draft.timezone}
                  onChange={(event) => update({ timezone: event.target.value })}
                  dir="ltr"
                  placeholder="Asia/Baghdad"
                />
              </Field>
              <Field label={t('onboard.locale')}>
                <Select
                  value={draft.locale}
                  onChange={(event) => {
                    const next = event.target.value as Locale;
                    update({ locale: next });
                    setLocale(next);
                  }}
                >
                  {LOCALES.map((code) => (
                    <option key={code} value={code}>
                      {LOCALE_LABELS[code].native}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          ) : null}

          {/* 2 — base currency */}
          {step === 2 ? (
            <div className="choice-grid">
              {CURRENCY_CODES.map((code) => (
                <button
                  key={code}
                  type="button"
                  className="choice"
                  data-active={draft.baseCurrency === code}
                  onClick={() => update({ baseCurrency: code, currencies: Array.from(new Set([code, ...draft.currencies])) })}
                >
                  <span className="industry-emoji">{CURRENCIES[code].symbol}</span>
                  <span>
                    <span className="strong" style={{ display: 'block' }}>
                      {code}
                    </span>
                    <span className="tiny faint">
                      {CURRENCIES[code].name} · {CURRENCIES[code].minorUnits} decimals
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {/* 3 — extra currencies */}
          {step === 3 ? (
            <div className="stack" style={{ gap: 12 }}>
              <div className="row wrap">
                {CURRENCY_CODES.map((code) => (
                  <button
                    key={code}
                    type="button"
                    className="chip"
                    data-active={draft.currencies.includes(code)}
                    onClick={() => toggleCurrency(code)}
                    disabled={code === draft.baseCurrency}
                  >
                    {code} · {CURRENCIES[code].name}
                    {code === draft.baseCurrency ? ' · base' : ''}
                  </button>
                ))}
              </div>
              <p className="hint">{t('dashboard.seedWarning')}</p>
            </div>
          ) : null}

          {/* 4 — industry */}
          {step === 4 ? (
            <div className="industry-grid">
              {INDUSTRIES.map((industry) => (
                <button
                  key={industry.key}
                  type="button"
                  className="industry-card"
                  data-active={draft.industryKey === industry.key}
                  style={{ ['--ind-accent' as never]: industry.accent }}
                  onClick={() => pickIndustry(industry.key)}
                >
                  <span className="industry-emoji">{industry.icon}</span>
                  <span className="small strong">{industry.names[draft.locale]}</span>
                </button>
              ))}
            </div>
          ) : null}

          {/* 5 — identity */}
          {step === 5 ? (
            <div className="form-grid">
              <Field label={t('onboard.businessName')}>
                <Input
                  value={draft.name}
                  onChange={(event) => update({ name: event.target.value })}
                  placeholder={template.names[draft.locale]}
                  required
                  autoFocus
                />
              </Field>
              <Field label={t('onboard.legalName')}>
                <Input value={draft.legalName} onChange={(event) => update({ legalName: event.target.value })} />
              </Field>
              <Field label={t('onboard.phone')}>
                <Input value={draft.phone} onChange={(event) => update({ phone: event.target.value })} dir="ltr" />
              </Field>
              <Field label={t('onboard.address')}>
                <Input value={draft.address} onChange={(event) => update({ address: event.target.value })} />
              </Field>
            </div>
          ) : null}

          {/* 6 — branches */}
          {step === 6 ? (
            <div className="stack">
              {draft.branches.map((branch, index) => (
                <div key={index} className="glass card stack" style={{ gap: 10 }}>
                  <div className="row-between">
                    <span className="strong small">
                      {t('settings.branch')} {index + 1}
                    </span>
                    {draft.branches.length > 1 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => update({ branches: draft.branches.filter((_, position) => position !== index) })}
                      >
                        {t('action.remove')}
                      </Button>
                    ) : null}
                  </div>
                  <div className="form-grid">
                    <Field label={t('onboard.branchName')}>
                      <Input
                        value={branch.name}
                        onChange={(event) => updateBranch(index, { name: event.target.value })}
                      />
                    </Field>
                    <Field label={t('products.sku')}>
                      <Input
                        value={branch.code}
                        onChange={(event) => updateBranch(index, { code: event.target.value.toUpperCase() })}
                        dir="ltr"
                      />
                    </Field>
                  </div>
                  <div className="stack" style={{ gap: 8 }}>
                    {branch.warehouses.map((warehouse, warehouseIndex) => (
                      <div key={warehouseIndex} className="row">
                        <Input
                          value={warehouse.name}
                          placeholder={t('onboard.warehouseName')}
                          onChange={(event) =>
                            updateBranch(index, {
                              warehouses: branch.warehouses.map((item, position) =>
                                position === warehouseIndex ? { ...item, name: event.target.value } : item,
                              ),
                            })
                          }
                        />
                        <Input
                          value={warehouse.code}
                          placeholder="CODE"
                          dir="ltr"
                          style={{ maxWidth: 110 }}
                          onChange={(event) =>
                            updateBranch(index, {
                              warehouses: branch.warehouses.map((item, position) =>
                                position === warehouseIndex
                                  ? { ...item, code: event.target.value.toUpperCase() }
                                  : item,
                              ),
                            })
                          }
                        />
                        {branch.warehouses.length > 1 ? (
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() =>
                              updateBranch(index, {
                                warehouses: branch.warehouses.filter((_, position) => position !== warehouseIndex),
                              })
                            }
                          >
                            ✕
                          </Button>
                        ) : null}
                      </div>
                    ))}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        updateBranch(index, { warehouses: [...branch.warehouses, { name: '', code: '' }] })
                      }
                    >
                      + {t('onboard.addWarehouse')}
                    </Button>
                  </div>
                </div>
              ))}
              <Button variant="ghost" onClick={addBranch}>
                + {t('onboard.addBranch')}
              </Button>
              <p className="hint">{t('onboard.branchHint')}</p>
            </div>
          ) : null}

          {/* 7 — pricing */}
          {step === 7 ? (
            <div className="form-grid">
              <Field label={`${t('onboard.taxRate')} (%)`}>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={String(draft.taxRateBp / 100)}
                  onChange={(event) =>
                    update({ taxRateBp: Math.round(Number(event.target.value || 0) * 100) })
                  }
                  dir="ltr"
                />
              </Field>
              <Field label={t('onboard.invoicePrefix')}>
                <Input
                  value={draft.invoicePrefix}
                  onChange={(event) => update({ invoicePrefix: event.target.value.toUpperCase() })}
                  maxLength={8}
                  dir="ltr"
                />
              </Field>
            </div>
          ) : null}

          {/* 8 — payments */}
          {step === 8 ? (
            <div className="row wrap">
              {PAYMENT_METHODS.filter((method) => template.payments.includes(method)).map((method) => (
                <button
                  key={method}
                  type="button"
                  className="chip"
                  data-active={draft.paymentMethods.includes(method)}
                  onClick={() => togglePayment(method)}
                >
                  {t(`payment.${method}` as never)}
                </button>
              ))}
            </div>
          ) : null}

          {/* 9 — delivery */}
          {step === 9 ? (
            <div className="stack">
              <Switch
                checked={draft.deliveryEnabled}
                onChange={(value) => update({ deliveryEnabled: value })}
                label={t('onboard.deliveryEnabled')}
              />
              <p className="hint">{t('onboard.deliveryHint')}</p>
              <div className="divider" />
              <Switch
                checked={draft.starterCatalog}
                onChange={(value) => update({ starterCatalog: value })}
                label={t('onboard.starterCatalog')}
              />
              <p className="hint">{t('onboard.starterCatalogHint')}</p>
            </div>
          ) : null}

          {/* 10 — staff */}
          {step === 10 ? (
            <div className="stack">
              {draft.staff.map((member, index) => (
                <div key={index} className="row">
                  <Input
                    value={member.email}
                    placeholder="name@business.com"
                    dir="ltr"
                    onChange={(event) =>
                      update({
                        staff: draft.staff.map((item, position) =>
                          position === index ? { ...item, email: event.target.value } : item,
                        ),
                      })
                    }
                  />
                  <Select
                    value={member.role}
                    style={{ maxWidth: 180 }}
                    onChange={(event) =>
                      update({
                        staff: draft.staff.map((item, position) =>
                          position === index ? { ...item, role: event.target.value as Role } : item,
                        ),
                      })
                    }
                  >
                    {ROLES.filter((role) => role !== 'owner').map((role) => (
                      <option key={role} value={role}>
                        {t(`role.${role}` as never)}
                      </option>
                    ))}
                  </Select>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => update({ staff: draft.staff.filter((_, position) => position !== index) })}
                  >
                    ✕
                  </Button>
                </div>
              ))}
              <Button
                variant="ghost"
                onClick={() => update({ staff: [...draft.staff, { email: '', role: 'cashier' }] })}
              >
                + {t('onboard.addStaff')}
              </Button>
              {draft.staff.length === 0 ? <p className="hint">{t('onboard.noStaff')}</p> : null}
            </div>
          ) : null}

          {/* 11 — review */}
          {step === 11 ? (
            <div className="glass card stack" style={{ gap: 10 }}>
              <div className="row-between">
                <span className="muted small">{t('onboard.businessName')}</span>
                <span className="strong">{draft.name || '—'}</span>
              </div>
              <div className="row-between">
                <span className="muted small">{t('onboard.industry')}</span>
                <span>
                  {template.icon} {template.names[draft.locale]}
                </span>
              </div>
              <div className="row-between">
                <span className="muted small">{t('onboard.baseCurrency')}</span>
                <span className="mono">{draft.baseCurrency}</span>
              </div>
              <div className="row-between">
                <span className="muted small">{t('onboard.extraCurrencies')}</span>
                <span className="mono">{draft.currencies.join(' · ')}</span>
              </div>
              <div className="row-between">
                <span className="muted small">{t('onboard.stepPayments')}</span>
                <span className="small">
                  {draft.paymentMethods.map((method) => t(`payment.${method}` as never)).join(' · ')}
                </span>
              </div>
              <div className="row-between">
                <span className="muted small">{t('onboard.stepBranches')}</span>
                <span className="small">
                  {draft.branches.length} ·{' '}
                  {draft.branches.reduce((sum, branch) => sum + branch.warehouses.length, 0)} 🏬
                </span>
              </div>
              <div className="row-between">
                <span className="muted small">{t('onboard.stepLanguage')}</span>
                <span className="small">{LOCALE_LABELS[draft.locale].native}</span>
              </div>
              <div className="row-between">
                <span className="muted small">{t('onboard.deliveryEnabled')}</span>
                <span className="small">{draft.deliveryEnabled ? '✓' : '—'}</span>
              </div>
            </div>
          ) : null}

          {error ? <div className="error-text">{error}</div> : null}

          <div className="row-between" style={{ marginTop: 8 }}>
            <Button variant="ghost" onClick={goBack} disabled={step === 0 || busy}>
              ← {t('action.back')}
            </Button>
            {step < STEPS.length - 1 ? (
              <Button variant="primary" onClick={goNext} disabled={!valid()}>
                {t('action.next')} →
              </Button>
            ) : (
              <Button variant="primary" onClick={() => void finish()} disabled={busy || !draft.name.trim()}>
                {busy ? t('state.saving') : t('onboard.finishSetup')}
              </Button>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
