import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import {
  AddGuidanceLineBodySchema,
  GuidanceLineSchema,
  MemberGuidanceSchema,
  SupervisedMembersGuidanceSchema,
  UpdateGuidanceLineBodySchema,
  isAdminActor,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  addGuidanceLine,
  MemberRulesChangeRefusedError,
  organizationTeamsWhere,
  readMemberAgentRules,
  readSupervisedMembersGuidance,
  removeGuidanceLine,
  updateGuidanceLine,
  type GuidanceListTarget,
  type RulesChangeAuthor,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { SupervisionStandingDeps } from '../services/member-supervision.js'
import { createMemberStanding, readableRulesTarget, requireRulesTarget } from './member-standing.js'
import type { RouteDeps } from './types.js'

/**
 * Member guidance (docs/standards/member-agent-rules.md): instructions the
 * team's admins write for one member — every agent follows them when it works
 * for that member — and the list for every supervised member of the team.
 *
 * - `GET|POST /api/v1/identity/people/:userId/guidance`, `PATCH|DELETE …/guidance/:lineId`:
 *   one member's lines. One of the team's admins, for an ordinary member of
 *   the team, never for themselves or another admin; a line left behind on a
 *   member since made an admin can still be removed.
 * - `GET|POST /api/v1/identity/supervision/guidance`, `PATCH|DELETE …/:lineId`: the lines
 *   for every supervised member of the selected team; its admins only.
 *
 * Every change is audited with the line's id and agent, never its text. The
 * member never reads any of it: they learn only that guidance exists, from
 * `GET /api/v1/identity/channels/:channelId/supervision`.
 */

type GuidanceRouteDeps = Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'uoaAssuranceResolver'>

const UserParams = z.object({ userId: z.string().uuid() })
const LineParams = UserParams.extend({ lineId: z.string().uuid() })
const TeamLineParams = z.object({ lineId: z.string().uuid() })

export const authorOf = (request: FastifyRequest, actorContext: AuthorizedActionContext): RulesChangeAuthor => ({
  userId: actorContext.actor.actorId,
  requestId: actorContext.actionContext.requestId,
  ipAddress: request.ip ?? null,
  userAgent: request.headers['user-agent'] ?? null,
})

/** Answers a refused change in words; true when it was one. */
export const sendRulesChangeError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof MemberRulesChangeRefusedError)) return false
  if (error.reason === 'agent_not_found') {
    sendApiError(reply, 400, 'AGENT_NOT_IN_TEAM', 'That agent is not one of this team\'s.')
  } else if (error.reason === 'line_not_found') {
    sendApiError(reply, 404, 'GUIDANCE_LINE_NOT_FOUND', 'Guidance line not found')
  } else {
    sendApiError(reply, 409, 'GUIDANCE_LIMIT', 'This list holds as many lines as it can. Remove one first.')
  }
  return true
}

export const registerMemberGuidanceRoutes = (
  app: FastifyInstance,
  deps: GuidanceRouteDeps,
  standingDeps: SupervisionStandingDeps = {},
): void => {
  const { prisma, requireActorContext } = deps
  const standingOf = createMemberStanding(prisma, {
    ...standingDeps, rosterDeps: { assuranceResolver: deps.uoaAssuranceResolver, ...standingDeps.rosterDeps },
  })

  /** The selected team, for one of its admins; null with the refusal sent. */
  const adminTeam = async (actorContext: AuthorizedActionContext, reply: FastifyReply) => {
    const teamId = selectedTeamIdOf(actorContext.tenant)
    if (actorContext.actor.actorType !== 'user' || !isAdminActor(actorContext)) {
      sendApiError(reply, 403, 'ORGANIZATION_ADMIN_REQUIRED', "Only the team's admins change this guidance.")
      return null
    }
    const organizationId = actorContext.tenant.organizationId
    const team = isSelectedTeam(teamId) ? await prisma.team.findFirst({
      where: { id: teamId, ...organizationTeamsWhere(organizationId) }, select: { id: true },
    }) : null
    if (!team) {
      sendApiError(reply, 404, 'TEAM_NOT_FOUND', 'Team not found')
      return null
    }
    return { organizationId, teamId: team.id }
  }

  /** Run one change, answering its refusals. */
  const change = async <T>(reply: FastifyReply, run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run()
    } catch (error) {
      if (sendRulesChangeError(reply, error)) return null
      throw error
    }
  }

  app.get('/api/v1/identity/people/:userId/guidance', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(UserParams, request.params, reply)
    if (!params) return reply
    const standing = await standingOf(request, reply, actorContext, params.userId)
    if (!standing) return reply
    const readable = readableRulesTarget(standing, reply)
    if (!readable) return reply
    const rules = await readMemberAgentRules(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: params.userId,
    })
    return createApiResponse(MemberGuidanceSchema.parse({ userId: params.userId, lines: rules.guidance, ...readable }))
  })

  app.post('/api/v1/identity/people/:userId/guidance', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(UserParams, request.params, reply)
    if (!params) return reply
    const body = parseInput(AddGuidanceLineBodySchema, request.body, reply)
    if (!body) return reply
    const standing = await standingOf(request, reply, actorContext, params.userId)
    if (!standing) return reply
    const target = requireRulesTarget(standing, reply)
    if (!target) return reply
    const line = await change(reply, () => addGuidanceLine(prisma, { kind: 'member', target },
      authorOf(request, actorContext), body))
    if (!line) return reply
    return reply.code(201).send(createApiResponse(GuidanceLineSchema.parse(line)))
  })

  app.patch('/api/v1/identity/people/:userId/guidance/:lineId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(LineParams, request.params, reply)
    if (!params) return reply
    const body = parseInput(UpdateGuidanceLineBodySchema, request.body, reply)
    if (!body) return reply
    const standing = await standingOf(request, reply, actorContext, params.userId)
    if (!standing) return reply
    const target = requireRulesTarget(standing, reply)
    if (!target) return reply
    const line = await change(reply, () => updateGuidanceLine(prisma, { kind: 'member', target },
      authorOf(request, actorContext), params.lineId, body))
    if (!line) return reply
    return createApiResponse(GuidanceLineSchema.parse(line))
  })

  app.delete('/api/v1/identity/people/:userId/guidance/:lineId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(LineParams, request.params, reply)
    if (!params) return reply
    const standing = await standingOf(request, reply, actorContext, params.userId)
    if (!standing) return reply
    // Removing is allowed wherever reading is, so a line left on a member
    // since made an admin is never stuck there.
    if (!readableRulesTarget(standing, reply)) return reply
    const list: GuidanceListTarget = { kind: 'member', target: {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: params.userId,
    } }
    const line = await change(reply, () => removeGuidanceLine(prisma, list, authorOf(request, actorContext),
      params.lineId))
    if (!line) return reply
    return createApiResponse({ id: line.id })
  })

  app.get('/api/v1/identity/supervision/guidance', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const team = await adminTeam(actorContext, reply)
    if (!team) return reply
    return createApiResponse(SupervisedMembersGuidanceSchema.parse({
      lines: await readSupervisedMembersGuidance(prisma, team),
    }))
  })

  app.post('/api/v1/identity/supervision/guidance', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(AddGuidanceLineBodySchema, request.body, reply)
    if (!body) return reply
    const team = await adminTeam(actorContext, reply)
    if (!team) return reply
    const line = await change(reply, () => addGuidanceLine(prisma, { kind: 'supervised', team },
      authorOf(request, actorContext), body))
    if (!line) return reply
    return reply.code(201).send(createApiResponse(GuidanceLineSchema.parse(line)))
  })

  app.patch('/api/v1/identity/supervision/guidance/:lineId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(TeamLineParams, request.params, reply)
    if (!params) return reply
    const body = parseInput(UpdateGuidanceLineBodySchema, request.body, reply)
    if (!body) return reply
    const team = await adminTeam(actorContext, reply)
    if (!team) return reply
    const line = await change(reply, () => updateGuidanceLine(prisma, { kind: 'supervised', team },
      authorOf(request, actorContext), params.lineId, body))
    if (!line) return reply
    return createApiResponse(GuidanceLineSchema.parse(line))
  })

  app.delete('/api/v1/identity/supervision/guidance/:lineId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(TeamLineParams, request.params, reply)
    if (!params) return reply
    const team = await adminTeam(actorContext, reply)
    if (!team) return reply
    const line = await change(reply, () => removeGuidanceLine(prisma, { kind: 'supervised', team },
      authorOf(request, actorContext), params.lineId))
    if (!line) return reply
    return createApiResponse({ id: line.id })
  })
}
