import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import type { CartView, PublicProduct, PublicStore } from '../../shared/storefront';
import { LOCALES, LOCALE_LABELS, type Locale } from '../../shared/locales';
import { CURRENCIES, type CurrencyCode } from '../../shared/currency';
import { formatMinor, minorToDecimalString } from '../../shared/money';
import { useApp } from '../state/AppContext';
import { storeLocaleMeta, storeTranslator, type SfKey } from './i18n';
import {
  addToCart,
  fetchCart,
  loadStoreBundle,
  setStoreFavorite,
  storeFavorites,
  updateCart,
  type PromotionView,
} from './api';

export interface StoreCtxValue {
  slug: string;
  store: PublicStore;
  promotions: PromotionView[];
  staff: Array<{ id: string; name: string }>;
  lang: Locale;
  setLang: (locale: Locale) => void;
  t: (key: SfKey, vars?: Record<string, string | number>) => string;
  dir: 'ltr' | 'rtl';
  intlLocale: string;
  cart: CartView | null;
  setCart: (cart: CartView) => void;
  refreshCart: () => Promise<void>;
  cartCount: number;
  currency: string;
  setCurrency: (code: string) => void;
  favorites: Set<string>;
  toggleFavorite: (productId: string) => Promise<void>;
  signedIn: boolean;
}

const StoreCtx = createContext<StoreCtxValue | null>(null);

export function useStore(): StoreCtxValue {
  const value = useContext(StoreCtx);
  if (!value) throw new Error('useStore must be used inside StoreProvider');
  return value;
}

function readStoreLocale(store: PublicStore): Locale {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem('erp.storeLocale') ?? localStorage.getItem('erp.locale');
  } catch {
    /* ignore */
  }
  const allowed = store.languages.filter((code): code is Locale => (LOCALES as string[]).includes(code));
  if (stored && allowed.includes(stored as Locale)) return stored as Locale;
  if (allowed.length > 0) return allowed[0];
  return 'en';
}

function resolveTheme(store: PublicStore): 'light' | 'dark' {
  if (store.theme === 'light' || store.theme === 'dark') return store.theme;
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function StoreProvider({ slug, children }: { slug: string; children: ReactNode }) {
  const { status } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [store, setStore] = useState<PublicStore | null>(null);
  const [promotions, setPromotions] = useState<PromotionView[]>([]);
  const [staff, setStaff] = useState<Array<{ id: string; name: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [cart, setCartState] = useState<CartView | null>(null);
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [lang, setLangState] = useState<Locale>('en');
  const [currency, setCurrencyState] = useState<string>('');

  const signedIn = status !== 'anon' && status !== 'loading';

  useEffect(() => {
    let alive = true;
    setError(null);
    loadStoreBundle(slug)
      .then((bundle) => {
        if (!alive) return;
        if ('redirectTo' in bundle) {
          navigate(`/store/${bundle.redirectTo}`, { replace: true });
          return;
        }
        setStore(bundle.store);
        setPromotions(bundle.promotions);
        setStaff(bundle.staff);
        const nextLang = readStoreLocale(bundle.store);
        setLangState(nextLang);
        let storedCurrency: string | null = null;
        try {
          storedCurrency = localStorage.getItem(`erp.storeCurrency.${slug}`);
        } catch {
          /* ignore */
        }
        const nextCurrency =
          storedCurrency && bundle.store.currencies.includes(storedCurrency)
            ? storedCurrency
            : bundle.store.baseCurrency;
        setCurrencyState(nextCurrency);
        void fetchCart(slug)
          .then((next) => alive && setCartState(next))
          .catch(() => undefined);
      })
      .catch((caught) => {
        if (alive) setError(caught instanceof Error ? caught.message : 'Store unavailable');
      });
    return () => {
      alive = false;
    };
  }, [slug, navigate]);

  useEffect(() => {
    if (!store) return;
    const previousTitle = document.title;
    document.title = store.seo.title;
    let meta = document.querySelector('meta[name="description"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'description');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', store.seo.description);
    return () => {
      document.title = previousTitle;
    };
  }, [store]);

  useEffect(() => {
    if (!store || !signedIn) return;
    let alive = true;
    storeFavorites(slug)
      .then((result) => {
        if (alive) setFavorites(new Set(result.items.map((item) => item.productId)));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [store, signedIn, slug]);

  const setLang = useCallback((locale: Locale) => {
    setLangState(locale);
    try {
      localStorage.setItem('erp.storeLocale', locale);
    } catch {
      /* ignore */
    }
  }, []);

  const setCurrency = useCallback(
    (code: string) => {
      setCurrencyState(code);
      try {
        localStorage.setItem(`erp.storeCurrency.${slug}`, code);
      } catch {
        /* ignore */
      }
      void updateCart(slug, { currency: code })
        .then((next) => setCartState(next))
        .catch(() => undefined);
    },
    [slug],
  );

  const setCart = useCallback((next: CartView) => setCartState(next), []);

  const refreshCart = useCallback(async () => {
    const next = await fetchCart(slug);
    setCartState(next);
  }, [slug]);

  const toggleFavorite = useCallback(
    async (productId: string) => {
      if (!signedIn) {
        navigate(`/login?next=${encodeURIComponent(location.pathname)}`);
        return;
      }
      const next = !favorites.has(productId);
      await setStoreFavorite(slug, productId, next);
      setFavorites((current) => {
        const copy = new Set(current);
        if (next) copy.add(productId);
        else copy.delete(productId);
        return copy;
      });
    },
    [favorites, signedIn, slug, navigate, location.pathname],
  );

  const t = useMemo(() => storeTranslator(lang), [lang]);
  const meta = storeLocaleMeta(lang);

  if (error) {
    return (
      <div className="store-root" style={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }}>
        <div className="glass card" style={{ maxWidth: 420, textAlign: 'center' }}>
          <div style={{ fontSize: 34 }}>🛍️</div>
          <h1 style={{ fontSize: 20, marginBlock: 8 }}>{storeTranslator('en')('store.unavailable')}</h1>
          <p className="small muted">{error}</p>
          <Link to="/" className="btn btn-primary" style={{ marginBlockStart: 14, display: 'inline-flex' }}>
            {storeTranslator('en')('store.customerApp')}
          </Link>
        </div>
      </div>
    );
  }

  if (!store) {
    return (
      <div className="store-root" style={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }}>
        <div className="small muted">…</div>
      </div>
    );
  }

  const theme = resolveTheme(store);
  const cartCount = cart?.lines.reduce((sum, line) => sum + Number(minorToDecimalString(BigInt(line.qtyMilli), 3)), 0) ?? 0;

  const value: StoreCtxValue = {
    slug,
    store,
    promotions,
    staff,
    lang,
    setLang,
    t,
    dir: meta.dir,
    intlLocale: meta.intlLocale,
    cart,
    setCart,
    refreshCart,
    cartCount,
    currency,
    setCurrency,
    favorites,
    toggleFavorite,
    signedIn,
  };

  return (
    <StoreCtx.Provider value={value}>
      <div
        className="store-root"
        data-theme={theme}
        dir={meta.dir}
        style={
          {
            '--accent': store.accent,
            '--accent-2': store.accent,
            '--accent-soft': `color-mix(in srgb, ${store.accent} 18%, transparent)`,
          } as React.CSSProperties
        }
      >
        <StoreHeader />
        {children}
        <StoreFooter />
        <StoreBottomBar />
      </div>
    </StoreCtx.Provider>
  );
}

function StoreHeader() {
  const { store, slug, t, lang, setLang, currency, setCurrency, cartCount } = useStore();
  const { status } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [search, setSearch] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    setSearch(params.get('search') ?? '');
  }, [location.search]);

  const languages = store.languages.filter((code): code is Locale => (LOCALES as string[]).includes(code));

  return (
    <header className="store-header">
      {store.announcement ? <div className="store-announce">{store.announcement}</div> : null}
      <div className="store-container">
        <div className="store-header-row">
          <Link to={`/store/${slug}`} className="store-brand">
            <span className="store-logo">
              {store.logoUrl ? <img src={store.logoUrl} alt="" /> : store.name.slice(0, 2).toUpperCase()}
            </span>
            <span style={{ minWidth: 0 }}>
              <span className="store-name" style={{ display: 'block' }}>
                {store.name}
              </span>
              {store.tagline ? <span className="store-tagline" style={{ display: 'block' }}>{store.tagline}</span> : null}
            </span>
          </Link>

          <form
            className="store-search"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              const value = search.trim();
              navigate(`/store/${slug}${value ? `?search=${encodeURIComponent(value)}` : ''}`);
            }}
          >
            <span aria-hidden>🔎</span>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('store.searchPlaceholder')}
              aria-label={t('store.searchPlaceholder')}
            />
          </form>

          <div className="store-actions">
            {languages.length > 1 ? (
              <select
                className="store-lang-select"
                value={lang}
                onChange={(event) => setLang(event.target.value as Locale)}
                aria-label={t('store.language')}
              >
                {languages.map((code) => (
                  <option key={code} value={code}>
                    {LOCALE_LABELS[code].native}
                  </option>
                ))}
              </select>
            ) : null}
            {store.currencies.length > 1 ? (
              <select
                className="store-lang-select"
                value={currency}
                onChange={(event) => setCurrency(event.target.value)}
                aria-label={t('store.currency')}
              >
                {store.currencies.map((code) => (
                  <option key={code} value={code}>
                    {CURRENCIES[code as CurrencyCode]?.code ?? code}
                  </option>
                ))}
              </select>
            ) : null}
            <Link
              to={status === 'anon' ? `/login?next=${encodeURIComponent(`/store/${slug}`)}` : '/customer'}
              className="store-icon-btn"
              aria-label={status === 'anon' ? t('store.login') : t('store.account')}
              title={status === 'anon' ? t('store.login') : t('store.account')}
            >
              👤
            </Link>
            <Link
              to={`/store/${slug}/cart`}
              className="store-icon-btn"
              aria-label={t('store.cart')}
              title={t('store.cart')}
            >
              🛒
              {cartCount > 0 ? <span className="store-cart-count">{cartCount}</span> : null}
            </Link>
          </div>
        </div>
        {store.categories.length > 0 ? (
          <nav className="store-nav" aria-label={t('store.categories')}>
            <button className="chip" data-active="true" onClick={() => navigate(`/store/${slug}`)}>
              {t('store.all')}
            </button>
            {store.categories.map((category) => (
              <button
                key={category.id}
                className="chip"
                onClick={() => navigate(`/store/${slug}?category=${category.id}`)}
              >
                {category.name}
              </button>
            ))}
          </nav>
        ) : null}
      </div>
    </header>
  );
}

function StoreFooter() {
  const { store, slug, t } = useStore();
  return (
    <footer className="store-footer">
      <div className="store-container store-footer-grid">
        <div>
          <strong>{store.name}</strong>
          {store.description ? <p>{store.description}</p> : null}
          {store.contact.address ? <p>{store.contact.address}</p> : null}
        </div>
        <div>
          <strong>{t('store.contact')}</strong>
          {store.contact.phone ? <a href={`tel:${store.contact.phone}`}>{store.contact.phone}</a> : null}
          {store.contact.email ? <a href={`mailto:${store.contact.email}`}>{store.contact.email}</a> : null}
          <Link to={`/store/${slug}/cart`}>{t('store.cart')}</Link>
        </div>
        {Object.keys(store.workingHours).length > 0 ? (
          <div>
            <strong>{t('store.hours')}</strong>
            {Object.entries(store.workingHours).map(([day, hours]) => (
              <div key={day} className="small">
                <span style={{ textTransform: 'capitalize' }}>{day}</span>: {hours}
              </div>
            ))}
          </div>
        ) : null}
        {store.policies.returns || store.policies.privacy || store.policies.terms ? (
          <div>
            <strong>{t('admin.policies')}</strong>
            {store.policies.returns ? (
              <details>
                <summary className="small">{t('admin.returns')}</summary>
                <p className="small">{store.policies.returns}</p>
              </details>
            ) : null}
            {store.policies.privacy ? (
              <details>
                <summary className="small">{t('admin.privacy')}</summary>
                <p className="small">{store.policies.privacy}</p>
              </details>
            ) : null}
            {store.policies.terms ? (
              <details>
                <summary className="small">{t('admin.terms')}</summary>
                <p className="small">{store.policies.terms}</p>
              </details>
            ) : null}
          </div>
        ) : null}
      </div>
    </footer>
  );
}

function StoreBottomBar() {
  const { slug, t, cart, store } = useStore();
  const location = useLocation();
  const total = cart?.totalMinor ?? '0';
  const currency = (cart?.currency ?? store.baseCurrency) as CurrencyCode;
  const { intlLocale } = useStore();

  return (
    <>
      {cart && cart.lines.length > 0 && location.pathname !== `/store/${slug}/cart` ? (
        <div className="store-sticky-bar">
          <div>
            <div className="tiny faint">{cart.itemCount} · {t('store.total')}</div>
            <div className="strong">{formatMinor(BigInt(total), currency, { locale: intlLocale })}</div>
          </div>
          <Link to={`/store/${slug}/cart`} className="btn btn-primary">
            {t('store.viewCart')}
          </Link>
        </div>
      ) : null}
      <nav className="store-bottom-nav" aria-label="Store">
        <NavLink to={`/store/${slug}`} end data-active={location.pathname === `/store/${slug}`}>
          <span aria-hidden>🏠</span>
          <span>{t('store.browse')}</span>
        </NavLink>
        <NavLink to={`/store/${slug}?search=`} data-active={false}>
          <span aria-hidden>🔎</span>
          <span>{t('store.searchPlaceholder').split(' ')[0]}</span>
        </NavLink>
        <NavLink to={`/store/${slug}/cart`} data-active={location.pathname.endsWith('/cart')}>
          <span aria-hidden>🛒</span>
          <span>{t('store.cart')}</span>
        </NavLink>
        <NavLink to="/customer" data-active={location.pathname.startsWith('/customer')}>
          <span aria-hidden>👤</span>
          <span>{t('store.account')}</span>
        </NavLink>
      </nav>
    </>
  );
}

export function StoreMoney({ minor, currency }: { minor: string | bigint; currency: string }) {
  const { intlLocale } = useStore();
  const code = (currency in CURRENCIES ? currency : 'USD') as CurrencyCode;
  return <span className="mono">{formatMinor(BigInt(minor), code, { locale: intlLocale })}</span>;
}

export function QtyStepper({
  value,
  onChange,
  min = 1,
  step = 1,
  disabled,
  ariaLabel,
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  step?: number;
  disabled?: boolean;
  ariaLabel: string;
}) {
  return (
    <div className="qty-stepper">
      <button
        type="button"
        onClick={() => onChange(Math.max(min, Number((value - step).toFixed(3))))}
        disabled={disabled || value <= min}
        aria-label="−"
      >
        −
      </button>
      <input
        type="number"
        value={value}
        min={min}
        step={step}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isFinite(next)) onChange(Math.max(min, next));
        }}
      />
      <button
        type="button"
        onClick={() => onChange(Number((value + step).toFixed(3)))}
        disabled={disabled}
        aria-label="+"
      >
        +
      </button>
    </div>
  );
}

export function ProductCard({ product }: { product: PublicProduct }) {
  const { slug, t, favorites, toggleFavorite, setCart } = useStore();
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);
  const favorite = favorites.has(product.id);

  async function add() {
    setBusy(true);
    try {
      const cart = await addToCart(slug, product.id, '1');
      setCart(cart);
      setAdded(true);
      window.setTimeout(() => setAdded(false), 1600);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="product-card">
      <Link to={`/store/${slug}/p/${product.id}`} className="product-media" aria-label={product.name}>
        {product.imageUrl ? (
          <img src={product.imageUrl} alt={product.name} loading="lazy" decoding="async" />
        ) : (
          <span className="placeholder" aria-hidden>
            {product.name.slice(0, 1).toUpperCase()}
          </span>
        )}
        {product.featured ? <span className="product-badge">{t('store.featured')}</span> : null}
      </Link>
      <button
        type="button"
        className="product-fav"
        data-on={favorite}
        aria-label={favorite ? t('store.saved') : t('store.favorite')}
        onClick={() => void toggleFavorite(product.id)}
      >
        {favorite ? '♥' : '♡'}
      </button>
      <div className="product-body">
        <Link to={`/store/${slug}/p/${product.id}`} className="product-name">
          {product.name}
        </Link>
        {product.categoryName ? <div className="product-meta">{product.categoryName}</div> : null}
        <div className="product-price">
          <span className="now">
            <StoreMoney minor={product.priceMinor} currency={product.currency} />
          </span>
          {product.compareAtMinor && BigInt(product.compareAtMinor) > BigInt(product.priceMinor) ? (
            <span className="was">
              <StoreMoney minor={product.compareAtMinor} currency={product.currency} />
            </span>
          ) : null}
        </div>
        {!product.available ? <div className="product-oos">{t('store.outOfStock')}</div> : null}
        <button
          type="button"
          className="btn btn-primary btn-sm btn-block"
          disabled={busy || !product.available}
          onClick={() => void add()}
        >
          {added ? t('store.added') : product.available ? t('store.addToCart') : t('store.outOfStock')}
        </button>
      </div>
    </article>
  );
}

export function StatusPill({ status }: { status: string }) {
  const tone =
    status === 'completed' || status === 'confirmed' || status === 'paid'
      ? 'positive'
      : status === 'cancelled' || status === 'failed'
        ? 'danger'
        : status === 'pending' || status === 'pending_verification' || status === 'unpaid'
          ? 'warning'
          : 'info';
  return (
    <span className="status-pill" data-tone={tone}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}
