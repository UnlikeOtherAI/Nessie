import type { PgRealtimeTransport } from '@nessie/runtime'
import { parseTaskId } from '@nessie/schemas'

import { teamScope } from './task-realtime.js'

type Transport = Pick<PgRealtimeTransport, 'publishWs'>

/**
 * A ticket's comments or files changed. Content-free — ids only, on the
 * team scope (`teamScope`), inside the unchanged envelope — so the client's refetch
 * is the entitlement check and a replica or client that predates the name
 * ignores it (the `board.updated` precedent). A projectless task has no board
 * to repaint and no `projectId` to name, so it publishes nothing.
 */
export const publishTaskActivity = async (
  transport: Transport,
  input: { organizationId: string; taskId: string; projectId: string | null; teamId: string },
): Promise<void> => {
  if (!input.projectId) return
  await transport.publishWs([teamScope(input.organizationId, input.teamId)], {
    event: 'task.activity',
    data: { taskId: parseTaskId(input.taskId), projectId: input.projectId },
  })
}

/**
 * A board's labels or ticket types changed (created, renamed, recoloured,
 * re-marked, reordered or deleted), so every card repaints. Ids only: no
 * label or type name ever rides the frame.
 */
export const publishProjectBoardUpdated = async (
  transport: Transport,
  input: { organizationId: string; projectId: string; teamId: string },
): Promise<void> => {
  await transport.publishWs([teamScope(input.organizationId, input.teamId)], {
    event: 'board.updated',
    data: { projectId: input.projectId },
  })
}
