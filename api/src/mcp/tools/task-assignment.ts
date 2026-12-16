import { z } from 'zod'
import type { TaskStatus } from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/db'
import { publishTaskUpdated, taskTeamScope } from '@nessie/team-admin'
import { assignTask, projectTaskForViewer, taskViewerOf } from '../../services/tasks.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { admitMcpAgentActor } from './agents.js'
import { describeWriteFailure, TASK_NOT_REACHABLE } from './boards.js'

const Assignee = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), id: z.string().uuid() }).strict(),
  z.object({ kind: z.literal('agent'), id: z.string().uuid() }).strict(),
]).nullable()

export const taskAssignmentTools = (): McpToolDefinition[] => [{
  name: 'nessie_task_assignee_list', title: 'Read ticket assignees', effect: 'read',
  description: 'List current selected-team people and agents this account may assign to a reachable ticket. '
    + 'Use these ids with nessie_task_assign; another team and private inaccessible agents are excluded.',
  inputSchema: { taskId: z.string().uuid() },
  run: async (context, input) => {
    requireScope(context.scopes, 'boards_read')
    if (!await context.getTask(input.taskId as string)) return { error: TASK_NOT_REACHABLE }
    if (!context.taskAssignees) return { error: 'Ticket assignees are unavailable.' }
    // The person's live authority, prepared as the agent tools prepare it: an
    // unprepared actor reads no agent in a UOA team (docs/standards/paired-agents.md).
    const admitted = await admitMcpAgentActor(context)
    return 'code' in admitted ? admitted : context.taskAssignees(admitted.actor)
  },
}, {
  name: 'nessie_task_assign', title: 'Assign a ticket', effect: 'write',
  description: 'Assign one current person or accessible agent from nessie_task_assignee_list, '
    + 'or pass assignee null to unassign. Uses the normal assignment rules and external-source write-back; '
    + 'provider writes respect read-only sources, identity links and current access.',
  inputSchema: { taskId: z.string().uuid(), assignee: Assignee },
  run: async (context, input) => {
    requireScope(context.scopes, 'boards_write')
    const taskId = input.taskId as string
    if (!await context.getTask(taskId)) return { error: TASK_NOT_REACHABLE }
    const assignee = Assignee.parse(input.assignee)
    const admitted = await admitMcpAgentActor(context)
    if ('code' in admitted) return admitted
    const actorContext = admitted.actor
    if (assignee) {
      if (!context.taskAssignees) return { error: 'Ticket assignees are unavailable.' }
      const available = await context.taskAssignees(actorContext)
      const choices = assignee.kind === 'user' ? available.people : available.agents
      if (!choices.some(choice => choice.id === assignee.id)) {
        return { error: 'Choose a current ticket assignee from nessie_task_assignee_list.', retryable: false }
      }
    }
    const result = await assignTask(context.prisma, {
      taskId, organizationId: actorContext.tenant.organizationId, actorContext,
      assigneeUserId: assignee?.kind === 'user' ? assignee.id : null,
      assigneeAgentId: assignee?.kind === 'agent' ? assignee.id : null,
      ...(context.taskEventOrigin ? { origin: context.taskEventOrigin } : {}),
    }, context.encryptionKeyRing, context.humanAuthority)
    if ('error' in result) return describeWriteFailure(result)
    if (context.realtime) await publishTaskUpdated(context.realtime, [await taskTeamScope(context.prisma, {
      organizationId: context.actorContext.tenant.organizationId, taskId: result.id,
      fallbackTeamId: selectedTeamIdOf(context.actorContext.tenant),
    })], result.id, result.status as TaskStatus)
    return { task: await projectTaskForViewer(context.prisma, result,
      taskViewerOf(context.actorContext, context.personDisplays)) }
  },
}]
