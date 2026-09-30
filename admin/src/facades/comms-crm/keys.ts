import type { CommsCustomerKey, CrmRecordKind } from '@nessie/schemas'

export const commsCrmKeys = {
  all: ['comms-crm'] as const,
  authorities: ['comms-crm', 'authorities'] as const,
  customersRoot: ['comms-crm', 'customers'] as const,
  customers: (teamId: string, query: string) => ['comms-crm', 'customers', teamId, query] as const,
  customerPlaceholder: ['comms-crm', 'customer', 'none'] as const,
  customer: (key: Pick<CommsCustomerKey, 'provider' | 'teamId' | 'recordId'>) =>
    ['comms-crm', 'customer', key.provider, key.teamId, key.recordId] as const,
  recordFields: (identity: string | undefined, kind: CrmRecordKind | undefined,
    provider: string | undefined, teamId: string | undefined) =>
    ['comms-crm', 'fields', identity, kind, provider, teamId] as const,
  recordDetail: (identity: string | undefined, kind: CrmRecordKind | undefined,
    provider: string | undefined, teamId: string | undefined, recordId: string) =>
    ['comms-crm', 'record', identity, kind, provider, teamId, recordId] as const,
  recordDirectory: (identity: string | undefined, kind: CrmRecordKind) =>
    ['comms-crm', 'directory', identity, kind] as const,
}
