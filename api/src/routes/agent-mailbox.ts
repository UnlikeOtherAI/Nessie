import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { resolveAgentMailReadiness } from '@nessie/agent-mail'
import { CreateAgentMailboxBodySchema, UpdateAgentMailboxBodySchema } from '@nessie/schemas'
import { resolveAgentMailboxAuthority } from '@nessie/runtime'
import { AgentMailboxError, createAgentMailbox, retireAgentMailbox, updateAgentMailbox } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { proposeAgentMailbox, type AgentMailboxAddressDeps } from '../services/agent-mailbox-address.js'
import { listMailboxConversations, listConversationMessages, presentMailbox,
  readableMailboxForAgent, manageableMailboxForAgent } from '../services/agent-mailbox.js'
import type { RouteDeps } from './types.js'

export const registerAgentMailboxRoutes = (
  app: FastifyInstance, deps: RouteDeps, addressDeps: AgentMailboxAddressDeps = {},
): void => {
  const { prisma, requireActorContext } = deps
  const readiness = () => resolveAgentMailReadiness(deps.config.email)
  const viewer = (actor: NonNullable<ReturnType<typeof requireActorContext>>, agentId: string) => ({
    agentId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null,
    userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity,
  })
  const inferenceOrigin = (actor: NonNullable<ReturnType<typeof requireActorContext>>): Prisma.InputJsonValue => ({
    consentId: randomUUID(),
    userId: actor.actor.actorId,
    ...(actor.actionContext.uoaIdentity ? { uoaIdentity: { ...actor.actionContext.uoaIdentity } } : {}),
  })
  app.get('/api/agents/:agentId/mailbox', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId } = request.params as { agentId: string }
    const mailbox = await readableMailboxForAgent(prisma, viewer(actor, agentId))
    return mailbox ? reply.send(createApiResponse(presentMailbox(mailbox)))
      : sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
  })
  app.get('/api/agent-email/config', async (request, reply) => {
    if (!requireActorContext(request, reply)) return reply
    return reply.send(createApiResponse({ available: readiness().ready }))
  })
  app.get('/api/agents/:agentId/mailbox/options', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const input = viewer(actor, (request.params as { agentId: string }).agentId)
    const authority = await resolveAgentMailboxAuthority(prisma, input)
    if (!authority.canRead) return sendApiError(reply, 404, 'NOT_FOUND', 'Agent not found.')
    const state = readiness()
    if (!state.ready) return reply.send(createApiResponse({ available: false, canManage: authority.canManage,
      proposedAddress: null, reason: 'Agent email is not available on this server.' }))
    const existing = await readableMailboxForAgent(prisma, input)
    if (existing) return reply.send(createApiResponse({ available: true, canManage: existing.canManage,
      proposedAddress: existing.address }))
    const localPart = (request.query as { localPart?: string }).localPart
    const proposal = await proposeAgentMailbox(prisma, {
      ...input, baseDomain: state.config.domain, localPart,
    }, addressDeps)
    return reply.send(createApiResponse({ available: Boolean(proposal && 'domain' in proposal),
      canManage: authority.canManage, proposedAddress: proposal?.proposedAddress ?? null,
      ...('reason' in (proposal ?? {}) ? { reason: proposal!.reason } : {}) }))
  })
  app.post('/api/agents/:agentId/mailbox', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId } = request.params as { agentId: string }
    const input = viewer(actor, agentId)
    const authority = await resolveAgentMailboxAuthority(prisma, input)
    if (!authority.canManage) return sendApiError(reply, 404, 'NOT_FOUND', 'Agent not found.')
    const state = readiness()
    if (!state.ready) return sendApiError(reply, 409, 'AGENT_MAIL_UNCONFIGURED', 'Agent email is not available on this server.')
    const body = parseInput(CreateAgentMailboxBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    const proposal = await proposeAgentMailbox(prisma, { ...input, baseDomain: state.config.domain,
      localPart: body.localPart }, addressDeps)
    if (!proposal || !('domain' in proposal) || !proposal.domain) {
      return sendApiError(reply, 409, 'ADDRESS_UNAVAILABLE', proposal?.reason ?? 'No mailbox address is available.')
    }
    if (!body.localPart && !proposal.localPart) return sendApiError(reply, 409, 'INVALID_LOCAL_PART', 'Choose an address label.')
    try {
      const mailbox = await createAgentMailbox(prisma, { ...input, createdByUserId: input.userId,
        defaultDomain: proposal.domain, localPart: proposal.localPart ?? body.localPart!,
        principalUserId: authority.principalUserId, displayName: proposal.displayName,
        inferenceOrigin: inferenceOrigin(actor),
        personalAssignment: proposal.personalAssignment })
      await emitAuditEvent(prisma, { action: 'email.mailbox.created', actorContext: actor,
        metadata: { address: mailbox.address, agentId }, outcome: 'success', resourceId: mailbox.id, resourceType: 'agent_mailbox' })
      const readable = await readableMailboxForAgent(prisma, input)
      return reply.code(201).send(createApiResponse(presentMailbox(readable ?? { ...mailbox, canManage: true })))
    } catch (error) {
      if (!(error instanceof AgentMailboxError)) throw error
      return sendApiError(reply, error.refusal === 'agent_not_found' ? 404 : 409,
        error.refusal.toUpperCase(), error.message, undefined,
        error.suggestions.length ? { suggestions: error.suggestions } : undefined)
    }
  })
  app.patch('/api/agents/:agentId/mailbox', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const body = parseInput(UpdateAgentMailboxBodySchema, request.body, reply)
    if (!body) return reply
    const { agentId } = request.params as { agentId: string }
    const existing = await manageableMailboxForAgent(prisma, viewer(actor, agentId))
    if (!existing) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    try {
      const updated = await updateAgentMailbox(prisma, { ...body, mailboxId: existing.id,
        inferenceOrigin: body.enabled === true || body.canSend === true ? inferenceOrigin(actor) : undefined,
        organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null })
      if (!updated) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
      await emitAuditEvent(prisma, { action: 'email.mailbox.updated', actorContext: actor,
        metadata: { enabled: updated.enabled, canSend: updated.canSend }, outcome: 'success', resourceId: updated.id, resourceType: 'agent_mailbox' })
      return reply.send(createApiResponse(presentMailbox({ ...updated, canManage: true })))
    } catch (error) {
      if (!(error instanceof AgentMailboxError)) throw error
      return sendApiError(reply, 409, error.refusal.toUpperCase(), error.message)
    }
  })
  app.delete('/api/agents/:agentId/mailbox', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId } = request.params as { agentId: string }
    const existing = await manageableMailboxForAgent(prisma, viewer(actor, agentId))
    if (!existing) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    await retireAgentMailbox(prisma, { mailboxId: existing.id, organizationId: actor.tenant.organizationId,
      teamId: actor.tenant.teamId ?? null })
    await emitAuditEvent(prisma, { action: 'email.mailbox.deleted', actorContext: actor,
      metadata: { address: existing.address, addressRetired: true }, outcome: 'success', resourceId: existing.id, resourceType: 'agent_mailbox' })
    return reply.code(204).send()
  })
  app.get('/api/agents/:agentId/mailbox/conversations', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId } = request.params as { agentId: string }
    const readable = await readableMailboxForAgent(prisma, viewer(actor, agentId))
    if (!readable) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    const query = request.query as { limit?: string; cursor?: string; filter?: string }
    const page = await listMailboxConversations(prisma, { mailboxId: readable.id, cursor: query.cursor,
      filter: query.filter === 'inbox' || query.filter === 'sent' || query.filter === 'spam' ? query.filter : 'all',
      limit: Math.min(Math.max(Number(query.limit) || 25, 1), 100) })
    return reply.send(createApiResponse(page.items, page.pagination))
  })
  app.get('/api/agents/:agentId/mailbox/conversations/:conversationId/messages', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId, conversationId } = request.params as { agentId: string; conversationId: string }
    const readable = await readableMailboxForAgent(prisma, viewer(actor, agentId))
    if (!readable) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    const filter = (request.query as { filter?: string }).filter
    const messages = await listConversationMessages(prisma, { conversationId, mailboxId: readable.id,
      filter: filter === 'spam' || filter === 'sent' ? filter : 'inbox' })
    return messages ? reply.send(createApiResponse(messages)) : sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found.')
  })
}
