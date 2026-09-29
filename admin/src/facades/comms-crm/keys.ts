import type { CommsCustomerKey } from '@nessie/schemas'

export const commsCrmKeys = {
  all: ['comms-crm'] as const,
  authoritiesRoot: ['comms-crm', 'authorities'] as const,
  authorities: (conversationId: string) => ['comms-crm', 'authorities', conversationId] as const,
  customersRoot: ['comms-crm', 'customers'] as const,
  customers: (teamId: string, query: string, conversationId: string) =>
    ['comms-crm', 'customers', teamId, query, conversationId] as const,
  customerPlaceholder: ['comms-crm', 'customer', 'none'] as const,
  customer: (key: CommsCustomerKey) =>
    ['comms-crm', 'customer', key.provider, key.teamId, key.recordId] as const,
  links: (conversationId: string) => ['comms-crm', 'links', conversationId] as const,
}
