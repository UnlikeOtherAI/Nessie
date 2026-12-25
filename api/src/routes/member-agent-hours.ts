import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import {
  agentHoursState,
  MemberAgentHoursSchema,
  MemberAllowedAgentsSchema,
  OwnAgentHoursSchema,
  UpdateMemberAgentHoursBodySchema,
  UpdateMemberAllowedAgentsBodySchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  readMemberAgentRules,
  readMemberSupervision,
  setMemberAgentHours,
  setMemberAllowedAgents,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { SupervisionStandingDeps } from '../services/member-supervision.js'
import { authorOf, sendRulesChangeError } from './member-guidance.js'
import { createMemberStanding, readableRulesTarget, requireRulesTarget } from './member-standing.js'
import type { RouteDeps } from './types.js'

/**
 * Agent hours and the agents a member may use
 * (docs/standards/member-agent-rules.md), for one member of the selected team:
 *
 * - `GET|PUT /api/v1/identity/people/:userId/agent-hours`: when the member's agents
 *   answer; `hours: null` is always.
 * - `GET /api/v1/identity/me/agent-hours`: the caller's own hours and whether their
 *   agents answer now, so a screen can say when they are back.
 * - `GET|PUT /api/v1/identity/people/:userId/allowed-agents`: the agents a supervised
 *   member may use; empty is every agent. A list is kept when supervision is
 *   turned off and applies again when it is turned back on.
 *
 * The same standing as guidance: one of the team's admins, for an ordinary
 * member, never for themselves or another admin. Clearing (no hours, an empty
 * list) is allowed wherever reading is, so nothing is ever stuck on a member
 * who has since become an admin. Every change is audited.
 */

type HoursRouteDeps = Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'uoaAssuranceResolver'>

const UserParams = z.object({ userId: z.string().uuid() })

export const registerMemberAgentHoursRoutes = (
  app: FastifyInstance,
  deps: HoursRouteDeps,
  standingDeps: SupervisionStandingDeps = {},
): void => {
  const { prisma, requireActorContext } = deps
  const standingOf = createMemberStanding(prisma, {
    ...standingDeps, rosterDeps: { assuranceResolver: deps.uoaAssuranceResolver, ...standingDeps.rosterDeps },
  })

  const targetOf = (actorContext: AuthorizedActionContext, userId: string) => ({
    organizationId: actorContext.tenant.organizationId, teamId: selectedTeamIdOf(actorContext.tenant), userId,
  })

  // A member reads what applies to themselves, never what to change: without
  // it they learn their agents are away only by writing to one.
  app.get('/api/v1/identity/me/agent-hours', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { hours } = await readMemberAgentRules(prisma, targetOf(actorContext, actorContext.actor.actorId))
    const state = hours ? agentHoursState(hours, new Date()) : { open: true as const }
    return createApiResponse(OwnAgentHoursSchema.parse({
      hours, open: state.open, reopens: state.open ? null : state.reopens,
    }))
  })

  app.get('/api/v1/identity/people/:userId/agent-hours', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(UserParams, request.params, reply)
    if (!params) return reply
    const standing = await standingOf(request, reply, actorContext, params.userId)
    if (!standing) return reply
    const readable = readableRulesTarget(standing, reply)
    if (!readable) return reply
    const rules = await readMemberAgentRules(prisma, targetOf(actorContext, params.userId))
    return createApiResponse(MemberAgentHoursSchema.parse({ userId: params.userId, hours: rules.hours, ...readable }))
  })

  app.put('/api/v1/identity/people/:userId/agent-hours', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(UserParams, request.params, reply)
    if (!params) return reply
    const body = parseInput(UpdateMemberAgentHoursBodySchema, request.body, reply)
    if (!body) return reply
    const standing = await standingOf(request, reply, actorContext, params.userId)
    if (!standing) return reply
    const target = body.hours === null
      ? readableRulesTarget(standing, reply) && targetOf(actorContext, params.userId)
      : requireRulesTarget(standing, reply)
    if (!target) return reply
    const hours = await setMemberAgentHours(prisma, target, authorOf(request, actorContext), body.hours)
    return createApiResponse(MemberAgentHoursSchema.parse({ userId: params.userId, hours }))
  })

  app.get('/api/v1/identity/people/:userId/allowed-agents', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(UserParams, request.params, reply)
    if (!params) return reply
    const standing = await standingOf(request, reply, actorContext, params.userId)
    if (!standing) return reply
    const readable = readableRulesTarget(standing, reply)
    if (!readable) return reply
    const target = targetOf(actorContext, params.userId)
    const [rules, supervision] = await Promise.all([
      readMemberAgentRules(prisma, target), readMemberSupervision(prisma, target),
    ])
    return createApiResponse(MemberAllowedAgentsSchema.parse({
      userId: params.userId, supervised: supervision !== null, agentIds: rules.allowedAgentIds, ...readable,
    }))
  })

  app.put('/api/v1/identity/people/:userId/allowed-agents', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(UserParams, request.params, reply)
    if (!params) return reply
    const body = parseInput(UpdateMemberAllowedAgentsBodySchema, request.body, reply)
    if (!body) return reply
    const standing = await standingOf(request, reply, actorContext, params.userId)
    if (!standing) return reply
    const target = body.agentIds.length === 0
      ? readableRulesTarget(standing, reply) && targetOf(actorContext, params.userId)
      : requireRulesTarget(standing, reply)
    if (!target) return reply
    const supervision = await readMemberSupervision(prisma, target)
    if (!supervision && body.agentIds.length > 0) {
      sendApiError(reply, 409, 'MEMBER_NOT_SUPERVISED', 'Choose the agents a member may use once they are supervised.')
      return reply
    }
    let agentIds: string[]
    try {
      agentIds = await setMemberAllowedAgents(prisma, target, authorOf(request, actorContext), body.agentIds)
    } catch (error) {
      if (sendRulesChangeError(reply, error)) return reply
      throw error
    }
    return createApiResponse(MemberAllowedAgentsSchema.parse({
      userId: params.userId, supervised: supervision !== null, agentIds,
    }))
  })
}
