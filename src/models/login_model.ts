export const staffRoles = [
  'ADMIN',
  'CUSTOMER_SERVICE',
  'INVENTORY_MANAGEMENT',
] as const;
export const supportedRoles = ['CUSTOMER', ...staffRoles] as const;
export type UserRole = (typeof supportedRoles)[number];
