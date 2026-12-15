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

const TypeNameSchema = z.string().trim().min(1).max(TASK_TYPE_NAME_MAX_CHARS)
const TypeColorInputSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'expected #rrggbb')
const BOARD_NOT_FOUND = 'Board not found in this project.'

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
const TaskTypeActionSchema = z.enum(['create', 'update', 'delete'])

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
      'Create, update or delete a board ticket type (`action`: create, update or delete). '
      + 'create needs name and icon (optional role standard|epic, color #rrggbb); '
      + 'update needs typeId plus name, color, icon or position; '
      + 'delete needs typeId and replacementTypeId (another type id on the board or null) and uses the delete runner.',
    inputSchema: {
      action: TaskTypeActionSchema,
      boardId: z.string().uuid().optional(),
      color: TypeColorInputSchema.optional(),
      icon: TaskTypeIconSchema.optional(),
      name: TypeNameSchema.optional(),
      position: z.number().int().min(0).optional(),
      projectId: z.string().uuid(),
      replacementTypeId: z.string().uuid().nullable().optional(),
      role: TaskTypeRoleSchema.optional(),
      typeId: z.string().uuid().optional(),
    },
    effect: 'write',
    effectForInput: ({ action }) => action === 'delete' ? 'delete' : 'write',
    title: 'Create, update or delete a ticket type',
    name: 'nessie_task_type_write',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const action = TaskTypeActionSchema.parse(input.action)
      const project = await projectAccess(context, input.projectId as string)
      if (!project) return { error: PROJECT_NOT_REACHABLE }

      if (action === 'create') {
        if (input.name === undefined || input.icon === undefined) {
          return { error: 'Provide name and icon to create a ticket type.' }
        }
        const board = await projectBoard(context, project.id, input.boardId as string | undefined)
        if (!board) return { error: BOARD_NOT_FOUND }
        const result = await createBoardTaskType(context.prisma, board, {
          name: TypeNameSchema.parse(input.name),
          icon: TaskTypeIconSchema.parse(input.icon),
          ...(input.role ? { role: TaskTypeRoleSchema.parse(input.role) } : {}),
          ...(input.color ? { color: TypeColorInputSchema.parse(input.color) } : {}),
          createdByUserId: context.actorContext.actor.actorId,
        })
        if (isTaskTypeError(result)) {
          return result.error === 'TYPE_NAME_TAKEN' ? nameTaken(result.existing) : describeWriteFailure(result)
        }
        await repaint(context, project)
        return { type: result }
      }

      const typeId = z.string().uuid().safeParse(input.typeId)
      if (!typeId.success) return { error: 'Provide typeId.' }

      if (action === 'update') {
        const patch = {
          ...(input.name !== undefined ? { name: TypeNameSchema.parse(input.name) } : {}),
          ...(input.color !== undefined ? { color: TypeColorInputSchema.parse(input.color) } : {}),
          ...(input.icon !== undefined ? { icon: TaskTypeIconSchema.parse(input.icon) } : {}),
          ...(input.position !== undefined ? { position: input.position as number } : {}),
        }
        if (Object.keys(patch).length === 0) return { error: 'Provide a name, color, icon or position to change.' }
        const board = await findProjectTaskTypeBoard(
          context.prisma, project.id, typeId.data, input.boardId as string | undefined,
        )
        if (!board) return describeWriteFailure({ error: 'TYPE_NOT_FOUND' })
        const result = await updateBoardTaskType(context.prisma, board, typeId.data, patch)
        if (isTaskTypeError(result)) {
          return result.error === 'TYPE_NAME_TAKEN' ? nameTaken(result.existing) : describeWriteFailure(result)
        }
        await repaint(context, project)
        return { type: result }
      }

      if (input.replacementTypeId === undefined) {
        return { error: 'Name replacementTypeId: another type of the same board, or null for no type.' }
      }
      const board = await findProjectTaskTypeBoard(
        context.prisma, project.id, typeId.data, input.boardId as string | undefined,
      )
      if (!board) return describeWriteFailure({ error: 'TYPE_NOT_FOUND' })
      const result = await deleteBoardTaskType(context.prisma, board, typeId.data, {
        replacementTypeId: (input.replacementTypeId as string | null) ?? null,
      }, { userId: context.actorContext.actor.actorId })
      if (isTaskTypeError(result)) return describeWriteFailure(result)
      await repaint(context, project)
      return { deleted: true, retypedTasks: result.ticketCount }
    },
  },
]
