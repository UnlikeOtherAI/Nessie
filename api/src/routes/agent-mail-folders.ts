import type { FastifyInstance } from 'fastify'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { manageableMailboxForAgent, readableMailboxForAgent } from '../services/agent-mailbox.js'
import { moveMailboxMessage } from '../services/agent-mail-folders.js'
import { searchMailboxMessages } from '../services/agent-mail-search.js'
import { emitAuditEvent } from '../services/audit.js'
import type { RouteDeps } from './types.js'

export const registerAgentMailFolderRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  for (const [action, folder] of [['spam', 'spam'], ['restore', 'inbox']] as const) {
    app.post(`/api/agents/:agentId/mailbox/messages/:messageId/${action}`, async (request, reply) => {
      const actor = deps.requireActorContext(request, reply)
      if (!actor) return reply
      const { agentId, messageId } = request.params as { agentId: string; messageId: string }
      const mailbox = await manageableMailboxForAgent(deps.prisma, {
        agentId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null,
        userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity,
      }, { actorContext: actor, assuranceResolver: deps.uoaAssuranceResolver })
      if (!mailbox) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
      if (!await moveMailboxMessage(deps.prisma, { mailboxId: mailbox.id, messageId, folder })) {
        return sendApiError(reply, 404, 'NOT_FOUND', 'Message not found.')
      }
      await emitAuditEvent(deps.prisma, { actorContext: actor, action: `email.message.${action}`,
        resourceType: 'email_message', resourceId: messageId, outcome: 'success',
        metadata: { mailboxId: mailbox.id, folder } })
      return reply.send(createApiResponse({ messageId, folder }))
    })
  }
  app.get('/api/agents/:agentId/mailbox/search', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId } = request.params as { agentId: string }
    const input = { agentId, organizationId: actor.tenant.organizationId,
      teamId: actor.tenant.teamId ?? null, userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity }
    const mailbox = await readableMailboxForAgent(deps.prisma, input,
      { actorContext: actor, assuranceResolver: deps.uoaAssuranceResolver })
    if (!mailbox) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    const query = request.query as { q?: string }
    const results = await searchMailboxMessages(deps.prisma, deps.sharedModelClient, {
      mailboxId: mailbox.id, query: typeof query.q === 'string' ? query.q : '', actor,
    })
    // Query-vector latency is never a reason to return a mailbox after its live grant was revoked.
    if (!await readableMailboxForAgent(deps.prisma, input,
      { actorContext: actor, assuranceResolver: deps.uoaAssuranceResolver })) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    }
    return reply.send(createApiResponse({ results }))
  })
  app.delete('/api/agents/:agentId/mailbox/trusted-senders', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId } = request.params as { agentId: string }
    const mailbox = await manageableMailboxForAgent(deps.prisma, {
      agentId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null,
      userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity,
    }, { actorContext: actor, assuranceResolver: deps.uoaAssuranceResolver })
    if (!mailbox) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    const body = request.body as { address?: string } | null
    if (!body || typeof body.address !== 'string') return sendApiError(reply, 400, 'INVALID_INPUT', 'Sender address required.')
    await deps.prisma.emailTrustedSender.deleteMany({
      where: { mailboxId: mailbox.id, address: body.address.trim().toLowerCase() },
    })
    return reply.code(204).send()
  })
}
