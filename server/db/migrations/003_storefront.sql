-- Phase 5: online storefront, customer app and online order fulfilment.
-- Additive only. Orders remain rows in `sales`, so POS, inventory, accounting
-- and reporting keep one authoritative history.

CREATE TABLE IF NOT EXISTS storefront_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE,
  enabled boolean NOT NULL DEFAULT false,
  published boolean NOT NULL DEFAULT false,
  store_name text,
  tagline text,
  description text,
  logo_url text,
  cover_url text,
  contact_phone text,
  contact_email text,
  address text,
  accent text,
  theme text NOT NULL DEFAULT 'system' CHECK (theme IN ('light', 'dark', 'system')),
  languages text[] NOT NULL DEFAULT ARRAY['en']::text[],
  currencies text[] NOT NULL DEFAULT ARRAY['USD']::text[],
  layout text NOT NULL DEFAULT 'grid' CHECK (layout IN ('grid', 'list')),
  sections jsonb NOT NULL DEFAULT '[]'::jsonb,
  announcement text,
  ordering_enabled boolean NOT NULL DEFAULT true,
  show_exact_stock boolean NOT NULL DEFAULT false,
  hide_out_of_stock boolean NOT NULL DEFAULT false,
  guest_checkout boolean NOT NULL DEFAULT true,
  customer_registration text NOT NULL DEFAULT 'open'
    CHECK (customer_registration IN ('open', 'approval', 'closed')),
  payment_methods text[] NOT NULL DEFAULT ARRAY[]::text[],
  payment_instructions jsonb NOT NULL DEFAULT '{}'::jsonb,
  fulfillment jsonb NOT NULL DEFAULT '{}'::jsonb,
  policies jsonb NOT NULL DEFAULT '{}'::jsonb,
  seo jsonb NOT NULL DEFAULT '{}'::jsonb,
  working_hours jsonb NOT NULL DEFAULT '{}'::jsonb,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Old slugs keep resolving so a renamed store never breaks a shared link.
CREATE TABLE IF NOT EXISTS storefront_slug_history (
  slug text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS storefront_items (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  is_published boolean NOT NULL DEFAULT false,
  is_featured boolean NOT NULL DEFAULT false,
  badge text,
  sort_order integer NOT NULL DEFAULT 0,
  image_url text,
  public_description text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, product_id)
);
CREATE INDEX IF NOT EXISTS storefront_items_published_idx
  ON storefront_items (tenant_id, is_published);

CREATE TABLE IF NOT EXISTS storefront_promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title text NOT NULL,
  subtitle text,
  body text,
  image_url text,
  code text,
  kind text NOT NULL DEFAULT 'banner'
    CHECK (kind IN ('banner', 'percent', 'amount', 'free_delivery')),
  value_bp integer NOT NULL DEFAULT 0 CHECK (value_bp >= 0 AND value_bp <= 10000),
  value_minor bigint NOT NULL DEFAULT 0 CHECK (value_minor >= 0),
  min_order_minor bigint NOT NULL DEFAULT 0 CHECK (min_order_minor >= 0),
  starts_at timestamptz,
  ends_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS storefront_promotions_tenant_idx
  ON storefront_promotions (tenant_id, is_active, sort_order);
CREATE UNIQUE INDEX IF NOT EXISTS storefront_promotions_code_key
  ON storefront_promotions (tenant_id, lower(code)) WHERE code IS NOT NULL;

-- One order table for every channel. `sales` gains the online lifecycle.
ALTER TABLE sales ADD COLUMN IF NOT EXISTS source_channel text NOT NULL DEFAULT 'POS';
ALTER TABLE sales ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'paid';
ALTER TABLE sales ADD COLUMN IF NOT EXISTS fulfillment_mode text;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS fulfillment_status text;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS delivery_address jsonb;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS customer_note text;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS channel_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS public_token text;

UPDATE sales
   SET payment_status = CASE
     WHEN paid_minor >= total_minor THEN 'paid'
     WHEN paid_minor > 0 THEN 'partial'
     ELSE 'unpaid'
   END
 WHERE payment_status = 'paid' AND paid_minor < total_minor;

CREATE UNIQUE INDEX IF NOT EXISTS sales_public_token_key
  ON sales (public_token) WHERE public_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS sales_channel_idx ON sales (tenant_id, source_channel, created_at DESC);

-- A signed-in person is one identity; the customer relationship stays per tenant.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual';
CREATE UNIQUE INDEX IF NOT EXISTS customers_tenant_user_key
  ON customers (tenant_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS customers_user_idx ON customers (user_id) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS customer_addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  label text,
  country text,
  province text,
  city text,
  district text,
  street text,
  building text,
  apartment text,
  landmark text,
  phone text,
  instructions text,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_addresses_customer_idx
  ON customer_addresses (tenant_id, customer_id);

CREATE TABLE IF NOT EXISTS customer_favorites (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, customer_id, product_id)
);

CREATE TABLE IF NOT EXISTS carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  guest_token text UNIQUE,
  currency text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'converted', 'abandoned')),
  coupon_code text,
  fulfillment_mode text NOT NULL DEFAULT 'pickup',
  zone_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS carts_tenant_idx ON carts (tenant_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS carts_customer_idx ON carts (tenant_id, customer_id) WHERE customer_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS cart_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id uuid NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  qty_milli bigint NOT NULL CHECK (qty_milli > 0),
  unit_price_minor bigint NOT NULL DEFAULT 0,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cart_id, product_id)
);

CREATE TABLE IF NOT EXISTS order_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sale_id uuid NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  status text NOT NULL,
  payment_status text,
  note text,
  actor_kind text NOT NULL DEFAULT 'system' CHECK (actor_kind IN ('staff', 'customer', 'system')),
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_status_history_sale_idx
  ON order_status_history (sale_id, created_at);

-- Online stock is committed at order creation; the row documents the hold and
-- is marked released if the order is cancelled before fulfilment.
CREATE TABLE IF NOT EXISTS inventory_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sale_id uuid NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  warehouse_id uuid NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  qty_milli bigint NOT NULL,
  status text NOT NULL DEFAULT 'committed' CHECK (status IN ('held', 'committed', 'released')),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz
);
CREATE INDEX IF NOT EXISTS inventory_reservations_sale_idx
  ON inventory_reservations (sale_id);
CREATE INDEX IF NOT EXISTS inventory_reservations_tenant_idx
  ON inventory_reservations (tenant_id, status);

CREATE TABLE IF NOT EXISTS service_appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  customer_email text,
  staff_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'confirmed', 'completed', 'cancelled', 'no_show')),
  notes text,
  public_token text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- One resource (staff member) cannot be booked twice for the same start.
CREATE UNIQUE INDEX IF NOT EXISTS service_appointments_slot_key
  ON service_appointments (tenant_id, staff_user_id, starts_at)
  WHERE staff_user_id IS NOT NULL AND status IN ('requested', 'confirmed');
-- Bookings without a chosen staff member share one resource slot.
CREATE UNIQUE INDEX IF NOT EXISTS service_appointments_open_slot_key
  ON service_appointments (tenant_id, starts_at)
  WHERE staff_user_id IS NULL AND status IN ('requested', 'confirmed');
CREATE INDEX IF NOT EXISTS service_appointments_tenant_idx
  ON service_appointments (tenant_id, starts_at);

CREATE TABLE IF NOT EXISTS quote_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  customer_email text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'quoted', 'accepted', 'declined')),
  reference text NOT NULL,
  public_token text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quote_requests_tenant_idx
  ON quote_requests (tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS customer_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  sale_id uuid REFERENCES sales(id) ON DELETE CASCADE,
  kind text NOT NULL,
  title text NOT NULL,
  body text,
  dedupe_key text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS customer_notifications_dedupe_key
  ON customer_notifications (tenant_id, customer_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS customer_notifications_customer_idx
  ON customer_notifications (tenant_id, customer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS customer_support_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  sale_id uuid REFERENCES sales(id) ON DELETE SET NULL,
  subject text NOT NULL,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_support_tenant_idx
  ON customer_support_requests (tenant_id, status, created_at DESC);

-- Signed provider webhooks land here first; the unique event id makes retries
-- idempotent. No provider is configured by default, so nothing writes here yet.
CREATE TABLE IF NOT EXISTS payment_provider_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES tenants(id) ON DELETE CASCADE,
  provider text NOT NULL,
  event_id text NOT NULL,
  kind text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, event_id)
);
