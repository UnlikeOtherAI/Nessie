import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import {
  BOARD_TASK_LIMIT,
  BoardListQuerySchema,
  BoardRouteParamsSchema,
  RemoveBoardBodySchema,
  BoardColumnRecordSchema,
  BoardRecordSchema,
  BoardTasksResponseSchema,
  CreateBoardBodySchema,
  CreateBoardColumnBodySchema,
  UpdateBoardBodySchema,
  UpdateBoardColumnBodySchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  createBoard,
  createBoardColumn,
  removeBoard,
  deleteBoardColumn,
  findBoard,
  isBoardMutationError,
  listBoards,
  updateBoard,
  updateBoardColumn,
} from '@nessie/team-admin'

import { createApiResponse, parseInput, sendAck, sendApiError, sendCreated } from '../../../platform/http.js'
import type { TasksSectionDeps } from '../deps.js'
import { unregisterBoardSourceWebhook, webhookRemovalSelect } from '../services/board-source-webhook-removal.js'
import { listBoardTasksForUser } from '../services/tasks.js'

const ProjectIdParamsSchema = z.object({ projectId: z.string().min(1) })
const BoardColumnParamsSchema = z.object({
  projectId: z.string().min(1),
  boardId: z.string().min(1),
  columnId: z.string().min(1),
})

/**
 * Boards, their columns, and the placed task list a board renders.
 *
 * Replaces the single-board `board.ts`: a project now has many boards, each
 * owning its own tickets (`Task.boardId`) and its own columns. Reads are
 * entitlement-gated on project access; writes take `requireProjectModifier`,
 * which every member of the project has equally — an organisation owner or
 * admin, or any project member (`canModifyProject`). A soft-deleted project is
 * gone for both: the entitlement and the lookup below each refuse it.
 */
export const registerBoardRoutes = (
  app: FastifyInstance,
  deps: Pick<
    TasksSectionDeps,
    | 'encryptionKeyRing'
    | 'isProjectAccessibleToActor'
    | 'prisma'
    | 'requireActorContext'
    | 'requireProjectModifier'
  >,
): void => {
  const { prisma, requireActorContext, requireProjectModifier, isProjectAccessibleToActor } = deps

  const loadProject = async (actorContext: AuthorizedActionContext, projectId: string) => {
    if (!(await isProjectAccessibleToActor(actorContext, projectId))) return null
    return prisma.project.findFirst({
      where: { id: projectId, organizationId: actorContext.tenant.organizationId, deletedAt: null },
      select: { id: true, organizationId: true },
    })
  }

  const boardMutationError = (
    reply: Parameters<typeof sendApiError>[0],
    result: { error: string },
  ): void => {
    switch (result.error) {
      case 'BOARD_NOT_FOUND':
        sendApiError(reply, 404, 'BOARD_NOT_FOUND', 'Board not found')
        return
      case 'BOARD_ARCHIVED':
        sendApiError(reply, 409, result.error, 'This board is archived and read-only.')
        return
      case 'BOARD_TARGET_INVALID':
        sendApiError(reply, 400, result.error, 'Choose another active board in this project.')
        return
      case 'COLUMN_NOT_FOUND':
        sendApiError(reply, 404, 'COLUMN_NOT_FOUND', 'Column not found')
        return
      case 'BOARD_LAST':
        sendApiError(
          reply,
          409,
          'BOARD_LAST',
          'A project keeps at least one board — rename this one instead of deleting it.',
        )
        return
      case 'BOARD_DEFAULT_REPLACEMENT_REQUIRED':
        sendApiError(
          reply,
          400,
          'BOARD_DEFAULT_REPLACEMENT_REQUIRED',
          'Name the board that becomes the default before deleting this one.',
        )
        return
      default:
        sendApiError(reply, 400, 'BOARD_INVALID', 'Board request refused')
    }
  }

  app.get('/projects/:projectId/boards', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(ProjectIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { projectId } = params
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    const query = parseInput(BoardListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const boards = await listBoards(prisma, project, query.archived === 'true')
    return createApiResponse(BoardRecordSchema.array().parse(boards))
  })

  app.post('/projects/:projectId/boards', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(ProjectIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { projectId } = params
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply
    const body = parseInput(CreateBoardBodySchema, request.body, reply)
    if (!body) return reply

    const result = await createBoard(prisma, project, {
      ...body,
      createdByUserId: actorContext.actor.actorId,
    })
    if (isBoardMutationError(result)) {
      boardMutationError(reply, result)
      return reply
    }
    return sendCreated(reply, BoardRecordSchema.parse(result))
  })

  app.patch('/projects/:projectId/boards/:boardId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(BoardRouteParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { projectId, boardId } = params
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply
    const body = parseInput(UpdateBoardBodySchema, request.body, reply)
    if (!body) return reply

    const result = await updateBoard(prisma, project.id, boardId, body)
    if (isBoardMutationError(result)) {
      boardMutationError(reply, result)
      return reply
    }
    return createApiResponse(BoardRecordSchema.parse(result))
  })

  app.post('/projects/:projectId/boards/:boardId/remove', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(BoardRouteParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { projectId, boardId } = params
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply
    const body = parseInput(RemoveBoardBodySchema, request.body, reply)
    if (!body) return reply
    const sources = body.action === 'delete'
      ? await prisma.boardSource.findMany({ where: { projectId: project.id, boardId }, select: webhookRemovalSelect })
      : []
    const result = await removeBoard(prisma, project.id, boardId, body, actorContext.actor.actorId)
    if (isBoardMutationError(result)) {
      boardMutationError(reply, result)
      return reply
    }
    for (const source of sources) await unregisterBoardSourceWebhook(deps, source)
    return sendAck(reply)
  })

  // The board's own task list, already placed into columns by the server —
  // the client only groups. A scrum board narrows to the active iteration,
  // because an iteration is a project-level time box any board may ignore.
  app.get('/projects/:projectId/boards/:boardId/tasks', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(BoardRouteParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { projectId, boardId } = params
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    const board = await findBoard(prisma, project.id, boardId)
    if (!board) {
      sendApiError(reply, 404, 'BOARD_NOT_FOUND', 'Board not found')
      return reply
    }

    let iterationId: string | null | undefined
    if (board.style === 'scrum' && !board.archivedAt) {
      const active = await prisma.iteration.findFirst({
        where: { projectId: project.id, status: 'active' },
        select: { id: true },
      })
      iterationId = active?.id ?? null
    }
    const read = await listBoardTasksForUser(prisma, board, {
      limit: BOARD_TASK_LIMIT,
      iterationId,
    }, {
      organizationId: actorContext.tenant.organizationId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    })
    return createApiResponse(BoardTasksResponseSchema.parse(read))
  })

  app.post('/projects/:projectId/boards/:boardId/columns', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(BoardRouteParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { projectId, boardId } = params
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply
    const board = await prisma.board.findFirst({
      where: { id: boardId, projectId: project.id },
      select: { id: true, organizationId: true },
    })
    if (!board) {
      sendApiError(reply, 404, 'BOARD_NOT_FOUND', 'Board not found')
      return reply
    }
    const body = parseInput(CreateBoardColumnBodySchema, request.body, reply)
    if (!body) return reply

    const column = await createBoardColumn(prisma, board, body)
    return sendCreated(reply, BoardColumnRecordSchema.parse(column))
  })

  app.patch(
    '/projects/:projectId/boards/:boardId/columns/:columnId',
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply

      const params = parseInput(BoardColumnParamsSchema, request.params, reply, 'params')
      if (!params) return reply
      const { projectId, boardId, columnId } = params
      const project = await loadProject(actorContext, projectId)
      if (!project) {
        sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
        return reply
      }
      if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply
      if (!(await findBoard(prisma, project.id, boardId))) {
        sendApiError(reply, 404, 'BOARD_NOT_FOUND', 'Board not found')
        return reply
      }
      const body = parseInput(UpdateBoardColumnBodySchema, request.body, reply)
      if (!body) return reply

      const result = await updateBoardColumn(prisma, boardId, columnId, body)
      if (isBoardMutationError(result)) {
        boardMutationError(reply, result)
        return reply
      }
      return createApiResponse(BoardColumnRecordSchema.parse(result))
    },
  )

  app.delete(
    '/projects/:projectId/boards/:boardId/columns/:columnId',
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply

      const params = parseInput(BoardColumnParamsSchema, request.params, reply, 'params')
      if (!params) return reply
      const { projectId, boardId, columnId } = params
      const project = await loadProject(actorContext, projectId)
      if (!project) {
        sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
        return reply
      }
      if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply
      if (!(await findBoard(prisma, project.id, boardId))) {
        sendApiError(reply, 404, 'BOARD_NOT_FOUND', 'Board not found')
        return reply
      }

      const result = await deleteBoardColumn(prisma, boardId, columnId, actorContext.actor.actorId)
      if (isBoardMutationError(result)) {
        boardMutationError(reply, result)
        return reply
      }
      return sendAck(reply)
    },
  )
}
