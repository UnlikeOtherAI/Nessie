import { z } from 'zod'
import { TASK_TYPE_NAME_MAX_CHARS, TaskTypeIconSchema, TaskTypeRoleSchema, type TaskTypeRecord } from '@nessie/schemas'
import {
  createBoardTaskType,
  deleteBoardTaskType,
  findProjectTaskTypeBoard,
  isTaskTypeError,
  listBoardTaskTypes,
  listTaskTypesForBoards,
  projectOwningTeamId,
  publishProjectBoardUpdated,
  updateBoardTaskType,
  type BoardRef,
} from '@nessie/team-admin'

import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { describeWriteFailure, PROJECT_NOT_REACHABLE, projectAccess } from './boards.js'

/**
 * A board's ticket types (docs/standards/ticket-types-and-epics.md). A
 * ticket's type is one of the types of the board it is on; `boardId` is
 * optional everywhere, and absent means the project's default board (a
 * create) or every board (a list, a lookup by type id).
 *
 * Type administration is board administration, which the Personal Assistant
 * leaves to the settings page — but a paired agent has no settings page to
 * send a person to, so here it gets create, change and delete, as it does for
 * labels. Each tool calls the function the type routes call, under the same
 * authority: reading needs the project, and changing it needs
 * `canModifyProject`, which under the project model is the same predicate
 * (`projectAccess`) — the answer `requireProjectModifier` gives.
 */

const TypeNameSchema = z.string().trim().min(1).max(TASK_TYPE_NAME_MAX_CHARS)
// Accepted in either case; the shared function stores it lower-case.
const TypeColorInputSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'expected #rrggbb')
const BOARD_NOT_FOUND = 'Board not found in this project.'

/** Cards draw the type's mark and name, so every change repaints the boards. */
const repaint = async (context: McpToolContext, project: { id: string; organizationId: string }): Promise<void> => {
  if (!context.realtime) return
  const teamId = await projectOwningTeamId(context.prisma, project.id)
  if (!teamId) return
  await publishProjectBoardUpdated(context.realtime, {
    organizationId: project.organizationId,
    projectId: project.id,
    teamId,
  })
}

/** The named board of the project, or its default when none is named. */
const projectBoard = (
  context: McpToolContext,
  projectId: string,
  boardId: string | undefined,
): Promise<BoardRef | null> =>
  context.prisma.board.findFirst({
    where: { projectId, ...(boardId ? { id: boardId } : { isDefault: true }) },
    select: { id: true, projectId: true, organizationId: true },
  })

const nameTaken = (existing: TaskTypeRecord) => ({ ...describeWriteFailure({ error: 'TYPE_NAME_TAKEN' }), type: existing })

export const taskTypeTools = (): McpToolDefinition[] => [
  {
    description:
      "List a board's ticket types in the board's order — with boardId, that board's; without, every "
      + "active board's, each naming its boardId — with its role (an `epic` type's tickets may hold "
      + 'other tickets), colour, mark and how many tasks carry it. A task\'s type is one of the types '
      + 'of the board it is on: use that board\'s ids as typeId on nessie_task_create and nessie_task_update.',
    inputSchema: { boardId: z.string().uuid().optional(), projectId: z.string().uuid() },
    effect: 'read',
    title: 'List ticket types',
    name: 'nessie_task_type_list',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const project = await projectAccess(context, input.projectId as string)
      if (!project) return { error: PROJECT_NOT_REACHABLE }
      if (input.boardId !== undefined) {
        const board = await projectBoard(context, project.id, input.boardId as string)
        if (!board) return { error: BOARD_NOT_FOUND }
        return { types: await listBoardTaskTypes(context.prisma, board.id) }
      }
      const boards = await context.prisma.board.findMany({
        where: { projectId: project.id, archivedAt: null },
        select: { id: true },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
      })
      const byBoard = await listTaskTypesForBoards(context.prisma, boards.map((board) => board.id))
      return { types: boards.flatMap((board) => byBoard.get(board.id) ?? []) }
    },
  },
  {
    description:
      "Add a ticket type to a board — boardId's, or the project's default board when it is omitted — "
      + 'after its other types. Names are unique on a board ignoring case and surrounding spaces; if the '
      + "name is taken the board's existing type is returned as `type` beside the error, so use that one. "
      + '`role` is what it is, chosen once: `standard` (the default) or `epic`, whose tickets may hold '
      + 'other tickets of the board. `icon` is one of the listed marks; `color` is #rrggbb, '
      + 'a neutral grey when omitted.',
    inputSchema: {
      boardId: z.string().uuid().optional(),
      color: TypeColorInputSchema.optional(),
      icon: TaskTypeIconSchema,
      name: TypeNameSchema,
      projectId: z.string().uuid(),
      role: TaskTypeRoleSchema.optional(),
    },
    effect: 'write',
    title: 'Create a ticket type',
    name: 'nessie_task_type_create',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const project = await projectAccess(context, input.projectId as string)
      if (!project) return { error: PROJECT_NOT_REACHABLE }
      const board = await projectBoard(context, project.id, input.boardId as string | undefined)
      if (!board) return { error: BOARD_NOT_FOUND }
      const result = await createBoardTaskType(context.prisma, board, {
        name: input.name as string,
        icon: input.icon as z.infer<typeof TaskTypeIconSchema>,
        ...(input.role ? { role: input.role as z.infer<typeof TaskTypeRoleSchema> } : {}),
        ...(input.color ? { color: input.color as string } : {}),
        createdByUserId: context.actorContext.actor.actorId,
      })
      if (isTaskTypeError(result)) {
        return result.error === 'TYPE_NAME_TAKEN' ? nameTaken(result.existing) : describeWriteFailure(result)
      }
      await repaint(context, project)
      return { type: result }
    },
  },
  {
    description:
      "Rename, recolour, re-mark or reorder a ticket type. `position` is its place among the board's "
      + "types, from 0. A type's role never changes. The type is found by id in the project; boardId, "
      + 'when given, must be its board.',
    inputSchema: {
      boardId: z.string().uuid().optional(),
      color: TypeColorInputSchema.optional(),
      icon: TaskTypeIconSchema.optional(),
      name: TypeNameSchema.optional(),
      position: z.number().int().min(0).optional(),
      projectId: z.string().uuid(),
      typeId: z.string().uuid(),
    },
    effect: 'write',
    title: 'Update a ticket type',
    name: 'nessie_task_type_update',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const project = await projectAccess(context, input.projectId as string)
      if (!project) return { error: PROJECT_NOT_REACHABLE }
      const patch = {
        ...(input.name !== undefined ? { name: input.name as string } : {}),
        ...(input.color !== undefined ? { color: input.color as string } : {}),
        ...(input.icon !== undefined ? { icon: input.icon as z.infer<typeof TaskTypeIconSchema> } : {}),
        ...(input.position !== undefined ? { position: input.position as number } : {}),
      }
      if (Object.keys(patch).length === 0) return { error: 'Provide a name, color, icon or position to change.' }
      const board = await findProjectTaskTypeBoard(
        context.prisma, project.id, input.typeId as string, input.boardId as string | undefined,
      )
      if (!board) return describeWriteFailure({ error: 'TYPE_NOT_FOUND' })
      const result = await updateBoardTaskType(context.prisma, board, input.typeId as string, patch)
      if (isTaskTypeError(result)) {
        return result.error === 'TYPE_NAME_TAKEN' ? nameTaken(result.existing) : describeWriteFailure(result)
      }
      await repaint(context, project)
      return { type: result }
    },
  },
  {
    description:
      'Delete a ticket type. Its tasks are re-pointed first to replacementTypeId — another type of the '
      + 'same board — or, when it is null, left with no type. replacementTypeId is required: say which, '
      + 'never assume. The result says how many tasks were re-pointed.',
    inputSchema: {
      boardId: z.string().uuid().optional(),
      projectId: z.string().uuid(),
      replacementTypeId: z.string().uuid().nullable(),
      typeId: z.string().uuid(),
    },
    effect: 'delete',
    title: 'Delete a ticket type',
    name: 'nessie_task_type_delete',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const project = await projectAccess(context, input.projectId as string)
      if (!project) return { error: PROJECT_NOT_REACHABLE }
      if (input.replacementTypeId === undefined) {
        return { error: 'Name replacementTypeId: another type of the same board, or null for no type.' }
      }
      const board = await findProjectTaskTypeBoard(
        context.prisma, project.id, input.typeId as string, input.boardId as string | undefined,
      )
      if (!board) return describeWriteFailure({ error: 'TYPE_NOT_FOUND' })
      const result = await deleteBoardTaskType(context.prisma, board, input.typeId as string, {
        replacementTypeId: (input.replacementTypeId as string | null) ?? null,
      }, { userId: context.actorContext.actor.actorId })
      if (isTaskTypeError(result)) return describeWriteFailure(result)
      await repaint(context, project)
      return { deleted: true, retypedTasks: result.ticketCount }
    },
  },
]
