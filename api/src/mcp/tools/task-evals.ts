import { z } from 'zod'
import { EditTaskEvalsBodySchema } from '@nessie/schemas'
import { projectOwningTeamId, publishTaskActivity, readTaskEvals, writeTaskEvals } from '@nessie/team-admin'
import { taskActorFromContext } from '../../services/task-labels.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { TASK_NOT_REACHABLE } from './boards.js'

const LINKS = 'Links are { label, url }: url is a path inside Nessie such as '
  + '/knowledge-base/spaces/<spaceId>?pageId=<pageId> for a document or /projects/<projectId>/board?task=<ticketId> '
  + 'for a ticket, or an http(s) address.'

/** Ticket evals (docs/standards/ticket-activity.md → "Ticket evals") over the one shared writer. */
export const taskEvalTools = (): McpToolDefinition[] => [
  {
    effect: 'read',
    title: 'Read a ticket’s evals',
    name: 'nessie_task_evals_read',
    description: 'Evals: how a ticket is judged done. Returns each eval’s id, title, description, links and whether '
      + 'it is ticked, in order, plus progress (total and ticked). Requires the ticket’s entitlement.',
    inputSchema: { taskId: z.string().uuid() },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      // getTask is the paired client's ticket read; whoever may read the ticket reads its evals.
      const task = await context.getTask(input.taskId as string)
      if (!task) return { error: TASK_NOT_REACHABLE }
      return { evals: await readTaskEvals(context.prisma, task.id), projectId: task.projectId }
    },
  },
  {
    effect: 'write',
    effectForInput: input => EditTaskEvalsBodySchema.parse(input.change).action === 'remove' ? 'delete' : 'write',
    title: 'Change a ticket’s evals',
    name: 'nessie_task_evals_write',
    description: 'Evals: add an eval (title, optional Markdown description, links, checked), update one by evalId '
      + '(title, description, links, or checked to tick or untick it), reorder them (every evalId once in evalIds), '
      + `or remove one. ${LINKS} Ticking evals never moves the ticket. Read the evals first for their ids. `
      + 'Use the delete runner for remove.',
    inputSchema: { taskId: z.string().uuid(), change: EditTaskEvalsBodySchema },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const task = await context.getTask(input.taskId as string)
      if (!task) return { error: TASK_NOT_REACHABLE }
      const outcome = await writeTaskEvals(context.prisma,
        taskActorFromContext(context.actorContext, context.taskEventOrigin, task),
        { taskId: task.id, change: EditTaskEvalsBodySchema.parse(input.change) })
      if ('error' in outcome) return outcome
      const teamId = outcome.projectId ? await projectOwningTeamId(context.prisma, outcome.projectId) : null
      if (context.realtime && teamId) await publishTaskActivity(context.realtime, {
        organizationId: context.actorContext.tenant.organizationId, projectId: outcome.projectId!,
        teamId, taskId: task.id, changes: ['evals'],
      })
      return outcome
    },
  },
]
