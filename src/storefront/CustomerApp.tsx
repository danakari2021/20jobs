import { useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';
import { LOCALES, LOCALE_LABELS, type Locale } from '../../shared/locales';
import { formatMinor, minorToDecimalString } from '../../shared/money';
import { CURRENCIES, type CurrencyCode } from '../../shared/currency';
import { apiDelete, apiGet, apiPatch, apiPost, ApiError } from '../api/client';
import { useLoader } from '../hooks/useLoader';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, Spinner, Textarea } from '../components/ui';
import { StatusPill } from './StoreShell';
import { storeTranslator } from './i18n';
import { addToCart } from './api';

interface CustomerBusiness {
  tenantId: string;
  customerId: string;
  name: string;
  slug: string | null;
  logoUrl: string | null;
  currency: string;
  orders: string;
  lastOrderAt: string | null;
}

interface CustomerOrderRow {
  id: string;
  tenantId: string;
  storeName: string;
  storeSlug: string | null;
  number: string;
  status: string;
  paymentStatus: string;
  fulfillmentStatus: string | null;
  fulfillmentMode: string | null;
  currency: string;
  totalMinor: string;
  paidMinor: string;
  createdAt: string;
  itemCount: string;
}

interface CustomerOrderDetail extends CustomerOrderRow {
  logoUrl: string | null;
  subtotalMinor: string;
  discountMinor: string;
  taxMinor: string;
  customerNote: string | null;
  deliveryAddress: Record<string, string> | null;
  deliveryFeeMinor: string;
  paymentMethod: string | null;
  publicToken: string | null;
  canCancel: boolean;
  canReorder: boolean;
  lines: Array<{
    productId: string | null;
    name: string;
    unit: string;
    qtyMilli: string;
    unitPriceMinor: string;
    lineTotalMinor: string;
  }>;
  payments: Array<{ method: string; amountMinor: string; currency: string; createdAt: string }>;
  history: Array<{ status: string; note: string | null; at: string }>;
}

interface AddressRow {
  id: string;
  label: string | null;
  country: string | null;
  province: string | null;
  city: string | null;
  district: string | null;
  street: string | null;
  building: string | null;
  apartment: string | null;
  landmark: string | null;
  phone: string | null;
  instructions: string | null;
  isDefault: boolean;
}

const money = (minor: string, currency: string, locale: string) =>
  formatMinor(BigInt(minor), (currency in CURRENCIES ? currency : 'USD') as CurrencyCode, { locale });

export function CustomerApp() {
  const { status, me, logout, locale, setLocale } = useApp();
  const { t: appT } = useI18n();
  const t = storeTranslator(locale);
  const location = useLocation();

  if (status === 'loading') {
    return (
      <div className="store-root" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
        <Spinner />
      </div>
    );
  }
  if (status === 'anon') {
    return <Navigate to={`/login?next=${encodeURIComponent('/customer')}`} replace />;
  }

  const nav = [
    { to: '/customer', label: t('customer.dashboard'), icon: '◫', end: true },
    { to: '/customer/orders', label: t('customer.orders'), icon: '🧾' },
    { to: '/customer/favorites', label: t('customer.favorites'), icon: '♥' },
    { to: '/customer/addresses', label: t('customer.addresses'), icon: '📍' },
    { to: '/customer/notifications', label: t('customer.notifications'), icon: '🔔' },
    { to: '/customer/support', label: t('customer.support'), icon: '💬' },
    { to: '/customer/settings', label: t('customer.settings'), icon: '⚙️' },
  ];

  return (
    <div className="customer-shell">
      <aside className="customer-side">
        <Link to="/customer" className="row" style={{ gap: 10, alignItems: 'center' }}>
          <span className="brand-mark">20</span>
          <span>
            <span className="small strong" style={{ display: 'block' }}>
              {t('customer.title')}
            </span>
            <span className="tiny faint">{me?.user.email}</span>
          </span>
        </Link>

        <nav className="customer-nav" aria-label={t('customer.title')}>
          {nav.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} data-active={location.pathname === item.to || (!item.end && location.pathname.startsWith(item.to))}>
              <span aria-hidden>{item.icon}</span>
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="grow" />

        {status === 'ready' ? (
          <Link to="/" className="btn btn-ghost btn-sm">
            {appT('nav.dashboard')}
          </Link>
        ) : null}
        <select
          className="select"
          value={locale}
          onChange={(event) => setLocale(event.target.value as Locale)}
          aria-label={appT('common.language')}
        >
          {LOCALES.map((code) => (
            <option key={code} value={code}>
              {LOCALE_LABELS[code].native}
            </option>
          ))}
        </select>
        <Button variant="ghost" size="sm" onClick={() => void logout()}>
          {appT('action.logout')}
        </Button>
      </aside>

      <main className="customer-main">
        <Outlet />
      </main>

      <nav className="customer-bottom" aria-label={t('customer.title')}>
        {nav.slice(0, 4).map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            data-active={location.pathname === item.to || (!item.end && location.pathname.startsWith(item.to))}
          >
            <span aria-hidden>{item.icon}</span>
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

/* ------------------------------------------------------------------ */

export function CustomerDashboard() {
  const { locale, me } = useApp();
  const { intlLocale } = useI18n();
  const t = storeTranslator(locale);
  const businesses = useLoader(() => apiGet<{ items: CustomerBusiness[] }>('/customer/businesses', { tenantId: null }), []);
  const orders = useLoader(() => apiGet<{ items: CustomerOrderRow[] }>('/customer/orders', { tenantId: null }), []);
  const notifications = useLoader(
    () => apiGet<{ items: Array<{ id: string }> }>('/customer/notifications?unread=1', { tenantId: null }),
    [],
  );

  return (
    <div>
      <header className="customer-head">
        <div>
          <h1>{t('customer.title')}</h1>
          <p className="small muted">{me?.user.fullName}</p>
        </div>
        <Link to="/customer/notifications" className="btn btn-ghost">
          🔔 {notifications.data?.items.length ?? 0}
        </Link>
      </header>

      <div className="customer-grid">
        <Card>
          <div className="eyebrow">{t('customer.businesses')}</div>
          {businesses.loading ? (
            <Spinner />
          ) : businesses.data && businesses.data.items.length > 0 ? (
            businesses.data.items.map((business) => (
              <div key={business.tenantId} className="row-between" style={{ paddingBlock: 8 }}>
                <div>
                  <div className="small strong">{business.name}</div>
                  <div className="tiny muted">
                    {business.orders} · {t('customer.orders')}
                  </div>
                </div>
                {business.slug ? (
                  <Link to={`/store/${business.slug}`} className="btn btn-ghost btn-sm">
                    {t('customer.store')}
                  </Link>
                ) : null}
              </div>
            ))
          ) : (
            <p className="small muted">{t('customer.noBusinesses')}</p>
          )}
        </Card>

        <Card>
          <div className="eyebrow">{t('customer.orders')}</div>
          {orders.loading ? (
            <Spinner />
          ) : orders.data && orders.data.items.length > 0 ? (
            orders.data.items.slice(0, 5).map((order) => (
              <div key={order.id} className="order-row">
                <div>
                  <Link to={`/customer/orders/${order.id}`} className="small strong">
                    {order.number}
                  </Link>
                  <div className="meta">
                    {order.storeName} ·{' '}
                    {new Intl.DateTimeFormat(intlLocale, { dateStyle: 'medium' }).format(new Date(order.createdAt))}
                  </div>
                </div>
                <div style={{ textAlign: 'end' }}>
                  <div className="small mono">{money(order.totalMinor, order.currency, intlLocale)}</div>
                  <StatusPill status={order.status} />
                </div>
              </div>
            ))
          ) : (
            <p className="small muted">{t('customer.noOrders')}</p>
          )}
        </Card>
      </div>
    </div>
  );
}

export function CustomerOrdersPage() {
  const { locale } = useApp();
  const { intlLocale } = useI18n();
  const t = storeTranslator(locale);
  const orders = useLoader(() => apiGet<{ items: CustomerOrderRow[] }>('/customer/orders', { tenantId: null }), []);

  return (
    <div>
      <PageHeader title={t('customer.orders')} />
      <Card>
        {orders.loading ? (
          <Spinner />
        ) : !orders.data || orders.data.items.length === 0 ? (
          <EmptyState icon="🧾" title={t('customer.noOrders')} />
        ) : (
          orders.data.items.map((order) => (
            <div key={order.id} className="order-row">
              <div>
                <Link to={`/customer/orders/${order.id}`} className="small strong">
                  {order.number} · {order.storeName}
                </Link>
                <div className="meta">
                  {new Intl.DateTimeFormat(intlLocale, { dateStyle: 'medium', timeStyle: 'short' }).format(
                    new Date(order.createdAt),
                  )}{' '}
                  · {order.itemCount} {t('customer.items')}
                </div>
                <div className="row" style={{ gap: 6, marginBlockStart: 6 }}>
                  <StatusPill status={order.status} />
                  <Badge tone={order.paymentStatus === 'paid' ? 'positive' : 'warning'}>
                    {order.paymentStatus.replace(/_/g, ' ')}
                  </Badge>
                </div>
              </div>
              <div style={{ textAlign: 'end' }}>
                <div className="mono small">{money(order.totalMinor, order.currency, intlLocale)}</div>
                <Link to={`/customer/orders/${order.id}`} className="btn btn-ghost btn-sm" style={{ marginBlockStart: 6 }}>
                  {t('customer.orderDetail')}
                </Link>
              </div>
            </div>
          ))
        )}
      </Card>
    </div>
  );
}

export function CustomerOrderPage() {
  const { id } = useParams();
  const { locale, toast } = useApp();
  const { intlLocale } = useI18n();
  const t = storeTranslator(locale);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const detail = useLoader(
    () => apiGet<{ order: CustomerOrderDetail }>(`/customer/orders/${id}`, { tenantId: null }),
    [id],
  );

  async function cancel() {
    if (!window.confirm(t('store.cancelOrder'))) return;
    setBusy(true);
    try {
      await apiPost(`/customer/orders/${id}/cancel`, { reason: 'Cancelled by the customer' }, { tenantId: null });
      toast('success', t('store.cancelled'));
      detail.reload();
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function reorder(order: CustomerOrderDetail) {
    if (!order.storeSlug) return;
    setBusy(true);
    try {
      for (const line of order.lines) {
        if (!line.productId) continue;
        await addToCart(order.storeSlug, line.productId, minorToDecimalString(BigInt(line.qtyMilli), 3));
      }
      navigate(`/store/${order.storeSlug}/cart`);
    } catch (caught) {
      toast('error', caught instanceof Error ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  if (detail.loading) return <Spinner />;
  if (!detail.data) return <EmptyState icon="🧾" title={t('store.orderNotFound')} />;
  const order = detail.data.order;

  return (
    <div>
      <header className="customer-head">
        <div>
          <Link to="/customer/orders" className="small muted">
            ← {t('customer.orders')}
          </Link>
          <h1>
            {order.number} · {order.storeName}
          </h1>
        </div>
        <StatusPill status={order.status} />
      </header>

      <div className="customer-grid">
        <Card>
          <div className="eyebrow">{t('customer.items')}</div>
          {order.lines.map((line, index) => (
            <div key={`${line.name}-${index}`} className="row-between" style={{ paddingBlock: 6 }}>
              <span className="small">
                {line.name} × {minorToDecimalString(BigInt(line.qtyMilli), 3)} {line.unit}
              </span>
              <span className="mono small">{money(line.lineTotalMinor, order.currency, intlLocale)}</span>
            </div>
          ))}
          <div className="summary-row" style={{ marginBlockStart: 8 }}>
            <span className="muted">{t('store.subtotal')}</span>
            <span className="mono">{money(order.subtotalMinor, order.currency, intlLocale)}</span>
          </div>
          {BigInt(order.discountMinor) > 0n ? (
            <div className="summary-row">
              <span className="muted">{t('store.discount')}</span>
              <span className="mono">−{money(order.discountMinor, order.currency, intlLocale)}</span>
            </div>
          ) : null}
          {BigInt(order.deliveryFeeMinor) > 0n ? (
            <div className="summary-row">
              <span className="muted">{t('store.deliveryFee')}</span>
              <span className="mono">{money(order.deliveryFeeMinor, order.currency, intlLocale)}</span>
            </div>
          ) : null}
          <div className="summary-row total">
            <span>{t('store.total')}</span>
            <span className="mono">{money(order.totalMinor, order.currency, intlLocale)}</span>
          </div>
          <div className="row" style={{ gap: 8, marginBlockStart: 12 }}>
            <Badge tone={order.paymentStatus === 'paid' ? 'positive' : 'warning'}>
              {t('store.paymentStatus')}: {order.paymentStatus.replace(/_/g, ' ')}
            </Badge>
            <Badge>{t('store.fulfillmentStatus')}: {(order.fulfillmentStatus ?? '—').replace(/_/g, ' ')}</Badge>
          </div>
          {order.deliveryAddress ? (
            <p className="small muted" style={{ marginBlockStart: 8 }}>
              {Object.values(order.deliveryAddress).filter(Boolean).join(', ')}
            </p>
          ) : null}
          {order.customerNote ? <p className="small muted">{order.customerNote}</p> : null}
        </Card>

        <Card>
          <div className="eyebrow">{t('store.timeline')}</div>
          {order.history.length === 0 ? (
            <p className="small muted">—</p>
          ) : (
            <div className="timeline">
              {order.history.map((entry, index) => (
                <div key={`${entry.status}-${index}`} className="timeline-item">
                  <div>
                    <div className="small strong">{entry.status.replace(/_/g, ' ')}</div>
                    {entry.note ? <div className="tiny muted">{entry.note}</div> : null}
                    <div className="when">
                      {new Intl.DateTimeFormat(intlLocale, { dateStyle: 'medium', timeStyle: 'short' }).format(
                        new Date(entry.at),
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          {order.payments.length > 0 ? (
            <>
              <div className="eyebrow" style={{ marginBlockStart: 14 }}>
                {t('customer.paymentHistory')}
              </div>
              {order.payments.map((payment, index) => (
                <div key={index} className="row-between small">
                  <span>{payment.method}</span>
                  <span className="mono">{money(payment.amountMinor, payment.currency, intlLocale)}</span>
                </div>
              ))}
            </>
          ) : null}
        </Card>
      </div>

      <div className="row wrap" style={{ gap: 8, marginBlockStart: 16 }}>
        {order.storeSlug ? (
          <Link to={`/store/${order.storeSlug}`} className="btn">
            {t('customer.continueShopping')}
          </Link>
        ) : null}
        {order.canReorder ? (
          <Button variant="primary" disabled={busy} onClick={() => void reorder(order)}>
            {t('customer.reorder')}
          </Button>
        ) : null}
        {order.canCancel ? (
          <Button variant="danger" disabled={busy} onClick={() => void cancel()}>
            {t('store.cancelOrder')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function CustomerFavoritesPage() {
  const { locale, toast } = useApp();
  const { intlLocale } = useI18n();
  const t = storeTranslator(locale);
  const favorites = useLoader(
    () =>
      apiGet<{
        items: Array<{
          tenantId: string;
          storeName: string;
          storeSlug: string | null;
          productId: string;
          name: string;
          priceMinor: string;
          currency: string;
          imageUrl: string | null;
          available: boolean;
        }>;
      }>('/customer/favorites', { tenantId: null }),
    [],
  );

  async function remove(tenantId: string, productId: string) {
    try {
      await apiPost('/customer/favorites', { tenantId, productId, favorite: false }, { tenantId: null });
      favorites.reload();
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    }
  }

  return (
    <div>
      <PageHeader title={t('customer.favorites')} />
      {favorites.loading ? (
        <Spinner />
      ) : !favorites.data || favorites.data.items.length === 0 ? (
        <EmptyState icon="♥" title={t('customer.emptyFavorites')} />
      ) : (
        <div className="customer-grid">
          {favorites.data.items.map((item) => (
            <Card key={`${item.tenantId}-${item.productId}`}>
              <div className="row" style={{ gap: 12 }}>
                <div className="cart-thumb">
                  {item.imageUrl ? <img src={item.imageUrl} alt="" /> : item.name.slice(0, 1)}
                </div>
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="small strong truncate">{item.name}</div>
                  <div className="tiny muted">{item.storeName}</div>
                  <div className="mono small">{money(item.priceMinor, item.currency, intlLocale)}</div>
                </div>
              </div>
              <div className="row" style={{ gap: 6, marginBlockStart: 10 }}>
                {item.storeSlug ? (
                  <Link to={`/store/${item.storeSlug}/p/${item.productId}`} className="btn btn-ghost btn-sm">
                    {t('store.view')}
                  </Link>
                ) : null}
                <Button variant="ghost" size="sm" onClick={() => void remove(item.tenantId, item.productId)}>
                  {t('store.remove')}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export function CustomerAddressesPage() {
  const { locale, toast } = useApp();
  const t = storeTranslator(locale);
  const businesses = useLoader(() => apiGet<{ items: CustomerBusiness[] }>('/customer/businesses', { tenantId: null }), []);
  const [tenantId, setTenantId] = useState('');
  const activeTenant = tenantId || businesses.data?.items[0]?.tenantId || '';
  const addresses = useLoader(
    () =>
      activeTenant
        ? apiGet<{ items: AddressRow[] }>(`/customer/addresses?tenantId=${activeTenant}`, { tenantId: null })
        : Promise.resolve({ items: [] as AddressRow[] }),
    [activeTenant],
  );
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<AddressRow | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  function openForm(address: AddressRow | null) {
    setEditing(address);
    setForm(
      address
        ? {
            label: address.label ?? '',
            city: address.city ?? '',
            district: address.district ?? '',
            street: address.street ?? '',
            building: address.building ?? '',
            apartment: address.apartment ?? '',
            landmark: address.landmark ?? '',
            phone: address.phone ?? '',
            instructions: address.instructions ?? '',
          }
        : {},
    );
    setOpen(true);
  }

  async function save() {
    setBusy(true);
    try {
      const body = { tenantId: activeTenant, ...form, isDefault: addresses.data?.items.length === 0 };
      if (editing) await apiPatch(`/customer/addresses/${editing.id}`, body, { tenantId: null });
      else await apiPost('/customer/addresses', body, { tenantId: null });
      setOpen(false);
      addresses.reload();
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function remove(address: AddressRow) {
    if (!window.confirm(t('store.remove'))) return;
    try {
      await apiDelete(`/customer/addresses/${address.id}?tenantId=${activeTenant}`, { tenantId: null });
      addresses.reload();
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    }
  }

  return (
    <div>
      <PageHeader
        title={t('customer.addresses')}
        actions={
          activeTenant ? (
            <Button variant="primary" onClick={() => openForm(null)}>
              {t('customer.addAddress')}
            </Button>
          ) : null
        }
      />

      {businesses.data && businesses.data.items.length > 1 ? (
        <Field label={t('customer.store')} style={{ maxWidth: 320, marginBlockEnd: 12 }}>
          <select className="select" value={activeTenant} onChange={(event) => setTenantId(event.target.value)}>
            {businesses.data.items.map((business) => (
              <option key={business.tenantId} value={business.tenantId}>
                {business.name}
              </option>
            ))}
          </select>
        </Field>
      ) : null}

      {!activeTenant ? (
        <EmptyState icon="📍" title={t('customer.emptyAddresses')} hint={t('customer.noBusinesses')} />
      ) : addresses.loading ? (
        <Spinner />
      ) : !addresses.data || addresses.data.items.length === 0 ? (
        <EmptyState icon="📍" title={t('customer.emptyAddresses')} />
      ) : (
        <div className="customer-grid">
          {addresses.data.items.map((address) => (
            <div key={address.id} className="addr-card" data-default={address.isDefault}>
              <strong className="small">
                {address.label || address.city || address.street}
                {address.isDefault ? ` · ${t('customer.defaultAddress')}` : ''}
              </strong>
              <span className="muted">
                {[address.city, address.district, address.street, address.building, address.landmark]
                  .filter(Boolean)
                  .join(', ')}
              </span>
              {address.phone ? <span className="mono tiny">{address.phone}</span> : null}
              <div className="row" style={{ gap: 6, marginBlockStart: 6 }}>
                <Button variant="ghost" size="sm" onClick={() => openForm(address)}>
                  {t('customer.editAddress')}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void remove(address)}>
                  {t('store.remove')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? t('customer.editAddress') : t('customer.addAddress')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t('store.back')}
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              {t('customer.save')}
            </Button>
          </>
        }
      >
        <div className="sf-grid-2">
          {(
            [
              ['label', 'Label'],
              ['city', 'City'],
              ['district', 'District'],
              ['street', 'Street'],
              ['building', 'Building'],
              ['apartment', 'Apartment'],
              ['landmark', 'Landmark'],
              ['phone', 'Phone'],
            ] as const
          ).map(([key, label]) => (
            <Field key={key} label={label}>
              <Input
                value={form[key] ?? ''}
                onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))}
              />
            </Field>
          ))}
        </div>
        <Field label={t('store.instructions')}>
          <Textarea
            value={form.instructions ?? ''}
            onChange={(event) => setForm((current) => ({ ...current, instructions: event.target.value }))}
            rows={2}
          />
        </Field>
      </Modal>
    </div>
  );
}

export function CustomerNotificationsPage() {
  const { locale, toast } = useApp();
  const { intlLocale } = useI18n();
  const t = storeTranslator(locale);
  const notifications = useLoader(
    () =>
      apiGet<{
        items: Array<{ id: string; storeName: string; kind: string; title: string; body: string | null; readAt: string | null; createdAt: string }>;
      }>('/customer/notifications', { tenantId: null }),
    [],
  );

  async function markAll() {
    try {
      await apiPost('/customer/notifications/read', {}, { tenantId: null });
      notifications.reload();
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    }
  }

  return (
    <div>
      <PageHeader
        title={t('customer.notifications')}
        actions={
          <Button variant="ghost" onClick={() => void markAll()}>
            {t('customer.markRead')}
          </Button>
        }
      />
      {notifications.loading ? (
        <Spinner />
      ) : !notifications.data || notifications.data.items.length === 0 ? (
        <EmptyState icon="🔔" title={t('customer.noNotifications')} />
      ) : (
        <Card>
          {notifications.data.items.map((item) => (
            <div key={item.id} className="order-row">
              <div>
                <div className="small strong">
                  {item.title} {item.readAt ? null : <Badge tone="accent">●</Badge>}
                </div>
                <div className="meta">
                  {item.storeName} · {item.kind.replace(/_/g, ' ')}
                </div>
                {item.body ? <div className="tiny muted">{item.body}</div> : null}
              </div>
              <span className="tiny faint">
                {new Intl.DateTimeFormat(intlLocale, { dateStyle: 'short', timeStyle: 'short' }).format(
                  new Date(item.createdAt),
                )}
              </span>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}

export function CustomerSupportPage() {
  const { locale, toast } = useApp();
  const t = storeTranslator(locale);
  const businesses = useLoader(() => apiGet<{ items: CustomerBusiness[] }>('/customer/businesses', { tenantId: null }), []);
  const requests = useLoader(
    () =>
      apiGet<{ items: Array<{ id: string; storeName: string; subject: string; message: string; status: string; createdAt: string }> }>(
        '/customer/support',
        { tenantId: null },
      ),
    [],
  );
  const [tenantId, setTenantId] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const activeTenant = tenantId || businesses.data?.items[0]?.tenantId || '';

  async function send() {
    if (!activeTenant || !subject.trim() || !message.trim()) return;
    setBusy(true);
    try {
      await apiPost('/customer/support', { tenantId: activeTenant, subject, message }, { tenantId: null });
      setSubject('');
      setMessage('');
      toast('success', t('customer.send'));
      requests.reload();
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader title={t('customer.support')} />
      <div className="customer-grid">
        <Card>
          <div className="stack">
            <Field label={t('customer.store')}>
              <select className="select" value={activeTenant} onChange={(event) => setTenantId(event.target.value)}>
                {(businesses.data?.items ?? []).map((business) => (
                  <option key={business.tenantId} value={business.tenantId}>
                    {business.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('customer.subject')}>
              <Input value={subject} onChange={(event) => setSubject(event.target.value)} />
            </Field>
            <Field label={t('customer.message')}>
              <Textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={4} />
            </Field>
            <Button variant="primary" disabled={busy || !activeTenant} onClick={() => void send()}>
              {t('customer.send')}
            </Button>
          </div>
        </Card>
        <Card>
          <div className="eyebrow">{t('customer.support')}</div>
          {requests.loading ? (
            <Spinner />
          ) : !requests.data || requests.data.items.length === 0 ? (
            <p className="small muted">—</p>
          ) : (
            requests.data.items.map((item) => (
              <div key={item.id} className="order-row">
                <div>
                  <div className="small strong">{item.subject}</div>
                  <div className="meta">{item.storeName}</div>
                  <div className="tiny muted">{item.message}</div>
                </div>
                <Badge tone={item.status === 'open' ? 'warning' : 'positive'}>{item.status}</Badge>
              </div>
            ))
          )}
        </Card>
      </div>
    </div>
  );
}

export function CustomerSettingsPage() {
  const { me, locale, setLocale, toast, refresh } = useApp();
  const { t: appT } = useI18n();
  const t = storeTranslator(locale);
  const [fullName, setFullName] = useState(me?.user.fullName ?? '');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await apiPatch('/customer/profile', { fullName, phone }, { tenantId: null });
      await refresh();
      toast('success', t('customer.profileSaved'));
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader title={t('customer.settings')} />
      <Card style={{ maxWidth: 520 }}>
        <div className="stack">
          <Field label={t('customer.fullName')}>
            <Input value={fullName} onChange={(event) => setFullName(event.target.value)} />
          </Field>
          <Field label={t('customer.phone')}>
            <Input value={phone} onChange={(event) => setPhone(event.target.value)} inputMode="tel" />
          </Field>
          <Field label={appT('auth.email')}>
            <Input value={me?.user.email ?? ''} readOnly disabled />
          </Field>
          <Field label={appT('common.language')}>
            <select className="select" value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
              {LOCALES.map((code) => (
                <option key={code} value={code}>
                  {LOCALE_LABELS[code].native}
                </option>
              ))}
            </select>
          </Field>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>
            {t('customer.save')}
          </Button>
        </div>
      </Card>
    </div>
  );
}
