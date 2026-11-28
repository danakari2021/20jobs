import type {
  CartView,
  PublicOrder,
  PublicProduct,
  PublicStore,
} from '../../shared/storefront';

export interface PromotionView {
  id: string;
  title: string;
  subtitle: string | null;
  body: string | null;
  imageUrl: string | null;
  code: string | null;
  kind: string;
  valueBp: number;
  valueMinor: string;
  minOrderMinor: string;
}

export interface StoreBundle {
  store: PublicStore;
  promotions: PromotionView[];
  staff: Array<{ id: string; name: string }>;
}

export interface CatalogResponse {
  items: PublicProduct[];
  page: number;
  pageSize: number;
}

export class StoreApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'StoreApiError';
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT';
  body?: unknown;
  headers?: Record<string, string>;
  tenantId?: string | null;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`/api${path}`, {
    method: options.method ?? 'GET',
    headers,
    credentials: 'include',
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = payload?.error ?? {};
    throw new StoreApiError(
      response.status,
      error.code ?? 'REQUEST_FAILED',
      error.message ?? 'Request failed',
      error.details,
    );
  }
  return payload as T;
}

/* ---------------------------- cart token ----------------------------- */

const cartKey = (slug: string) => `erp.cart.${slug}`;

export function readCartToken(slug: string): string | null {
  try {
    return localStorage.getItem(cartKey(slug));
  } catch {
    return null;
  }
}

export function writeCartToken(slug: string, token: string): void {
  try {
    if (token) localStorage.setItem(cartKey(slug), token);
    else localStorage.removeItem(cartKey(slug));
  } catch {
    /* storage unavailable */
  }
}

function cartHeaders(slug: string): Record<string, string> {
  const token = readCartToken(slug);
  return token ? { 'x-cart-token': token } : {};
}

/* --------------------------- public store ---------------------------- */

export async function loadStoreBundle(slug: string): Promise<StoreBundle | { redirectTo: string }> {
  return request(`/public/store/${encodeURIComponent(slug)}`);
}

export async function loadCatalog(
  slug: string,
  params: {
    category?: string;
    search?: string;
    kind?: 'product' | 'service';
    featured?: boolean;
    sort?: 'popular' | 'new';
    page?: number;
    limit?: number;
  } = {},
): Promise<CatalogResponse> {
  const query = new URLSearchParams();
  if (params.category) query.set('category', params.category);
  if (params.search) query.set('search', params.search);
  if (params.kind) query.set('kind', params.kind);
  if (params.featured) query.set('featured', '1');
  if (params.sort) query.set('sort', params.sort);
  if (params.page) query.set('page', String(params.page));
  if (params.limit) query.set('limit', String(params.limit));
  const suffix = query.toString();
  return request(`/public/store/${encodeURIComponent(slug)}/catalog${suffix ? `?${suffix}` : ''}`);
}

export async function loadProduct(slug: string, productId: string) {
  return request<{ product: PublicProduct; related: PublicProduct[] }>(
    `/public/store/${encodeURIComponent(slug)}/products/${productId}`,
  );
}

export async function trackOrder(slug: string, token: string) {
  return request<{ order: PublicOrder }>(
    `/public/store/${encodeURIComponent(slug)}/order/${encodeURIComponent(token)}`,
  );
}

export async function cancelOrder(slug: string, token: string, reason?: string) {
  return request(`/public/store/${encodeURIComponent(slug)}/order/${encodeURIComponent(token)}/cancel`, {
    method: 'POST',
    body: { reason },
  });
}

/* ------------------------------- cart -------------------------------- */

function remember(slug: string, cart: CartView): CartView {
  if (cart.token) writeCartToken(slug, cart.token);
  return cart;
}

export async function fetchCart(slug: string): Promise<CartView> {
  const result = await request<{ cart: CartView }>(`/public/store/${encodeURIComponent(slug)}/cart`, {
    headers: cartHeaders(slug),
  });
  return remember(slug, result.cart);
}

export async function addToCart(slug: string, productId: string, qty: string, note?: string): Promise<CartView> {
  const result = await request<{ cart: CartView }>(`/public/store/${encodeURIComponent(slug)}/cart/items`, {
    method: 'POST',
    headers: cartHeaders(slug),
    body: { productId, qty, note },
  });
  return remember(slug, result.cart);
}

export async function updateCartItem(
  slug: string,
  itemId: string,
  body: { qty?: string; note?: string | null },
): Promise<CartView> {
  const result = await request<{ cart: CartView }>(
    `/public/store/${encodeURIComponent(slug)}/cart/items/${itemId}`,
    { method: 'PATCH', headers: cartHeaders(slug), body },
  );
  return remember(slug, result.cart);
}

export async function removeCartItem(slug: string, itemId: string): Promise<CartView> {
  const result = await request<{ cart: CartView }>(
    `/public/store/${encodeURIComponent(slug)}/cart/items/${itemId}`,
    { method: 'DELETE', headers: cartHeaders(slug) },
  );
  return remember(slug, result.cart);
}

export async function clearCart(slug: string): Promise<CartView> {
  const result = await request<{ cart: CartView }>(`/public/store/${encodeURIComponent(slug)}/cart`, {
    method: 'DELETE',
    headers: cartHeaders(slug),
  });
  return remember(slug, result.cart);
}

export async function updateCart(
  slug: string,
  body: { couponCode?: string | null; fulfillmentMode?: 'pickup' | 'delivery'; zoneId?: string | null; currency?: string },
): Promise<CartView> {
  const result = await request<{ cart: CartView }>(`/public/store/${encodeURIComponent(slug)}/cart`, {
    method: 'PATCH',
    headers: cartHeaders(slug),
    body,
  });
  return remember(slug, result.cart);
}

export interface CheckoutPayload {
  guest?: { name?: string; phone?: string; email?: string };
  fulfillmentMode: 'pickup' | 'delivery';
  zoneId?: string | null;
  address?: Record<string, string> | null;
  paymentMethod: string;
  notes?: string;
  acceptPriceChanges?: boolean;
  idempotencyKey: string;
}

export async function checkout(slug: string, payload: CheckoutPayload) {
  return request<{ order: PublicOrder; token: string; duplicate: boolean }>(
    `/public/store/${encodeURIComponent(slug)}/checkout`,
    { method: 'POST', headers: cartHeaders(slug), body: payload },
  );
}

/* ------------------------- booking and quotes ------------------------ */

export async function bookAppointment(
  slug: string,
  payload: {
    productId: string;
    name: string;
    phone: string;
    email?: string;
    staffId?: string | null;
    startsAt: string;
    notes?: string;
  },
) {
  return request<{ token: string; startsAt: string; endsAt: string; serviceName: string }>(
    `/public/store/${encodeURIComponent(slug)}/appointments`,
    { method: 'POST', body: payload },
  );
}

export async function requestQuote(
  slug: string,
  payload: {
    productId?: string | null;
    name: string;
    phone: string;
    email?: string;
    details?: Record<string, string>;
    notes?: string;
  },
) {
  return request<{ token: string; reference: string }>(
    `/public/store/${encodeURIComponent(slug)}/quotes`,
    { method: 'POST', body: payload },
  );
}

/* ------------------- signed-in shopper conveniences ------------------ */

export async function storeAddresses(slug: string) {
  return request<{
    items: Array<{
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
    }>;
  }>(`/public/store/${encodeURIComponent(slug)}/addresses`);
}

export async function storeFavorites(slug: string) {
  return request<{ items: Array<{ productId: string; name: string }> }>(
    `/public/store/${encodeURIComponent(slug)}/favorites`,
  );
}

export async function setStoreFavorite(slug: string, productId: string, favorite: boolean) {
  return request(`/public/store/${encodeURIComponent(slug)}/favorites`, {
    method: 'POST',
    body: { productId, favorite },
  });
}
