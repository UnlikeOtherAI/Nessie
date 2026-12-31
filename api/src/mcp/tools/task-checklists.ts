import { z } from 'zod'
import { CreateTaskChecklistBodySchema, EditTaskChecklistBodySchema } from '@nessie/schemas'
import { getTaskChecklist, projectOwningTeamId, publishTaskActivity, writeTaskChecklist } from '@nessie/team-admin'
import { taskActorFromContext } from '../../services/task-labels.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { TASK_NOT_REACHABLE } from './boards.js'

const ChecklistChange = z.union([
  CreateTaskChecklistBodySchema.extend({ action: z.literal('create') }),
  EditTaskChecklistBodySchema,
])

export const taskChecklistTools = (): McpToolDefinition[] => [
  {
    effect: 'read',
    title: 'Read a ticket checklist',
    name: 'nessie_task_checklist_read',
    description: 'Checklist: read a task’s own title, ordered steps, completion and results. Requires the task’s entitlement.',
    inputSchema: { taskId: z.string().uuid() },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const task = await context.getTask(input.taskId as string)
      if (!task) return { error: TASK_NOT_REACHABLE }
      return getTaskChecklist(context.prisma, taskActorFromContext(context.actorContext, undefined, task), task.id)
    },
  },
  {
    effect: 'write',
    effectForInput: input => {
      const { action } = ChecklistChange.parse(input.change)
      return action === 'delete' || action === 'remove' ? 'delete' : 'write'
    },
    title: 'Update a ticket checklist',
    name: 'nessie_task_checklist_write',
    description: 'Checklist: create or edit task-owned steps. Create takes title/steps; edit renames, adds, updates, '
      + 'reorders, removes a step, or deletes the checklist. Step updates may set completion and results. '
      + 'Use the delete runner for remove and delete. Read current step keys before editing. Personal agent to-dos and templates are separate.',
    inputSchema: {
      taskId: z.string().uuid(),
      change: ChecklistChange,
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const task = await context.getTask(input.taskId as string)
      if (!task) return { error: TASK_NOT_REACHABLE }
      const change = ChecklistChange.parse(input.change)
      const outcome = await writeTaskChecklist(context.prisma,
        taskActorFromContext(context.actorContext, context.taskEventOrigin, task), { taskId: task.id, change })
      if ('error' in outcome) return outcome
      const teamId = outcome.projectId ? await projectOwningTeamId(context.prisma, outcome.projectId) : null
      if (context.realtime && teamId) await publishTaskActivity(context.realtime, {
        organizationId: context.actorContext.tenant.organizationId, projectId: outcome.projectId!,
        teamId, taskId: task.id, changes: ['checklist'],
      })
      return outcome
    },
  },
]
