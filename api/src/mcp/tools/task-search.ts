import { z } from 'zod'
import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, TaskPrioritySchema, TaskStatusSchema } from '@nessie/schemas'
import {
  listAccessibleProjectIds,
  resolveProjectTaskDetailPlacement,
  TicketSearchCursorError,
  type ProjectTaskRecord,
  type TicketSearchFilters,
} from '@nessie/team-admin'

import { searchTasksForUser } from '../../services/tasks.js'
import { requireScope } from '../scopes.js'
import { contextHolderId, type McpToolContext, type McpToolDefinition } from '../tool-context.js'
import { describeOrigin, describeWriteFailure } from './boards.js'

/**
 * Finding tickets: the one way an agent enumerates them.
 *
 * An adapter over `searchTasksForUser`, the function the person's ticket list
 * calls, which calls `searchProjectTasks`, the read behind the assistant's
 * `ticket_search` too; text is the shared ticket matcher's, the one the
 * shared search (`GET /api/v1/messaging/search`) ranks. Nothing here decides what a person
 * may see: project entitlement, the run-derived disclosure check, readable
 * epics and private assignees all come from that one search. A cursor is
 * bound to the person, the filters and the agent credential that asked, so
 * another program cannot continue it.
 */

export const TASK_SEARCH_DEFAULT_LIMIT = 25
export const TASK_SEARCH_MAX_LIMIT = 50

const IdOrNone = z.union([z.string().uuid(), z.literal('none')])
const Assignee = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), id: z.string().uuid() }).strict(),
  z.object({ kind: z.literal('agent'), id: z.string().uuid() }).strict(),
])

export const taskSearchInputSchema = {
  text: z.string().trim().min(1).max(200).optional()
    .describe('Words to find, in any language and each as the start of a word, in the title, purpose, description, '
      + 'a comment or a custom field value; or a ticket id, a ticket’s number or key, such as 42 or ERP-42, or a mirrored '
      + 'ticket’s exact key.'),
  projectId: z.string().uuid().optional().describe('A project from nessie_project_list.'),
  boardId: z.string().uuid().optional().describe('A board from nessie_board_list.'),
  status: TaskStatusSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  assignee: Assignee.optional()
    .describe('A person or agent, as a card’s assignee or an entry of nessie_task_assignee_list.'),
  unassigned: z.boolean().optional().describe('Only tickets nobody at all is on.'),
  typeId: IdOrNone.optional().describe('A type from nessie_task_type_list, or none for tickets with no type.'),
  isEpic: z.boolean().optional().describe('true for epics only; false for every ticket that is not an epic.'),
  parentTaskId: IdOrNone.optional().describe('An epic’s tickets, or none for tickets in no epic.'),
  cursor: z.string().min(1).max(4000).optional().describe('nextCursor from the previous page, with the same filters.'),
  limit: z.number().int().min(1).max(TASK_SEARCH_MAX_LIMIT).optional()
    .describe(`Tickets per page; ${TASK_SEARCH_DEFAULT_LIMIT} by default, at most ${TASK_SEARCH_MAX_LIMIT}.`),
}

/**
 * The search filters this tool does not take, and why. The parity test fails
 * when `TicketSearchFilters` gains a key that is neither an input nor here.
 */
export const TASK_SEARCH_EXCLUDED_FILTERS = {
  includeArchived: 'Archived tickets stay out of the results; nessie_task_get still reads one by id.',
  unmappedAssignee: 'No MCP tool lists the provider people with no Nessie account, so an agent has none to name.',
  direction: 'An agent pages forward with nextCursor; the backward page is the Search page’s.',
} as const satisfies Partial<Record<keyof TicketSearchFilters, string>>

type TaskSearchInput = z.infer<z.ZodObject<typeof taskSearchInputSchema>>

/** The search filters an input names. The assignee is a person or an agent, never both. */
export const taskSearchFiltersOf = (input: TaskSearchInput): TicketSearchFilters => ({
  ...(input.text ? { text: input.text } : {}),
  ...(input.projectId ? { projectId: input.projectId } : {}),
  ...(input.boardId ? { boardId: input.boardId } : {}),
  ...(input.status ? { status: input.status } : {}),
  ...(input.priority ? { priority: input.priority } : {}),
  ...(input.assignee?.kind === 'user' ? { assigneeUserId: input.assignee.id } : {}),
  ...(input.assignee?.kind === 'agent' ? { assigneeAgentId: input.assignee.id } : {}),
  ...(input.unassigned !== undefined ? { unassigned: input.unassigned } : {}),
  ...(input.typeId ? { typeId: input.typeId } : {}),
  ...(input.isEpic !== undefined ? { isEpic: input.isEpic } : {}),
  ...(input.parentTaskId ? { parentTaskId: input.parentTaskId } : {}),
  ...(input.cursor ? { cursor: input.cursor } : {}),
  limit: input.limit ?? TASK_SEARCH_DEFAULT_LIMIT,
})

const present = <T extends Record<string, unknown>>(value: T): Partial<T> =>
  Object.fromEntries(Object.entries(value).filter(([, field]) => field !== null && field !== undefined)) as Partial<T>

const assigneeOf = (task: ProjectTaskRecord) => {
  const name = task.assigneeName ?? undefined
  if (task.assigneeAgentId) return { kind: 'agent', id: task.assigneeAgentId, name }
  if (task.assigneeUserId) return { kind: 'user', id: task.assigneeUserId, name }
  const provider = task.externalLink?.remoteAssigneeDisplay
  return provider ? { kind: 'external', name: provider } : undefined
}

/**
 * One compact card per ticket: what an agent needs to pick a ticket, and the
 * ids it passes on. No description, no custom field values, no null fields.
 */
const taskSearchCards = async (context: McpToolContext, tasks: readonly ProjectTaskRecord[]) => {
  const organizationId = context.actorContext.tenant.organizationId
  const placements = await Promise.all(tasks.map((task) => resolveProjectTaskDetailPlacement(context.prisma, task)))
  const columnIds = [...new Set(placements.flatMap((placement) => placement?.columnId ? [placement.columnId] : []))]
  const parentIds = [...new Set(tasks.flatMap((task) => task.parentTaskId ? [task.parentTaskId] : []))]
  const [columns, parents] = await Promise.all([
    columnIds.length ? context.prisma.boardColumn.findMany({ where: { id: { in: columnIds }, organizationId },
      select: { id: true, name: true } }) : [],
    // The search names an epic only when this viewer may read it, so its title is theirs to read.
    parentIds.length ? context.prisma.task.findMany({ where: { id: { in: parentIds }, organizationId },
      select: { id: true, title: true } }) : [],
  ])
  const columnName = new Map(columns.map((column) => [column.id, column.name]))
  const parentTitle = new Map(parents.map((parent) => [parent.id, parent.title]))
  return tasks.map((task, index) => {
    const columnId = placements[index]?.columnId
    return present({
      id: task.id,
      key: task.key,
      number: task.number,
      title: task.title,
      status: task.status,
      column: columnId ? columnName.get(columnId) : undefined,
      type: task.type?.name,
      priority: task.priority,
      parent: task.parentTaskId
        ? present({ id: task.parentTaskId, title: parentTitle.get(task.parentTaskId) })
        : undefined,
      assignee: assigneeOf(task),
      dueDate: task.dueDate,
      updatedAt: task.updatedAt,
      labels: task.labels.length ? task.labels.map((label) => label.name) : undefined,
      commentCount: task.commentCount,
      origin: describeOrigin(task.externalLink),
    })
  })
}

export const taskSearchTools = (): McpToolDefinition[] => [{
  name: 'nessie_task_search',
  title: 'Find tickets',
  effect: 'read',
  requiredScope: 'boards_read',
  description:
    'Find tickets in the projects this account can open, best word coverage first, then newest activity. Use it to answer "which tickets…" '
    + 'instead of reading a whole board. `text` finds every ticket whose title, purpose, description, comments or '
    + 'custom field values contain any of its words (each as the start of a word, in any language), with the tickets '
    + 'matching the most words first, or the ticket a '
    + 'pasted id, number, key or mirrored key names. Narrow by projectId, boardId, status, priority, assignee, unassigned, typeId, '
    + 'isEpic or parentTaskId (an epic’s tickets). Each result is a short card; read the full ticket, its description, '
    + 'comments and linked documents with nessie_task_get. When hasMore is true the list is partial: pass nextCursor '
    + 'as cursor with the same filters for the next page. A cursor works only for this connection, for ten minutes.',
  inputSchema: taskSearchInputSchema,
  run: async (context, rawInput) => {
    requireScope(context.scopes, 'boards_read')
    const input = z.object(taskSearchInputSchema).parse(rawInput)
    const actor = context.actorContext
    const credentialId = contextHolderId(context)
    if (!context.cursorSecret || !credentialId) return { error: 'Ticket search is unavailable on this connection.' }
    const organizationId = actor.tenant.organizationId
    const teamId = selectedTeamIdOf(actor.tenant)
    const userId = actor.actor.actorId
    // The Search route's project entitlement: the selected team's projects this person may open.
    const projectIds = await listAccessibleProjectIds(context.prisma, {
      isOrganizationAdmin: isAdminActor(actor), organizationId, teamId, userId,
    })
    let page
    try {
      page = await searchTasksForUser(context.prisma, organizationId, taskSearchFiltersOf(input),
        { accessibleProjectIds: projectIds, isOrganizationAdmin: isAdminActor(actor) },
        context.cursorSecret, userId, actor.actionContext.uoaIdentity, teamId, context.personDisplays, credentialId, 'any')
    } catch (error) {
      if (error instanceof TicketSearchCursorError) return describeWriteFailure({ error: 'CURSOR_INVALID' })
      throw error
    }
    return {
      tasks: await taskSearchCards(context, page.data),
      hasMore: page.meta.hasMore,
      ...(page.meta.nextCursor ? { nextCursor: page.meta.nextCursor } : {}),
    }
  },
}]
