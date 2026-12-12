import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import type { AuthorizedActionContext } from '@nessie/schemas'

import { parseInput, sendApiError } from '../../../platform/http.js'
import type { TasksSectionDeps } from '../deps.js'

export type LoadedBoardProject = {
  actorContext: AuthorizedActionContext
  project: { id: string; organizationId: string }
}

export type LoadedBoard = LoadedBoardProject & {
  board: { id: string; projectId: string; organizationId: string }
}

const UUID = /^[0-9a-f-]{36}$/i
const ProjectIdParamsSchema = z.object({ projectId: z.string().min(1) })
const BoardIdParamsSchema = z.object({ boardId: z.string().min(1) })

/**
 * The gate a board's own vocabulary shares — its labels and its ticket types.
 * Reading one is reading the project; changing one is changing the project
 * (any member, or an organisation owner or admin: `requireProjectModifier`),
 * one path deeper — the board must be the project's or it is
 * `BOARD_NOT_FOUND`. Both refusals answer before any shared function runs.
 */
export const createBoardRouteGate = (
  deps: Pick<
    TasksSectionDeps,
    | 'isProjectAccessibleToActor'
    | 'prisma'
    | 'requireActorContext'
    | 'requireProjectModifier'
    | 'requireUserActor'
  >,
) => {
  const { prisma, requireActorContext, requireUserActor, requireProjectModifier, isProjectAccessibleToActor } = deps

  const loadProject = async (
    request: FastifyRequest,
    reply: FastifyReply,
    options: { modify: boolean },
  ): Promise<LoadedBoardProject | null> => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return null
    if (!requireUserActor(actorContext, reply)) return null
    const params = parseInput(ProjectIdParamsSchema, request.params, reply, 'params')
    if (!params) return null
    const { projectId } = params
    const project = UUID.test(projectId) && (await isProjectAccessibleToActor(actorContext, projectId))
      ? await prisma.project.findFirst({
          where: { id: projectId, organizationId: actorContext.tenant.organizationId, deletedAt: null },
          select: { id: true, organizationId: true },
        })
      : null
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return null
    }
    if (options.modify && !(await requireProjectModifier(actorContext, projectId, reply))) return null
    return { actorContext, project }
  }

  const loadBoard = async (
    request: FastifyRequest,
    reply: FastifyReply,
    options: { modify: boolean },
  ): Promise<LoadedBoard | null> => {
    const loaded = await loadProject(request, reply, options)
    if (!loaded) return null
    const params = parseInput(BoardIdParamsSchema, request.params, reply, 'params')
    if (!params) return null
    const { boardId } = params
    const board = UUID.test(boardId)
      ? await prisma.board.findFirst({
          where: { id: boardId, projectId: loaded.project.id },
          select: { id: true, projectId: true, organizationId: true },
        })
      : null
    if (!board) {
      sendApiError(reply, 404, 'BOARD_NOT_FOUND', 'Board not found')
      return null
    }
    return { ...loaded, board }
  }

  return { loadBoard, loadProject }
}
