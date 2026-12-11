const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface EntraConfig {
  tenantId: string;
  clientId: string;
}

export function entraConfig(
  enabled: string | undefined,
  tenantId: string | undefined,
  clientId: string | undefined,
): EntraConfig | undefined {
  if (enabled === undefined || enabled === 'false') return undefined;
  if (enabled !== 'true')
    throw new Error('ENTRA_STAFF_ENABLED must be true or false.');
  if (!tenantId || !uuid.test(tenantId) || !clientId || !uuid.test(clientId)) {
    throw new Error('ENTRA_TENANT_ID and ENTRA_CLIENT_ID must be valid UUIDs.');
  }
  return { tenantId: tenantId.toLowerCase(), clientId: clientId.toLowerCase() };
}
