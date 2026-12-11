import type { PrismaClient } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import type { PgRealtimeTransport } from '@nessie/runtime'
import { parseTaskId, type TaskActivityChanges } from '@nessie/schemas'

import { teamScope } from './task-realtime.js'

type Transport = Pick<PgRealtimeTransport, 'publishWs'>

/**
 * Parts of a ticket changed. Content-free — ids and the names of the parts
 * (`changes`), on the team scope (`teamScope`), inside the unchanged envelope —
 * so the client's refetch is the entitlement check and a replica or client that
 * predates the name ignores it (the `board.updated` precedent). `changes` says
 * which reads can hold the change, so a client refreshes those and not the
 * project's lists for a comment on an open ticket; a writer that names none
 * tells every client to refresh them all. A projectless task has no board to
 * repaint and no `projectId` to name, so it publishes nothing.
 */
export const publishTaskActivity = async (
  transport: Transport,
  input: {
    organizationId: string; taskId: string; projectId: string | null; teamId: string
    changes?: TaskActivityChanges
  },
): Promise<void> => {
  if (!input.projectId) return
  await transport.publishWs([teamScope(input.organizationId, input.teamId)], {
    event: 'task.activity',
    data: {
      taskId: parseTaskId(input.taskId), projectId: input.projectId,
      ...(input.changes ? { changes: [...input.changes] } : {}),
    },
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

/**
 * `board.updated` for a project, on the team that owns it: what a write that
 * changes a project's boards (a board, a label, a type, a cleared Done
 * column) publishes. A project in no team publishes nothing.
 */
export const repaintProjectBoards = async (
  prisma: Pick<PrismaClient, 'project'>,
  transport: Transport,
  project: { id: string; organizationId: string },
): Promise<void> => {
  const teamId = await projectOwningTeamId(prisma, project.id)
  if (!teamId) return
  await publishProjectBoardUpdated(transport, { organizationId: project.organizationId, projectId: project.id, teamId })
}
