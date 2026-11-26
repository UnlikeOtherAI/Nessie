import { isSelectedTeam, writeAuditEntryInTransaction } from '@nessie/db'
import { isAdminActor } from '@nessie/schemas'
import { repaintProjectBoards, triageWritableTasksWhere } from '@nessie/team-admin'
import { z } from 'zod'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { TASK_NOT_REACHABLE } from './boards.js'

export const deleteTicketTool: McpToolDefinition = {
  name: 'nessie_task_delete', title: 'Delete a ticket', effect: 'delete',
  description: 'Permanently delete one native Nessie board ticket and its comments. '
    + 'Tickets inside an epic stay on the board. Manage mirrored tickets in their source.',
  inputSchema: { taskId: z.string().uuid() },
  run: async (context, input) => {
    requireScope(context.scopes, 'boards_write')
    const actor = context.actorContext
    const { organizationId, teamId } = actor.tenant
    const taskId = input.taskId as string
    const unavailable = { error: TASK_NOT_REACHABLE }
    if (!isSelectedTeam(teamId) || actor.actor.actorType !== 'user') return unavailable
    const task = await context.getTask(taskId)
    if (!task) return unavailable
    if (task.externalLink) return { error: 'Delete a mirrored ticket in its source.', code: 'EXTERNAL_TICKET' }
    const viewer = { organizationId, teamId, userId: actor.actor.actorId, isOrganizationAdmin: isAdminActor(actor) }
    const deleted = await context.prisma.$transaction(async tx => {
      const result = await tx.task.deleteMany({ where: {
        ...triageWritableTasksWhere(viewer), id: taskId, projectId: task.projectId ?? null,
        runId: task.runId ?? null, externalLink: null,
        OR: [{ boardId: null }, { board: { archivedAt: null } }],
      } })
      if (!result.count) return false
      await writeAuditEntryInTransaction(tx, {
        organizationId, teamId, projectId: task.projectId, actorType: 'user', actorId: viewer.userId,
        requestId: actor.actionContext.requestId, action: 'task.delete', resourceType: 'task',
        resourceId: taskId, outcome: 'success', metadata: { via: 'mcp_agent_credential',
          agentCredentialId: actor.actionContext.agentCredentialId ?? null },
      })
      return true
    })
    if (!deleted) return unavailable
    if (context.realtime && task.projectId) {
      await repaintProjectBoards(context.prisma, context.realtime, { organizationId, id: task.projectId })
        .catch(() => console.warn('[mcp] board refresh failed after ticket deletion'))
    }
    return { deleted: true, taskId }
  },
}
