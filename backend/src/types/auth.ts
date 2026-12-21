export const ROLES = [
  'customer',
  'rider',
  'super_admin',
  'ops_manager',
  'procurement_officer',
  'warehouse_staff',
  'dispatcher',
  'support_agent',
  'analyst',
] as const;

export type UserRole = (typeof ROLES)[number];

export const ADMIN_ROLES: UserRole[] = [
  'super_admin',
  'ops_manager',
  'procurement_officer',
  'warehouse_staff',
  'dispatcher',
  'support_agent',
  'analyst',
];

export type Permission =
  | 'dashboard:read'
  | 'customers:read'
  | 'customers:write'
  | 'orders:read'
  | 'orders:manage'
  | 'orders:refund'
  | 'support:read'
  | 'support:manage'
  | 'farmers:read'
  | 'farmers:write'
  | 'procurement:read'
  | 'procurement:write'
  | 'quality:read'
  | 'quality:write'
  | 'catalog:read'
  | 'catalog:write'
  | 'inventory:read'
  | 'inventory:write'
  | 'fulfillment:read'
  | 'fulfillment:write'
  | 'delivery:read'
  | 'delivery:write'
  | 'rider:operate'
  | 'promotions:read'
  | 'promotions:write'
  | 'reports:read'
  | 'reports:export'
  | 'admins:manage'
  | 'settings:manage'
  | 'audit:read';

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  customer: [],
  rider: ['rider:operate'],
  super_admin: [
    'dashboard:read',
    'customers:read',
    'customers:write',
    'orders:read',
    'orders:manage',
    'orders:refund',
    'support:read',
    'support:manage',
    'farmers:read',
    'farmers:write',
    'procurement:read',
    'procurement:write',
    'quality:read',
    'quality:write',
    'catalog:read',
    'catalog:write',
    'inventory:read',
    'inventory:write',
    'fulfillment:read',
    'fulfillment:write',
    'delivery:read',
    'delivery:write',
    'rider:operate',
    'promotions:read',
    'promotions:write',
    'reports:read',
    'reports:export',
    'admins:manage',
    'settings:manage',
    'audit:read',
  ],
  ops_manager: [
    'dashboard:read',
    'customers:read',
    'orders:read',
    'orders:manage',
    'orders:refund',
    'support:read',
    'support:manage',
    'farmers:read',
    'farmers:write',
    'procurement:read',
    'procurement:write',
    'quality:read',
    'quality:write',
    'catalog:read',
    'catalog:write',
    'inventory:read',
    'inventory:write',
    'fulfillment:read',
    'fulfillment:write',
    'delivery:read',
    'delivery:write',
    'promotions:read',
    'promotions:write',
    'reports:read',
    'reports:export',
    'audit:read',
  ],
  procurement_officer: [
    'dashboard:read',
    'farmers:read',
    'farmers:write',
    'procurement:read',
    'procurement:write',
    'quality:read',
    'inventory:read',
    'reports:read',
  ],
  warehouse_staff: [
    'dashboard:read',
    'procurement:read',
    'quality:read',
    'quality:write',
    'catalog:read',
    'inventory:read',
    'inventory:write',
    'fulfillment:read',
    'fulfillment:write',
    'orders:read',
  ],
  dispatcher: [
    'dashboard:read',
    'orders:read',
    'fulfillment:read',
    'delivery:read',
    'delivery:write',
    'rider:operate',
  ],
  support_agent: [
    'dashboard:read',
    'customers:read',
    'orders:read',
    'orders:manage',
    'support:read',
    'support:manage',
  ],
  analyst: ['dashboard:read', 'reports:read', 'reports:export', 'orders:read', 'inventory:read', 'procurement:read'],
};

export interface AuthPrincipal {
  userId: string;
  role: UserRole;
  name?: string;
  email?: string;
  phone?: string;
  sessionId: string;
  permissions: Permission[];
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthPrincipal;
      requestId?: string;
      rawBody?: Buffer;
    }
  }
}
