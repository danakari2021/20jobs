import type { Role } from '../shared/permissions';

export interface User {
  id: string;
  email: string;
  fullName: string;
  locale: string;
  isPlatformAdmin: boolean;
}

export interface Membership {
  id: string;
  tenantId: string;
  role: Role;
  branchId: string | null;
  tenantName: string;
  tenantSlug: string;
  industryKey: string;
  baseCurrency: string;
  locale: string;
}

export interface MeResponse {
  user: User;
  memberships: Membership[];
  onboardingDraft: Record<string, unknown> | null;
}

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  legalName: string | null;
  industryKey: string;
  country: string;
  timezone: string;
  locale: string;
  baseCurrency: string;
  currencies: string[];
  taxRateBp: number;
  invoicePrefix: string;
  paymentMethods: string[];
  deliveryEnabled: boolean;
  branding: Record<string, unknown>;
  settings: Record<string, unknown>;
  status: string;
  onboardingComplete: boolean;
}

export interface Warehouse {
  id: string;
  name: string;
  code: string;
  isDefault: boolean;
}

export interface Branch {
  id: string;
  name: string;
  code: string;
  address: string | null;
  phone: string | null;
  is_default: boolean;
  warehouses: Warehouse[];
}

export interface Product {
  id: string;
  name: string;
  kind: string;
  description: string | null;
  sku: string | null;
  barcode: string | null;
  unit: string;
  priceMinor: string;
  costMinor: string;
  currency: string;
  taxRateBp: number;
  trackInventory: boolean;
  reorderPointMilli: string;
  isActive: boolean;
  categoryId: string | null;
  categoryName: string | null;
  attributes: Record<string, unknown>;
  qtyMilli: string;
  createdAt: string;
}

export interface Category {
  id: string;
  name: string;
  parent_id: string | null;
}

export interface SaleListItem {
  id: string;
  number: string;
  status: string;
  currency: string;
  customerName: string | null;
  totalMinor: string;
  totalBaseMinor: string;
  createdAt: string;
  cashierName: string | null;
  lineCount: string;
  sourceChannel?: string;
  paymentStatus?: string;
  fulfillmentStatus?: string | null;
}

export interface SaleLine {
  id: string;
  name: string;
  sku: string | null;
  unit: string;
  qtyMilli: string;
  unitPriceMinor: string;
  discountMinor: string;
  taxMinor: string;
  lineTotalMinor: string;
  taxRateBp: number;
  productId: string | null;
}

export interface SalePayment {
  id: string;
  method: string;
  amountMinor: string;
  currency: string;
  amountBaseMinor: string;
  reference: string | null;
}

export interface SaleDetail {
  id: string;
  number: string;
  status: string;
  sourceChannel?: string;
  paymentStatus?: string;
  fulfillmentStatus?: string | null;
  currency: string;
  baseCurrency: string;
  customerName: string | null;
  subtotalMinor: string;
  discountMinor: string;
  taxMinor: string;
  totalMinor: string;
  totalBaseMinor: string;
  paidMinor: string;
  changeMinor: string;
  fxRateNum: string;
  fxRateScale: string;
  createdAt: string;
  branchName: string;
  cashierName: string | null;
  lines: SaleLine[];
  payments: SalePayment[];
}

export interface DashboardData {
  today: {
    revenueMinor: string;
    salesCount: number;
    grossProfitMinor: string;
    avgBasketMinor: string;
  };
  receivablesMinor: string;
  series: Array<{ day: string; revenue: string; count: number }>;
  paymentMix: Array<{ method: string; amount: string; count: string }>;
  topProducts: Array<{ name: string; qtyMilli: string; revenue: string }>;
  lowStock: Array<{ id: string; name: string; qtyMilli: string; reorderPointMilli: string; unit: string }>;
  recentSales: Array<{
    id: string;
    number: string;
    totalMinor: string;
    currency: string;
    createdAt: string;
    status: string;
    customerName: string | null;
  }>;
}

export interface ReportData {
  summary: {
    revenueMinor: string;
    salesCount: number;
    taxMinor: string;
    discountMinor: string;
    grossProfitMinor: string;
    cogsMinor: string;
  };
  groupBy: string;
  rows: Array<Record<string, string>>;
}

export interface TrialBalanceData {
  items: Array<{
    code: string;
    name: string;
    type: string;
    debitMinor: string;
    creditMinor: string;
    balanceMinor: string;
  }>;
  balanced: boolean;
  totalDebitMinor: string;
  totalCreditMinor: string;
}

export interface Member {
  id: string;
  email: string;
  full_name: string | null;
  role: Role;
  status: string;
  branch_id: string | null;
  branch_name: string | null;
  user_id: string | null;
  created_at: string;
}

export interface ExchangeRate {
  id: string;
  base_currency: string;
  quote_currency: string;
  rate_num: string;
  rate_scale: string;
  effective_at: string;
  source: string;
}

export interface StockLevel {
  productId: string;
  productName: string;
  sku: string | null;
  unit: string;
  warehouseId: string;
  warehouseName: string;
  qtyMilli: string;
  reorderPointMilli: string;
  priceMinor: string;
}

export interface StockMovement {
  id: string;
  kind: string;
  qtyMilli: string;
  note: string | null;
  createdAt: string;
  productId: string;
  productName: string;
  warehouseName: string;
  actorName: string | null;
  refType: string | null;
  refId: string | null;
}

export interface AuditEvent {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAt: string;
  actorName: string | null;
  metadata: Record<string, unknown>;
}

/* ---------- Phase 4: operations ---------- */

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  creditLimitMinor: string;
  isActive: boolean;
  createdAt: string;
  balanceMinor: string;
}

export interface AgingRow {
  id: string;
  name: string;
  phone: string | null;
  creditLimitMinor: string;
  balanceMinor: string;
  currentMinor: string;
  days1to30Minor: string;
  days31to60Minor: string;
  over60Minor: string;
  overdueMinor: string;
  openInvoices: number;
}

export interface PartyLedgerEntry {
  id: string;
  entryType: string;
  amountMinor: string;
  currency: string;
  dueDate: string | null;
  memo: string | null;
  createdAt: string;
}

export interface CashSession {
  id: string;
  branchId: string;
  branchName: string;
  registerName: string;
  status: string;
  openingCashMinor: string;
  expectedCashMinor: string | null;
  countedCashMinor: string | null;
  differenceMinor: string | null;
  note: string | null;
  openedAt: string;
  closedAt: string | null;
  openedByName: string | null;
  closedByName: string | null;
}

export interface CashMovement {
  id: string;
  kind: string;
  amountMinor: string;
  amountBaseMinor: string;
  currency: string;
  method: string;
  note: string | null;
  createdAt: string;
  actorName: string | null;
}

export interface CashSessionView {
  session: CashSession | null;
  movements: CashMovement[];
  totals: { netMinor: string; expectedCashMinor: string; movementCount: number } | null;
}

export interface Expense {
  id: string;
  category: string;
  description: string;
  amountMinor: string;
  amountBaseMinor: string;
  currency: string;
  method: string;
  spentAt: string;
  createdAt: string;
  branchName: string;
  createdByName: string | null;
}

export interface PurchaseReceipt {
  id: string;
  number: string;
  supplierName: string;
  branchName: string;
  currency: string;
  totalMinor: string;
  totalBaseMinor: string;
  paidMinor: string;
  status: string;
  dueDate: string | null;
  createdAt: string;
  lineCount: string;
}

export interface ProfitReport {
  summary: {
    netSalesMinor: string;
    discountsBaseMinor: string;
    cogsMinor: string;
    grossProfitMinor: string;
    operatingExpensesMinor: string;
    netProfitMinor: string;
    taxMinor: string;
    marginBp: number;
  };
  expenses: {
    totalMinor: string;
    categories: Array<{ category: string; totalBaseMinor: string; count: string }>;
  };
  dataQuality: { linesWithoutCost: number; costDataComplete: boolean };
}
