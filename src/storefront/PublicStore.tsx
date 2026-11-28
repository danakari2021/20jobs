import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { PublicOrder, PublicProduct } from '../../shared/storefront';
import type { CurrencyCode } from '../../shared/currency';
import { formatMinor, minorToDecimalString } from '../../shared/money';
import { Button, Field, Input, Textarea } from '../components/ui';
import {
  StoreApiError,
  addToCart,
  bookAppointment,
  cancelOrder,
  checkout,
  fetchCart,
  loadCatalog,
  loadProduct,
  removeCartItem,
  requestQuote,
  storeAddresses,
  trackOrder,
  updateCart,
  updateCartItem,
} from './api';
import { ProductCard, QtyStepper, StatusPill, StoreMoney, StoreProvider, useStore } from './StoreShell';

const qtyToNumber = (qtyMilli: string) => Number(minorToDecimalString(BigInt(qtyMilli), 3));

/* ------------------------------------------------------------------ */
/* home                                                               */
/* ------------------------------------------------------------------ */

function StoreHome() {
  const { slug, store, promotions, t } = useStore();
  const [params] = useSearchParams();
  const category = params.get('category') ?? undefined;
  const search = params.get('search') ?? undefined;

  const [catalog, setCatalog] = useState<PublicProduct[]>([]);
  const [featured, setFeatured] = useState<PublicProduct[]>([]);
  const [popular, setPopular] = useState<PublicProduct[]>([]);
  const [services, setServices] = useState<PublicProduct[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    loadCatalog(slug, { category, search, limit: 60 })
      .then((result) => alive && setCatalog(result.items))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [slug, category, search]);

  useEffect(() => {
    let alive = true;
    void loadCatalog(slug, { featured: true, limit: 8 }).then((result) => alive && setFeatured(result.items));
    void loadCatalog(slug, { sort: 'popular', limit: 8 }).then((result) => alive && setPopular(result.items));
    void loadCatalog(slug, { kind: 'service', limit: 8 }).then((result) => alive && setServices(result.items));
    return () => {
      alive = false;
    };
  }, [slug]);

  const banners = promotions.filter((promotion) => promotion.kind === 'banner');
  const offers = promotions.filter((promotion) => promotion.kind !== 'banner');
  const sections = store.sections.filter((section) => section.visible);
  const has = (key: string) => sections.some((section) => section.key === key);

  const newest = useMemo(() => [...catalog].slice(0, 8), [catalog]);
  const gridClass = store.layout === 'list' ? 'product-grid as-list' : 'product-grid';

  return (
    <div className="store-container" style={{ paddingBlockEnd: 10 }}>
      {has('cover') ? (
        <section className="store-hero">
          {store.coverUrl ? <img className="store-hero-cover" src={store.coverUrl} alt="" /> : null}
          <div className="store-hero-body">
            <span className="store-hero-logo">
              {store.logoUrl ? <img src={store.logoUrl} alt="" /> : store.name.slice(0, 2).toUpperCase()}
            </span>
            <div>
              <h1>{store.name}</h1>
              {store.tagline ? <p>{store.tagline}</p> : null}
              <div className="row" style={{ gap: 8, marginBlockStart: 10 }}>
                <span className={`badge ${store.acceptingOrders ? 'badge-positive' : 'badge-warning'}`}>
                  {store.acceptingOrders ? t('store.openForOrders') : t('store.closedOrdering')}
                </span>
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {!store.acceptingOrders ? (
        <div className="glass card" style={{ marginBlockStart: 16 }} role="status">
          <strong>{t('store.closedOrdering')}</strong>
        </div>
      ) : null}

      {has('welcome') && store.description ? (
        <section className="store-section">
          <div className="glass card">
            <div className="eyebrow">{store.name}</div>
            <p style={{ marginBlockStart: 6, lineHeight: 1.65 }}>{store.description}</p>
          </div>
        </section>
      ) : null}

      {has('banners') && banners.length > 0 ? (
        <section className="store-section">
          <div className="store-banners">
            {banners.map((banner) => (
              <article key={banner.id} className="store-banner">
                {banner.imageUrl ? <img src={banner.imageUrl} alt="" loading="lazy" /> : null}
                <strong>{banner.title}</strong>
                {banner.subtitle ? <span>{banner.subtitle}</span> : null}
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {has('categories') && store.categories.length > 0 ? (
        <section className="store-section">
          <div className="store-section-head">
            <h2>{t('store.categories')}</h2>
          </div>
          <div className="store-category-grid">
            {store.categories.map((categoryItem) => (
              <Link
                key={categoryItem.id}
                to={`/store/${slug}?category=${categoryItem.id}`}
                className="store-category-card"
              >
                <strong>{categoryItem.name}</strong>
                <span>{categoryItem.count}</span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {has('featured') && featured.length > 0 ? (
        <section className="store-section">
          <div className="store-section-head">
            <h2>{t('store.featured')}</h2>
          </div>
          <div className={gridClass}>
            {featured.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        </section>
      ) : null}

      {has('popular') && popular.length > 0 ? (
        <section className="store-section">
          <div className="store-section-head">
            <h2>{t('store.popular')}</h2>
          </div>
          <div className={gridClass}>
            {popular.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        </section>
      ) : null}

      {has('newArrivals') && newest.length > 0 ? (
        <section className="store-section">
          <div className="store-section-head">
            <h2>{search ? `“${search}”` : category ? store.categories.find((item) => item.id === category)?.name ?? t('store.newArrivals') : t('store.newArrivals')}</h2>
            <span className="small muted">{catalog.length}</span>
          </div>
          {loading ? (
            <div className="product-grid">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="product-card" style={{ minHeight: 220, opacity: 0.5 }} />
              ))}
            </div>
          ) : catalog.length === 0 ? (
            <div className="glass card">{t('store.empty')}</div>
          ) : (
            <div className={gridClass}>
              {catalog.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          )}
        </section>
      ) : null}

      {has('services') && services.length > 0 ? (
        <section className="store-section">
          <div className="store-section-head">
            <h2>{t('store.services')}</h2>
          </div>
          <div className={store.layout === 'list' ? 'product-grid as-list' : 'product-grid compact'}>
            {services.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        </section>
      ) : null}

      {has('offers') && offers.length > 0 ? (
        <section className="store-section">
          <div className="store-section-head">
            <h2>{t('store.offers')}</h2>
          </div>
          <div className="store-banners">
            {offers.map((offer) => (
              <article key={offer.id} className="store-banner">
                <strong>{offer.title}</strong>
                {offer.subtitle ? <span>{offer.subtitle}</span> : null}
                {offer.code ? (
                  <span className="mono" style={{ marginBlockStart: 6 }}>
                    {offer.code}
                  </span>
                ) : null}
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {(has('hours') || has('delivery') || has('contact')) && (
        <section className="store-section">
          <div className="sf-grid-3">
            {has('hours') && Object.keys(store.workingHours).length > 0 ? (
              <div className="glass card">
                <div className="eyebrow">{t('store.hours')}</div>
                {Object.entries(store.workingHours).map(([day, hours]) => (
                  <div key={day} className="row-between small">
                    <span style={{ textTransform: 'capitalize' }}>{day}</span>
                    <span className="muted">{hours}</span>
                  </div>
                ))}
              </div>
            ) : null}
            {has('delivery') ? (
              <div className="glass card">
                <div className="eyebrow">{t('store.deliveryInfo')}</div>
                {store.fulfillment.pickup.enabled ? (
                  <p className="small">
                    {t('store.pickup')}
                    {store.fulfillment.pickup.location ? ` — ${store.fulfillment.pickup.location}` : ''}
                  </p>
                ) : null}
                {store.fulfillment.delivery.enabled ? (
                  <div className="small">
                    {store.fulfillment.delivery.zones.map((zone) => (
                      <div key={zone.id} className="row-between">
                        <span>{zone.name}</span>
                        <span className="muted">
                          {BigInt(zone.feeMinor) === 0n ? '—' : <StoreMoney minor={zone.feeMinor} currency={store.baseCurrency} />}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
            {has('contact') ? (
              <div className="glass card">
                <div className="eyebrow">{t('store.contact')}</div>
                {store.contact.phone ? <a href={`tel:${store.contact.phone}`}>{store.contact.phone}</a> : null}
                {store.contact.email ? <a href={`mailto:${store.contact.email}`}>{store.contact.email}</a> : null}
                {store.contact.address ? <p className="small muted">{store.contact.address}</p> : null}
              </div>
            ) : null}
          </div>
        </section>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* product detail                                                     */
/* ------------------------------------------------------------------ */

function StoreProduct() {
  const { slug, store, staff, t, setCart, signedIn } = useStore();
  const { productId } = useParams();
  const navigate = useNavigate();
  const [product, setProduct] = useState<PublicProduct | null>(null);
  const [related, setRelated] = useState<PublicProduct[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [activeImage, setActiveImage] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [bookDate, setBookDate] = useState(() => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));
  const [bookTime, setBookTime] = useState('10:00');
  const [staffId, setStaffId] = useState('');
  const [bookName, setBookName] = useState('');
  const [bookPhone, setBookPhone] = useState('');
  const [booking, setBooking] = useState<{ startsAt: string; serviceName: string } | null>(null);

  const [quoteName, setQuoteName] = useState('');
  const [quotePhone, setQuotePhone] = useState('');
  const [quoteWidth, setQuoteWidth] = useState('');
  const [quoteHeight, setQuoteHeight] = useState('');
  const [quoteMaterial, setQuoteMaterial] = useState('');
  const [quoteQty, setQuoteQty] = useState('1');
  const [quoteNotes, setQuoteNotes] = useState('');
  const [quoteFile, setQuoteFile] = useState('');
  const [quoteRef, setQuoteRef] = useState<string | null>(null);

  useEffect(() => {
    if (!productId) return;
    let alive = true;
    setError(null);
    loadProduct(slug, productId)
      .then((result) => {
        if (!alive) return;
        setProduct(result.product);
        setRelated(result.related);
        setActiveImage(0);
      })
      .catch((caught) => alive && setError(caught instanceof Error ? caught.message : t('store.unavailable')));
    return () => {
      alive = false;
    };
  }, [slug, productId, t]);

  if (error) {
    return (
      <div className="store-container" style={{ paddingBlock: 40 }}>
        <div className="glass card">
          <p>{error}</p>
          <Link to={`/store/${slug}`} className="btn" style={{ marginBlockStart: 10 }}>
            {t('store.continue')}
          </Link>
        </div>
      </div>
    );
  }
  if (!product) {
    return <div className="store-container" style={{ paddingBlock: 40 }}>…</div>;
  }

  const images = product.images.length > 0 ? product.images : product.imageUrl ? [product.imageUrl] : [];
  const canBook = product.kind === 'service' && store.modes.includes('SERVICE_BOOKING');
  const canQuote = store.modes.includes('QUOTE_REQUEST');

  async function add() {
    if (!product) return;
    setBusy(true);
    try {
      const cart = await addToCart(slug, product.id, String(qty));
      setCart(cart);
      setNotice(t('store.added'));
      window.setTimeout(() => setNotice(null), 2000);
    } catch (caught) {
      setNotice(caught instanceof StoreApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function submitBooking(event: React.FormEvent) {
    event.preventDefault();
    if (!product) return;
    setError(null);
    try {
      const startsAt = new Date(`${bookDate}T${bookTime}:00`).toISOString();
      const result = await bookAppointment(slug, {
        productId: product.id,
        name: bookName.trim(),
        phone: bookPhone.trim(),
        staffId: staffId || null,
        startsAt,
        notes: undefined,
      });
      setBooking({ startsAt: result.startsAt, serviceName: result.serviceName });
    } catch (caught) {
      setError(caught instanceof StoreApiError ? caught.message : t('state.error'));
    }
  }

  async function submitQuote(event: React.FormEvent) {
    event.preventDefault();
    if (!product) return;
    setError(null);
    try {
      const result = await requestQuote(slug, {
        productId: product.id,
        name: quoteName.trim(),
        phone: quotePhone.trim(),
        details: {
          width: quoteWidth,
          height: quoteHeight,
          material: quoteMaterial,
          quantity: quoteQty,
          fileLink: quoteFile,
        },
        notes: quoteNotes,
      });
      setQuoteRef(result.reference);
    } catch (caught) {
      setError(caught instanceof StoreApiError ? caught.message : t('state.error'));
    }
  }

  const specs = Object.entries(product.attributes).filter(([, value]) => String(value).length > 0);

  return (
    <div className="store-container">
      <nav className="small muted" style={{ marginBlock: 14 }}>
        <Link to={`/store/${slug}`}>{store.name}</Link> / {product.name}
      </nav>

      <div className="product-detail">
        <div>
          <div className="gallery-main" onClick={() => images.length > 0 && setZoom(true)} role="presentation">
            {images[activeImage] ? (
              <img src={images[activeImage]} alt={product.name} />
            ) : (
              <span className="placeholder" aria-hidden>
                {product.name.slice(0, 1).toUpperCase()}
              </span>
            )}
          </div>
          {images.length > 1 ? (
            <div className="gallery-thumbs">
              {images.map((image, index) => (
                <button
                  key={image}
                  type="button"
                  data-active={index === activeImage}
                  onClick={() => setActiveImage(index)}
                  aria-label={`${product.name} ${index + 1}`}
                >
                  <img src={image} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="detail-panel">
          <h1>{product.name}</h1>
          {product.categoryName ? <div className="small muted">{product.categoryName}</div> : null}
          <div className="detail-price">
            <span className="now">
              <StoreMoney minor={product.priceMinor} currency={product.currency} />
            </span>
            {product.compareAtMinor && BigInt(product.compareAtMinor) > BigInt(product.priceMinor) ? (
              <span className="was">
                <StoreMoney minor={product.compareAtMinor} currency={product.currency} />
              </span>
            ) : null}
            <span className="small muted">/ {product.unit}</span>
          </div>
          <div className="row" style={{ gap: 8, marginBlockEnd: 12 }}>
            {product.available ? (
              <span className="badge badge-positive">{t('store.available')}</span>
            ) : (
              <span className="badge badge-danger">{t('store.outOfStock')}</span>
            )}
            {product.qtyMilli ? (
              <span className="badge">
                {t('store.onlyLeft', { qty: minorToDecimalString(BigInt(product.qtyMilli), 3) })}
              </span>
            ) : null}
          </div>
          {product.description ? <p className="detail-desc">{product.description}</p> : null}

          <div className="row wrap" style={{ gap: 10, marginBlock: 16, alignItems: 'center' }}>
            <QtyStepper value={qty} onChange={setQty} ariaLabel={t('store.quantity')} />
            <Button variant="primary" disabled={busy || !product.available} onClick={() => void add()}>
              {t('store.addToCart')}
            </Button>
            <Button
              variant="ghost"
              disabled={busy || !product.available}
              onClick={async () => {
                await add();
                navigate(`/store/${slug}/cart`);
              }}
            >
              {t('store.viewCart')}
            </Button>
          </div>
          {notice ? <div className="badge badge-accent">{notice}</div> : null}
          {!signedIn ? (
            <p className="small muted">
              <Link to={`/login?next=${encodeURIComponent(`/store/${slug}/p/${product.id}`)}`}>{t('store.login')}</Link>{' '}
              {t('customer.signInPrompt')}
            </p>
          ) : null}

          {specs.length > 0 ? (
            <>
              <h3 style={{ fontSize: 15, marginBlockStart: 18 }}>{t('store.specs')}</h3>
              <table className="spec-table">
                <tbody>
                  {specs.map(([key, value]) => (
                    <tr key={key}>
                      <td>{key.replace(/([A-Z])/g, ' $1')}</td>
                      <td>{String(value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : null}

          {canBook ? (
            <section className="glass card" style={{ marginBlockStart: 18 }}>
              <h3 style={{ fontSize: 15, marginBlockEnd: 10 }}>{t('store.book')}</h3>
              {booking ? (
                <div className="badge badge-positive">
                  {t('store.booked')} ·{' '}
                  {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
                    new Date(booking.startsAt),
                  )}
                </div>
              ) : (
                <form onSubmit={submitBooking} className="stack">
                  <div className="sf-grid-2">
                    <Field label={t('store.date')}>
                      <Input type="date" value={bookDate} min={new Date().toISOString().slice(0, 10)} onChange={(event) => setBookDate(event.target.value)} required />
                    </Field>
                    <Field label={t('store.time')}>
                      <Input type="time" value={bookTime} onChange={(event) => setBookTime(event.target.value)} required />
                    </Field>
                    {staff.length > 0 ? (
                      <Field label={t('store.staff')}>
                        <select className="select" value={staffId} onChange={(event) => setStaffId(event.target.value)}>
                          <option value="">{t('store.anyStaff')}</option>
                          {staff.map((member) => (
                            <option key={member.id} value={member.id}>
                              {member.name}
                            </option>
                          ))}
                        </select>
                      </Field>
                    ) : null}
                    <Field label={t('store.name')}>
                      <Input value={bookName} onChange={(event) => setBookName(event.target.value)} required />
                    </Field>
                    <Field label={t('store.phone')}>
                      <Input value={bookPhone} onChange={(event) => setBookPhone(event.target.value)} required inputMode="tel" />
                    </Field>
                  </div>
                  <Button variant="primary" type="submit">
                    {t('store.book')}
                  </Button>
                </form>
              )}
            </section>
          ) : null}

          {canQuote ? (
            <section className="glass card" style={{ marginBlockStart: 18 }}>
              <h3 style={{ fontSize: 15, marginBlockEnd: 10 }}>{t('store.quote')}</h3>
              {quoteRef ? (
                <div className="badge badge-positive">
                  {t('store.quoteSent')} · {quoteRef}
                </div>
              ) : (
                <form onSubmit={submitQuote} className="stack">
                  <div className="sf-grid-2">
                    <Field label={t('store.name')}>
                      <Input value={quoteName} onChange={(event) => setQuoteName(event.target.value)} required />
                    </Field>
                    <Field label={t('store.phone')}>
                      <Input value={quotePhone} onChange={(event) => setQuotePhone(event.target.value)} required inputMode="tel" />
                    </Field>
                    <Field label={t('store.quantityLabel')}>
                      <Input value={quoteQty} onChange={(event) => setQuoteQty(event.target.value)} inputMode="decimal" />
                    </Field>
                    <Field label="Width">
                      <Input value={quoteWidth} onChange={(event) => setQuoteWidth(event.target.value)} />
                    </Field>
                    <Field label="Height">
                      <Input value={quoteHeight} onChange={(event) => setQuoteHeight(event.target.value)} />
                    </Field>
                    <Field label="Material">
                      <Input value={quoteMaterial} onChange={(event) => setQuoteMaterial(event.target.value)} />
                    </Field>
                  </div>
                  <Field label={t('store.details')} hint="Share a link to your artwork or reference files.">
                    <Input value={quoteFile} onChange={(event) => setQuoteFile(event.target.value)} placeholder="https://…" />
                  </Field>
                  <Field label={t('store.notes')}>
                    <Textarea value={quoteNotes} onChange={(event) => setQuoteNotes(event.target.value)} rows={3} />
                  </Field>
                  <Button variant="primary" type="submit">
                    {t('store.quote')}
                  </Button>
                </form>
              )}
            </section>
          ) : null}

          {error ? <div className="error-text" style={{ marginBlockStart: 10 }}>{error}</div> : null}
        </div>
      </div>

      {related.length > 0 ? (
        <section className="store-section">
          <div className="store-section-head">
            <h2>{t('store.related')}</h2>
          </div>
          <div className="product-grid compact">
            {related.map((item) => (
              <ProductCard key={item.id} product={item} />
            ))}
          </div>
        </section>
      ) : null}

      {zoom && images[activeImage] ? (
        <div className="zoom-overlay" onClick={() => setZoom(false)} role="presentation">
          <img src={images[activeImage]} alt={product.name} />
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* cart                                                               */
/* ------------------------------------------------------------------ */

function StoreCart() {
  const { slug, store, t, cart, setCart, refreshCart } = useStore();
  const navigate = useNavigate();
  const [coupon, setCoupon] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void refreshCart().catch(() => undefined);
  }, [refreshCart]);

  if (!cart) return <div className="store-container" style={{ paddingBlock: 40 }}>…</div>;
  const currency = cart.currency as CurrencyCode;

  async function changeQty(itemId: string, qty: number) {
    setBusy(true);
    try {
      const next = await updateCartItem(slug, itemId, { qty: String(qty) });
      setCart(next);
    } catch (caught) {
      setError(caught instanceof StoreApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  async function remove(itemId: string) {
    setBusy(true);
    try {
      const next = await removeCartItem(slug, itemId);
      setCart(next);
    } finally {
      setBusy(false);
    }
  }

  async function applyCoupon() {
    setBusy(true);
    try {
      const next = await updateCart(slug, { couponCode: coupon.trim() || null });
      setCart(next);
    } finally {
      setBusy(false);
    }
  }

  async function setMode(mode: 'pickup' | 'delivery') {
    const next = await updateCart(slug, { fulfillmentMode: mode });
    setCart(next);
  }

  async function setZone(zoneId: string) {
    const next = await updateCart(slug, { zoneId: zoneId || null });
    setCart(next);
  }

  if (cart.lines.length === 0) {
    return (
      <div className="store-container" style={{ paddingBlock: 50, textAlign: 'center' }}>
        <div style={{ fontSize: 40 }} aria-hidden>
          🛒
        </div>
        <h1 style={{ fontSize: 22, marginBlock: 8 }}>{t('store.cartEmpty')}</h1>
        <Link to={`/store/${slug}`} className="btn btn-primary">
          {t('store.continue')}
        </Link>
      </div>
    );
  }

  return (
    <div className="store-container">
      <h1 style={{ fontSize: 24, marginBlockStart: 18 }}>{t('store.cart')}</h1>
      <div className="cart-layout">
        <div className="glass card">
          {cart.lines.map((line) => (
            <div key={line.id} className="cart-line">
              <Link to={`/store/${slug}/p/${line.productId}`} className="cart-thumb">
                {line.imageUrl ? <img src={line.imageUrl} alt="" loading="lazy" /> : line.name.slice(0, 1)}
              </Link>
              <div style={{ minWidth: 0 }}>
                <Link to={`/store/${slug}/p/${line.productId}`} className="strong small">
                  {line.name}
                </Link>
                <div className="tiny muted">
                  <StoreMoney minor={line.unitPriceMinor} currency={cart.currency} /> / {line.unit}
                </div>
                {line.priceChanged ? <div className="tiny" style={{ color: 'var(--warning)' }}>{t('store.priceChanged')}</div> : null}
                {!line.available ? <div className="tiny" style={{ color: 'var(--danger)' }}>{t('store.outOfStock')}</div> : null}
                <div className="line-actions" style={{ marginBlockStart: 8 }}>
                  <QtyStepper
                    value={qtyToNumber(line.qtyMilli)}
                    min={1}
                    disabled={busy}
                    ariaLabel={t('store.quantity')}
                    onChange={(value) => void changeQty(line.id, value)}
                  />
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => void remove(line.id)}>
                    {t('store.remove')}
                  </Button>
                </div>
              </div>
              <div className="strong" style={{ textAlign: 'end' }}>
                <StoreMoney minor={line.lineTotalMinor} currency={cart.currency} />
              </div>
            </div>
          ))}
        </div>

        <aside className="glass card summary-card">
          <div className="coupon-row">
            <Input
              value={coupon}
              onChange={(event) => setCoupon(event.target.value)}
              placeholder={t('store.coupon')}
              aria-label={t('store.coupon')}
            />
            <Button variant="ghost" disabled={busy} onClick={() => void applyCoupon()}>
              {t('store.apply')}
            </Button>
          </div>
          {cart.coupon ? (
            <div className="badge badge-positive">
              {cart.coupon.code} · {cart.coupon.title}
            </div>
          ) : null}
          {cart.couponError ? <div className="error-text">{t('store.couponInvalid')}</div> : null}

          {store.fulfillment.pickup.enabled && store.fulfillment.delivery.enabled ? (
            <div className="choice-row" style={{ marginBlock: 12 }}>
              <button
                type="button"
                className="choice"
                data-active={cart.fulfillmentMode === 'pickup'}
                onClick={() => void setMode('pickup')}
              >
                <strong>{t('store.pickup')}</strong>
                {store.fulfillment.pickup.location ? <span>{store.fulfillment.pickup.location}</span> : null}
              </button>
              <button
                type="button"
                className="choice"
                data-active={cart.fulfillmentMode === 'delivery'}
                onClick={() => void setMode('delivery')}
              >
                <strong>{t('store.deliveryMethod')}</strong>
                <span>{t('store.zone')}</span>
              </button>
            </div>
          ) : null}

          {cart.fulfillmentMode === 'delivery' && store.fulfillment.delivery.enabled ? (
            <Field label={t('store.zone')}>
              <select
                className="select"
                value={cart.zoneId ?? ''}
                onChange={(event) => void setZone(event.target.value)}
              >
                <option value="">{t('store.selectZone')}</option>
                {store.fulfillment.delivery.zones.map((zone) => (
                  <option key={zone.id} value={zone.id}>
                    {zone.name} — {formatMinor(BigInt(zone.feeMinor), store.baseCurrency as CurrencyCode)}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}

          <div className="summary-row">
            <span className="muted">{t('store.subtotal')}</span>
            <StoreMoney minor={cart.subtotalMinor} currency={cart.currency} />
          </div>
          {BigInt(cart.discountMinor) > 0n ? (
            <div className="summary-row">
              <span className="muted">{t('store.discount')}</span>
              <span className="mono">−<StoreMoney minor={cart.discountMinor} currency={cart.currency} /></span>
            </div>
          ) : null}
          {BigInt(cart.deliveryFeeMinor) > 0n ? (
            <div className="summary-row">
              <span className="muted">{t('store.deliveryFee')}</span>
              <StoreMoney minor={cart.deliveryFeeMinor} currency={cart.currency} />
            </div>
          ) : null}
          <div className="summary-row total">
            <span>{t('store.total')}</span>
            <span className="mono">{formatMinor(BigInt(cart.totalMinor), currency)}</span>
          </div>
          {error ? <div className="error-text">{error}</div> : null}
          <Button
            variant="primary"
            block
            style={{ marginBlockStart: 12 }}
            disabled={!store.acceptingOrders || cart.lines.some((line) => !line.available)}
            onClick={() => navigate(`/store/${slug}/checkout`)}
          >
            {store.acceptingOrders ? t('store.checkout') : t('store.closedOrdering')}
          </Button>
          <Link to={`/store/${slug}`} className="btn btn-ghost btn-block" style={{ marginBlockStart: 8 }}>
            {t('store.continue')}
          </Link>
        </aside>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* checkout                                                           */
/* ------------------------------------------------------------------ */

interface SavedAddress {
  id: string;
  label: string | null;
  city: string | null;
  district: string | null;
  street: string | null;
  building: string | null;
  landmark: string | null;
  phone: string | null;
  instructions: string | null;
  isDefault: boolean;
}

function StoreCheckout() {
  const { slug, store, t, cart, setCart, signedIn } = useStore();
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [mode, setMode] = useState<'pickup' | 'delivery'>('pickup');
  const [zoneId, setZoneId] = useState('');
  const [address, setAddress] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const [payment, setPayment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [priceChanges, setPriceChanges] = useState<Array<{ name: string; fromMinor: string; toMinor: string }>>([]);
  const [acceptPrices, setAcceptPrices] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<SavedAddress[]>([]);
  const idempotencyKey = useRef(`chk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

  useEffect(() => {
    void fetchCart(slug).then(setCart).catch(() => undefined);
  }, [slug, setCart]);

  useEffect(() => {
    if (!cart) return;
    setMode(cart.fulfillmentMode);
    setZoneId(cart.zoneId ?? '');
  }, [cart]);

  useEffect(() => {
    if (!cart || !payment) {
      const first = store.paymentMethods[0];
      if (first) setPayment(first.key);
    }
  }, [cart, payment, store.paymentMethods]);

  useEffect(() => {
    if (!signedIn) return;
    void storeAddresses(slug)
      .then((result) => setSaved(result.items))
      .catch(() => undefined);
  }, [signedIn, slug]);

  if (!cart || cart.lines.length === 0) {
    return (
      <div className="store-container" style={{ paddingBlock: 40, textAlign: 'center' }}>
        <h1 style={{ fontSize: 20 }}>{t('store.cartEmpty')}</h1>
        <Link to={`/store/${slug}`} className="btn btn-primary" style={{ marginBlockStart: 12 }}>
          {t('store.continue')}
        </Link>
      </div>
    );
  }

  const currency = cart.currency as CurrencyCode;
  const steps = [t('store.review'), t('store.detailsTitle'), t('store.payment'), t('store.confirm')];

  function validateDetails(): boolean {
    if (!signedIn && (!name.trim() || !phone.trim())) {
      setError(t('store.required'));
      return false;
    }
    if (mode === 'delivery' && !address.street?.trim() && !address.landmark?.trim()) {
      setError(t('store.required'));
      return false;
    }
    setError(null);
    return true;
  }

  async function placeOrder() {
    setBusy(true);
    setError(null);
    try {
      const result = await checkout(slug, {
        guest: signedIn ? undefined : { name: name.trim(), phone: phone.trim(), email: email.trim() || undefined },
        fulfillmentMode: mode,
        zoneId: zoneId || null,
        address: mode === 'delivery' ? address : null,
        paymentMethod: payment,
        notes: notes.trim() || undefined,
        acceptPriceChanges: acceptPrices,
        idempotencyKey: idempotencyKey.current,
      });
      try {
        localStorage.removeItem(`erp.cart.${slug}`);
      } catch {
        /* ignore */
      }
      navigate(`/store/${slug}/order/${result.token}`, { replace: true });
    } catch (caught) {
      if (caught instanceof StoreApiError && caught.code === 'PRICE_CHANGED') {
        const details = caught.details as { changes?: Array<{ name: string; fromMinor: string; toMinor: string }> } | null;
        setPriceChanges(details?.changes ?? []);
        setError(t('store.priceChanged'));
        void fetchCart(slug).then(setCart).catch(() => undefined);
      } else {
        setError(caught instanceof Error ? caught.message : t('state.error'));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="store-container">
      <h1 style={{ fontSize: 24, marginBlockStart: 18 }}>{t('store.checkout')}</h1>
      <div className="checkout-steps">
        {steps.map((label, index) => (
          <div key={label} className="checkout-step" data-active={step === index + 1} data-done={step > index + 1}>
            <span className="mono">{index + 1}</span>
            <span>{label}</span>
          </div>
        ))}
      </div>

      <div className="checkout-grid">
        <div className="glass card">
          {step === 1 ? (
            <div className="stack">
              {cart.lines.map((line) => (
                <div key={line.id} className="row-between" style={{ paddingBlock: 6 }}>
                  <span className="small">
                    {line.name} × {minorToDecimalString(BigInt(line.qtyMilli), 3)} {line.unit}
                  </span>
                  <StoreMoney minor={line.lineTotalMinor} currency={cart.currency} />
                </div>
              ))}
              <div className="row" style={{ justifyContent: 'flex-end', marginBlockStart: 10 }}>
                <Button variant="primary" onClick={() => setStep(2)}>
                  {t('store.next')}
                </Button>
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="stack">
              {!signedIn ? (
                <div className="sf-grid-2">
                  <Field label={t('store.name')}>
                    <Input value={name} onChange={(event) => setName(event.target.value)} required />
                  </Field>
                  <Field label={t('store.phone')}>
                    <Input value={phone} onChange={(event) => setPhone(event.target.value)} inputMode="tel" required />
                  </Field>
                  <Field label={t('store.email')}>
                    <Input value={email} onChange={(event) => setEmail(event.target.value)} type="email" />
                  </Field>
                </div>
              ) : (
                <div className="badge badge-positive">{t('store.account')}</div>
              )}

              {store.fulfillment.pickup.enabled && store.fulfillment.delivery.enabled ? (
                <div className="choice-row">
                  <button type="button" className="choice" data-active={mode === 'pickup'} onClick={() => setMode('pickup')}>
                    <strong>{t('store.pickup')}</strong>
                    <span>{store.fulfillment.pickup.location}</span>
                  </button>
                  <button type="button" className="choice" data-active={mode === 'delivery'} onClick={() => setMode('delivery')}>
                    <strong>{t('store.deliveryMethod')}</strong>
                    <span>{store.fulfillment.delivery.preparationMinutes} {t('store.minutes')}</span>
                  </button>
                </div>
              ) : null}

              {mode === 'delivery' ? (
                <>
                  {store.fulfillment.delivery.zones.length > 0 ? (
                    <Field label={t('store.zone')}>
                      <select className="select" value={zoneId} onChange={(event) => setZoneId(event.target.value)} required>
                        <option value="">{t('store.selectZone')}</option>
                        {store.fulfillment.delivery.zones.map((zone) => (
                          <option key={zone.id} value={zone.id}>
                            {zone.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                  ) : null}
                  {saved.length > 0 ? (
                    <Field label={t('customer.addresses')}>
                      <select
                        className="select"
                        defaultValue=""
                        onChange={(event) => {
                          const found = saved.find((item) => item.id === event.target.value);
                          if (!found) return;
                          setAddress({
                            city: found.city ?? '',
                            district: found.district ?? '',
                            street: found.street ?? '',
                            building: found.building ?? '',
                            landmark: found.landmark ?? '',
                            phone: found.phone ?? '',
                            instructions: found.instructions ?? '',
                          });
                        }}
                      >
                        <option value="">—</option>
                        {saved.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.label || item.street || item.city} {item.isDefault ? '★' : ''}
                          </option>
                        ))}
                      </select>
                    </Field>
                  ) : null}
                  <div className="sf-grid-2">
                    {(['city', 'district', 'street', 'building', 'landmark', 'phone'] as const).map((key) => (
                      <Field key={key} label={key === 'phone' ? t('store.phone') : key.charAt(0).toUpperCase() + key.slice(1)}>
                        <Input
                          value={address[key] ?? ''}
                          onChange={(event) => setAddress((current) => ({ ...current, [key]: event.target.value }))}
                          inputMode={key === 'phone' ? 'tel' : undefined}
                        />
                      </Field>
                    ))}
                  </div>
                  <Field label={t('store.instructions')}>
                    <Textarea
                      value={address.instructions ?? ''}
                      onChange={(event) => setAddress((current) => ({ ...current, instructions: event.target.value }))}
                      rows={2}
                    />
                  </Field>
                </>
              ) : null}

              <Field label={t('store.notes')}>
                <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} />
              </Field>

              <div className="row" style={{ justifyContent: 'space-between' }}>
                <Button variant="ghost" onClick={() => setStep(1)}>
                  {t('store.back')}
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    if (validateDetails()) setStep(3);
                  }}
                >
                  {t('store.next')}
                </Button>
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="stack">
              {store.paymentMethods.length === 0 ? (
                <p className="small muted">{t('store.noPayments')}</p>
              ) : (
                <div className="choice-row">
                  {store.paymentMethods.map((method) => (
                    <button
                      key={method.key}
                      type="button"
                      className="choice"
                      data-active={payment === method.key}
                      onClick={() => setPayment(method.key)}
                    >
                      <strong>{method.label}</strong>
                      <span>{method.instructions}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <Button variant="ghost" onClick={() => setStep(2)}>
                  {t('store.back')}
                </Button>
                <Button variant="primary" disabled={!payment} onClick={() => setStep(4)}>
                  {t('store.next')}
                </Button>
              </div>
            </div>
          ) : null}

          {step === 4 ? (
            <div className="stack">
              <div className="sf-grid-2">
                <div>
                  <div className="eyebrow">{t('store.detailsTitle')}</div>
                  <p className="small">{signedIn ? t('store.account') : `${name} · ${phone}`}</p>
                  <p className="small muted">
                    {mode === 'delivery'
                      ? [address.city, address.district, address.street, address.building, address.landmark]
                          .filter(Boolean)
                          .join(', ')
                      : store.fulfillment.pickup.location}
                  </p>
                </div>
                <div>
                  <div className="eyebrow">{t('store.payment')}</div>
                  <p className="small">
                    {store.paymentMethods.find((method) => method.key === payment)?.label ?? '—'}
                  </p>
                </div>
              </div>
              {priceChanges.length > 0 ? (
                <div className="glass card" style={{ borderColor: 'var(--warning)' }}>
                  <strong className="small">{t('store.priceChanged')}</strong>
                  {priceChanges.map((change) => (
                    <div key={change.name} className="row-between small">
                      <span>{change.name}</span>
                      <span className="mono">
                        {formatMinor(BigInt(change.fromMinor), currency)} → {formatMinor(BigInt(change.toMinor), currency)}
                      </span>
                    </div>
                  ))}
                  <Button
                    variant="ghost"
                    size="sm"
                    style={{ marginBlockStart: 8 }}
                    onClick={() => {
                      setAcceptPrices(true);
                      setPriceChanges([]);
                    }}
                  >
                    {t('store.acceptPrices')}
                  </Button>
                </div>
              ) : null}
              {error ? <div className="error-text">{error}</div> : null}
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <Button variant="ghost" onClick={() => setStep(3)}>
                  {t('store.back')}
                </Button>
                <Button variant="primary" disabled={busy || !store.acceptingOrders} onClick={() => void placeOrder()}>
                  {busy ? '…' : t('store.placeOrder')}
                </Button>
              </div>
            </div>
          ) : null}

          {step < 4 && error ? <div className="error-text" style={{ marginBlockStart: 10 }}>{error}</div> : null}
        </div>

        <aside className="glass card summary-card">
          <div className="summary-row">
            <span className="muted">{t('store.subtotal')}</span>
            <StoreMoney minor={cart.subtotalMinor} currency={cart.currency} />
          </div>
          {BigInt(cart.discountMinor) > 0n ? (
            <div className="summary-row">
              <span className="muted">{t('store.discount')}</span>
              <span className="mono">−<StoreMoney minor={cart.discountMinor} currency={cart.currency} /></span>
            </div>
          ) : null}
          {BigInt(cart.deliveryFeeMinor) > 0n ? (
            <div className="summary-row">
              <span className="muted">{t('store.deliveryFee')}</span>
              <StoreMoney minor={cart.deliveryFeeMinor} currency={cart.currency} />
            </div>
          ) : null}
          <div className="summary-row total">
            <span>{t('store.total')}</span>
            <span className="mono">{formatMinor(BigInt(cart.totalMinor), currency)}</span>
          </div>
        </aside>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* order tracking                                                     */
/* ------------------------------------------------------------------ */

function StoreOrder() {
  const { slug, store, t } = useStore();
  const { token } = useParams();
  const [order, setOrder] = useState<PublicOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    trackOrder(slug, token)
      .then((result) => alive && setOrder(result.order))
      .catch((caught) => alive && setError(caught instanceof Error ? caught.message : t('store.orderNotFound')));
    return () => {
      alive = false;
    };
  }, [slug, token, t]);

  async function cancel() {
    if (!token || !window.confirm(t('store.cancelOrder'))) return;
    setBusy(true);
    try {
      await cancelOrder(slug, token);
      const refreshed = await trackOrder(slug, token);
      setOrder(refreshed.order);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
      <div className="store-container" style={{ paddingBlock: 40 }}>
        <div className="glass card">
          <p>{error}</p>
          <Link to={`/store/${slug}`} className="btn" style={{ marginBlockStart: 10 }}>
            {t('store.continue')}
          </Link>
        </div>
      </div>
    );
  }
  if (!order) return <div className="store-container" style={{ paddingBlock: 40 }}>…</div>;

  const currency = order.currency as CurrencyCode;
  const canCancel = ['pending', 'confirmed'].includes(order.status);

  return (
    <div className="store-container" style={{ maxWidth: 860 }}>
      <div className="glass card" style={{ marginBlockStart: 20 }}>
        <div className="row-between wrap" style={{ gap: 10 }}>
          <div>
            <div className="eyebrow">{store.name}</div>
            <h1 style={{ fontSize: 23 }}>
              {t('store.orderNumber')} {order.number}
            </h1>
          </div>
          <StatusPill status={order.status} />
        </div>
        <p className="small muted" style={{ marginBlockStart: 6 }}>
          {t('store.orderSuccess')}
        </p>

        <div className="row wrap" style={{ gap: 10, marginBlock: 14 }}>
          <span className="badge">{t('store.paymentStatus')}: {order.paymentStatus.replace(/_/g, ' ')}</span>
          <span className="badge">{t('store.fulfillmentStatus')}: {order.fulfillmentStatus.replace(/_/g, ' ')}</span>
          {order.fulfillmentMode ? <span className="badge">{order.fulfillmentMode}</span> : null}
        </div>

        <div className="stack">
          {order.lines.map((line, index) => (
            <div key={`${line.name}-${index}`} className="row-between small">
              <span>
                {line.name} × {minorToDecimalString(BigInt(line.qtyMilli), 3)} {line.unit}
              </span>
              <StoreMoney minor={line.lineTotalMinor} currency={order.currency} />
            </div>
          ))}
        </div>

        <div style={{ marginBlockStart: 12 }}>
          <div className="summary-row">
            <span className="muted">{t('store.subtotal')}</span>
            <StoreMoney minor={order.subtotalMinor} currency={order.currency} />
          </div>
          {BigInt(order.discountMinor) > 0n ? (
            <div className="summary-row">
              <span className="muted">{t('store.discount')}</span>
              <span className="mono">−<StoreMoney minor={order.discountMinor} currency={order.currency} /></span>
            </div>
          ) : null}
          {BigInt(order.deliveryFeeMinor) > 0n ? (
            <div className="summary-row">
              <span className="muted">{t('store.deliveryFee')}</span>
              <StoreMoney minor={order.deliveryFeeMinor} currency={order.currency} />
            </div>
          ) : null}
          <div className="summary-row total">
            <span>{t('store.total')}</span>
            <span className="mono">{formatMinor(BigInt(order.totalMinor), currency)}</span>
          </div>
        </div>

        {order.deliveryAddress ? (
          <p className="small muted" style={{ marginBlockStart: 8 }}>
            {Object.values(order.deliveryAddress).filter(Boolean).join(', ')}
          </p>
        ) : null}
        {order.customerNote ? <p className="small muted">{order.customerNote}</p> : null}

        {order.history.length > 0 ? (
          <>
            <h2 style={{ fontSize: 15, marginBlockStart: 18 }}>{t('store.timeline')}</h2>
            <div className="timeline">
              {order.history.map((entry, index) => (
                <div key={`${entry.status}-${index}`} className="timeline-item">
                  <div>
                    <div className="small strong">{entry.status.replace(/_/g, ' ')}</div>
                    {entry.note ? <div className="tiny muted">{entry.note}</div> : null}
                    <div className="when">
                      {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
                        new Date(entry.at),
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : null}

        <div className="row wrap" style={{ gap: 8, marginBlockStart: 16 }}>
          <Link to={`/store/${slug}`} className="btn btn-primary">
            {t('store.continue')}
          </Link>
          <Link to="/customer" className="btn btn-ghost">
            {t('store.account')}
          </Link>
          {canCancel ? (
            <Button variant="danger" disabled={busy} onClick={() => void cancel()}>
              {t('store.cancelOrder')}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* route wrappers                                                     */
/* ------------------------------------------------------------------ */

export function StoreHomePage() {
  const { slug } = useParams();
  return (
    <StoreProvider slug={String(slug)}>
      <StoreHome />
    </StoreProvider>
  );
}

export function StoreProductPage() {
  const { slug } = useParams();
  return (
    <StoreProvider slug={String(slug)}>
      <StoreProduct />
    </StoreProvider>
  );
}

export function StoreCartPage() {
  const { slug } = useParams();
  return (
    <StoreProvider slug={String(slug)}>
      <StoreCart />
    </StoreProvider>
  );
}

export function StoreCheckoutPage() {
  const { slug } = useParams();
  return (
    <StoreProvider slug={String(slug)}>
      <StoreCheckout />
    </StoreProvider>
  );
}

export function StoreOrderPage() {
  const { slug } = useParams();
  return (
    <StoreProvider slug={String(slug)}>
      <StoreOrder />
    </StoreProvider>
  );
}
