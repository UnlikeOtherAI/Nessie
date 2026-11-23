import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { resolveAgentMailReadiness } from '@nessie/agent-mail'
import { AgentMailboxFilterSchema, UpdateAgentMailboxBodySchema } from '@nessie/schemas'
import { AgentMailboxError, MailboxSignatureSettingsError, retireAgentMailbox, updateAgentMailbox,
  writeMailboxSignatureSettings } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { ensureReadableMailboxForAgent, listMailboxConversations, listConversationMessages,
  presentMailboxWithSignature, readableMailboxForAgent, manageableMailboxForAgent } from '../services/agent-mailbox.js'
import type { RouteDeps } from './types.js'

export const registerAgentMailboxRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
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
  // Every agent a person can use has an address; this read allocates it the
  // first time (receiving and sending off), and is the only read that does.
  app.get('/api/agents/:agentId/mailbox', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId } = request.params as { agentId: string }
    const state = readiness()
    if (!state.ready) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    try {
      const read = await ensureReadableMailboxForAgent(prisma, { ...viewer(actor, agentId),
        baseDomain: state.config.domain }, authorityDeps(actor))
      if (!read) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
      if (read.allocated) await emitAuditEvent(prisma, { action: 'email.mailbox.created', actorContext: actor,
        metadata: { address: read.mailbox.address, agentId }, outcome: 'success', resourceId: read.mailbox.id,
        resourceType: 'agent_mailbox' })
      return reply.send(createApiResponse(await presentMailboxWithSignature(
        prisma, read.mailbox, viewer(actor, agentId), authorityDeps(actor))))
    } catch (error) {
      if (!(error instanceof AgentMailboxError)) throw error
      return error.refusal === 'agent_ineligible_external'
        ? sendApiError(reply, 409, error.refusal.toUpperCase(), error.message)
        : sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    }
  })
  app.get('/api/agent-email/config', async (request, reply) => {
    if (!requireActorContext(request, reply)) return reply
    return reply.send(createApiResponse({ available: readiness().ready }))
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
        mailboxId: existing.id, actorUserId: actor.actor.actorId,
        inferenceOrigin: body.enabled === true || body.canSend === true ? inferenceOrigin(actor) : undefined,
        organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null }, authorityDeps(actor))
      if (!updated) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
      if (updated !== existing) await emitAuditEvent(prisma, { action: 'email.mailbox.updated', actorContext: actor,
        metadata: { enabled: updated.enabled, canSend: updated.canSend,
          instructionsChanged: fields.incomingInstructions !== undefined },
        outcome: 'success', resourceId: updated.id, resourceType: 'agent_mailbox' })
      // Signature settings are merged by the same manager who may change the mailbox.
      if (signature) await prisma.$transaction((tx) => writeMailboxSignatureSettings(tx, {
        organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null,
        userId: actor.actor.actorId, kind: 'agent', mailboxId: existing.id, write: signature }))
      const readable = await readableMailboxForAgent(prisma, viewer(actor, agentId), authorityDeps(actor))
      return readable ? reply.send(createApiResponse(await presentMailboxWithSignature(
        prisma, readable, viewer(actor, agentId), authorityDeps(actor))))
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
    const filter = AgentMailboxFilterSchema.safeParse(query.filter)
    const page = await listMailboxConversations(prisma, { mailboxId: readable.id, cursor: query.cursor,
      filter: filter.success ? filter.data : 'all',
      limit: Math.min(Math.max(Number(query.limit) || 25, 1), 100) })
    return reply.send(createApiResponse(page.items, page.pagination))
  })
  app.get('/api/agents/:agentId/mailbox/conversations/:conversationId/messages', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId, conversationId } = request.params as { agentId: string; conversationId: string }
    const readable = await readableMailboxForAgent(prisma, viewer(actor, agentId), authorityDeps(actor))
    if (!readable) return sendApiError(reply, 404, 'NOT_FOUND', 'Mailbox not found.')
    const filter = AgentMailboxFilterSchema.safeParse((request.query as { filter?: string }).filter)
    const messages = await listConversationMessages(prisma, { conversationId, mailboxId: readable.id,
      filter: filter.success ? filter.data : 'inbox' })
    return messages ? reply.send(createApiResponse(messages)) : sendApiError(reply, 404, 'NOT_FOUND',
      'Conversation not found.')
  })
}
