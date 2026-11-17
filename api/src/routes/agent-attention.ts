import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AgentAttentionResponseSchema, isAdminActor } from '@nessie/schemas'
import { countStoppedAgentTriggers } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { countAgentRunFailures } from '../services/agents.js'
import { readableMailboxForAgent } from '../services/agent-mailbox.js'
import { readAgentTriggerHolder } from './trigger-reads.js'
import type { RouteDeps } from './types.js'
import { AgentPageReadRefusal, agentNotFound, type AgentPageRead } from './agent-page-read.js'
import type { AuthorizedActionContext } from '@nessie/schemas'

export const readAgentAttention = async (deps: RouteDeps, actor: AuthorizedActionContext,
  agentId: string, read?: AgentPageRead) => {
  const { prisma, createAgentVisibilityScope } = deps
  if (!await (read?.accessible() ?? deps.isAgentAccessibleToActor(actor, agentId))) agentNotFound()
  if (read) {
    const [mailbox, counts] = await Promise.all([read.mailbox(), read.attentionFacts()])
    return AgentAttentionResponseSchema.parse({ ...counts,
      mailboxSuspended: mailbox?.status === 'suspended' ? { reason: mailbox.statusReason ?? null } : null })
  }
  const [mailbox, stoppedSchedules, failures] = await Promise.all([
    readableMailboxForAgent(prisma, {
      agentId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null,
      userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity,
    }, { actorContext: actor, assuranceResolver: deps.uoaAssuranceResolver }),
    (async () => {
      if (!isAdminActor(actor)) return null
      const holderRead = await readAgentTriggerHolder(deps, actor, agentId)
      if (!('holder' in holderRead)) return null
      return countStoppedAgentTriggers(prisma, agentId, holderRead.holder)
    })(),
    createAgentVisibilityScope(actor)
      .then((visibility) => countAgentRunFailures(prisma, agentId, visibility)),
  ])
  return AgentAttentionResponseSchema.parse({
    mailboxSuspended: mailbox?.status === 'suspended' ? { reason: mailbox.statusReason ?? null } : null,
    stoppedSchedules,
    failedRuns: failures,
  })
}

export const registerAgentAttentionRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/agents/:agentId/attention', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(z.object({ agentId: z.string().uuid() }), request.params, reply, 'params')
    if (!params) return reply
    try { return createApiResponse(await readAgentAttention(deps, actor, params.agentId)) }
    catch (error) {
      if (!(error instanceof AgentPageReadRefusal)) throw error
      const failure = error.failure
      return sendApiError(reply, failure.status, failure.code, failure.message)
    }
  })
}
