import { teamOrOrganizationScope } from '@nessie/db'
import { parseChannelId, parseProjectId } from '@nessie/schemas'
import type { PgRealtimeTransport } from '@nessie/runtime'

/** No names or membership data cross the wire; the one-row REST read checks entitlement. */
export const publishDirectoryChange = (
  realtime: Pick<PgRealtimeTransport, 'publishWs'>,
  scope: { organizationId: string; teamId: string },
  resource: { kind: 'channel'; id: string } | { kind: 'project'; id: string },
) => realtime.publishWs([teamOrOrganizationScope(scope)], {
  event: 'directory.updated',
  data: resource.kind === 'channel'
    ? { kind: 'channel', id: parseChannelId(resource.id) }
    : { kind: 'project', id: parseProjectId(resource.id) },
})
