import type { PgRealtimeTransport } from '@nessie/runtime'
import { teamScope } from '@nessie/team-admin'

/** The event is only a team-scoped hint; REST reads decide what each viewer sees. */
export const publishContactChange = (
  realtime: Pick<PgRealtimeTransport, 'publishWs'>,
  organizationId: string,
  teamId: string,
) => realtime.publishWs([teamScope(organizationId, teamId)], {
  event: 'comms.contacts.updated', data: {},
})
