import type { FastifyInstance, FastifyReply } from 'fastify'
import {
  AgentPortraitPlatformRedrawSchema,
  AgentPortraitRedrawStartedSchema,
  AgentPortraitRedrawSummarySchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  enqueuePortraitDraws,
  planPlatformPortraitRedraw,
  planTeamPortraitRedraw,
  portraitBillingOf,
} from '@nessie/team-admin'

import { createApiResponse, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

/**
 * Redrawing agent portraits in a style (docs/standards/agent-portraits.md).
 *
 * A team's redraw belongs to whoever may set the team's portrait style — an
 * organisation owner or admin, the same live membership role the scoped
 * settings route requires for a team write — and covers the agents they may
 * edit. The operator's one-off redraw of every agent, and the stock every
 * listed listing still lacks, is a platform super-admin's, paid by their own
 * team. Each portrait is one background job.
 */
export const registerAgentPortraitRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps

  const teamOf = async (actor: AuthorizedActionContext, reply: FastifyReply): Promise<string | null> => {
    const teamId = actor.tenant.teamId
    if (!teamId) {
      sendApiError(reply, 400, 'VALIDATION_ERROR', 'Choose a team first.')
      return null
    }
    const membership = await prisma.organizationMember.findFirst({
      select: { role: true },
      where: { deactivatedAt: null, organizationId: actor.tenant.organizationId, userId: actor.actor.actorId },
    })
    if (membership?.role !== 'owner' && membership?.role !== 'admin') {
      sendApiError(reply, 403, 'FORBIDDEN', 'Only owners and admins can redraw the team’s portraits.')
      return null
    }
    return teamId
  }

  const plan = (actor: AuthorizedActionContext, teamId: string) => planTeamPortraitRedraw(prisma, {
    editActor: {
      assuranceResolver: deps.humanAuthority?.assuranceResolver,
      organizationId: actor.tenant.organizationId,
      sourceActor: actor,
      teamId,
      uoaIdentity: actor.actionContext.uoaIdentity,
      userId: actor.actor.actorId,
    },
    organizationId: actor.tenant.organizationId,
    teamId,
  })

  app.get('/api/v1/agents/agent-portraits/redraw', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const teamId = await teamOf(actor, reply)
    if (!teamId) return reply
    return createApiResponse(AgentPortraitRedrawSummarySchema.parse((await plan(actor, teamId)).summary))
  })

  app.post('/api/v1/agents/agent-portraits/redraw', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const teamId = await teamOf(actor, reply)
    if (!teamId) return reply
    const { agentIds, summary } = await plan(actor, teamId)
    const billing = portraitBillingOf(actor)
    if (!billing) {
      sendApiError(reply, 400, 'VALIDATION_ERROR', 'Choose a team first.')
      return reply
    }
    await enqueuePortraitDraws(prisma, {
      billing,
      requestId: actor.actionContext.requestId,
      targets: agentIds.map((agentId) => ({ agentId, kind: 'agent', replaceUntracked: false, style: summary.style })),
    })
    return reply.code(202).send(createApiResponse(
      AgentPortraitRedrawStartedSchema.parse({ billed: summary.billed, free: summary.free }),
    ))
  })

  app.get('/api/v1/agents/super/agent-portraits/redraw', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !(await deps.requireSuperAdmin(actor, reply))) return reply
    const { agents, kept, listingPortraits } = await planPlatformPortraitRedraw(prisma)
    return createApiResponse(AgentPortraitPlatformRedrawSchema.parse({ agents, kept, listingPortraits }))
  })

  app.post('/api/v1/agents/super/agent-portraits/redraw', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !(await deps.requireSuperAdmin(actor, reply))) return reply
    const teamId = actor.tenant.teamId
    if (!teamId) {
      sendApiError(reply, 400, 'VALIDATION_ERROR', 'Choose the team that pays for the redraw first.')
      return reply
    }
    const { agents, kept, listingPortraits, targets } = await planPlatformPortraitRedraw(prisma)
    const billing = portraitBillingOf(actor)
    if (!billing) {
      sendApiError(reply, 400, 'VALIDATION_ERROR', 'Choose a team first.')
      return reply
    }
    await enqueuePortraitDraws(prisma, {
      billing,
      requestId: actor.actionContext.requestId,
      targets,
    })
    return reply.code(202).send(createApiResponse(
      AgentPortraitPlatformRedrawSchema.parse({ agents, kept, listingPortraits }),
    ))
  })
}
