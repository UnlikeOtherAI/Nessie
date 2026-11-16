import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AgentAttentionResponseSchema, isAdminActor } from '@nessie/schemas'
import { countStoppedAgentTriggers } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { countAgentRunFailures } from '../services/agents.js'
import { readableMailboxForAgent } from '../services/agent-mailbox.js'
import { readAgentTriggerHolder } from './trigger-reads.js'
import type { RouteDeps } from './types.js'

/**
 * `GET /api/agents/:agentId/attention` — the About tab's "Needs attention" in
 * one read instead of three (the mailbox, the live triggers, the run failures).
 * Each part is decided by the function and the authority that decide its own
 * read: the mailbox by its readable-mailbox gate, stopped schedules only for an
 * organisation owner or admin through the triggers' holder, failed runs by the
 * agent's reach and run visibility. A part the reader may not see is null.
 */
export const registerAgentAttentionRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, isAgentAccessibleToActor, createAgentVisibilityScope } = deps
  app.get('/api/agents/:agentId/attention', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(z.object({ agentId: z.string().uuid() }), request.params, reply, 'params')
    if (!params) return reply
    const { agentId } = params
    if (!(await isAgentAccessibleToActor(actor, agentId))) {
      return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    }
    const [mailbox, stoppedSchedules, failures] = await Promise.all([
      readableMailboxForAgent(prisma, {
        agentId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null,
        userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity,
      }, { actorContext: actor, assuranceResolver: deps.uoaAssuranceResolver }),
      (async () => {
        if (!isAdminActor(actor)) return null
        const read = await readAgentTriggerHolder(deps, actor, agentId)
        if (!('holder' in read)) return null
        return countStoppedAgentTriggers(prisma, agentId, read.holder)
      })(),
      createAgentVisibilityScope(actor).then((visibility) => countAgentRunFailures(prisma, agentId, visibility)),
    ])
    return createApiResponse(AgentAttentionResponseSchema.parse({
      mailboxSuspended: mailbox?.status === 'suspended' ? { reason: mailbox.statusReason ?? null } : null,
      stoppedSchedules,
      failedRuns: failures,
    }))
  })
}
