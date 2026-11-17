import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { resolveAgentMailReadiness } from '@nessie/agent-mail'
import { CreateAgentMailboxBodySchema, UpdateAgentMailboxBodySchema } from '@nessie/schemas'
import { resolveAgentMailboxAuthority } from '@nessie/runtime'
import { AgentMailboxError, createAgentMailbox, MailboxSignatureSettingsError, readMailboxSignatureSettings,
  retireAgentMailbox, updateAgentMailbox, writeMailboxSignatureSettings } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { proposeAgentMailbox, type AgentMailboxAddressDeps } from '../services/agent-mailbox-address.js'
import { listMailboxConversations, listConversationMessages, presentMailbox, presentMailboxWithSignature,
  readableMailboxForAgent, manageableMailboxForAgent } from '../services/agent-mailbox.js'
import { AgentPageReadRefusal, type AgentPageRead } from './agent-page-read.js'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { RouteDeps } from './types.js'

/** The mailbox endpoint's exact DTO; absence remains its 404 refusal. */
export const readAgentMailbox = async (deps: RouteDeps, actor: AuthorizedActionContext,
  agentId: string, read?: AgentPageRead) => {
  const mailbox = await (read?.mailbox() ?? readableMailboxForAgent(deps.prisma, {
    agentId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null,
    userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity,
  }, { actorContext: actor, assuranceResolver: deps.uoaAssuranceResolver }))
  if (!mailbox) throw new AgentPageReadRefusal({ status: 404, code: 'NOT_FOUND', message: 'Mailbox not found.' })
  return presentMailboxWithSignature(deps.prisma, mailbox, read ? (await read.mailboxFacts()).signature : undefined)
}

export const registerAgentMailboxRoutes = (
  app: FastifyInstance, deps: RouteDeps, addressDeps: AgentMailboxAddressDeps = {},
): void => {
  addressDeps = { assuranceResolver: deps.uoaAssuranceResolver, ...addressDeps }
  const { prisma, requireActorContext } = deps
  const readiness = () => resolveAgentMailReadiness(deps.config.email)
  const viewer = (actor: NonNullable<ReturnType<typeof requireActorContext>>, agentId: string) => ({
    agentId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null,
    userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity,
  })
  const authorityDeps = (actorContext: NonNullable<ReturnType<typeof requireActorContext>>) =>
    ({ actorContext, assuranceResolver: deps.uoaAssuranceResolver })
  const inferenceOrigin = (actor: NonNullable<ReturnType<typeof requireActorContext>>): Prisma.InputJsonValue => ({
    consentId: randomUUID(),
    userId: actor.actor.actorId,
    ...(actor.actionContext.uoaIdentity ? { uoaIdentity: { ...actor.actionContext.uoaIdentity } } : {}),
  })
  app.get('/api/agents/:agentId/mailbox', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId } = request.params as { agentId: string }
    try { return createApiResponse(await readAgentMailbox(deps, actor, agentId)) }
    catch (error) {
      if (!(error instanceof AgentPageReadRefusal)) throw error
      const failure = error.failure
      return sendApiError(reply, failure.status, failure.code, failure.message)
    }
  })
  app.get('/api/agent-email/config', async (request, reply) => {
    if (!requireActorContext(request, reply)) return reply
    return reply.send(createApiResponse({ available: readiness().ready }))
  })
  app.get('/api/agents/:agentId/mailbox/options', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const input = viewer(actor, (request.params as { agentId: string }).agentId)
    const authority = await resolveAgentMailboxAuthority(prisma, input, authorityDeps(actor))
    if (!authority.canRead) return sendApiError(reply, 404, 'NOT_FOUND', 'Agent not found.')
    const state = readiness()
    if (!state.ready) return reply.send(createApiResponse({ available: false, canManage: authority.canManage,
      proposedAddress: null, reason: 'Agent email is not available on this server.' }))
    const existing = await readableMailboxForAgent(prisma, input, authorityDeps(actor))
    if (existing) return reply.send(createApiResponse({ available: true, canManage: existing.canManage,
      proposedAddress: existing.address }))
    const localPart = (request.query as { localPart?: string }).localPart
    const proposal = await proposeAgentMailbox(prisma, {
      ...input, baseDomain: state.config.domain, localPart,
    }, { ...addressDeps, actorContext: actor })
    return reply.send(createApiResponse({ available: Boolean(proposal?.domain),
      canManage: authority.canManage, proposedAddress: proposal?.proposedAddress ?? null,
      ...(proposal?.kind === 'unavailable' ? { reason: proposal.reason } : {}) }))
  })
  app.post('/api/agents/:agentId/mailbox', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId } = request.params as { agentId: string }
    const input = viewer(actor, agentId)
    const authority = await resolveAgentMailboxAuthority(prisma, input, authorityDeps(actor))
    if (!authority.canManage) return sendApiError(reply, 404, 'NOT_FOUND', 'Agent not found.')
    const state = readiness()
    if (!state.ready) return sendApiError(reply, 409, 'AGENT_MAIL_UNCONFIGURED',
      'Agent email is not available on this server.')
    const body = parseInput(CreateAgentMailboxBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    const proposal = await proposeAgentMailbox(prisma, { ...input, baseDomain: state.config.domain,
      localPart: body.localPart }, { ...addressDeps, actorContext: actor })
    if (!proposal || proposal.kind !== 'ready') {
      return sendApiError(reply, 409, 'ADDRESS_UNAVAILABLE', proposal?.reason ?? 'No mailbox address is available.')
    }
    try {
      const mailbox = await createAgentMailbox(prisma, { ...input, createdByUserId: input.userId,
        defaultDomain: proposal.domain, localPart: proposal.localPart,
        principalUserId: authority.principalUserId, displayName: proposal.displayName,
        inferenceOrigin: inferenceOrigin(actor),
        personalAssignment: proposal.personalAssignment }, authorityDeps(actor))
      await emitAuditEvent(prisma, { action: 'email.mailbox.created', actorContext: actor,
        metadata: { address: mailbox.address, agentId }, outcome: 'success', resourceId: mailbox.id,
          resourceType: 'agent_mailbox' })
      const readable = await readableMailboxForAgent(prisma, input, authorityDeps(actor))
      return reply.code(201).send(createApiResponse(await presentMailboxWithSignature(prisma,
        readable ?? { ...mailbox, canManage: true })))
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
    const existing = await manageableMailboxForAgent(prisma, viewer(actor, agentId), authorityDeps(actor))
    if (!existing) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    const { signature, ...fields } = body
    try {
      const updated = Object.keys(fields).length === 0 ? existing : await updateAgentMailbox(prisma, { ...fields,
        mailboxId: existing.id,
        inferenceOrigin: body.enabled === true || body.canSend === true ? inferenceOrigin(actor) : undefined,
        organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null }, authorityDeps(actor))
      if (!updated) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
      if (updated !== existing) await emitAuditEvent(prisma, { action: 'email.mailbox.updated', actorContext: actor,
        metadata: { enabled: updated.enabled, canSend: updated.canSend }, outcome: 'success', resourceId: updated.id, resourceType: 'agent_mailbox' })
      // Signature settings are merged by the same manager who may change the mailbox.
      const settings = signature ? await prisma.$transaction((tx) => writeMailboxSignatureSettings(tx, {
        organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null,
        userId: actor.actor.actorId, kind: 'agent', mailboxId: existing.id, write: signature }))
        : await readMailboxSignatureSettings(prisma, { kind: 'agent', mailboxId: existing.id })
      const readable = await readableMailboxForAgent(prisma, viewer(actor, agentId), authorityDeps(actor))
      return readable ? reply.send(createApiResponse(presentMailbox(readable, settings)))
        : sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    } catch (error) {
      if (error instanceof MailboxSignatureSettingsError) return sendApiError(reply, 400, error.code, error.message)
      if (!(error instanceof AgentMailboxError)) throw error
      return sendApiError(reply, 409, error.refusal.toUpperCase(), error.message)
    }
  })
  app.delete('/api/agents/:agentId/mailbox', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId } = request.params as { agentId: string }
    const existing = await manageableMailboxForAgent(prisma, viewer(actor, agentId), authorityDeps(actor))
    if (!existing) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    const retired = await retireAgentMailbox(prisma, { mailboxId: existing.id,
      organizationId: actor.tenant.organizationId,
      teamId: actor.tenant.teamId ?? null }, authorityDeps(actor))
    if (!retired) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    await emitAuditEvent(prisma, { action: 'email.mailbox.deleted', actorContext: actor,
      metadata: { address: existing.address, addressRetired: true }, outcome: 'success',
        resourceId: existing.id, resourceType: 'agent_mailbox' })
    return reply.code(204).send()
  })
  app.get('/api/agents/:agentId/mailbox/conversations', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId } = request.params as { agentId: string }
    const readable = await readableMailboxForAgent(prisma, viewer(actor, agentId), authorityDeps(actor))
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
    const readable = await readableMailboxForAgent(prisma, viewer(actor, agentId), authorityDeps(actor))
    if (!readable) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    const filter = (request.query as { filter?: string }).filter
    const messages = await listConversationMessages(prisma, { conversationId, mailboxId: readable.id,
      filter: filter === 'spam' || filter === 'sent' ? filter : 'inbox' })
    return messages ? reply.send(createApiResponse(messages)) : sendApiError(reply, 404, 'NOT_FOUND',
      'Conversation not found.')
  })
}
