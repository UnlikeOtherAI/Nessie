import type { CrmRecordKind } from '@nessie/schemas'

/** Native object routes preserve exact source identity, including mapped-person aliases. */
export const crmRecordPath = (scope: { kind: CrmRecordKind; provider: 'deepcrm' | 'hubspot'; teamId: string; objectId?: string }, id: string) =>
  scope.kind === 'objects' && scope.objectId
    ? `/comms/records/${scope.provider}/${encodeURIComponent(scope.teamId)}/${encodeURIComponent(scope.objectId)}/${encodeURIComponent(id)}`
    : `/comms/${scope.kind === 'businesses' ? 'businesses' : 'customers'}/${scope.provider}/${encodeURIComponent(scope.teamId)}/${encodeURIComponent(id)}`
