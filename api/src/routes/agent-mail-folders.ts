import { routeParams, scalarQuery } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { AgentMailboxSenderBodySchema } from '@nessie/schemas'
import { addMailboxSender, AgentMailboxError, listMailboxSenders, removeMailboxSender } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { manageableMailboxForAgent, readableMailboxForAgent } from '../services/agent-mailbox.js'
import { applyMailboxMessageAction, type MailboxMessageAction } from '../services/agent-mail-folders.js'
import { searchMailboxMessages } from '../services/agent-mail-search.js'
import { emitAuditEvent } from '../services/audit.js'
import type { RouteDeps } from './types.js'

const ACTIONS: readonly MailboxMessageAction[] = ['spam', 'block', 'restore', 'release']

export const registerAgentMailFolderRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const mailboxViewer = (actor: NonNullable<ReturnType<RouteDeps['requireActorContext']>>, agentId: string) => ({
    agentId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null,
    userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity,
  })
  const access = (actor: NonNullable<ReturnType<RouteDeps['requireActorContext']>>) =>
    ({ actorContext: actor, assuranceResolver: deps.uoaAssuranceResolver })

  for (const action of ACTIONS) {
    app.post(`/api/v1/comms/agents/:agentId/mailbox/messages/:messageId/${action}`, async (request, reply) => {
      const actor = deps.requireActorContext(request, reply)
      if (!actor) return reply
      const { agentId, messageId } = routeParams(request.params, 'agentId', 'messageId')
      const mailbox = await manageableMailboxForAgent(deps.prisma, mailboxViewer(actor, agentId), access(actor))
      if (!mailbox) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
      const folder = await applyMailboxMessageAction(deps.prisma, { mailboxId: mailbox.id, messageId, action })
      if (!folder) return sendApiError(reply, 404, 'NOT_FOUND', 'Message not found.')
      await emitAuditEvent(deps.prisma, { actorContext: actor, action: `email.message.${action}`,
        resourceType: 'email_message', resourceId: messageId, outcome: 'success',
        metadata: { mailboxId: mailbox.id, folder } })
      return reply.send(createApiResponse({ messageId, folder }))
    })
  }
  app.get('/api/v1/comms/agents/:agentId/mailbox/search', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId } = routeParams(request.params, 'agentId')
    const input = mailboxViewer(actor, agentId)
    const mailbox = await readableMailboxForAgent(deps.prisma, input, access(actor))
    if (!mailbox) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    const query = scalarQuery.parse(request.query)
    const results = await searchMailboxMessages(deps.prisma, deps.sharedModelClient, {
      mailboxId: mailbox.id, query: typeof query.q === 'string' ? query.q : '', actor,
    })
    // Query-vector latency is never a reason to return a mailbox after its live grant was revoked.
    if (!await readableMailboxForAgent(deps.prisma, input, access(actor))) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    }
    return reply.send(createApiResponse({ results }))
  })

  // Who may email the agent besides its team, and who never may. Managing the
  // lists is managing the mailbox; reading them is not offered to readers,
  // because the addresses are other people's correspondence.
  app.get('/api/v1/comms/agents/:agentId/mailbox/senders', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId } = routeParams(request.params, 'agentId')
    const mailbox = await manageableMailboxForAgent(deps.prisma, mailboxViewer(actor, agentId), access(actor))
    if (!mailbox) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    return reply.send(createApiResponse(await listMailboxSenders(deps.prisma, mailbox.id)))
  })
  for (const method of ['post', 'delete'] as const) {
    app[method]('/api/v1/comms/agents/:agentId/mailbox/senders', async (request, reply) => {
      const actor = deps.requireActorContext(request, reply)
      if (!actor) return reply
      const body = parseInput(AgentMailboxSenderBodySchema, request.body, reply)
      if (!body) return reply
      const { agentId } = routeParams(request.params, 'agentId')
      const mailbox = await manageableMailboxForAgent(deps.prisma, mailboxViewer(actor, agentId), access(actor))
      if (!mailbox) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
      try {
        if (method === 'post') await addMailboxSender(deps.prisma, { mailboxId: mailbox.id, ...body })
        else await removeMailboxSender(deps.prisma, { mailboxId: mailbox.id, ...body })
      } catch (error) {
        if (error instanceof AgentMailboxError) return sendApiError(reply, 400, 'INVALID_SENDER', error.message)
        throw error
      }
      await emitAuditEvent(deps.prisma, { actorContext: actor,
        action: `email.mailbox.sender_${method === 'post' ? 'added' : 'removed'}`,
        resourceType: 'agent_mailbox', resourceId: mailbox.id, outcome: 'success', metadata: { list: body.list } })
      return reply.send(createApiResponse(await listMailboxSenders(deps.prisma, mailbox.id)))
    })
  }
}
