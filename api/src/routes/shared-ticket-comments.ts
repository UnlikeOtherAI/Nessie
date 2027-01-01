import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { TASK_COMMENT_MAX_CHARS } from '@nessie/schemas'
import { publishTaskActivity, withCommentScope } from '@nessie/team-admin'
import { createApiResponse, isReplyAnswered, parseInput, sendApiError } from '../lib/api.js'
import { lockSharedBoard, sharedBoardRecipient } from './shared-board-access.js'
import type { RouteDeps } from './types.js'

const paramsSchema = z.object({ shareId: z.string().uuid(), taskId: z.string().uuid() })
const querySchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
const commentSchema = z.object({ body: z.string().trim().min(1).max(TASK_COMMENT_MAX_CHARS) }).strict()

export const registerSharedTicketComments = (app: FastifyInstance, deps: RouteDeps) => {
  for (const method of ['GET', 'POST'] as const) {
    app.route({
      method,
      url: '/api/v1/tasks/shared-boards/:shareId/tickets/:taskId/comments',
      handler: async (request, reply) => {
        reply.header('Cache-Control', 'private, no-store')
        const params = parseInput(paramsSchema, request.params, reply)
        if (!params) return reply
        const query = parseInput(querySchema, request.query, reply)
        if (!query) return reply
        const input = method === 'POST' ? parseInput(commentSchema, request.body, reply) : null
        if (method === 'POST' && !input) return reply
        const viewer = await sharedBoardRecipient(deps, request, reply)
        const unavailable = () => sendApiError(reply, 404, 'TICKET_NOT_FOUND', 'Ticket not found')
        if (!viewer) return isReplyAnswered(reply) ? reply : unavailable()
        const taskId = params.taskId
        const result = await withCommentScope(deps.prisma, taskId, input ? 'write' : 'read', async tx => {
          const grant = await lockSharedBoard(tx, params.shareId, viewer.where.recipientTeamId, viewer.where,
            input ? 'write' : 'read')
          if (!grant) return null
          // Do not wait on a ticket outside the recipient's pool. Recheck membership under the ticket lock.
          if (!await tx.task.count({ where: { ...grant.pool, id: taskId } })) return null
          return { projectId: grant.board.projectId, organizationId: grant.board.organizationId, grant }
        }, async (tx, { organizationId, grant }) => {
          const { board, pool, access } = grant
          if (input && access === 'read') return { forbidden: true } as const
          const task = await tx.task.findFirst({ where: { ...pool, id: taskId }, select: { archivedAt: true } })
          if (!task) return null
          if (input) {
            if (task.archivedAt) return { forbidden: true } as const
            const actorId = viewer.actor.actor.actorId
            const comment = await tx.taskComment.create({
              data: { organizationId, taskId, body: input.body, authorUserId: actorId }, select: { id: true },
            })
            await tx.taskEvent.create({ data: {
              taskId, eventType: 'shared_ticket.commented',
              payload: { shareId: params.shareId, actorUserId: actorId, commentId: comment.id },
            } })
            const changed = { organizationId, taskId, projectId: board.projectId, teamId: board.project.teamId }
            return { data: comment, changed }
          }
          const page = await readComments(tx, taskId, organizationId, viewer.actor.actor.actorId, query)
          return page ? { data: page } : null
        })
        if (!result) return unavailable()
        if (result.forbidden) return sendApiError(reply, 403, 'COMMENT_DENIED', 'Cannot comment on this ticket')
        if (result.changed?.teamId) {
          await publishTaskActivity(deps.realtimeHub, { ...result.changed, teamId: result.changed.teamId, changes: ['comments'] })
        }
        return createApiResponse(result.data)
      },
    })
  }
}

const readComments = async (
  tx: Prisma.TransactionClient, taskId: string, organizationId: string, userId: string,
  query: z.infer<typeof querySchema>,
) => {
  const where = { taskId, organizationId, deletedAt: null }
  if (query.cursor && !await tx.taskComment.findFirst({
    where: { id: query.cursor, taskId, organizationId }, select: { id: true },
  })) return null
  const rows = await tx.taskComment.findMany({
    where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    select: { id: true, body: true, authorUserId: true, createdAt: true, updatedAt: true, editedAt: true },
  })
  const comments = rows.slice(0, query.limit).map(({ authorUserId, ...row }) => ({
    ...row, taskId, attachments: [], external: null, viewerCanEdit: false, viewerCanDelete: false,
    author: authorUserId === userId
      ? { kind: 'user', userId: authorUserId } : { kind: 'unavailable' },
  }))
  return {
    comments, nextCursor: rows.length > query.limit ? comments.at(-1)?.id : null,
    total: await tx.taskComment.count({ where }),
  }
}
