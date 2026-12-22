import type { CommsOutboxUpdatedEvent } from '@nessie/schemas'
import { parseOrganizationId, parseTeamId, parseUserId } from '@nessie/executor-protocol/ids'
import type { PgRealtimeTransport } from '@nessie/runtime'
import { teamScope } from '@nessie/team-admin'

type OutboxRealtimePublisher = Pick<PgRealtimeTransport, 'publishWs'> | null | undefined

/** Content-free team-scoped Outbox change hint; REST reads remain authoritative. */
export const publishOutboxChange = async (
  realtime: OutboxRealtimePublisher,
  scope: { organizationId: string; teamId: string },
  data: CommsOutboxUpdatedEvent = {},
): Promise<void> => {
  if (!realtime) return
  await realtime.publishWs([teamScope(scope.organizationId, scope.teamId)], {
    event: 'comms.outbox.updated',
    data,
  }).catch(() => undefined)
}

/** Seen state is per-user, so only that user's sockets in the team need a hint. */
export const publishOutboxSeen = async (
  realtime: OutboxRealtimePublisher,
  scope: { organizationId: string; teamId: string; userId: string },
  itemId: string,
): Promise<void> => {
  if (!realtime) return
  await realtime.publishWs([{
    kind: 'user',
    organizationId: parseOrganizationId(scope.organizationId),
    teamId: parseTeamId(scope.teamId),
    userId: parseUserId(scope.userId),
  }], {
    event: 'comms.outbox.updated',
    data: { itemId, action: 'seen' },
  }).catch(() => undefined)
}
