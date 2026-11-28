import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ORDER_TRANSITIONS,
  STORE_PAYMENT_METHODS,
  STORE_SECTIONS,
  type DeliveryZone,
  type OrderStatus,
  type StorePaymentMethod,
  type StorefrontSettings,
} from '../../shared/storefront';
import { CURRENCIES, type CurrencyCode } from '../../shared/currency';
import { LOCALES, LOCALE_LABELS, type Locale } from '../../shared/locales';
import { formatMinor, minorToDecimalString, parseDecimalToMinor } from '../../shared/money';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, ApiError } from '../api/client';
import { useLoader } from '../hooks/useLoader';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Kpi,
  Modal,
  PageHeader,
  Select,
  Spinner,
  Textarea,
} from '../components/ui';
import { storeTranslator, type SfKey } from './i18n';

type TabKey =
  | 'overview'
  | 'appearance'
  | 'catalog'
  | 'homepage'
  | 'promotions'
  | 'orders'
  | 'payments'
  | 'delivery'
  | 'checkout'
  | 'policies'
  | 'preview';

interface Overview {
  publishedItems: number;
  totalProducts: number;
  pendingOrders: number;
  todayOrders: number;
  todayRevenueMinor: string;
}

interface TenantInfo {
  id: string;
  name: string;
  slug: string;
  baseCurrency: string;
  currencies: string[];
  industryKey: string;
  locale: string;
}

interface SettingsResponse {
  settings: StorefrontSettings;
  overview: Overview;
  tenant: TenantInfo;
}

interface StoreProductRow {
  id: string;
  name: string;
  kind: string;
  sku: string | null;
  price_minor: string;
  currency: string;
  is_active: boolean;
  category_name: string | null;
  qty_milli: string;
  is_published: boolean;
  is_featured: boolean;
  badge: string | null;
  image_url: string | null;
  public_description: string | null;
}

interface PromotionRow {
  id: string;
  title: string;
  subtitle: string | null;
  body: string | null;
  image_url: string | null;
  code: string | null;
  kind: string;
  value_bp: number;
  value_minor: string;
  min_order_minor: string;
  starts_at: string | null;
  ends_at: string | null;
  is_active: boolean;
  sort_order: number;
}

interface OnlineOrderRow {
  id: string;
  number: string;
  status: string;
  paymentStatus: string;
  fulfillmentStatus: string | null;
  fulfillmentMode: string | null;
  currency: string;
  totalMinor: string;
  paidMinor: string;
  createdAt: string;
  customerName: string | null;
  customerPhone: string | null;
  lineCount: string;
  sourceChannel: string;
}

interface AppointmentRow {
  id: string;
  customerName: string;
  customerPhone: string;
  serviceName: string;
  staffName: string | null;
  startsAt: string;
  endsAt: string;
  status: string;
  notes: string | null;
}

interface QuoteRow {
  id: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  reference: string;
  status: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

const decimal = (minor: string, dp: number) => minorToDecimalString(BigInt(minor || '0'), dp);
const toMinor = (value: string, dp: number): string => {
  try {
    const parsed = parseDecimalToMinor(value || '0', dp);
    return (parsed < 0n ? 0n : parsed).toString();
  } catch {
    return '0';
  }
};

export function StorefrontAdminPage() {
  const { tenant, can, toast, locale } = useApp();
  const { intlLocale } = useI18n();
  const t = useMemo(() => storeTranslator(locale), [locale]);
  const [tab, setTab] = useState<TabKey>('overview');
  const [draft, setDraft] = useState<StorefrontSettings | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [tenantInfo, setTenantInfo] = useState<TenantInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slugInput, setSlugInput] = useState('');
  const [catalogTick, setCatalogTick] = useState(0);

  const dp = tenantInfo ? CURRENCIES[(tenantInfo.baseCurrency as CurrencyCode) ?? 'USD']?.minorUnits ?? 2 : 2;

  const load = useCallback(async () => {
    try {
      const data = await apiGet<SettingsResponse>('/storefront');
      setDraft(data.settings);
      setOverview(data.overview);
      setTenantInfo(data.tenant);
      setSlugInput(data.settings.slug);
      setError(null);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (tenant?.id) void load();
  }, [tenant?.id, load]);

  const tabs: Array<{ key: TabKey; label: string }> = useMemo(
    () => [
      { key: 'overview', label: t('admin.overview') },
      { key: 'appearance', label: t('admin.appearance') },
      { key: 'catalog', label: t('admin.catalog') },
      { key: 'homepage', label: t('admin.homepage') },
      { key: 'promotions', label: t('admin.promotions') },
      { key: 'orders', label: t('admin.orders') },
      { key: 'payments', label: t('admin.payments') },
      { key: 'delivery', label: t('admin.delivery') },
      { key: 'checkout', label: t('admin.checkout') },
      { key: 'policies', label: t('admin.policies') },
      { key: 'preview', label: t('admin.preview') },
    ],
    [t],
  );

  if (!can('storefront:read')) {
    return (
      <div className="page">
        <PageHeader title={t('admin.title')} />
        <EmptyState icon="🔒" title={t('admin.noPermission')} />
      </div>
    );
  }

  function update(patch: Partial<StorefrontSettings>) {
    setDraft((current) => (current ? { ...current, ...patch } : current));
  }

  function buildPayload(settings: StorefrontSettings) {
    return {
      storeName: settings.storeName,
      tagline: settings.tagline,
      description: settings.description,
      logoUrl: settings.logoUrl ?? '',
      coverUrl: settings.coverUrl ?? '',
      contactPhone: settings.contactPhone ?? '',
      contactEmail: settings.contactEmail ?? '',
      address: settings.address ?? '',
      accent: settings.accent ?? '',
      theme: settings.theme,
      layout: settings.layout,
      languages: settings.languages,
      currencies: settings.currencies,
      sections: settings.sections,
      announcement: settings.announcement ?? '',
      orderingEnabled: settings.orderingEnabled,
      showExactStock: settings.showExactStock,
      hideOutOfStock: settings.hideOutOfStock,
      guestCheckout: settings.guestCheckout,
      customerRegistration: settings.customerRegistration,
      paymentMethods: settings.paymentMethods,
      paymentInstructions: settings.paymentInstructions,
      fulfillment: {
        pickup: settings.fulfillment.pickup,
        delivery: {
          enabled: settings.fulfillment.delivery.enabled,
          minOrderMinor: decimal(settings.fulfillment.delivery.minOrderMinor, dp),
          preparationMinutes: settings.fulfillment.delivery.preparationMinutes,
          zones: settings.fulfillment.delivery.zones.map((zone) => ({
            ...zone,
            feeMinor: decimal(zone.feeMinor, dp),
            minOrderMinor: decimal(zone.minOrderMinor, dp),
            freeOverMinor: decimal(zone.freeOverMinor, dp),
          })),
        },
      },
      policies: settings.policies,
      seoTitle: settings.seoTitle ?? '',
      seoDescription: settings.seoDescription ?? '',
      workingHours: settings.workingHours,
    };
  }

  async function save(settings: StorefrontSettings = draft!, successMessage?: string) {
    if (!settings) return;
    setBusy(true);
    try {
      const result = await apiPut<{ settings: StorefrontSettings }>('/storefront', buildPayload(settings));
      setDraft(result.settings);
      toast('success', successMessage ?? t('admin.saved'));
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function togglePublished() {
    if (!draft) return;
    setBusy(true);
    try {
      await apiPost('/storefront/publish', { published: !draft.published });
      toast('success', draft.published ? t('admin.unpublish') : t('admin.publish'));
      await load();
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(enabled: boolean) {
    setBusy(true);
    try {
      await apiPost('/storefront/enable', { enabled });
      update({ enabled });
      await load();
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function changeSlug() {
    setBusy(true);
    try {
      const result = await apiPost<{ slug: string }>('/storefront/slug', { slug: slugInput });
      update({ slug: result.slug });
      setSlugInput(result.slug);
      toast('success', t('admin.saved'));
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  const storeUrl = draft ? `${window.location.origin}/store/${draft.slug}` : '';

  return (
    <div className="page">
      <PageHeader
        title={t('admin.title')}
        subtitle={t('admin.subtitle')}
        actions={
          <>
            {draft ? (
              <Badge tone={draft.published ? 'positive' : 'warning'}>
                {draft.published ? t('admin.published') : t('admin.unpublish')}
              </Badge>
            ) : null}
            {draft?.published ? (
              <Link to={`/store/${draft.slug}`} target="_blank" className="btn btn-ghost">
                {t('store.viewStore')} ↗
              </Link>
            ) : null}
            <Button variant="primary" disabled={busy} onClick={() => void togglePublished()}>
              {draft?.published ? t('admin.unpublish') : t('admin.publish')}
            </Button>
          </>
        }
      />

      {loading ? <Spinner /> : error ? <EmptyState icon="⚠️" title={error} /> : !draft || !overview || !tenantInfo ? null : (
        <>
          <div className="sf-tabs" role="tablist">
            {tabs.map((item) => (
              <button
                key={item.key}
                role="tab"
                aria-selected={tab === item.key}
                className="sf-tab"
                data-active={tab === item.key}
                onClick={() => setTab(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>

          {tab === 'overview' ? (
            <div className="sf-panel">
              <div className="sf-grid-3">
                <Kpi label={t('admin.onlineOrders')} value={overview.todayOrders} icon="🧾" />
                <Kpi label={t('admin.pendingOrders')} value={overview.pendingOrders} icon="⏳" tone={overview.pendingOrders > 0 ? 'warning' : undefined} />
                <Kpi label={t('admin.publishedItems')} value={`${overview.publishedItems}/${overview.totalProducts}`} icon="🛍️" />
                <Kpi
                  label={t('admin.todayRevenue')}
                  value={formatMinor(BigInt(overview.todayRevenueMinor), (tenantInfo.baseCurrency as CurrencyCode) ?? 'USD', { locale: intlLocale })}
                  icon="💵"
                />
              </div>

              <Card>
                <div className="sf-switch-row">
                  <div>
                    <strong>{t('admin.enabled')}</strong>
                    <p>{t('admin.storeUrl')}: {storeUrl}</p>
                  </div>
                  <Button variant="ghost" disabled={busy} onClick={() => void toggleEnabled(!draft.enabled)}>
                    {draft.enabled ? '✓' : '—'}
                  </Button>
                </div>
                <div className="sf-switch-row">
                  <div>
                    <strong>{t('admin.ordering')}</strong>
                    <p>{draft.orderingEnabled ? t('store.available') : t('store.closedOrdering')}</p>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={draft.orderingEnabled}
                      onChange={(event) => {
                        const next = { ...draft, orderingEnabled: event.target.checked };
                        update({ orderingEnabled: event.target.checked });
                        void save(next);
                      }}
                    />
                    <span>{t('admin.ordering')}</span>
                  </label>
                </div>
              </Card>

              <Card>
                <Field label={t('admin.storeUrl')} hint={t('admin.slugHint')}>
                  <div className="row" style={{ gap: 8 }}>
                    <Input value={slugInput} onChange={(event) => setSlugInput(event.target.value)} />
                    <Button variant="ghost" disabled={busy || slugInput === draft.slug} onClick={() => void changeSlug()}>
                      {t('admin.save')}
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        void navigator.clipboard?.writeText(storeUrl);
                        toast('info', t('admin.copy'));
                      }}
                    >
                      {t('admin.copy')}
                    </Button>
                  </div>
                </Field>
                <p className="small muted" style={{ marginBlockStart: 8 }}>
                  {storeUrl}
                </p>
              </Card>
            </div>
          ) : null}

          {tab === 'appearance' ? (
            <div className="sf-panel">
              <Card>
                <div className="sf-grid-2">
                  <Field label={t('admin.storeName')}>
                    <Input value={draft.storeName} onChange={(event) => update({ storeName: event.target.value })} />
                  </Field>
                  <Field label={t('admin.tagline')}>
                    <Input value={draft.tagline} onChange={(event) => update({ tagline: event.target.value })} />
                  </Field>
                  <Field label={t('admin.logo')}>
                    <Input value={draft.logoUrl ?? ''} onChange={(event) => update({ logoUrl: event.target.value })} placeholder="https://…" />
                  </Field>
                  <Field label={t('admin.cover')}>
                    <Input value={draft.coverUrl ?? ''} onChange={(event) => update({ coverUrl: event.target.value })} placeholder="https://…" />
                  </Field>
                  <Field label={t('admin.accent')}>
                    <div className="row" style={{ gap: 8 }}>
                      <input
                        type="color"
                        value={draft.accent ?? '#4f7cff'}
                        onChange={(event) => update({ accent: event.target.value })}
                        style={{ width: 46, height: 38, borderRadius: 10, border: '1px solid var(--border)', background: 'transparent' }}
                        aria-label={t('admin.accent')}
                      />
                      <Input value={draft.accent ?? ''} onChange={(event) => update({ accent: event.target.value })} />
                    </div>
                  </Field>
                  <Field label={t('admin.theme')}>
                    <Select value={draft.theme} onChange={(event) => update({ theme: event.target.value as StorefrontSettings['theme'] })}>
                      <option value="system">System</option>
                      <option value="light">Light</option>
                      <option value="dark">Dark</option>
                    </Select>
                  </Field>
                  <Field label={t('admin.layout')}>
                    <Select value={draft.layout} onChange={(event) => update({ layout: event.target.value as StorefrontSettings['layout'] })}>
                      <option value="grid">Grid</option>
                      <option value="list">List</option>
                    </Select>
                  </Field>
                  <Field label={t('admin.contactPhone')}>
                    <Input value={draft.contactPhone ?? ''} onChange={(event) => update({ contactPhone: event.target.value })} />
                  </Field>
                  <Field label={t('admin.contactEmail')}>
                    <Input value={draft.contactEmail ?? ''} onChange={(event) => update({ contactEmail: event.target.value })} />
                  </Field>
                  <Field label={t('admin.address')}>
                    <Input value={draft.address ?? ''} onChange={(event) => update({ address: event.target.value })} />
                  </Field>
                  <Field label={t('admin.announcement')}>
                    <Input value={draft.announcement ?? ''} onChange={(event) => update({ announcement: event.target.value })} />
                  </Field>
                </div>
                <Field label={t('admin.description')} style={{ marginBlockStart: 12 }}>
                  <Textarea value={draft.description} onChange={(event) => update({ description: event.target.value })} rows={4} />
                </Field>
              </Card>

              <Card>
                <div className="sf-grid-2">
                  <div>
                    <div className="eyebrow">{t('admin.languages')}</div>
                    {LOCALES.map((code) => (
                      <label key={code} className="row" style={{ gap: 8, paddingBlock: 4 }}>
                        <input
                          type="checkbox"
                          checked={draft.languages.includes(code)}
                          onChange={(event) =>
                            update({
                              languages: event.target.checked
                                ? [...draft.languages, code]
                                : draft.languages.filter((item) => item !== code),
                            })
                          }
                        />
                        <span className="small">{LOCALE_LABELS[code].native}</span>
                      </label>
                    ))}
                  </div>
                  <div>
                    <div className="eyebrow">{t('admin.currencies')}</div>
                    {tenantInfo.currencies.map((code) => (
                      <label key={code} className="row" style={{ gap: 8, paddingBlock: 4 }}>
                        <input
                          type="checkbox"
                          checked={draft.currencies.includes(code)}
                          onChange={(event) =>
                            update({
                              currencies: event.target.checked
                                ? Array.from(new Set([...draft.currencies, code]))
                                : draft.currencies.filter((item) => item !== code),
                            })
                          }
                        />
                        <span className="small">
                          {code} · {CURRENCIES[code as CurrencyCode]?.name ?? code}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              </Card>

              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <Button variant="primary" disabled={busy} onClick={() => void save()}>
                  {t('admin.save')}
                </Button>
              </div>
            </div>
          ) : null}

          {tab === 'catalog' ? (
            <CatalogTab
              tick={catalogTick}
              onChanged={() => setCatalogTick((value) => value + 1)}
              toastError={(message) => toast('error', message)}
              t={t}
            />
          ) : null}

          {tab === 'homepage' ? (
            <div className="sf-panel">
              <Card>
                <div className="eyebrow" style={{ marginBlockEnd: 8 }}>{t('admin.sections')}</div>
                {draft.sections.map((section, index) => {
                  const label = STORE_SECTIONS.find((item) => item.key === section.key)?.label ?? section.key;
                  return (
                    <div key={section.key} className="sf-section-row">
                      <label className="switch grow">
                        <input
                          type="checkbox"
                          checked={section.visible}
                          onChange={(event) => {
                            const sections = draft.sections.map((item, itemIndex) =>
                              itemIndex === index ? { ...item, visible: event.target.checked } : item,
                            );
                            update({ sections });
                          }}
                        />
                        <span>{label}</span>
                      </label>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={index === 0}
                        aria-label={t('admin.moveUp')}
                        onClick={() => {
                          const sections = [...draft.sections];
                          [sections[index - 1], sections[index]] = [sections[index], sections[index - 1]];
                          update({ sections });
                        }}
                      >
                        ↑
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={index === draft.sections.length - 1}
                        aria-label={t('admin.moveDown')}
                        onClick={() => {
                          const sections = [...draft.sections];
                          [sections[index + 1], sections[index]] = [sections[index], sections[index + 1]];
                          update({ sections });
                        }}
                      >
                        ↓
                      </Button>
                    </div>
                  );
                })}
              </Card>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <Button variant="primary" disabled={busy} onClick={() => void save()}>
                  {t('admin.save')}
                </Button>
              </div>
            </div>
          ) : null}

          {tab === 'promotions' ? (
            <PromotionsTab
              tenantCurrency={tenantInfo.baseCurrency}
              toastError={(message) => toast('error', message)}
              toastSuccess={(message) => toast('success', message)}
              t={t}
            />
          ) : null}

          {tab === 'orders' ? (
            <OrdersTab toastError={(message) => toast('error', message)} toastSuccess={(message) => toast('success', message)} t={t} />
          ) : null}

          {tab === 'payments' ? (
            <div className="sf-panel">
              <Card>
                <div className="eyebrow">{t('admin.paymentMethods')}</div>
                <p className="small muted" style={{ marginBlock: 8 }}>{t('admin.paymentHint')}</p>
                {STORE_PAYMENT_METHODS.map((method) => (
                  <div key={method.key} className="sf-switch-row">
                    <label className="switch grow">
                      <input
                        type="checkbox"
                        checked={draft.paymentMethods.includes(method.key)}
                        onChange={(event) =>
                          update({
                            paymentMethods: event.target.checked
                              ? Array.from(new Set([...draft.paymentMethods, method.key]))
                              : draft.paymentMethods.filter((item) => item !== method.key),
                          })
                        }
                      />
                      <span>{method.label}</span>
                    </label>
                  </div>
                ))}
                {draft.paymentMethods.map((key) => {
                  const method = STORE_PAYMENT_METHODS.find((item) => item.key === key);
                  if (!method) return null;
                  return (
                    <Field key={key} label={method.label} style={{ marginBlockStart: 10 }}>
                      <Textarea
                        rows={2}
                        value={draft.paymentInstructions[key] ?? ''}
                        onChange={(event) =>
                          update({
                            paymentInstructions: { ...draft.paymentInstructions, [key]: event.target.value },
                          })
                        }
                      />
                    </Field>
                  );
                })}
                <p className="hint" style={{ marginBlockStart: 10 }}>
                  Card, wallet and crypto providers require a signed provider integration; they are intentionally not offered until configured.
                </p>
              </Card>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <Button variant="primary" disabled={busy} onClick={() => void save()}>
                  {t('admin.save')}
                </Button>
              </div>
            </div>
          ) : null}

          {tab === 'delivery' ? (
            <div className="sf-panel">
              <Card>
                <div className="eyebrow">{t('admin.pickup')}</div>
                <label className="switch" style={{ marginBlock: 8 }}>
                  <input
                    type="checkbox"
                    checked={draft.fulfillment.pickup.enabled}
                    onChange={(event) =>
                      update({ fulfillment: { ...draft.fulfillment, pickup: { ...draft.fulfillment.pickup, enabled: event.target.checked } } })
                    }
                  />
                  <span>{t('admin.pickup')}</span>
                </label>
                <div className="sf-grid-2">
                  <Field label={t('store.pickupAt')}>
                    <Input
                      value={draft.fulfillment.pickup.location}
                      onChange={(event) =>
                        update({ fulfillment: { ...draft.fulfillment, pickup: { ...draft.fulfillment.pickup, location: event.target.value } } })
                      }
                    />
                  </Field>
                  <Field label={t('admin.instructions')}>
                    <Input
                      value={draft.fulfillment.pickup.instructions}
                      onChange={(event) =>
                        update({ fulfillment: { ...draft.fulfillment, pickup: { ...draft.fulfillment.pickup, instructions: event.target.value } } })
                      }
                    />
                  </Field>
                </div>
              </Card>

              <Card>
                <div className="eyebrow">{t('admin.delivery')}</div>
                <label className="switch" style={{ marginBlock: 8 }}>
                  <input
                    type="checkbox"
                    checked={draft.fulfillment.delivery.enabled}
                    onChange={(event) =>
                      update({ fulfillment: { ...draft.fulfillment, delivery: { ...draft.fulfillment.delivery, enabled: event.target.checked } } })
                    }
                  />
                  <span>{t('admin.delivery')}</span>
                </label>
                <div className="sf-grid-3">
                  <Field label={t('admin.minOrder')}>
                    <Input
                      value={decimal(draft.fulfillment.delivery.minOrderMinor, dp)}
                      onChange={(event) =>
                        update({
                          fulfillment: {
                            ...draft.fulfillment,
                            delivery: { ...draft.fulfillment.delivery, minOrderMinor: toMinor(event.target.value, dp) },
                          },
                        })
                      }
                      inputMode="decimal"
                    />
                  </Field>
                  <Field label={t('store.preparation')}>
                    <Input
                      type="number"
                      value={draft.fulfillment.delivery.preparationMinutes}
                      onChange={(event) =>
                        update({
                          fulfillment: {
                            ...draft.fulfillment,
                            delivery: { ...draft.fulfillment.delivery, preparationMinutes: Number(event.target.value) || 0 },
                          },
                        })
                      }
                    />
                  </Field>
                </div>

                <div className="eyebrow" style={{ marginBlockStart: 14 }}>{t('admin.zones')}</div>
                {draft.fulfillment.delivery.zones.map((zone, index) => (
                  <div key={zone.id} className="sf-zone-row">
                    <Field label={t('admin.zoneName')}>
                      <Input
                        value={zone.name}
                        onChange={(event) => {
                          const zones = draft.fulfillment.delivery.zones.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, name: event.target.value } : item,
                          );
                          update({ fulfillment: { ...draft.fulfillment, delivery: { ...draft.fulfillment.delivery, zones } } });
                        }}
                      />
                    </Field>
                    <Field label={t('admin.fee')}>
                      <Input
                        value={decimal(zone.feeMinor, dp)}
                        inputMode="decimal"
                        onChange={(event) => {
                          const zones = draft.fulfillment.delivery.zones.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, feeMinor: toMinor(event.target.value, dp) } : item,
                          );
                          update({ fulfillment: { ...draft.fulfillment, delivery: { ...draft.fulfillment.delivery, zones } } });
                        }}
                      />
                    </Field>
                    <Field label={t('admin.minOrder')}>
                      <Input
                        value={decimal(zone.minOrderMinor, dp)}
                        inputMode="decimal"
                        onChange={(event) => {
                          const zones = draft.fulfillment.delivery.zones.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, minOrderMinor: toMinor(event.target.value, dp) } : item,
                          );
                          update({ fulfillment: { ...draft.fulfillment, delivery: { ...draft.fulfillment.delivery, zones } } });
                        }}
                      />
                    </Field>
                    <Field label={t('admin.freeOver')}>
                      <Input
                        value={decimal(zone.freeOverMinor, dp)}
                        inputMode="decimal"
                        onChange={(event) => {
                          const zones = draft.fulfillment.delivery.zones.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, freeOverMinor: toMinor(event.target.value, dp) } : item,
                          );
                          update({ fulfillment: { ...draft.fulfillment, delivery: { ...draft.fulfillment.delivery, zones } } });
                        }}
                      />
                    </Field>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        const zones = draft.fulfillment.delivery.zones.filter((item) => item.id !== zone.id);
                        update({ fulfillment: { ...draft.fulfillment, delivery: { ...draft.fulfillment.delivery, zones } } });
                      }}
                    >
                      ✕
                    </Button>
                  </div>
                ))}
                <Button
                  variant="ghost"
                  size="sm"
                  style={{ marginBlockStart: 10 }}
                  onClick={() => {
                    const zone: DeliveryZone = {
                      id: `zone-${Date.now().toString(36)}`,
                      name: '',
                      feeMinor: '0',
                      minOrderMinor: '0',
                      freeOverMinor: '0',
                      etaMinutes: 45,
                    };
                    update({
                      fulfillment: {
                        ...draft.fulfillment,
                        delivery: { ...draft.fulfillment.delivery, zones: [...draft.fulfillment.delivery.zones, zone] },
                      },
                    });
                  }}
                >
                  + {t('admin.addZone')}
                </Button>
              </Card>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <Button variant="primary" disabled={busy} onClick={() => void save()}>
                  {t('admin.save')}
                </Button>
              </div>
            </div>
          ) : null}

          {tab === 'checkout' ? (
            <div className="sf-panel">
              <Card>
                {[
                  { key: 'guestCheckout' as const, label: t('admin.guestCheckout') },
                  { key: 'showExactStock' as const, label: t('admin.exactStock') },
                  { key: 'hideOutOfStock' as const, label: t('admin.hideOutOfStock') },
                  { key: 'orderingEnabled' as const, label: t('admin.ordering') },
                ].map((item) => (
                  <div key={item.key} className="sf-switch-row">
                    <strong className="small">{item.label}</strong>
                    <label className="switch">
                      <input
                        type="checkbox"
                        checked={Boolean(draft[item.key])}
                        onChange={(event) => update({ [item.key]: event.target.checked } as Partial<StorefrontSettings>)}
                      />
                      <span>{item.label}</span>
                    </label>
                  </div>
                ))}
                <Field label={t('admin.registration')} style={{ marginBlockStart: 12 }}>
                  <Select
                    value={draft.customerRegistration}
                    onChange={(event) => update({ customerRegistration: event.target.value as StorefrontSettings['customerRegistration'] })}
                  >
                    <option value="open">Open</option>
                    <option value="approval">Approval required</option>
                    <option value="closed">Closed</option>
                  </Select>
                </Field>
              </Card>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <Button variant="primary" disabled={busy} onClick={() => void save()}>
                  {t('admin.save')}
                </Button>
              </div>
            </div>
          ) : null}

          {tab === 'policies' ? (
            <div className="sf-panel">
              <Card>
                <div className="sf-grid-2">
                  <Field label={t('admin.returns')}>
                    <Textarea
                      rows={3}
                      value={draft.policies.returns}
                      onChange={(event) => update({ policies: { ...draft.policies, returns: event.target.value } })}
                    />
                  </Field>
                  <Field label={t('admin.privacy')}>
                    <Textarea
                      rows={3}
                      value={draft.policies.privacy}
                      onChange={(event) => update({ policies: { ...draft.policies, privacy: event.target.value } })}
                    />
                  </Field>
                  <Field label={t('admin.terms')}>
                    <Textarea
                      rows={3}
                      value={draft.policies.terms}
                      onChange={(event) => update({ policies: { ...draft.policies, terms: event.target.value } })}
                    />
                  </Field>
                  <Field label={t('admin.seoTitle')}>
                    <Input value={draft.seoTitle ?? ''} onChange={(event) => update({ seoTitle: event.target.value })} />
                  </Field>
                  <Field label={t('admin.seoDescription')}>
                    <Input value={draft.seoDescription ?? ''} onChange={(event) => update({ seoDescription: event.target.value })} />
                  </Field>
                </div>
              </Card>
              <Card>
                <div className="eyebrow">{t('admin.hours')}</div>
                <div className="sf-grid-3">
                  {['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((day) => (
                    <Field key={day} label={day.charAt(0).toUpperCase() + day.slice(1)}>
                      <Input
                        value={draft.workingHours[day] ?? ''}
                        placeholder="09:00–20:00"
                        onChange={(event) => update({ workingHours: { ...draft.workingHours, [day]: event.target.value } })}
                      />
                    </Field>
                  ))}
                </div>
              </Card>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <Button variant="primary" disabled={busy} onClick={() => void save()}>
                  {t('admin.save')}
                </Button>
              </div>
            </div>
          ) : null}

          {tab === 'preview' ? (
            <PreviewTab draft={draft} storeUrl={storeUrl} busy={busy} onTogglePublished={() => void togglePublished()} t={t} />
          ) : null}
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* catalog                                                             */
/* ------------------------------------------------------------------ */

function CatalogTab({
  tick,
  onChanged,
  toastError,
  t,
}: {
  tick: number;
  onChanged: () => void;
  toastError: (message: string) => void;
  t: (key: SfKey) => string;
}) {
  const products = useLoader(
    () => apiGet<{ items: StoreProductRow[] }>('/storefront/products'),
    [tick],
  );

  async function patch(id: string, body: Record<string, unknown>) {
    try {
      await apiPatch(`/storefront/products/${id}`, body);
      onChanged();
    } catch (caught) {
      toastError(caught instanceof ApiError ? caught.message : t('state.error'));
    }
  }

  if (products.loading) return <Spinner />;
  if (!products.data || products.data.items.length === 0) {
    return <EmptyState icon="📦" title={t('admin.noProducts')} />;
  }

  return (
    <Card>
      <div className="eyebrow" style={{ marginBlockEnd: 8 }}>{t('admin.products')}</div>
      {products.data.items.map((product) => (
        <ProductRow key={product.id} product={product} onPatch={patch} t={t} />
      ))}
    </Card>
  );
}

function ProductRow({
  product,
  onPatch,
  t,
}: {
  product: StoreProductRow;
  onPatch: (id: string, body: Record<string, unknown>) => Promise<void>;
  t: (key: SfKey) => string;
}) {
  const [imageUrl, setImageUrl] = useState(product.image_url ?? '');
  const [badge, setBadge] = useState(product.badge ?? '');

  return (
    <div className="sf-section-row" style={{ flexWrap: 'wrap', gap: 10 }}>
      <div style={{ minWidth: 180, flex: 1 }}>
        <div className="small strong">{product.name}</div>
        <div className="tiny muted">
          {product.category_name ?? '—'} · {product.sku ?? '—'} · {minorToDecimalString(BigInt(product.price_minor), 2)}{' '}
          {product.currency}
        </div>
      </div>
      <label className="row small" style={{ gap: 6 }}>
        <input
          type="checkbox"
          checked={product.is_published}
          onChange={(event) => void onPatch(product.id, { isPublished: event.target.checked })}
        />
        {t('admin.publishItem')}
      </label>
      <label className="row small" style={{ gap: 6 }}>
        <input
          type="checkbox"
          checked={product.is_featured}
          onChange={(event) => void onPatch(product.id, { isFeatured: event.target.checked })}
        />
        {t('admin.featured')}
      </label>
      <Input
        value={imageUrl}
        onChange={(event) => setImageUrl(event.target.value)}
        placeholder={t('admin.imageUrl')}
        style={{ maxWidth: 200 }}
        aria-label={t('admin.imageUrl')}
      />
      <Input
        value={badge}
        onChange={(event) => setBadge(event.target.value)}
        placeholder={t('admin.badge')}
        style={{ maxWidth: 120 }}
        aria-label={t('admin.badge')}
      />
      <Button
        variant="ghost"
        size="sm"
        onClick={() => void onPatch(product.id, { imageUrl, badge })}
      >
        {t('admin.save')}
      </Button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* promotions                                                          */
/* ------------------------------------------------------------------ */

function PromotionsTab({
  tenantCurrency,
  toastError,
  toastSuccess,
  t,
}: {
  tenantCurrency: string;
  toastError: (message: string) => void;
  toastSuccess: (message: string) => void;
  t: (key: SfKey) => string;
}) {
  const dp = CURRENCIES[(tenantCurrency as CurrencyCode) ?? 'USD']?.minorUnits ?? 2;
  const promotions = useLoader(() => apiGet<{ items: PromotionRow[] }>('/storefront/promotions'), []);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<PromotionRow | null>(null);
  const [form, setForm] = useState<Record<string, string>>({ kind: 'percent' });
  const [busy, setBusy] = useState(false);

  function openForm(promotion: PromotionRow | null) {
    setEditing(promotion);
    setForm(
      promotion
        ? {
            title: promotion.title,
            subtitle: promotion.subtitle ?? '',
            code: promotion.code ?? '',
            kind: promotion.kind,
            valueBp: String(promotion.value_bp / 100),
            value: decimal(promotion.value_minor, dp),
            minOrder: decimal(promotion.min_order_minor, dp),
          }
        : { kind: 'percent', valueBp: '10' },
    );
    setOpen(true);
  }

  async function save() {
    setBusy(true);
    try {
      const body = {
        title: form.title,
        subtitle: form.subtitle,
        code: form.code || null,
        kind: form.kind,
        valueBp: Math.round(Number(form.valueBp ?? 0) * 100),
        value: form.value,
        minOrder: form.minOrder,
        isActive: true,
      };
      if (editing) await apiPatch(`/storefront/promotions/${editing.id}`, body);
      else await apiPost('/storefront/promotions', body);
      setOpen(false);
      toastSuccess(t('admin.saved'));
      promotions.reload();
    } catch (caught) {
      toastError(caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(promotion: PromotionRow) {
    try {
      await apiPatch(`/storefront/promotions/${promotion.id}`, { isActive: !promotion.is_active });
      promotions.reload();
    } catch (caught) {
      toastError(caught instanceof ApiError ? caught.message : t('state.error'));
    }
  }

  async function remove(promotion: PromotionRow) {
    if (!window.confirm(t('admin.delete'))) return;
    try {
      await apiDelete(`/storefront/promotions/${promotion.id}`);
      promotions.reload();
    } catch (caught) {
      toastError(caught instanceof ApiError ? caught.message : t('state.error'));
    }
  }

  return (
    <Card>
      <div className="row-between" style={{ marginBlockEnd: 10 }}>
        <div className="eyebrow">{t('admin.promotions')}</div>
        <Button variant="primary" size="sm" onClick={() => openForm(null)}>
          + {t('admin.addPromotion')}
        </Button>
      </div>
      {promotions.loading ? (
        <Spinner />
      ) : !promotions.data || promotions.data.items.length === 0 ? (
        <p className="small muted">{t('admin.noItems')}</p>
      ) : (
        promotions.data.items.map((promotion) => (
          <div key={promotion.id} className="sf-order-row">
            <div>
              <div className="small strong">
                {promotion.title} {promotion.code ? <span className="mono">· {promotion.code}</span> : null}
              </div>
              <div className="tiny muted">
                {promotion.kind} ·{' '}
                {promotion.kind === 'percent'
                  ? `${promotion.value_bp / 100}%`
                  : promotion.kind === 'amount'
                    ? `${decimal(promotion.value_minor, dp)} ${tenantCurrency}`
                    : '—'}
              </div>
            </div>
            <div className="sf-row-actions">
              <Badge tone={promotion.is_active ? 'positive' : 'warning'}>{promotion.is_active ? t('admin.active') : '—'}</Badge>
              <Button variant="ghost" size="sm" onClick={() => void toggle(promotion)}>
                {t('admin.active')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => openForm(promotion)}>
                {t('admin.edit')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => void remove(promotion)}>
                {t('admin.delete')}
              </Button>
            </div>
          </div>
        ))
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? t('admin.promotions') : t('admin.addPromotion')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t('store.back')}
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              {t('admin.save')}
            </Button>
          </>
        }
      >
        <div className="sf-grid-2">
          <Field label={t('admin.promotionTitle')}>
            <Input value={form.title ?? ''} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} />
          </Field>
          <Field label={t('admin.code')}>
            <Input value={form.code ?? ''} onChange={(event) => setForm((current) => ({ ...current, code: event.target.value }))} />
          </Field>
          <Field label={t('admin.kind')}>
            <Select value={form.kind} onChange={(event) => setForm((current) => ({ ...current, kind: event.target.value }))}>
              <option value="percent">Percent</option>
              <option value="amount">Amount</option>
              <option value="free_delivery">Free delivery</option>
              <option value="banner">Banner</option>
            </Select>
          </Field>
          {form.kind === 'percent' ? (
            <Field label={`${t('admin.value')} (%)`}>
              <Input value={form.valueBp ?? ''} inputMode="numeric" onChange={(event) => setForm((current) => ({ ...current, valueBp: event.target.value }))} />
            </Field>
          ) : null}
          {form.kind === 'amount' ? (
            <Field label={t('admin.value')}>
              <Input value={form.value ?? ''} inputMode="decimal" onChange={(event) => setForm((current) => ({ ...current, value: event.target.value }))} />
            </Field>
          ) : null}
          <Field label={t('admin.minOrder')}>
            <Input value={form.minOrder ?? ''} inputMode="decimal" onChange={(event) => setForm((current) => ({ ...current, minOrder: event.target.value }))} />
          </Field>
        </div>
      </Modal>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* online orders                                                       */
/* ------------------------------------------------------------------ */

function OrdersTab({
  toastError,
  toastSuccess,
  t,
}: {
  toastError: (message: string) => void;
  toastSuccess: (message: string) => void;
  t: (key: SfKey) => string;
}) {
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const orders = useLoader(
    () => apiGet<{ items: OnlineOrderRow[] }>(`/storefront/orders${status ? `?status=${status}` : ''}`),
    [status],
  );
  const appointments = useLoader(() => apiGet<{ items: AppointmentRow[] }>('/storefront/appointments'), []);
  const quotes = useLoader(() => apiGet<{ items: QuoteRow[] }>('/storefront/quotes'), []);

  return (
    <div className="sf-panel">
      <Card>
        <div className="row-between" style={{ marginBlockEnd: 8 }}>
          <div className="eyebrow">{t('admin.orders')}</div>
          <Select value={status} onChange={(event) => setStatus(event.target.value)} style={{ maxWidth: 190 }}>
            <option value="">{t('store.all')}</option>
            {['pending', 'confirmed', 'processing', 'ready', 'out_for_delivery', 'completed', 'cancelled'].map((value) => (
              <option key={value} value={value}>
                {value.replace(/_/g, ' ')}
              </option>
            ))}
          </Select>
        </div>
        {orders.loading ? (
          <Spinner />
        ) : !orders.data || orders.data.items.length === 0 ? (
          <p className="small muted">{t('admin.noOrders')}</p>
        ) : (
          orders.data.items.map((order) => (
            <div key={order.id} className="sf-order-row">
              <div>
                <div className="small strong">
                  {order.number} · {order.customerName ?? '—'}
                </div>
                <div className="tiny muted">
                  {order.customerPhone ?? '—'} · {order.fulfillmentMode ?? '—'} ·{' '}
                  {new Date(order.createdAt).toLocaleString()} · {order.lineCount} items
                </div>
                <div className="row" style={{ gap: 6, marginBlockStart: 6 }}>
                  <Badge tone={order.status === 'completed' ? 'positive' : order.status === 'cancelled' ? 'danger' : 'warning'}>
                    {order.status.replace(/_/g, ' ')}
                  </Badge>
                  <Badge tone={order.paymentStatus === 'paid' ? 'positive' : 'warning'}>
                    {order.paymentStatus.replace(/_/g, ' ')}
                  </Badge>
                  <Badge>{order.sourceChannel}</Badge>
                </div>
              </div>
              <div style={{ textAlign: 'end' }}>
                <div className="mono small">
                  {formatMinor(BigInt(order.totalMinor), (order.currency as CurrencyCode) ?? 'USD')}
                </div>
                <Button variant="ghost" size="sm" onClick={() => setSelected(order.id)}>
                  {t('admin.orderDetail')}
                </Button>
              </div>
            </div>
          ))
        )}
      </Card>

      <Card>
        <div className="eyebrow">{t('admin.appointments')}</div>
        {appointments.loading ? (
          <Spinner />
        ) : !appointments.data || appointments.data.items.length === 0 ? (
          <p className="small muted">{t('admin.noItems')}</p>
        ) : (
          appointments.data.items.map((appointment) => (
            <div key={appointment.id} className="sf-order-row">
              <div>
                <div className="small strong">
                  {appointment.serviceName} · {appointment.customerName}
                </div>
                <div className="tiny muted">
                  {new Date(appointment.startsAt).toLocaleString()} · {appointment.customerPhone}
                  {appointment.staffName ? ` · ${appointment.staffName}` : ''}
                </div>
              </div>
              <div className="sf-row-actions">
                <Badge tone={appointment.status === 'confirmed' ? 'positive' : 'warning'}>{appointment.status}</Badge>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void apiPatch(`/storefront/appointments/${appointment.id}`, { status: 'confirmed' })
                      .then(() => appointments.reload())
                      .catch((caught) => toastError(caught instanceof ApiError ? caught.message : t('state.error')))
                  }
                >
                  {t('admin.accept')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void apiPatch(`/storefront/appointments/${appointment.id}`, { status: 'completed' })
                      .then(() => appointments.reload())
                      .catch((caught) => toastError(caught instanceof ApiError ? caught.message : t('state.error')))
                  }
                >
                  {t('admin.complete')}
                </Button>
              </div>
            </div>
          ))
        )}
      </Card>

      <Card>
        <div className="eyebrow">{t('admin.quotes')}</div>
        {quotes.loading ? (
          <Spinner />
        ) : !quotes.data || quotes.data.items.length === 0 ? (
          <p className="small muted">{t('admin.noItems')}</p>
        ) : (
          quotes.data.items.map((quote) => (
            <div key={quote.id} className="sf-order-row">
              <div>
                <div className="small strong">
                  {quote.reference} · {quote.customerName}
                </div>
                <div className="tiny muted">
                  {quote.customerPhone} · {new Date(quote.createdAt).toLocaleString()}
                </div>
                <pre className="tiny muted" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
                  {JSON.stringify(quote.payload, null, 0)}
                </pre>
              </div>
              <div className="sf-row-actions">
                <Badge tone={quote.status === 'new' ? 'warning' : 'positive'}>{quote.status}</Badge>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void apiPatch(`/storefront/quotes/${quote.id}`, { status: 'quoted' })
                      .then(() => quotes.reload())
                      .catch((caught) => toastError(caught instanceof ApiError ? caught.message : t('state.error')))
                  }
                >
                  {t('admin.accept')}
                </Button>
              </div>
            </div>
          ))
        )}
      </Card>

      <OrderDetailModal
        saleId={selected}
        onClose={() => setSelected(null)}
        onChanged={() => {
          orders.reload();
          toastSuccess(t('admin.saved'));
        }}
        toastError={toastError}
        t={t}
      />
    </div>
  );
}

interface AdminOrderDetail {
  id: string;
  number: string;
  status: string;
  paymentStatus: string;
  fulfillmentStatus: string | null;
  fulfillmentMode: string | null;
  currency: string;
  subtotalMinor: string;
  discountMinor: string;
  taxMinor: string;
  totalMinor: string;
  paidMinor: string;
  customerName: string | null;
  customerPhone: string | null;
  customerNote: string | null;
  deliveryAddress: Record<string, string> | null;
  sourceChannel: string;
  lines: Array<{ name: string; qtyMilli: string; unit: string; unitPriceMinor: string; lineTotalMinor: string }>;
  history: Array<{ status: string; note: string | null; at: string }>;
}

function OrderDetailModal({
  saleId,
  onClose,
  onChanged,
  toastError,
  t,
}: {
  saleId: string | null;
  onClose: () => void;
  onChanged: () => void;
  toastError: (message: string) => void;
  t: (key: SfKey) => string;
}) {
  const [order, setOrder] = useState<AdminOrderDetail | null>(null);
  const [busy, setBusy] = useState(false);
  // Keep the latest callbacks without making them effect dependencies: the
  // parent re-creates these arrows on every render.
  const notify = useRef(toastError);
  notify.current = toastError;
  const translate = useRef(t);
  translate.current = t;

  const load = useCallback(async () => {
    if (!saleId) return;
    setOrder(null);
    try {
      const result = await apiGet<{ order: AdminOrderDetail }>(`/storefront/orders/${saleId}`);
      setOrder(result.order);
    } catch (caught) {
      notify.current(caught instanceof ApiError ? caught.message : translate.current('state.error'));
    }
  }, [saleId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function move(status: OrderStatus) {
    if (!saleId) return;
    setBusy(true);
    try {
      await apiPost(`/storefront/orders/${saleId}/status`, { status });
      await load();
      onChanged();
    } catch (caught) {
      toastError(caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function collect(method: 'cash' | 'card' | 'transfer') {
    if (!saleId) return;
    setBusy(true);
    try {
      await apiPost(`/storefront/orders/${saleId}/collect`, { method });
      await load();
      onChanged();
    } catch (caught) {
      toastError(caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={Boolean(saleId)} onClose={onClose} title={t('admin.orderDetail')} wide>
      {!order ? (
        <Spinner />
      ) : (
        <div className="stack">
          <div className="row-between wrap">
            <div>
              <div className="strong">{order.number}</div>
              <div className="tiny muted">
                {order.customerName ?? '—'} · {order.customerPhone ?? '—'} · {order.sourceChannel}
              </div>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <Badge tone={order.status === 'completed' ? 'positive' : order.status === 'cancelled' ? 'danger' : 'warning'}>
                {order.status.replace(/_/g, ' ')}
              </Badge>
              <Badge tone={order.paymentStatus === 'paid' ? 'positive' : 'warning'}>
                {order.paymentStatus.replace(/_/g, ' ')}
              </Badge>
            </div>
          </div>

          {order.lines.map((line, index) => (
            <div key={index} className="row-between small">
              <span>
                {line.name} × {minorToDecimalString(BigInt(line.qtyMilli), 3)} {line.unit}
              </span>
              <span className="mono">
                {formatMinor(BigInt(line.lineTotalMinor), (order.currency as CurrencyCode) ?? 'USD')}
              </span>
            </div>
          ))}
          <div className="summary-row total">
            <span>{t('store.total')}</span>
            <span className="mono">{formatMinor(BigInt(order.totalMinor), (order.currency as CurrencyCode) ?? 'USD')}</span>
          </div>
          {order.deliveryAddress ? (
            <p className="small muted">{Object.values(order.deliveryAddress).filter(Boolean).join(', ')}</p>
          ) : null}
          {order.customerNote ? <p className="small muted">{order.customerNote}</p> : null}

          <div className="sf-row-actions">
            {(ORDER_TRANSITIONS[order.status] ?? []).map((next) => (
              <Button key={next} variant={next === 'cancelled' ? 'danger' : 'default'} size="sm" disabled={busy} onClick={() => void move(next)}>
                {next === 'cancelled' ? t('admin.cancel') : next.replace(/_/g, ' ')}
              </Button>
            ))}
            {BigInt(order.paidMinor) < BigInt(order.totalMinor) && order.status !== 'cancelled' ? (
              <>
                <Button variant="primary" size="sm" disabled={busy} onClick={() => void collect('cash')}>
                  {t('admin.collect')} · cash
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => void collect('card')}>
                  card
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => void collect('transfer')}>
                  transfer
                </Button>
              </>
            ) : null}
          </div>

          <div>
            <div className="eyebrow">{t('store.timeline')}</div>
            {order.history.map((entry, index) => (
              <div key={index} className="row-between small" style={{ paddingBlock: 3 }}>
                <span>{entry.status.replace(/_/g, ' ')}</span>
                <span className="tiny faint">{new Date(entry.at).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* preview                                                             */
/* ------------------------------------------------------------------ */

function PreviewTab({
  draft,
  storeUrl,
  busy,
  onTogglePublished,
  t,
}: {
  draft: StorefrontSettings;
  storeUrl: string;
  busy: boolean;
  onTogglePublished: () => void;
  t: (key: SfKey) => string;
}) {
  const products = useLoader(() => apiGet<{ items: StoreProductRow[] }>('/storefront/products'), []);
  const published = (products.data?.items ?? []).filter((item) => item.is_published).slice(0, 6);

  return (
    <div className="sf-panel">
      <Card>
        <div className="row-between wrap" style={{ gap: 10 }}>
          <div>
            <div className="strong">{draft.storeName}</div>
            <div className="small muted">{storeUrl}</div>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {draft.published ? (
              <Link to={`/store/${draft.slug}`} target="_blank" className="btn btn-primary">
                {t('store.viewStore')} ↗
              </Link>
            ) : null}
            <Button variant="ghost" disabled={busy} onClick={onTogglePublished}>
              {draft.published ? t('admin.unpublish') : t('admin.publish')}
            </Button>
          </div>
        </div>
        {!draft.published ? <p className="small muted" style={{ marginBlockStart: 8 }}>{t('admin.notPublished')}</p> : null}
      </Card>

      <div className="sf-preview">
        <div
          className="sf-preview-hero"
          style={{ background: `linear-gradient(140deg, ${draft.accent ?? '#4f7cff'}55, transparent), var(--surface-strong)` }}
        >
          <span className="store-hero-logo">
            {draft.logoUrl ? <img src={draft.logoUrl} alt="" /> : draft.storeName.slice(0, 2).toUpperCase()}
          </span>
          <div>
            <h2 style={{ fontSize: 22 }}>{draft.storeName}</h2>
            {draft.tagline ? <p className="small muted">{draft.tagline}</p> : null}
            {draft.announcement ? <p className="tiny" style={{ color: draft.accent ?? 'var(--accent)' }}>{draft.announcement}</p> : null}
          </div>
        </div>
        <div className="sf-preview-grid">
          {published.length === 0
            ? Array.from({ length: 3 }).map((_, index) => (
                <div key={index} className="sf-preview-tile">
                  {t('admin.noItems')}
                </div>
              ))
            : published.map((product) => (
                <div key={product.id} className="sf-preview-tile">
                  {product.image_url ? <img src={product.image_url} alt="" /> : product.name}
                </div>
              ))}
        </div>
      </div>
      <p className="small muted">{t('admin.previewHint')}</p>
    </div>
  );
}
