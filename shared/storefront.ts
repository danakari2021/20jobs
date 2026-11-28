/**
 * Storefront contracts shared by the public store, the customer app and the
 * business admin. The public API only ever returns these explicitly whitelisted
 * shapes — never a raw product row (which carries cost and supplier data).
 */
import type { PaymentMethodKey } from './permissions';

export type StoreMode = 'PRODUCT_PURCHASE' | 'SERVICE_BOOKING' | 'QUOTE_REQUEST';

/** Which customer-facing transaction modes a business template exposes. */
const MODES_BY_INDUSTRY: Record<string, StoreMode[]> = {
  grocery: ['PRODUCT_PURCHASE'],
  fashion: ['PRODUCT_PURCHASE'],
  mobile: ['PRODUCT_PURCHASE'],
  appliances: ['PRODUCT_PURCHASE', 'QUOTE_REQUEST'],
  jewelry: ['PRODUCT_PURCHASE', 'QUOTE_REQUEST'],
  cosmetics: ['PRODUCT_PURCHASE'],
  pharmacy: ['PRODUCT_PURCHASE'],
  hardware: ['PRODUCT_PURCHASE', 'QUOTE_REQUEST'],
  autoparts: ['PRODUCT_PURCHASE', 'QUOTE_REQUEST'],
  books: ['PRODUCT_PURCHASE'],
  restaurant: ['PRODUCT_PURCHASE'],
  bakery: ['PRODUCT_PURCHASE'],
  butcher: ['PRODUCT_PURCHASE'],
  florist: ['PRODUCT_PURCHASE'],
  furniture: ['PRODUCT_PURCHASE', 'QUOTE_REQUEST'],
  salon: ['SERVICE_BOOKING'],
  garage: ['SERVICE_BOOKING', 'QUOTE_REQUEST'],
  printing: ['QUOTE_REQUEST', 'SERVICE_BOOKING'],
  laundry: ['SERVICE_BOOKING'],
  repair: ['SERVICE_BOOKING'],
};

export function storeModesFor(industryKey: string): StoreMode[] {
  return MODES_BY_INDUSTRY[industryKey] ?? ['PRODUCT_PURCHASE'];
}

export type StoreSectionKey =
  | 'cover'
  | 'welcome'
  | 'banners'
  | 'categories'
  | 'featured'
  | 'popular'
  | 'newArrivals'
  | 'services'
  | 'offers'
  | 'hours'
  | 'delivery'
  | 'contact';

export interface StoreSection {
  key: StoreSectionKey;
  visible: boolean;
}

export const STORE_SECTIONS: Array<{ key: StoreSectionKey; label: string }> = [
  { key: 'cover', label: 'Cover and identity' },
  { key: 'welcome', label: 'Welcome message' },
  { key: 'banners', label: 'Promotional banners' },
  { key: 'categories', label: 'Featured categories' },
  { key: 'featured', label: 'Featured products' },
  { key: 'popular', label: 'Popular products' },
  { key: 'newArrivals', label: 'New arrivals' },
  { key: 'services', label: 'Featured services' },
  { key: 'offers', label: 'Special offers' },
  { key: 'hours', label: 'Working hours' },
  { key: 'delivery', label: 'Delivery information' },
  { key: 'contact', label: 'Contact information' },
];

export const DEFAULT_STORE_SECTIONS: StoreSection[] = STORE_SECTIONS.map((section) => ({
  key: section.key,
  visible: section.key !== 'popular',
}));

/** Methods the storefront can offer. Provider-based cards are not included. */
export type StorePaymentMethod = 'cod' | 'pay_at_pickup' | 'bank_transfer';

export const STORE_PAYMENT_METHODS: Array<{
  key: StorePaymentMethod;
  label: string;
  /** Ledger method used when the business confirms collection. */
  method: PaymentMethodKey;
  deferred: boolean;
}> = [
  { key: 'cod', label: 'Cash on delivery', method: 'cash', deferred: true },
  { key: 'pay_at_pickup', label: 'Pay at pickup', method: 'cash', deferred: true },
  { key: 'bank_transfer', label: 'Bank transfer', method: 'transfer', deferred: false },
];

export function isStorePaymentMethod(value: unknown): value is StorePaymentMethod {
  return STORE_PAYMENT_METHODS.some((method) => method.key === value);
}

export interface DeliveryZone {
  id: string;
  name: string;
  feeMinor: string;
  minOrderMinor: string;
  freeOverMinor: string;
  etaMinutes: number;
}

export interface StoreFulfillment {
  pickup: {
    enabled: boolean;
    location: string;
    instructions: string;
  };
  delivery: {
    enabled: boolean;
    minOrderMinor: string;
    preparationMinutes: number;
    zones: DeliveryZone[];
  };
}

export interface StorePolicies {
  returns: string;
  privacy: string;
  terms: string;
}

export type StoreCustomerPolicy = 'open' | 'approval' | 'closed';

export interface StorefrontSettings {
  slug: string;
  enabled: boolean;
  published: boolean;
  storeName: string;
  tagline: string;
  description: string;
  logoUrl: string | null;
  coverUrl: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  address: string | null;
  accent: string | null;
  theme: 'light' | 'dark' | 'system';
  languages: string[];
  currencies: string[];
  layout: 'grid' | 'list';
  sections: StoreSection[];
  announcement: string | null;
  orderingEnabled: boolean;
  showExactStock: boolean;
  hideOutOfStock: boolean;
  guestCheckout: boolean;
  customerRegistration: StoreCustomerPolicy;
  paymentMethods: StorePaymentMethod[];
  paymentInstructions: Record<string, string>;
  fulfillment: StoreFulfillment;
  policies: StorePolicies;
  seoTitle: string | null;
  seoDescription: string | null;
  workingHours: Record<string, string>;
  publishedAt: string | null;
}

/** Public read model returned by /api/public/store/:slug. */
export interface PublicStore {
  slug: string;
  name: string;
  tagline: string;
  description: string;
  logoUrl: string | null;
  coverUrl: string | null;
  accent: string;
  theme: 'light' | 'dark' | 'system';
  languages: string[];
  currencies: string[];
  baseCurrency: string;
  layout: 'grid' | 'list';
  sections: StoreSection[];
  announcement: string | null;
  acceptingOrders: boolean;
  orderingEnabled: boolean;
  orderingClosedReason: string | null;
  showExactStock: boolean;
  guestCheckout: boolean;
  customerRegistration: StoreCustomerPolicy;
  paymentMethods: Array<{ key: StorePaymentMethod; label: string; instructions: string }>;
  fulfillment: StoreFulfillment;
  policies: StorePolicies;
  workingHours: Record<string, string>;
  contact: { phone: string | null; email: string | null; address: string | null };
  modes: StoreMode[];
  industryKey: string;
  seo: { title: string; description: string };
  categories: Array<{ id: string; name: string; count: number }>;
}

export interface PublicProduct {
  id: string;
  name: string;
  description: string | null;
  kind: 'product' | 'service';
  unit: string;
  priceMinor: string;
  compareAtMinor: string | null;
  currency: string;
  imageUrl: string | null;
  images: string[];
  categoryId: string | null;
  categoryName: string | null;
  available: boolean;
  qtyMilli: string | null;
  attributes: Record<string, string | number | boolean>;
  modes: StoreMode[];
  featured: boolean;
}

export interface CartLineView {
  id: string;
  productId: string;
  name: string;
  imageUrl: string | null;
  unit: string;
  qtyMilli: string;
  unitPriceMinor: string;
  lineTotalMinor: string;
  available: boolean;
  availableQtyMilli: string | null;
  priceChanged: boolean;
}

export interface CartView {
  token: string;
  currency: string;
  lines: CartLineView[];
  subtotalMinor: string;
  discountMinor: string;
  deliveryFeeMinor: string;
  totalMinor: string;
  itemCount: number;
  coupon: { code: string; title: string; kind: string } | null;
  couponError: string | null;
  fulfillmentMode: 'pickup' | 'delivery';
  zoneId: string | null;
  priceChanges: Array<{ productId: string; name: string; fromMinor: string; toMinor: string }>;
}

export interface PublicOrderLine {
  name: string;
  qtyMilli: string;
  unit: string;
  unitPriceMinor: string;
  lineTotalMinor: string;
}

export interface PublicOrder {
  number: string;
  token: string;
  status: string;
  paymentStatus: string;
  fulfillmentStatus: string;
  fulfillmentMode: string | null;
  currency: string;
  subtotalMinor: string;
  discountMinor: string;
  taxMinor: string;
  deliveryFeeMinor: string;
  totalMinor: string;
  paidMinor: string;
  customerName: string | null;
  customerPhone: string | null;
  customerNote: string | null;
  deliveryAddress: Record<string, string> | null;
  paymentMethod: string | null;
  createdAt: string;
  lines: PublicOrderLine[];
  history: Array<{ status: string; note: string | null; at: string }>;
}

export const ORDER_STATUSES = [
  'pending',
  'confirmed',
  'processing',
  'ready',
  'out_for_delivery',
  'completed',
  'cancelled',
  'returned',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Allowed staff transitions for an online order. */
export const ORDER_TRANSITIONS: Record<string, OrderStatus[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['processing', 'cancelled'],
  processing: ['ready', 'out_for_delivery', 'cancelled'],
  ready: ['out_for_delivery', 'completed', 'cancelled'],
  out_for_delivery: ['completed', 'cancelled'],
  completed: ['returned'],
  cancelled: [],
  returned: [],
};

export function orderStatusLabel(status: string): string {
  return status
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  paid: 'Paid',
  unpaid: 'Unpaid',
  partial: 'Partially paid',
  pending_verification: 'Awaiting verification',
  refunded: 'Refunded',
  failed: 'Failed',
};
