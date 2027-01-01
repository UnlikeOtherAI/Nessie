import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { canAccessAttachment } from '@nessie/dashboard'
import { inspectPublicationMarkdown } from '@nessie/runtime'
import { TicketCommentPublicationPreviewSchema } from '@nessie/schemas'
import { assertLiveTicketPublication, loadTicketPublicationApproval, readFrozenPublicationFile,
  rewriteTicketPublicationBody } from '@nessie/team-admin'

import { createApiResponse, isReplyAnswered, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

export const registerTicketPublicationPreviewRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const load = async (request: Parameters<RouteDeps['requireActorContext']>[0], reply: Parameters<RouteDeps['requireActorContext']>[1]) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    const teamId = actor ? selectedTeamIdOf(actor.tenant) : null
    if (!actor || !teamId || actor.actor.actorType !== 'user') return null
    const { approvalId } = routeParams(request.params, 'approvalId')
    try {
      const publication = await loadTicketPublicationApproval(deps.prisma, { approvalId,
        organizationId: actor.tenant.organizationId, teamId, ownerUserId: actor.actor.actorId })
      if (!['pending', 'approved'].includes(publication.approval.status)
        || publication.approval.expiresAt <= new Date() || publication.row.expiresAt <= new Date()
        || publication.row.state === 'discarded') return null
      await assertLiveTicketPublication(deps.prisma, publication.draft, { mode: 'resume' })
      return { ...publication, actor, approvalId, teamId }
    } catch { return null }
  }

  app.get('/api/v1/workflows/approvals/:approvalId/ticket-comment', async (request, reply) => {
    const value = await load(request, reply)
    if (!value) return isReplyAnswered(reply) ? reply : sendApiError(reply, 404, 'NOT_FOUND', 'Approval not found.')
    const task = await deps.prisma.task.findFirst({ where: { id: value.draft.ticketId,
      organizationId: value.draft.organizationId },
      select: { title: true, externalLink: { select: { externalKey: true } } } })
    if (!task) return sendApiError(reply, 404, 'NOT_FOUND', 'Approval not found.')
    const path = (id: string) => `/api/v1/workflows/approvals/${value.approvalId}/ticket-comment/files/${id}`
    const body = rewriteTicketPublicationBody(value.draft.body, value.draft.files, (file) => path(file.attachmentId))
    const inline = new Set(inspectPublicationMarkdown(body).images)
    return createApiResponse(TicketCommentPublicationPreviewSchema.parse({
      approvalId: value.approvalId,
      body,
      awaitsAnswer: value.draft.awaitsAnswer,
      destination: { ticketTitle: task.title ?? '', externalKey: task.externalLink?.externalKey ?? null, provider: 'linear' },
      // The frozen comment can expire while the approval is still pending.
      // Both the preview and its files close at the earlier deadline.
      expiresAt: new Date(Math.min(value.approval.expiresAt.getTime(), value.row.expiresAt.getTime())).toISOString(),
      state: value.row.state === 'unknown' ? 'unknown'
        : value.row.state === 'completed' ? 'completed' : value.approval.status,
      files: value.draft.files.map((file) => ({ id: file.attachmentId, filename: file.filename,
        mime: file.mime, sizeBytes: file.sizeBytes, previewPath: path(file.attachmentId),
        inline: inline.has(path(file.attachmentId)) })),
    }))
  })

  app.get('/api/v1/workflows/approvals/:approvalId/ticket-comment/files/:attachmentId', async (request, reply) => {
    const value = await load(request, reply)
    if (!value) return isReplyAnswered(reply) ? reply : sendApiError(reply, 404, 'NOT_FOUND', 'Approval not found.')
    const { attachmentId } = routeParams(request.params, 'attachmentId')
    const file = value.draft.files.find((candidate) => candidate.attachmentId === attachmentId)
    if (!file) return sendApiError(reply, 404, 'NOT_FOUND', 'Screenshot not found.')
    try {
      const original = await deps.prisma.attachment.findFirst({ where: { id: file.originalId,
        organizationId: value.draft.organizationId } })
      if (!original || !await canAccessAttachment(deps.prisma, original, {
      sourceActor: value.actor,
        organizationId: value.draft.organizationId, teamId: value.teamId,
        userId: value.actor.actor.actorId, uoaIdentity: value.actor.actionContext.uoaIdentity,
      })) return sendApiError(reply, 404, 'NOT_FOUND', 'Screenshot not found.')
      const bytes = await readFrozenPublicationFile(deps.fileService, value.draft.organizationId, file)
      reply.header('Content-Type', file.mime)
      reply.header('Content-Length', bytes.length)
      reply.header('X-Content-Type-Options', 'nosniff')
      reply.header('Content-Security-Policy', "default-src 'none'; sandbox")
      reply.header('Content-Disposition', 'inline')
      return reply.send(bytes)
    } catch { return sendApiError(reply, 404, 'NOT_FOUND', 'Screenshot not found.') }
  })
}
