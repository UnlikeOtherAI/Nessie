import { z } from 'zod'
import { DependsOnTaskIdsSchema } from '@nessie/schemas'
import {
  changeTaskDependencies, projectOwningTeamId, publishTaskActivity, type TaskDependencyChange,
} from '@nessie/team-admin'

import { taskActorFromContext } from '../../services/task-labels.js'
import { readTaskDependenciesFor, taskViewerOf } from '../../services/tasks.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { describeWriteFailure, TASK_NOT_REACHABLE } from './board-write-failure.js'

const TASK_ID = z.string().uuid().describe('The ticket, from nessie_task_search.')

const BOTH_SIDES = '`dependencies` are the tickets it waits for and `blocking` the tickets that wait for it, each with '
  + 'its id, key, title, type, status, project and column. A ticket this account cannot read is left out.'

const UpdateDependenciesInput = z.object({
  taskId: TASK_ID,
  addTaskIds: DependsOnTaskIdsSchema.optional(),
  removeTaskIds: DependsOnTaskIdsSchema.optional(),
}).strict().refine(
  (value) => (value.addTaskIds?.length ?? 0) + (value.removeTaskIds?.length ?? 0) > 0,
  { message: 'Provide at least one ticket in addTaskIds or removeTaskIds.' },
)

/** Both sides of a ticket the caller has already read, as this account may read each. */
export const readDependencies = async (context: McpToolContext, taskId: string) => readTaskDependenciesFor(
  context.prisma, taskId, taskViewerOf(context.actorContext, context.personDisplays),
  await context.taskVisibilityFor?.(context.actorContext, taskId),
)

const change = async (context: McpToolContext, input: TaskDependencyChange) => {
  const task = await context.getTask(input.taskId)
  if (!task) return { error: TASK_NOT_REACHABLE }
  const outcome = await changeTaskDependencies(context.prisma,
    taskActorFromContext(context.actorContext, context.taskEventOrigin, task), { ...input, taskId: task.id },
    { readable: async (id) => Boolean(await context.getTask(id)) })
  if ('error' in outcome) return describeWriteFailure(outcome)
  if (context.realtime && outcome.projectId && outcome.added.length + outcome.removed.length > 0) {
    const teamId = await projectOwningTeamId(context.prisma, outcome.projectId)
    if (teamId) await publishTaskActivity(context.realtime, {
      organizationId: context.actorContext.tenant.organizationId, projectId: outcome.projectId, teamId,
      taskId: task.id, changes: ['dependencies'],
    })
  }
  return {
    taskId: task.id, key: task.key, added: outcome.added, removed: outcome.removed,
    ...await readDependencies(context, task.id),
  }
}

/** What a ticket waits for (docs/standards/ticket-numbers-and-dependencies.md), over the one shared writer. */
export const taskDependencyTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_task_dependency_list',
    title: 'Read a ticket’s dependencies',
    effect: 'read',
    requiredScope: 'boards_read',
    description: `Read what a ticket waits for and what waits for it. ${BOTH_SIDES}`,
    inputSchema: { taskId: TASK_ID },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const task = await context.getTask(input.taskId as string)
      if (!task) return { error: TASK_NOT_REACHABLE }
      return { taskId: task.id, key: task.key, ...await readDependencies(context, task.id) }
    },
  },
  {
    name: 'nessie_task_dependency_update',
    title: 'Add or remove ticket dependencies',
    effect: 'write',
    requiredScope: 'boards_write',
    description: 'Add and/or remove tickets that this ticket waits for within the team, across any of its projects. '
      + 'A batch is applied whole or not at all. Adding one it already waits for, or removing one it does not wait '
      + 'for, changes nothing. A ticket cannot wait for itself, and a dependency that would close a circle, directly '
      + 'or through other tickets, is refused with the tickets the circle runs through. A dependency starts and stops '
      + `no work. ${BOTH_SIDES}`,
    inputSchema: {
      taskId: TASK_ID.describe('The ticket that waits, from nessie_task_search.'),
      addTaskIds: DependsOnTaskIdsSchema.optional()
        .describe('Tickets this one should wait for, from nessie_task_search. One or many.'),
      removeTaskIds: DependsOnTaskIdsSchema.optional()
        .describe('Tickets this one should stop waiting for, from nessie_task_dependency_list. One or many.'),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const parsed = UpdateDependenciesInput.parse(input)
      return change(context, {
        taskId: parsed.taskId,
        ...(parsed.addTaskIds ? { add: parsed.addTaskIds } : {}),
        ...(parsed.removeTaskIds ? { remove: parsed.removeTaskIds } : {}),
      })
    },
  },
]
