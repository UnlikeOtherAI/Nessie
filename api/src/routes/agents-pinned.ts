import { hydrateAgentOwnerNames } from '../services/agent-owner-display.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { z } from 'zod'
import { AgentRecordSchema, isAdminActor } from '@nessie/schemas'

import { createApiResponse, parseInput } from '../lib/api.js'
import { listEntitledAgentsOnModel } from '../services/agent-model-pins.js'
import type { RouteDeps } from './types.js'

// The pair exactly as the catalogue row names it: Ledger's service id and
// model id, never a partial match, and together or not at all.
const AgentsPinnedQuerySchema = z.object({
  model: z.string().trim().min(1).max(300),
  provider: z.string().trim().min(1).max(300),
  teamId: z.string().uuid().optional(),
})

/**
 * `GET /api/v1/agents/pinned?provider=&model=[&teamId=]` — the agents still
 * running on one model pair, behind the AI models page's "Still used by N
 * agents" (plan §6.4; `docs/standards/inference-model-availability.md`).
 *
 * It narrows the caller's ordinary agent list and widens nothing: the same
 * entitlement `GET /api/v1/agents` answers with (an owner or admin sees every
 * shared and unbound agent, nobody sees another person's private one), cut to
 * the exact pair, and to a team when a team's catalogue asks. So it is open to
 * any signed-in member, like that list; the count beside it may be larger,
 * because it counts agents a caller may not see, and the page says so.
 */
export const registerAgentsPinnedRoutes = (
  app: FastifyInstance,
  deps: Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'personDisplays'>,
): void => {
  const { prisma, requireActorContext } = deps

  app.get('/api/v1/agents/pinned', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(AgentsPinnedQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply

    const agents = await listEntitledAgentsOnModel(
      prisma,
      {
        includeUnbound: isAdminActor(actorContext), sourceActor: actorContext,
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
      },
      { model: query.model, provider: query.provider, ...(query.teamId ? { teamId: query.teamId } : {}) },
    )
    return createApiResponse(AgentRecordSchema.array().parse(await hydrateAgentOwnerNames(deps, actorContext, agents)))
  })
}
