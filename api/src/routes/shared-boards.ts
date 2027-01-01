import type { FastifyInstance } from 'fastify'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import {
  BOARD_TASK_LIMIT,
  BoardTaskRecordSchema,
  CATEGORY_TO_STATUS,
  TaskPrioritySchema,
  statusToCategory,
  taskEvalProgress,
  ticketKey,
} from '@nessie/schemas'
import {
  repaintProjectBoards,
  withTicketTransaction,
  isProjectTaskTransitionValid,
  resolveBoardPlacement,
} from '@nessie/team-admin'
import { lockSharedBoard, sharedBoardRecipient } from './shared-board-access.js'
import { registerSharedTicketComments } from './shared-ticket-comments.js'
import { createApiResponse, isReplyAnswered, parseInput, sendApiError } from '../lib/api.js'
import { sharedProjectTeam } from '../services/project-shared-teams.js'
import type { RouteDeps } from './types.js'

const paramsSchema = z.object({ shareId: z.string().uuid() })
const editSchema = z
  .object({
    ticket: z.object({ id: z.string().uuid(), updatedAt: z.string().datetime() }).optional(),
    title: z.string().trim().min(1).max(500),
    detail: z.string().max(50_000),
    columnId: z.string().uuid(),
    priority: TaskPrioritySchema,
  })
  .strict()

/** Admission is always the receiving team's own session. No source-project route is called as a recipient. */
export const registerSharedBoardRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  const { prisma } = deps

  registerSharedTicketComments(app, deps)

  app.get('/api/v1/tasks/shared-boards', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const viewer = await sharedBoardRecipient(deps, request, reply)
    if (!viewer) return isReplyAnswered(reply) ? reply : createApiResponse([])
    const rows = await prisma.resourceShare.findMany({
      where: viewer.where,
      orderBy: { id: 'asc' },
      select: {
        id: true, effectiveAccess: true, sourceExternalTeamId: true,
        board: { select: { name: true, systemNameKey: true } },
      },
    })
    return createApiResponse(
      rows.flatMap((row) => (row.board ? [{
        id: row.id, access: row.effectiveAccess, ...row.board,
        sourceTeam: sharedProjectTeam(row.sourceExternalTeamId),
      }] : [])),
    )
  })

  for (const method of ['GET', 'POST'] as const) {
    app.route({
      method,
      url: '/api/v1/tasks/shared-boards/:shareId',
      handler: async (request, reply) => {
        const params = parseInput(paramsSchema, request.params, reply)
        if (!params) return reply
        const viewer = await sharedBoardRecipient(deps, request, reply)
        if (!viewer)
          return isReplyAnswered(reply) ? reply : sendApiError(reply, 404, 'BOARD_NOT_FOUND', 'Board not found')
        const edit = method === 'POST' ? parseInput(editSchema, request.body, reply) : null
        if (method === 'POST' && !edit) return reply
        const result = await withTicketTransaction(prisma, async (tx, lockTicket) => {
          const grant = await lockSharedBoard(tx, params.shareId, viewer.where.recipientTeamId, viewer.where,
            edit ? 'write' : 'read')
          if (!grant) return { status: 404 } as const
          const { board, access, pool } = grant
          const actorId = viewer.actor.actor.actorId
          const canCreate = (access === 'write' || access === 'contribute') && !board.managedSourceId
          if (!edit) {
            const tasks = await tx.task.findMany({
              where: pool,
              orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
              take: BOARD_TASK_LIMIT + 1,
              select: {
                id: true,
                number: true,
                status: true,
                priority: true,
                assigneeUserId: true,
                title: true,
                detail: true,
                purpose: true,
                archivedAt: true,
                dueDate: true,
                createdAt: true,
                updatedAt: true,
                _count: { select: {
                  approvalRequests: true, workflowStepRuns: true, comments: { where: { deletedAt: null } },
                } },
                externalLink: { select: { id: true } },
                placements: { where: { boardId: board.id }, select: { columnId: true, position: true } },
                evals: { select: { checkedAt: true } },
              },
            })
            const cards = tasks
              .slice(0, BOARD_TASK_LIMIT)
              .map(({ placements, externalLink, _count, evals, ...task }) =>
                BoardTaskRecordSchema.parse({
                  ...task,
                  key: ticketKey(board.project.abbreviation, task.number),
                  createdAt: task.createdAt.toISOString(),
                  updatedAt: task.updatedAt.toISOString(),
                  archivedAt: task.archivedAt?.toISOString() ?? null,
                  dueDate: task.dueDate?.toISOString() ?? null,
                  organizationId: board.organizationId,
                  projectId: board.projectId,
                  boardId: board.id,
                  iterationId: null,
                  storyPoints: null,
                  fieldValues: {},
                  externalLink: null,
                  runId: null,
                  agentId: null,
                  type: null,
                  parentTaskId: null,
                  assigneeUserId: null,
                  assigneeAgentId: null,
                  assigneeName: null,
                  ownerUserId: null,
                  ownerName: null,
                  createdByUserId: null,
                  labels: [],
                  commentCount: _count.comments,
                  attachmentCount: 0,
                  evalProgress: taskEvalProgress(evals),
                  viewerCanEdit:
                    (access === 'write' || (access === 'contribute' && task.assigneeUserId === actorId)) &&
                    !externalLink &&
                    !board.managedSourceId &&
                    !task.archivedAt &&
                    !_count.approvalRequests &&
                    !_count.workflowStepRuns,
                  columnId: null,
                  position: null,
                  ...resolveBoardPlacement(task, board.columns, placements[0]),
                }),
              )
            return {
              status: 200,
              data: {
                id: board.id,
                name: board.name,
                systemNameKey: board.systemNameKey,
                columns: board.columns.map((c) => ({ ...c, stateBindings: [] })),
                access,
                canCreate,
                tasks: cards,
                truncated: tasks.length > BOARD_TASK_LIMIT,
              },
            } as const
          }
          if (!canCreate) return { status: 403 } as const
          const column = board.columns.find((c) => c.id === edit.columnId)
          if (!column) return { status: 409 } as const
          const fields = { title: edit.title, detail: edit.detail || null, priority: edit.priority }
          const writable = {
            ...pool,
            ...(access === 'contribute' ? { assigneeUserId: actorId } : {}),
            archivedAt: null,
            externalLink: { is: null },
            approvalRequests: { none: {} },
            workflowStepRuns: { none: {} },
          } satisfies Prisma.TaskWhereInput
          let id: string
          if (edit.ticket) {
            const where = { ...writable, id: edit.ticket.id, updatedAt: new Date(edit.ticket.updatedAt) }
            const task = await tx.task.findFirst({ where, select: { id: true, status: true } })
            if (!task || !await lockTicket(task.id, board, 'write')) return { status: 409 } as const
            const status =
              statusToCategory(task.status) === column.category
                ? task.status
                : CATEGORY_TO_STATUS[column.category]
            if (status !== task.status && !isProjectTaskTransitionValid(task.status, status))
              return { status: 409 } as const
            if (!(await tx.task.updateMany({ where, data: { ...fields, status } })).count)
              return { status: 409 } as const
            id = task.id
          } else {
            const task = await tx.task.create({
              data: {
                ...fields,
                organizationId: board.organizationId,
                projectId: board.projectId,
                boardId: board.id,
                createdByUserId: actorId,
                assigneeUserId: access === 'contribute' ? actorId : null,
                status: CATEGORY_TO_STATUS[column.category],
              },
              select: { id: true },
            })
            id = task.id
          }
          await tx.taskBoardPlacement.upsert({
            where: { taskId_boardId: { boardId: board.id, taskId: id } },
            create: { boardId: board.id, taskId: id, columnId: column.id },
            update: { columnId: column.id },
          })
          await tx.taskEvent.create({
            data: {
              taskId: id,
              eventType: edit.ticket ? 'shared_ticket.updated' : 'shared_ticket.created',
              payload: { shareId: params.shareId, actorUserId: viewer.actor.actor.actorId },
            },
          })
          return {
            status: 200,
            data: { id },
            changedProject: { id: board.projectId, organizationId: board.organizationId },
          } as const
        }).catch((error: unknown) => {
          if (error instanceof Error && /(?:^|\b)LIVE_VERIFICATION_REQUIRED\b/u.test(error.message)) {
            return { status: 409, liveVerification: true } as const
          }
          throw error
        })
        if ('liveVerification' in result) return sendApiError(reply, 409, 'LIVE_VERIFICATION_REQUIRED',
          'Done is available after the live check passes.')
        if (result.status !== 200)
          return sendApiError(
            reply,
            result.status,
            'SHARED_BOARD_UNAVAILABLE',
            'Board or ticket access has changed',
          )
        reply.header('Cache-Control', 'private, no-store')
        if (result.changedProject)
          await repaintProjectBoards(prisma, deps.realtimeHub, result.changedProject)
        return createApiResponse(result.data)
      },
    })
  }
}
