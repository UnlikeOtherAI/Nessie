import type { PgRealtimeTransport } from '@nessie/runtime'
import { parseOrganizationId, parseTaskId, parseTeamId, type TaskStatus, type WsScope } from '@nessie/schemas'

/**
 * The realtime scope of one team's channel-less content — a ticket or a board.
 * The organisation scope reached every team's sockets; a connection holds only
 * its own session's team scope (`authorizeTeamScopes`).
 */
export const teamScope = (organizationId: string, teamId: string): WsScope => ({
  kind: 'team',
  organizationId: parseOrganizationId(organizationId),
  teamId: parseTeamId(teamId),
})

export const publishTaskUpdated = async (
  transport: Pick<PgRealtimeTransport, 'publishWs'>,
  scopes: WsScope[],
  taskId: string,
  status: TaskStatus,
  options: { idempotencyKey?: string; timestamp?: string } = {},
): Promise<void> => {
  await transport.publishWs(scopes, {
    data: { taskId: parseTaskId(taskId), status },
    event: 'task.updated',
    ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
    ...(options.timestamp ? { ts: options.timestamp } : {}),
  })
}
