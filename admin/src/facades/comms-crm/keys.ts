import type { CommsCustomerKey } from '@nessie/schemas'

export const commsCrmKeys = {
  all: ['comms-crm'] as const,
  authorities: ['comms-crm', 'authorities'] as const,
  customersRoot: ['comms-crm', 'customers'] as const,
  customers: (teamId: string, query: string) => ['comms-crm', 'customers', teamId, query] as const,
  customerPlaceholder: ['comms-crm', 'customer', 'none'] as const,
  customer: (key: CommsCustomerKey) =>
    ['comms-crm', 'customer', key.provider, key.teamId, key.recordId] as const,
  fields: (userId: string | undefined, organizationId: string | null | undefined, key: CommsCustomerKey | null) =>
    ['comms-crm', 'fields', userId, organizationId, key] as const,
}
