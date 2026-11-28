/**
 * Roles and permissions. This matrix is the single source of truth: the API
 * enforces it on every tenant-scoped request and the UI uses it to hide
 * controls the signed-in member cannot use.
 */
export const ROLES = [
  'owner',
  'admin',
  'branch_manager',
  'accountant',
  'cashier',
  'inventory_manager',
  'salesperson',
  'technician',
  'delivery',
  'auditor',
] as const;

export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'dashboard:read',
  'products:read',
  'products:write',
  'inventory:read',
  'inventory:adjust',
  'sales:read',
  'sales:create',
  'sales:void',
  'price:override',
  'reports:read',
  'accounting:read',
  'settings:read',
  'settings:write',
  'staff:manage',
  'cash:operate',
  'expenses:read',
  'expenses:write',
  'finance:read',
  'finance:write',
  'purchases:read',
  'purchases:write',
  'customers:read',
  'customers:write',
  'suppliers:read',
  'suppliers:write',
  'storefront:read',
  'storefront:manage',
  'storefront:orders',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const READ_ONLY: Permission[] = [
  'dashboard:read',
  'products:read',
  'inventory:read',
  'sales:read',
  'reports:read',
  'accounting:read',
  'settings:read',
  'expenses:read',
  'finance:read',
  'purchases:read',
  'customers:read',
  'suppliers:read',
  'storefront:read',
];

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  owner: [...PERMISSIONS],
  admin: [...PERMISSIONS],
  branch_manager: [
    'dashboard:read',
    'products:read',
    'products:write',
    'inventory:read',
    'inventory:adjust',
    'sales:read',
    'sales:create',
    'sales:void',
    'price:override',
    'reports:read',
    'settings:read',
    'staff:manage',
    'cash:operate',
    'expenses:read',
    'expenses:write',
    'finance:read',
    'finance:write',
    'purchases:read',
    'purchases:write',
    'customers:read',
    'customers:write',
    'suppliers:read',
    'suppliers:write',
    'storefront:read',
    'storefront:manage',
    'storefront:orders',
  ],
  accountant: [
    'dashboard:read',
    'products:read',
    'inventory:read',
    'sales:read',
    'reports:read',
    'accounting:read',
    'settings:read',
    'cash:operate',
    'expenses:read',
    'expenses:write',
    'finance:read',
    'finance:write',
    'purchases:read',
    'customers:read',
    'customers:write',
    'suppliers:read',
    'suppliers:write',
    'storefront:read',
    'storefront:orders',
  ],
  cashier: [
    'dashboard:read',
    'products:read',
    'sales:read',
    'sales:create',
    'cash:operate',
    'customers:read',
    'storefront:read',
    'storefront:orders',
  ],
  inventory_manager: [
    'dashboard:read',
    'products:read',
    'products:write',
    'inventory:read',
    'inventory:adjust',
    'sales:read',
    'reports:read',
    'purchases:read',
    'purchases:write',
    'suppliers:read',
    'suppliers:write',
  ],
  salesperson: [
    'dashboard:read',
    'products:read',
    'sales:read',
    'sales:create',
    'cash:operate',
    'customers:read',
    'storefront:read',
    'storefront:orders',
  ],
  technician: ['dashboard:read', 'products:read', 'sales:read', 'storefront:read'],
  delivery: ['dashboard:read', 'sales:read'],
  auditor: READ_ONLY,
};

export function permissionsFor(role: Role): Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

export function can(role: Role | undefined | null, permission: Permission): boolean {
  if (!role) return false;
  return permissionsFor(role).includes(permission);
}

export const ROLE_LABEL_KEY: Record<Role, string> = {
  owner: 'role.owner',
  admin: 'role.admin',
  branch_manager: 'role.branch_manager',
  accountant: 'role.accountant',
  cashier: 'role.cashier',
  inventory_manager: 'role.inventory_manager',
  salesperson: 'role.salesperson',
  technician: 'role.technician',
  delivery: 'role.delivery',
  auditor: 'role.auditor',
};

/** Payment methods are tenant-configurable; these are the supported kinds. */
export const PAYMENT_METHODS = [
  'cash',
  'card',
  'transfer',
  'wallet',
  'credit',
  'installment',
  'cod',
  'gift_card',
  'crypto',
] as const;

export type PaymentMethodKey = (typeof PAYMENT_METHODS)[number];

/** Which settlement account a method posts to in the chart of accounts. */
export const PAYMENT_ACCOUNT_CODE: Record<PaymentMethodKey, string> = {
  cash: '1000',
  card: '1010',
  transfer: '1010',
  wallet: '1010',
  credit: '1100',
  installment: '1100',
  cod: '1000',
  gift_card: '2100',
  crypto: '1010',
};

/** Methods that never settle money at the moment of sale. */
export const DEFERRED_METHODS: PaymentMethodKey[] = ['credit', 'installment', 'cod'];
