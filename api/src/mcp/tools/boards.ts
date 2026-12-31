import { projectTicketAttachments } from '@nessie/team-admin'
import { ticketDisplayViewer } from '../../services/ticket-display-viewer.js'
import { ticketWorkViewerEntitlements } from '../../services/ticket-work-viewer.js'
import { z } from 'zod'
import { selectedTeamIdOf } from '@nessie/db'
import {
  BOARD_TASK_LIMIT,
  CreateTicketInputSchema,
  createTicketFieldsFor,
  updateTicketFieldsFor,
  updateTicketInputSchemaFor,
  isAdminActor,
  type CreateTicketWireField,
  type UpdateTicketWireField,
  type TaskStatus,
} from '@nessie/schemas'
import {
  findBoard,
  readExistingBoards,
  listBoardTaskTypes,
  loadTaskTicketWork,
  type ProjectTaskRecord,
  publishTaskUpdated,
  taskTeamScope,
} from '@nessie/team-admin'

import { taskActorFromContext } from '../../services/task-labels.js'
import { listTaskAttachments } from '../../services/task-attachments.js'
import {
  createHumanTask,
  describeTaskPlacement,
  listBoardTasksForUser,
  moveTaskToColumn,
  taskViewerOf,
  projectTaskForViewer,
  updateTask,
} from '../../services/tasks.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { admitMcpAgentActor } from './agents.js'
import { describeWriteFailure, TASK_NOT_REACHABLE } from './board-write-failure.js'
import { withClientConversation } from '../../services/comms/conversation-tickets.js'
import { readDependencies } from './task-dependencies.js'
import { readTaskDocuments } from './task-documents.js'

export { describeWriteFailure, TASK_NOT_REACHABLE } from './board-write-failure.js'

/**
 * Boards, whichever system they came from.
 *
 * A Linear-backed board is not a separate kind of thing here: `BoardSource`
 * mirrors its issues into ordinary `Task` rows through `TaskExternalLink`, so
 * one tool set covers both and there is deliberately no `nessie_linear_*`
 * family to keep in step with this one.
 *
 * Where they differ is writes, and the platform already knows it. Every task
 * record carries `externalLink` with the provider and its `writeMode`, and the
 * mutating services take a board-source write-back collaborator that pushes the
 * change upstream or refuses with `SOURCE_READ_ONLY`. These tools surface that
 * decision rather than re-deriving it — a second copy of the rule here could
 * disagree with the one that actually runs, and the disagreement would look
 * like a write that succeeded and then vanished at the next sync.
 */

const McpUpdateTicketFieldsSchema = updateTicketInputSchemaFor('mcp')

/** The one sentence every unreachable id gets, so an agent cannot tell "absent" from "not yours". */
export const PROJECT_NOT_REACHABLE = 'Project not found, or not one this account can reach.'

/**
 * What an agent is told about a ticket's text. A description and a comment are
 * Markdown, and an image inside one is an attachment of the ticket referenced
 * by its path — the same path a person's editor writes.
 */
export const MARKDOWN_NOTE =
  'Descriptions and comments are Markdown. To show an image inline, upload it '
  + 'with nessie_task_attachment_add and write `![alt](/api/attachments/<attachmentId>)`.'

/** Where the ticket list went when the board answer stopped carrying it. */
export const TICKETS_BY_SEARCH = 'Tickets: nessie_task_search with this boardId. None are listed here.'

/**
 * What each `nessie_task_create` argument means to a program. The words are
 * this tool's own; the fields are the one input schema's (`createTicketFields`
 * in `@nessie/schemas`), so a description for a name that is not an argument
 * does not compile.
 */
const CREATE_TICKET_DESCRIPTIONS = {
  projectId: 'The project the ticket is made in, from nessie_project_list.',
  boardId: 'The board the ticket lands on, from nessie_board_list. Absent is the project’s default board.',
  purpose: 'A short reason for the ticket.',
  detail: 'The description, in Markdown.',
  parentTaskId: 'An open epic of that board; the ticket becomes one of its tickets. parentTicketId is the same argument.',
  dependsOnTaskIds: 'Tickets of the team the new ticket waits for, from nessie_task_search.',
  parentTicketId: 'The same epic as parentTaskId, under the name the Personal Assistant’s tools use. Send one of the two.',
  typeId: 'A type of the board the ticket lands on, from nessie_task_type_list. Absent is no type.',
  labelIds: 'The ticket’s labels, each a label of that board from nessie_label_list.',
  priority: 'low, medium, high or urgent.',
  dueDate: 'When the ticket is due, as an ISO date and time such as 2026-12-24T10:00:00Z. Absent is none.',
  assigneeUserId: 'A person from nessie_task_assignee_list who takes the ticket.',
  assigneeAgentId: 'An agent from nessie_task_assignee_list who takes the ticket.',
  ownerUserId: 'A person from nessie_task_assignee_list who answers for the ticket.',
  iterationId: 'A sprint of the project, by its iteration UUID.',
  storyPoints: 'The ticket’s size in story points: a whole number, 0 or more.',
} satisfies Partial<Record<CreateTicketWireField, string>>

/**
 * The one input schema's wire shape with this door's differences: a project is required and attachmentIds is not
 * offered.
 */
const createTicketFields = createTicketFieldsFor('mcp', CREATE_TICKET_DESCRIPTIONS)

export const projectAccess = async (
  context: McpToolContext,
  projectId: string,
  target?: 'board-create',
): Promise<{ id: string; organizationId: string } | null> => {
  if (!(await context.isProjectAccessibleToActor(context.actorContext, projectId))) {
    return null
  }
  return context.prisma.project.findFirst({
    select: { id: true, organizationId: true },
    where: {
      id: projectId,
      organizationId: context.actorContext.tenant.organizationId,
      deletedAt: null,
      ...(target === 'board-create' ? { channelRoot: false, archivedAt: null } : {}),
    },
  })
}

/**
 * Where a task lives and whether writing here reaches it, read off the record
 * the service already returned. Stated on every task an agent sees, so it knows
 * before it tries rather than after a change is silently overwritten.
 */
export const describeOrigin = (
  externalLink?: { provider: string; externalUrl: string; writeMode: string } | null,
): Record<string, unknown> =>
  !externalLink
    ? { kind: 'internal', writable: true }
    : {
        kind: 'mirrored',
        provider: externalLink.provider,
        url: externalLink.externalUrl,
        writable: externalLink.writeMode === 'read_write',
      }

export const boardTools = (includeBoardTasks = false): McpToolDefinition[] => [
  {
    description:
      'List the boards in a project. Covers boards whose tasks originate in '
      + 'Nessie and boards mirrored from Linear, Jira, GitHub or Trello alike.',
    inputSchema: { projectId: z.string().uuid() },
    effect: 'read',
    requiredScope: 'boards_read',
    title: 'List boards',
    name: 'nessie_board_list',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const project = await projectAccess(context, input.projectId as string)
      if (!project) {
        return { error: PROJECT_NOT_REACHABLE }
      }
      return { boards: await readExistingBoards(context.prisma, project) }
    },
  },
  {
    description:
      'Read one board: its columns, its ticket types (in order, each with its '
      + 'typeId and role) and `epics`, every epic among its tickets or holding one '
      + 'of them, with its progress. It lists no tickets: find them with '
      + 'nessie_task_search and this boardId, and read one with nessie_task_get. '
      + 'A ticket\'s parentTaskId names one of `epics`.',
    inputSchema: {
      boardId: z.string().uuid(),
      projectId: z.string().uuid(),
    },
    effect: 'read',
    requiredScope: 'boards_read',
    title: 'Read a board',
    name: 'nessie_board_get',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const project = await projectAccess(context, input.projectId as string)
      if (!project) {
        return { error: PROJECT_NOT_REACHABLE }
      }
      const board = await findBoard(context.prisma, project.id, input.boardId as string)
      if (!board) return { error: 'Board not found.' }

      // Both catalogues use the same viewer-scoped list as the board route.
      const { tasks, truncated, epics } = await listBoardTasksForUser(context.prisma, board, {
        limit: BOARD_TASK_LIMIT,
      }, taskViewerOf(context.actorContext, context.personDisplays))
      return {
        board,
        types: await listBoardTaskTypes(context.prisma, board.id),
        epics,
        ...(includeBoardTasks ? { tasks, truncated } : { tickets: TICKETS_BY_SEARCH }),
      }
    },
  },
  {
    description:
      'Read one task by id, including where it originates and whether it can '
      + 'be written through Nessie, its labels, its attachments and how many '
      + 'comments it has (read them with nessie_task_comment_list). `task.parent` is '
      + 'the epic it is in and, for an epic, `task.progress` counts its tasks done. `task.key` is the key people say, '
      + 'such as ERP-42. `task.dependencies` are the tickets it waits for and `task.blocking` those waiting for it. '
      + '`documents` lists the linked pages this person may read (open one with nessie_doc_get); '
      + 'without documents_read, `documentsNotRead` says why none were read. '
      + 'Set includeWork to see whether a board change started agent work, why a pickup was skipped, '
      + 'and the work status visible to this ticket’s reader. '
      + `\`task.detail\` is the description. ${MARKDOWN_NOTE}`,
    inputSchema: { taskId: z.string().uuid(), includeWork: z.boolean().optional() },
    effect: 'read',
    requiredScope: 'boards_read',
    title: 'Read a ticket',
    name: 'nessie_task_get',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const task = await context.getTask(input.taskId as string)
      if (!task) return { error: TASK_NOT_REACHABLE }
      const files = await listTaskAttachments(
        context.prisma,
        taskActorFromContext(context.actorContext, context.taskEventOrigin, task),
        { taskId: task.id },
      )
      // The detail route's own projection: where it is, its epic, an epic's progress.
      const placed = await describeTaskPlacement(
        context.prisma, task as unknown as ProjectTaskRecord, taskViewerOf(context.actorContext,
          context.personDisplays),
      )
      const seen = { ...task, ...placed, ...await readDependencies(context, task.id) }
      const viewer = ticketDisplayViewer(context.prisma, context.actorContext, context.personDisplays)
      const work = input.includeWork === true && viewer.viewerUserId
        ? await loadTaskTicketWork(context.prisma, {
          ...viewer, viewerUserId: viewer.viewerUserId, taskId: task.id,
          isOrganizationAdmin: isAdminActor(context.actorContext),
          liveEntitlements: await ticketWorkViewerEntitlements(context.prisma,
            context.actorContext, context.humanAuthority),
        })
        : undefined
      return {
        origin: describeOrigin(task.externalLink),
        task: context.scopes.includes('clients_read')
          ? await withClientConversation(context.prisma, context.actorContext, seen)
          : seen,
        ...(work && { work: {
          records: work.records.map(({ agent, status, stateReason, startedAt, endedAt }) =>
            ({ agent, status, stateReason, startedAt, endedAt })),
          delegated: work.delegated ?? [],
          lastSkip: work.lastSkip,
        } }),
        labels: task.labels ?? [],
        attachments: 'error' in files ? [] : await projectTicketAttachments(context.prisma, files.attachments,
          viewer),
        commentCount: task.commentCount ?? 0,
        ...await readTaskDocuments(context, task.id),
      }
    },
  },
  {
    description:
      'Create a task. Creating on a board mirrored from an external system '
      + 'creates it in Nessie only; create it in that system instead if it '
      + 'should exist there. `detail` is the description; labelIds come from '
      + 'nessie_label_list, and typeId is a type of the board the task lands '
      + 'on (nessie_task_type_list); omit it for no type. parentTaskId puts it in '
      + 'an open epic of that board (an epic-role type); an epic is in no epic. '
      + 'To assign it as it is made, give assigneeUserId (a person) or assigneeAgentId (an agent) from '
      + 'nessie_task_assignee_list, one or the other. '
      + MARKDOWN_NOTE,
    // The one input schema of the verb, generated: packages/schemas/src/task-create.ts.
    inputSchema: createTicketFields,
    effect: 'write',
    requiredScope: 'boards_write',
    title: 'Create a ticket',
    name: 'nessie_task_create',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const parsed = CreateTicketInputSchema.safeParse(input)
      if (!parsed.success) {
        return {
          code: 'MCP_TOOL_INPUT_INVALID',
          error: parsed.error.issues[0]?.message ?? 'Invalid ticket create fields.',
        }
      }
      const args = parsed.data
      // A program has no conversation to take a project from
      // (`CREATE_TICKET_SURFACE_DIFFERENCES.mcp`), so its schema requires one.
      const projectId = z.string().uuid().parse(args.projectId)
      // A project id is not an organisation-wide capability: creation is
      // limited to the caller's own project entitlement, decided before the
      // ticket's board, labels, type or epic is read.
      const project = await projectAccess(context, projectId)
      if (!project) {
        return { error: PROJECT_NOT_REACHABLE }
      }

      // An agent assignee is checked against the person's prepared live authority, as nessie_task_assign does.
      const admitted = args.assigneeAgentId ? await admitMcpAgentActor(context) : { actor: context.actorContext }
      if ('code' in admitted) return admitted
      const result = await createHumanTask(context.prisma, {
        actorContext: admitted.actor,
        createdByUserId: context.actorContext.actor.actorId,
        organizationId: context.actorContext.tenant.organizationId,
        ...args,
        // An assignee or owner must be someone the person may assign now, read
        // from the live team as the route and nessie_task_assign read it.
        ...(context.humanAuthority
          ? { rosterDeps: { assuranceResolver: context.humanAuthority.assuranceResolver } }
          : {}),
        // An epic this account cannot reach is no epic at all to it.
        parentReadable: async (taskId: string) => Boolean(await context.getTask(taskId)),
        ...(context.taskEventOrigin ? { origin: context.taskEventOrigin } : {}),
      })

      if ('error' in result) return describeWriteFailure(result)
      // A new ticket reaches every open board of its team, as POST /api/v1/tasks announces one.
      if (context.realtime) {
        await publishTaskUpdated(context.realtime, [await taskTeamScope(context.prisma, {
          organizationId: context.actorContext.tenant.organizationId,
          taskId: result.id,
          fallbackTeamId: selectedTeamIdOf(context.actorContext.tenant),
        })], result.id, result.status as TaskStatus)
      }
      return { task: await projectTaskForViewer(context.prisma, result, taskViewerOf(context.actorContext,
        context.personDisplays)) }
    },
  },
  {
    description:
      'Update a task\'s fields. On a task mirrored from an external system the '
      + 'change is pushed there, or refused if that source is read-only. '
      + '`labelIds` replaces the whole label set (ids from nessie_label_list; '
      + 'an empty list clears it). `typeId` is a type of the task\'s board '
      + '(nessie_task_type_list), or null for no type; a task\'s type is '
      + 'Nessie\'s own and never pushed to an external system. `parentTaskId` puts '
      + 'the task in an epic of its board, or null takes it out; an epic keeps an '
      + 'epic type while it holds tasks, and a task that becomes an epic leaves its '
      + `epic and its sprint. \`detail\` is the description. ${MARKDOWN_NOTE}`,
    inputSchema: {
      taskId: z.string().uuid(),
      ...updateTicketFieldsFor('mcp', {
        dueDate: 'ISO date or timestamp, or null to clear.',
        labelIds: 'Replace-set of label UUIDs from nessie_label_list; empty list clears.',
        typeId: 'A type UUID of the task’s board (nessie_task_type_list), or null to clear.',
        parentTaskId: 'An open epic UUID of the task’s board, or null to leave its epic.',
        parentTicketId: 'Alias for parentTaskId. Send one of the two.',
        storyPoints: 'Size in whole story points (0+), or null to clear.',
        fieldValues: 'Custom field values keyed by field UUID; null clears a field.',
      } satisfies Partial<Record<UpdateTicketWireField, string>>),
    },
    effect: 'write',
    requiredScope: 'boards_write',
    title: 'Update a ticket',
    name: 'nessie_task_update',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      // Reachability first: the mutation itself is org-scoped, so without this
      // a task id from a project this account cannot see would still be edited.
      if (!(await context.getTask(input.taskId as string))) {
        return { error: TASK_NOT_REACHABLE }
      }

      const rawFields = { ...input }
      delete rawFields.taskId
      const parsed = McpUpdateTicketFieldsSchema.safeParse(rawFields)
      if (!parsed.success) {
        return {
          code: 'MCP_TOOL_INPUT_INVALID',
          error: parsed.error.issues[0]?.message ?? 'Invalid ticket update fields.',
        }
      }
      const fields = Object.fromEntries(
        Object.entries(parsed.data).filter(([, value]) => value !== undefined),
      )
      if (Object.keys(fields).length === 0) {
        return { error: 'No updatable fields were provided.' }
      }

      const result = await updateTask(
        context.prisma,
        {
          actorId: context.actorContext.actor.actorId,
          actorContext: context.actorContext,
          fields,
          organizationId: context.actorContext.tenant.organizationId,
          taskId: input.taskId as string,
          parentReadable: async (taskId: string) => Boolean(await context.getTask(taskId)),
          ...(context.taskEventOrigin ? { origin: context.taskEventOrigin } : {}),
        } as Parameters<typeof updateTask>[1],
        context.encryptionKeyRing, context.humanAuthority,
      )
      if ('error' in result) return describeWriteFailure(result)
      // The PATCH route announces the change; an agent's edit must repaint an
      // open board and dialog the same way.
      if (context.realtime) {
        await publishTaskUpdated(context.realtime, [await taskTeamScope(context.prisma, {
          organizationId: context.actorContext.tenant.organizationId,
          taskId: result.id,
          fallbackTeamId: selectedTeamIdOf(context.actorContext.tenant),
        })], result.id, result.status as TaskStatus)
      }
      return { task: await projectTaskForViewer(context.prisma, result, taskViewerOf(context.actorContext,
        context.personDisplays)) }
    },
  },
  {
    description:
      'Move a task to another column on its board. On a mirrored task the '
      + 'matching state change is pushed to the external system, or refused if '
      + 'that source is read-only. A column of another board moves the task '
      + 'there: it leaves its epic, and an epic that still holds tasks cannot move.',
    inputSchema: {
      columnId: z.string().uuid(),
      position: z.number().int().optional(),
      taskId: z.string().uuid(),
    },
    effect: 'write',
    requiredScope: 'boards_write',
    title: 'Move a ticket',
    name: 'nessie_task_move',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      if (!(await context.getTask(input.taskId as string))) {
        return { error: TASK_NOT_REACHABLE }
      }

      const result = await moveTaskToColumn(
        context.prisma,
        {
          actorId: context.actorContext.actor.actorId,
          actorContext: context.actorContext,
          columnId: input.columnId as string,
          organizationId: context.actorContext.tenant.organizationId,
          taskId: input.taskId as string,
          ...(input.position !== undefined ? { position: input.position as number } : {}),
          ...(context.taskEventOrigin ? { origin: context.taskEventOrigin } : {}),
        } as Parameters<typeof moveTaskToColumn>[1],
        context.encryptionKeyRing, context.humanAuthority,
      )
      if ('error' in result) return describeWriteFailure(result)
      return {
        task: await projectTaskForViewer(context.prisma, result, taskViewerOf(context.actorContext,
          context.personDisplays)),
        ...(result.leftEpicId ? { note: 'The task left its epic, which stays on its own board.' } : {}),
      }
    },
  },
]
