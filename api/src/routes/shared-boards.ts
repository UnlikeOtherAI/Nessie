import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import {
  BOARD_TASK_LIMIT,
  BoardFilterSchema,
  DEFAULT_BOARD_FILTER,
  BoardTaskRecordSchema,
  CATEGORY_TO_STATUS,
  TaskPrioritySchema,
  statusToCategory,
} from '@nessie/schemas'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import {
  boardFilterWhere,
  boardTaskPoolWhere,
  readLinearBoardProjection,
  repaintProjectBoards,
  isProjectTaskTransitionValid,
  resolveBoardPlacement,
} from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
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

const boardSelect = {
  id: true,
  name: true,
  systemNameKey: true,
  projectId: true,
  organizationId: true,
  managedSourceId: true,
  isDefault: true,
  filter: true,
  columns: {
    orderBy: { position: 'asc' },
    select: {
      id: true,
      boardId: true,
      name: true,
      systemNameKey: true,
      category: true,
      position: true,
      iconEmoji: true,
    },
  },
} as const

/** Admission is always the receiving team's own session. No source-project route is called as a recipient. */
export const registerSharedBoardRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  const { prisma } = deps
  const recipient = async (request: FastifyRequest, reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return
    const identity = actor.actionContext.uoaIdentity
    if (!identity || !actor.tenant.teamId) return
    const live = await consumeActorHumanAuthority(prisma, actor)
    if (
      live.status !== 'allowed' ||
      live.entitlements.kind !== 'uoa' ||
      !live.entitlements.teamIds.includes(actor.tenant.teamId)
    ) {
      sendApiError(reply, 403, 'TEAM_REQUIRED', 'Current team membership is required')
      return
    }
    return {
      actor,
      where: {
        memberManaged: true,
        scope: 'board',
        recipientOrganizationId: actor.tenant.organizationId,
        recipientTeamId: actor.tenant.teamId,
        recipientExternalOrgId: identity.organizationId,
        recipientExternalTeamId: identity.teamId,
        status: 'active',
        health: 'healthy',
        effectiveAccess: { not: null },
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        board: { archivedAt: null, project: { archivedAt: null, deletedAt: null } },
      } satisfies Prisma.ResourceShareWhereInput,
    }
  }

  app.get('/api/shared-boards', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const viewer = await recipient(request, reply)
    if (!viewer) return reply.sent ? reply : createApiResponse([])
    const rows = await prisma.resourceShare.findMany({
      where: viewer.where,
      orderBy: { id: 'asc' },
      select: { id: true, effectiveAccess: true, board: { select: { name: true, systemNameKey: true } } },
    })
    return createApiResponse(
      rows.flatMap((row) => (row.board ? [{ id: row.id, access: row.effectiveAccess, ...row.board }] : [])),
    )
  })

  for (const method of ['GET', 'POST'] as const) {
    app.route({
      method,
      url: '/api/shared-boards/:shareId',
      handler: async (request, reply) => {
        const params = parseInput(paramsSchema, request.params, reply)
        if (!params) return reply
        const viewer = await recipient(request, reply)
        if (!viewer)
          return reply.sent ? reply : sendApiError(reply, 404, 'BOARD_NOT_FOUND', 'Board not found')
        const edit = method === 'POST' ? parseInput(editSchema, request.body, reply) : null
        if (method === 'POST' && !edit) return reply
        const result = await prisma.$transaction(async (tx) => {
          // Hold the grant through the read or edit so a concurrent downgrade/revocation
          // orders before or after this operation. The board lock also pins its default pool.
          const locks = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT s.id FROM resource_shares s JOIN boards b ON b.id = s.board_id
          JOIN projects p ON p.id = b.project_id AND p.team_id = s.source_team_id
          WHERE s.id = ${params.shareId}::uuid AND s.recipient_team_id = ${viewer.where.recipientTeamId}::uuid
            AND s.scope = 'board' AND s.board_id = s.target_board_id
          FOR SHARE OF s,b,p
        `)
          if (!locks.length) return { status: 404 } as const
          const share = await tx.resourceShare.findFirst({
            where: { id: params.shareId, ...viewer.where },
            select: { effectiveAccess: true, board: { select: boardSelect } },
          })
          const board = share?.board
          if (!board || !share?.effectiveAccess) return { status: 404 } as const
          const filter = BoardFilterSchema.safeParse(board.filter)
          const managed = board.managedSourceId
            ? await readLinearBoardProjection(tx, board.id, [board.projectId])
            : null
          const pool: Prisma.TaskWhereInput = {
            organizationId: board.organizationId,
            projectId: board.projectId,
            runId: null,
            agentId: null,
            AND: [
              managed?.where ?? boardTaskPoolWhere(board),
              boardFilterWhere(filter.success ? filter.data : DEFAULT_BOARD_FILTER),
            ],
          }
          if (!edit) {
            const tasks = await tx.task.findMany({
              where: pool,
              orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
              take: BOARD_TASK_LIMIT + 1,
              select: {
                id: true,
                status: true,
                priority: true,
                title: true,
                detail: true,
                purpose: true,
                archivedAt: true,
                dueDate: true,
                createdAt: true,
                updatedAt: true,
                _count: { select: { approvalRequests: true, workflowStepRuns: true } },
                externalLink: { select: { id: true } },
                placements: { where: { boardId: board.id }, select: { columnId: true, position: true } },
              },
            })
            const cards = tasks
              .slice(0, BOARD_TASK_LIMIT)
              .map(({ placements, externalLink, _count, ...task }) =>
                BoardTaskRecordSchema.parse({
                  ...task,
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
                  commentCount: 0,
                  attachmentCount: 0,
                  viewerCanEdit:
                    share.effectiveAccess === 'write' &&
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
                access: share.effectiveAccess,
                canCreate: share.effectiveAccess === 'write' && !board.managedSourceId,
                tasks: cards,
                truncated: tasks.length > BOARD_TASK_LIMIT,
              },
            } as const
          }
          if (share.effectiveAccess !== 'write' || board.managedSourceId) return { status: 403 } as const
          const column = board.columns.find((c) => c.id === edit.columnId)
          if (!column) return { status: 409 } as const
          const fields = { title: edit.title, detail: edit.detail || null, priority: edit.priority }
          const writable = {
            ...pool,
            archivedAt: null,
            externalLink: { is: null },
            approvalRequests: { none: {} },
            workflowStepRuns: { none: {} },
          } satisfies Prisma.TaskWhereInput
          let id: string
          if (edit.ticket) {
            const where = { ...writable, id: edit.ticket.id, updatedAt: new Date(edit.ticket.updatedAt) }
            const task = await tx.task.findFirst({ where, select: { id: true, status: true } })
            if (!task) return { status: 409 } as const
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
                createdByUserId: viewer.actor.actor.actorId,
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
        })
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
