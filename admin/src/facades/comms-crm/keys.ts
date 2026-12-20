import type { CommsCustomerKey, CrmObject, CrmRecordKind } from '@nessie/schemas'

const recordDetail = (identity: string | undefined, kind: CrmRecordKind | undefined,
  provider: string | undefined, teamId: string | undefined, recordId: string, objectId?: string,
  authorityId?: string, revision?: string) =>
  ['comms-crm', 'record', identity, kind, provider, teamId, authorityId, revision, objectId, recordId] as const

export const commsCrmKeys = {
  all: ['comms-crm'] as const,
  watch: (identity: string, scope: Pick<CrmObject, 'provider' | 'teamId'> | null,
    recordId: string, part: 'settings' | 'targets' = 'settings') =>
    ['comms-crm', 'watch', identity, scope?.provider, scope?.teamId, recordId, part] as const,
  journal: (identity: string, kind: 'timeline' | 'context',
    scope: { authorityId: string; authorityVersion: string; objectId: string }, recordId: string) =>
    ['comms-crm', 'journal', kind, identity, scope.authorityId, scope.authorityVersion, scope.objectId, recordId] as const,
  authorities: ['comms-crm', 'authorities'] as const,
  customersRoot: ['comms-crm', 'customers'] as const,
  customers: (teamId: string, query: string) => ['comms-crm', 'customers', teamId, query] as const,
  authoritiesFor: (identity: string) => ['comms-crm', 'authorities', identity] as const,
  customersFor: (identity: string, teamId: string, query: string) => ['comms-crm', 'customers', teamId, query, identity] as const,
  customersDirectory: (identity: string) => ['comms-crm', 'customers', identity] as const,
  customerFor: (identity: string, key: Pick<CommsCustomerKey, 'provider' | 'teamId' | 'recordId'> | null) =>
    ['comms-crm', 'customer', key?.provider, key?.teamId, key?.recordId, identity] as const,
  customerPlaceholder: ['comms-crm', 'customer', 'none'] as const,
  customer: (key: Pick<CommsCustomerKey, 'provider' | 'teamId' | 'recordId'>) =>
    ['comms-crm', 'customer', key.provider, key.teamId, key.recordId] as const,
  recordFields: (identity: string | undefined, kind: CrmRecordKind | undefined,
    provider: string | undefined, teamId: string | undefined, objectId?: string, authorityId?: string,
    revision?: string) =>
    ['comms-crm', 'fields', identity, kind, provider, teamId, authorityId, revision, objectId] as const,
  recordDetail,
  recordDetailView: (includeDeleted: boolean, ...scope: Parameters<typeof recordDetail>) =>
    [...recordDetail(...scope), includeDeleted] as const,
  recordDirectory: (identity: string | undefined, kind: CrmRecordKind) =>
    ['comms-crm', 'directory', identity, kind] as const,
  recordDirectoryScope: (identity: string | undefined, kind: CrmRecordKind, scope: string) =>
    [...commsCrmKeys.recordDirectory(identity, kind), scope] as const,
  assignmentBusinesses: (identity: string | undefined, teamId: string, query: string) =>
    ['comms-crm', 'directory', identity, 'businesses', 'assignment', teamId, query] as const,
  assignmentLocations: (identity: string | undefined, teamId: string, objectId: string,
    query: string) =>
    ['comms-crm', 'directory', identity, 'objects', 'assignment-location',
      teamId, objectId, query] as const,
  personAffiliations: (identity: string | undefined, authorityId: string, authorityVersion: string,
    schemaVersion: string, objectId: string, personId: string, relationIds: string[]) =>
    ['comms-crm', 'person-affiliations', identity, authorityId, authorityVersion,
      schemaVersion, objectId, personId, relationIds] as const,
  catalog: (identity: string, provider?: string, teamId?: string) =>
    ['comms-crm', 'catalog', identity, provider, teamId] as const,
  setup: (identity: string, provider?: string, teamId?: string) =>
    ['comms-crm', 'setup', identity, provider, teamId] as const,
  relations: (identity: string, authorityId: string, revision: string, objectId: string,
    recordId: string, relationId: string, direction: string) =>
    ['comms-crm', 'relations', identity, authorityId, revision, objectId, recordId, relationId, direction] as const,
}

/** Where a record read's key holds the revision it was read at (`recordDetail`). */
const RECORD_REVISION = 7

/** Whether two record read keys name the same reader's read of the same record, whatever revision each was read at. */
export const sameRecordAtAnyRevision = (left: readonly unknown[], right: readonly unknown[]): boolean =>
  left.length === right.length && left[1] === 'record' && right[1] === 'record'
  && left.every((part, index) => index === RECORD_REVISION || part === right[index])

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Watch routes require DeepCRM and canonical UUID team/record ids (never legacy externalTeamId CUIDs). */
export const isValidWatchTarget = (
  scope: Pick<CrmObject, 'provider' | 'teamId'> | null,
  recordId: string,
): scope is Pick<CrmObject, 'provider' | 'teamId'> =>
  Boolean(scope && scope.provider === 'deepcrm' && UUID_RE.test(scope.teamId) && UUID_RE.test(recordId))

/** Active-only CRM subresource queries that 404 once a record is soft-deleted. */
export const isDeletedRecordSubresourceQuery = (queryKey: readonly unknown[], recordId: string): boolean => {
  if (!recordId) return false
  if (queryKey[0] === 'comms-crm') {
    if (queryKey[1] === 'journal' || queryKey[1] === 'person-affiliations') return queryKey[7] === recordId
    if (queryKey[1] === 'relations') return queryKey[6] === recordId
  }
  if (queryKey[0] === 'comms-contacts' && queryKey[1] === 'record-assignments') {
    const target = queryKey[3]
    return Boolean(target && typeof target === 'object' && 'recordId' in target
      && (target as { recordId?: unknown }).recordId === recordId)
  }
  return false
}
