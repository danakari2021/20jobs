-- Phase 4: parties, cash register, expenses, receivables/payables and purchasing.
-- Additive only: existing tenants, sales and ledger rows are untouched.

CREATE TABLE IF NOT EXISTS customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  phone text,
  email text,
  address text,
  credit_limit_minor bigint NOT NULL DEFAULT 0 CHECK (credit_limit_minor >= 0),
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customers_tenant_idx ON customers (tenant_id, is_active);
CREATE INDEX IF NOT EXISTS customers_tenant_name_idx ON customers (tenant_id, lower(name));

CREATE TABLE IF NOT EXISTS suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  phone text,
  email text,
  address text,
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS suppliers_tenant_idx ON suppliers (tenant_id, is_active);

-- Attach a real customer to a sale and make retried submissions idempotent.
ALTER TABLE sales ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES customers(id) ON DELETE SET NULL;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS idempotency_key text;
CREATE UNIQUE INDEX IF NOT EXISTS sales_tenant_idempotency_key
  ON sales (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS cash_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  register_name text NOT NULL DEFAULT 'Main register',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opening_cash_minor bigint NOT NULL DEFAULT 0 CHECK (opening_cash_minor >= 0),
  expected_cash_minor bigint,
  counted_cash_minor bigint,
  difference_minor bigint,
  note text,
  opened_by uuid REFERENCES users(id) ON DELETE SET NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  closed_at timestamptz
);
-- One drawer per register: two open sessions on the same register are refused.
CREATE UNIQUE INDEX IF NOT EXISTS cash_sessions_open_key
  ON cash_sessions (tenant_id, branch_id, register_name) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS cash_sessions_tenant_idx ON cash_sessions (tenant_id, opened_at DESC);

CREATE TABLE IF NOT EXISTS cash_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES cash_sessions(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  kind text NOT NULL,
  amount_minor bigint NOT NULL,
  currency text NOT NULL,
  amount_base_minor bigint NOT NULL,
  method text NOT NULL DEFAULT 'cash',
  ref_type text,
  ref_id uuid,
  note text,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cash_movements_session_idx ON cash_movements (session_id, created_at);

CREATE TABLE IF NOT EXISTS expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  category text NOT NULL,
  description text NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL,
  amount_base_minor bigint NOT NULL,
  fx_rate_num bigint NOT NULL DEFAULT 1000000000,
  fx_rate_scale bigint NOT NULL DEFAULT 1000000000,
  method text NOT NULL DEFAULT 'cash',
  cash_session_id uuid REFERENCES cash_sessions(id) ON DELETE SET NULL,
  spent_at date NOT NULL DEFAULT CURRENT_DATE,
  note text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS expenses_tenant_idx ON expenses (tenant_id, spent_at DESC);

-- Signed party ledger in the accounting currency: positive means the customer
-- owes the business (receivable) or the business owes the supplier (payable).
CREATE TABLE IF NOT EXISTS party_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  party_type text NOT NULL CHECK (party_type IN ('customer', 'supplier')),
  party_id uuid NOT NULL,
  entry_type text NOT NULL CHECK (entry_type IN ('invoice', 'payment', 'refund', 'opening', 'adjustment')),
  amount_minor bigint NOT NULL,
  currency text NOT NULL,
  due_date date,
  memo text,
  ref_type text,
  ref_id uuid,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS party_ledger_party_idx
  ON party_ledger (tenant_id, party_type, party_id, created_at);
CREATE INDEX IF NOT EXISTS party_ledger_tenant_idx ON party_ledger (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS purchase_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES branches(id),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  supplier_id uuid NOT NULL REFERENCES suppliers(id),
  number text NOT NULL,
  status text NOT NULL DEFAULT 'received',
  currency text NOT NULL,
  fx_rate_num bigint NOT NULL DEFAULT 1000000000,
  fx_rate_scale bigint NOT NULL DEFAULT 1000000000,
  subtotal_minor bigint NOT NULL,
  total_minor bigint NOT NULL,
  total_base_minor bigint NOT NULL,
  paid_minor bigint NOT NULL DEFAULT 0,
  payment_method text NOT NULL DEFAULT 'cash',
  due_date date,
  note text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS purchase_receipts_number_key ON purchase_receipts (tenant_id, number);
CREATE INDEX IF NOT EXISTS purchase_receipts_tenant_idx ON purchase_receipts (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS purchase_receipt_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL REFERENCES purchase_receipts(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  name text NOT NULL,
  qty_milli bigint NOT NULL,
  unit_cost_minor bigint NOT NULL,
  line_total_minor bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS purchase_receipt_lines_receipt_idx ON purchase_receipt_lines (receipt_id);
