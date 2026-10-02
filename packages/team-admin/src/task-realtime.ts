import type { PrismaClient } from '@prisma/client'
import type { PgRealtimeTransport } from '@nessie/runtime'
import { parseOrganizationId, parseTaskId, parseTeamId, type TaskStatus, type WsScope } from '@nessie/schemas'

import { projectOwningTeamId } from './project-structure.js'

/**
 * The realtime scope of one team's channel-less content — a ticket or a board.
 * The organisation scope reached every team's sockets; a connection holds only
 * its own session's team scope (`withSessionTeamScope` in the api).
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

/**
 * The team a ticket's events are published to — the ticket's own, never the
 * caller's: its project's team; for a projectless ticket the team it was
 * given (`Task.teamId`), else the team of the project its run's room is in.
 * Null when it has none of those (a run in the shared channel root), so the
 * caller can fall back to its own selected team, which reaches it there.
 */
export const taskOwningTeamId = async (
  prisma: Pick<PrismaClient, 'project' | 'task'>,
  taskId: string,
): Promise<string | null> => {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: {
      projectId: true,
      teamId: true,
      run: {
        select: {
          thread: { select: { channel: { select: { project: { select: { channelRoot: true, id: true } } } } } },
        },
      },
    },
  })
  if (!task) return null
  if (task.projectId) return projectOwningTeamId(prisma, task.projectId)
  if (task.teamId) return task.teamId
  const runProject = task.run?.thread.channel.project
  return runProject && !runProject.channelRoot ? projectOwningTeamId(prisma, runProject.id) : null
}

/** `teamScope` of the ticket's own team, or of `fallbackTeamId` when it has none. */
export const taskTeamScope = async (
  prisma: Pick<PrismaClient, 'project' | 'task'>,
  input: { organizationId: string; taskId: string; fallbackTeamId: string },
): Promise<WsScope> =>
  teamScope(input.organizationId, (await taskOwningTeamId(prisma, input.taskId)) ?? input.fallbackTeamId)
