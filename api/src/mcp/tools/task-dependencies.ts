import { z } from 'zod'
import { AddTaskDependenciesBodySchema, DependsOnTaskIdsSchema } from '@nessie/schemas'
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

/** Both sides of a ticket the caller has already read, as this account may read each. */
export const readDependencies = async (context: McpToolContext, taskId: string) => readTaskDependenciesFor(
  context.prisma, taskId, taskViewerOf(context.actorContext, context.personDisplays),
  await context.taskVisibilityFor?.(context.actorContext),
)

const change = async (context: McpToolContext, input: TaskDependencyChange) => {
  requireScope(context.scopes, 'boards_write')
  const task = await context.getTask(input.taskId)
  if (!task) return { error: TASK_NOT_REACHABLE }
  const outcome = await changeTaskDependencies(context.prisma,
    taskActorFromContext(context.actorContext, context.taskEventOrigin), { ...input, taskId: task.id },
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
    name: 'nessie_task_dependency_add',
    title: 'Add ticket dependencies',
    effect: 'write',
    requiredScope: 'boards_write',
    description: 'Make a ticket wait for one or more other tickets of the same team, in any of its projects. A batch is '
      + 'added whole or not at all. One it already waits for changes nothing. A ticket cannot wait for itself, and a '
      + 'dependency that would close a circle, directly or through other tickets, is refused with the tickets the '
      + `circle runs through. A dependency starts and stops no work. ${BOTH_SIDES}`,
    inputSchema: {
      taskId: TASK_ID.describe('The ticket that waits, from nessie_task_search.'),
      dependsOnTaskIds: DependsOnTaskIdsSchema.min(1)
        .describe('The tickets it waits for, from nessie_task_search. One or many.'),
    },
    run: async (context, input) => change(context, {
      taskId: input.taskId as string,
      add: AddTaskDependenciesBodySchema.parse({ dependsOnTaskIds: input.dependsOnTaskIds }).dependsOnTaskIds,
    }),
  },
  {
    name: 'nessie_task_dependency_remove',
    title: 'Remove ticket dependencies',
    effect: 'delete',
    requiredScope: 'boards_write',
    description: 'Stop a ticket waiting for one or more tickets. The tickets themselves stay. '
      + `One it does not wait for changes nothing. ${BOTH_SIDES}`,
    inputSchema: {
      taskId: TASK_ID.describe('The ticket that waits.'),
      dependsOnTaskIds: DependsOnTaskIdsSchema.min(1)
        .describe('The tickets it should stop waiting for, from nessie_task_dependency_list.'),
    },
    run: async (context, input) => change(context, {
      taskId: input.taskId as string,
      remove: AddTaskDependenciesBodySchema.parse({ dependsOnTaskIds: input.dependsOnTaskIds }).dependsOnTaskIds,
    }),
  },
]
