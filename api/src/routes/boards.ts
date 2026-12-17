import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { projectInTeamWhere, selectedTeamIdOf } from '@nessie/db'

import {
  BOARD_TASK_LIMIT,
  isAdminActor,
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
  readExistingBoards,
  repaintProjectBoards,
  updateBoard,
  updateBoardColumn,
} from '@nessie/team-admin'

import { acknowledge, createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { listBoardTasksForUser, taskViewerOf } from '../services/tasks.js'
import type { RouteDeps } from './types.js'
import { registerBoardSharingRoutes } from './board-sharing.js'
import { registerSharedBoardRoutes } from './shared-boards.js'
import { unregisterBoardSourceWebhook, webhookRemovalSelect } from '../services/board-source-webhook-removal.js'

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
export const registerBoardRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  // Every route here is open to project guests (`guest: true`): reads and writes are gated on project
  // access, which for a guest is their own projects (`projectViewerOf`). Shared boards are not.
  registerBoardSharingRoutes(app, deps)
  registerSharedBoardRoutes(app, deps)
  const { prisma, realtimeHub, requireActorContext, requireProjectModifier, isProjectAccessibleToActor } = deps

  const loadProject = async (actorContext: AuthorizedActionContext, projectId: string) => {
    if (!(await isProjectAccessibleToActor(actorContext, projectId))) return null
    return prisma.project.findFirst({
      where: { id: projectId, organizationId: actorContext.tenant.organizationId, deletedAt: null },
      select: { id: true, organizationId: true },
    })
  }

  // Both the board directory and its cards are readable throughout a public project’s team.
  const loadReadableProject = async (actorContext: AuthorizedActionContext, projectId: string) => {
    const memberProject = await loadProject(actorContext, projectId)
    if (memberProject) return { project: memberProject, memberAccess: true }
    if (actorContext.actor.actorType !== 'user') return null
    const project = await prisma.project.findFirst({
      where: {
        id: projectId, organizationId: actorContext.tenant.organizationId, deletedAt: null, channelRoot: false,
        visibility: 'public', AND: [projectInTeamWhere(selectedTeamIdOf(actorContext.tenant))],
      },
      select: { id: true, organizationId: true },
    })
    return project ? { project, memberAccess: false } : null
  }

  // A board made, renamed or removed repaints every open copy of the
  // project's boards (`board.updated`, ids only), as a label change does.
  const repaint = (project: { id: string; organizationId: string }) =>
    repaintProjectBoards(prisma, realtimeHub, project)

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
      case 'COLUMN_MANAGED':
        sendApiError(reply, 409, result.error, 'Linear manages these columns automatically. Refresh the source to update them.')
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

  app.get('/api/v1/tasks/projects/:projectId/boards', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = routeParams(request.params, 'projectId')
    const access = await loadReadableProject(actorContext, projectId)
    if (!access) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    const query = parseInput(BoardListQuerySchema, request.query, reply)
    if (!query) return reply
    const boards = await readExistingBoards(prisma, access.project, query.archived === 'true')
    return createApiResponse(BoardRecordSchema.array().parse(boards))
  })

  app.post('/api/v1/tasks/projects/:projectId/boards', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = routeParams(request.params, 'projectId')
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
    await repaint(project)
    return reply.code(201).send(createApiResponse(BoardRecordSchema.parse(result)))
  })

  app.patch('/api/v1/tasks/projects/:projectId/boards/:boardId', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(BoardRouteParamsSchema, request.params, reply)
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
    await repaint(project)
    return createApiResponse(BoardRecordSchema.parse(result))
  })

  app.post('/api/v1/tasks/projects/:projectId/boards/:boardId/remove', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(BoardRouteParamsSchema, request.params, reply)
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
    await repaint(project)
    return acknowledge()
  })

  // The board's own task list, already placed into columns by the server —
  // the client only groups. All tickets are visible regardless of iteration.
  app.get('/api/v1/tasks/projects/:projectId/boards/:boardId/tasks', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(BoardRouteParamsSchema, request.params, reply)
    if (!params) return reply
    const { projectId, boardId } = params
    const access = await loadReadableProject(actorContext, projectId)
    if (!access) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    const board = await findBoard(prisma, access.project.id, boardId)
    if (!board) {
      sendApiError(reply, 404, 'BOARD_NOT_FOUND', 'Board not found')
      return reply
    }

    const read = await listBoardTasksForUser(prisma, board, {
      limit: BOARD_TASK_LIMIT,
    }, {
      ...taskViewerOf(actorContext, deps.personDisplays),
      sourceActor: actorContext.actor.actorType === 'user' ? actorContext : undefined,
      isOrganizationAdmin: isAdminActor(actorContext),
    })
    if (!access.memberAccess) {
      for (const task of read.tasks) {
        if (task.projectId === projectId && task.ownerUserId !== actorContext.actor.actorId
          && task.assigneeUserId !== actorContext.actor.actorId) task.viewerCanEdit = false
      }
    }
    return createApiResponse(BoardTasksResponseSchema.parse(read))
  })

  app.post('/api/v1/tasks/projects/:projectId/boards/:boardId/columns', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(BoardRouteParamsSchema, request.params, reply)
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
    if (isBoardMutationError(column)) { boardMutationError(reply, column); return reply }
    return reply.code(201).send(createApiResponse(BoardColumnRecordSchema.parse(column)))
  })

  app.patch('/api/v1/tasks/projects/:projectId/boards/:boardId/columns/:columnId', { config: { guest: true } },
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply

      const { projectId, boardId, columnId } = routeParams(request.params, 'projectId', 'boardId', 'columnId')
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

  app.delete('/api/v1/tasks/projects/:projectId/boards/:boardId/columns/:columnId', { config: { guest: true } },
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply

      const { projectId, boardId, columnId } = routeParams(request.params, 'projectId', 'boardId', 'columnId')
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
      return acknowledge()
    },
  )
}
