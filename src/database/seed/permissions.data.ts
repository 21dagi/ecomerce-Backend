import type { staffRole } from '../schema/enums.js';

// Staff permission codes and the four seeded roles (docs/db/02-identity.md).
// Routes check codes, never role names, so a role can change in the database
// without a deploy. A new code is added here and reaches the database on the
// next `pnpm db:seed`.

export interface PermissionDefinition {
  code: string;
  name: string;
  area: 'catalog' | 'orders' | 'payments' | 'marketing' | 'store' | 'reports';
}

export const PERMISSIONS = [
  // Catalog
  { code: 'products.read', name: 'View products', area: 'catalog' },
  { code: 'products.write', name: 'Create and edit products', area: 'catalog' },
  { code: 'brands.write', name: 'Manage brands', area: 'catalog' },
  { code: 'categories.write', name: 'Manage categories', area: 'catalog' },
  { code: 'attributes.write', name: 'Manage attributes', area: 'catalog' },
  { code: 'inventory.adjust', name: 'Adjust stock', area: 'catalog' },
  { code: 'pricing.write', name: 'Change prices', area: 'catalog' },
  { code: 'media.upload', name: 'Upload images', area: 'catalog' },

  // Orders and delivery
  { code: 'orders.read', name: 'View orders', area: 'orders' },
  { code: 'orders.confirm', name: 'Confirm orders', area: 'orders' },
  { code: 'orders.pack', name: 'Pack orders', area: 'orders' },
  { code: 'orders.dispatch', name: 'Dispatch orders', area: 'orders' },
  { code: 'orders.deliver', name: 'Mark orders delivered', area: 'orders' },
  { code: 'orders.cancel', name: 'Cancel orders', area: 'orders' },
  { code: 'orders.edit', name: 'Edit order contact details', area: 'orders' },
  { code: 'drivers.read', name: 'View drivers and companies', area: 'orders' },
  {
    code: 'drivers.write',
    name: 'Manage drivers and companies',
    area: 'orders',
  },
  {
    code: 'drivers.approve',
    name: 'Approve driver applications',
    area: 'orders',
  },
  { code: 'zones.write', name: 'Manage delivery places and prices', area: 'orders' },

  // Payments
  { code: 'payments.read', name: 'View payments', area: 'payments' },
  { code: 'payments.approve', name: 'Approve payments', area: 'payments' },
  { code: 'refunds.request', name: 'Request refunds', area: 'payments' },
  { code: 'refunds.complete', name: 'Complete refunds', area: 'payments' },

  // Marketing
  { code: 'ads.write', name: 'Manage hero ads', area: 'marketing' },
  { code: 'discounts.write', name: 'Manage discount codes', area: 'marketing' },
  { code: 'campaigns.write', name: 'Manage campaigns', area: 'marketing' },

  // Reports
  { code: 'dashboard.read', name: 'View the dashboard', area: 'reports' },
  { code: 'reports.read', name: 'View reports', area: 'reports' },
  { code: 'reports.export', name: 'Export reports', area: 'reports' },

  // Store
  { code: 'customers.read', name: 'View customers', area: 'store' },
  { code: 'customers.write', name: 'Edit and block customers', area: 'store' },
  { code: 'reviews.moderate', name: 'Publish and hide reviews', area: 'store' },
  { code: 'quotes.manage', name: 'Manage quote requests', area: 'store' },
  { code: 'feedback.manage', name: 'Manage customer feedback', area: 'store' },
  { code: 'support.manage', name: 'Reply to support chats', area: 'store' },
  { code: 'warranty.manage', name: 'Manage warranty units', area: 'store' },
  { code: 'staff.manage', name: 'Manage staff accounts', area: 'store' },
  { code: 'settings.write', name: 'Edit store settings', area: 'store' },
  { code: 'activity.read', name: 'View the activity log', area: 'store' },
] as const satisfies readonly PermissionDefinition[];

export type PermissionCode = (typeof PERMISSIONS)[number]['code'];

type StaffRoleCode = (typeof staffRole.enumValues)[number];

export interface RoleDefinition {
  code: StaffRoleCode;
  name: string;
  description: string;
  /** `'all'` grants every permission, including codes added later. */
  permissions: 'all' | readonly PermissionCode[];
}

export const ROLES: readonly RoleDefinition[] = [
  {
    code: 'SUPER_ADMIN',
    name: 'Super admin',
    description: 'Every permission, including staff and settings.',
    permissions: 'all',
  },
  {
    code: 'CATALOG',
    name: 'Catalog',
    description:
      'Products, brands, categories, attributes, inventory, pricing, ads and media.',
    permissions: [
      'products.read',
      'products.write',
      'brands.write',
      'categories.write',
      'attributes.write',
      'inventory.adjust',
      'pricing.write',
      'media.upload',
      'ads.write',
      'dashboard.read',
    ],
  },
  {
    code: 'FINANCE',
    name: 'Finance',
    description: 'Payments, refunds, reports and exports.',
    permissions: [
      'payments.read',
      'payments.approve',
      'refunds.request',
      'refunds.complete',
      'reports.read',
      'reports.export',
      'orders.read',
      'dashboard.read',
    ],
  },
  {
    code: 'DISPATCH',
    name: 'Dispatch',
    description: 'Packing, dispatch, delivery, drivers and delivery zones.',
    permissions: [
      'orders.read',
      'orders.pack',
      'orders.dispatch',
      'orders.deliver',
      'drivers.read',
      'drivers.write',
      'zones.write',
      'dashboard.read',
    ],
  },
];
