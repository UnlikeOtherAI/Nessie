import {
  NewsletterSubscriberAlertAgentsResponseSchema,
  NewsletterSubscriberAlertPreferenceSchema,
  NewsletterSubscriberAlertPreferenceUpdateSchema,
  matchesActorAuthorityReference,
} from '@nessie/schemas'
import { captureSavedActorAuthority } from '@nessie/runtime'
import { buildVisibleAgentWhere } from '@nessie/db'
import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import type { RouteDeps } from '../types.js'
import { NEWSLETTER_ROOT, type NewsletterRouteContext } from './newsletter-context.js'

const DEFAULT = { agentId: null, channel: 'off', cadence: 'immediate', timezone: 'Europe/London' } as const

const eligibleAgentWhere = (organizationId: string, teamId: string, userId: string): Prisma.AgentWhereInput => ({
  AND: [buildVisibleAgentWhere({ organizationId, teamId, userId, uoaMembershipVerified: true }),
    { agentKind: 'shared', executionMode: { not: 'external_mcp' },
      visibility: { in: ['private', 'team'] } }],
})

const teamHasEmailSender = async (deps: RouteDeps, organizationId: string, teamId: string): Promise<boolean> =>
  Boolean(await deps.prisma.mailboxConnection.findFirst({
    where: { organizationId, teamId, clientsOnly: false, status: 'active', credential: { isNot: null } },
    select: { id: true },
  }))

/** A member changes only their own alerts in the selected Clients team. */
export const registerNewsletterSubscriberAlertRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  context: NewsletterRouteContext,
): void => {
  const path = `${NEWSLETTER_ROOT}/subscriber-alerts`
  app.get(path, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const scope = actor && await context.scopeFor(actor, reply)
    if (!scope) return reply
    const row = await deps.prisma.newsletterSubscriberAlertPreference.findUnique({
      where: { teamId_userId: { teamId: scope.teamId, userId: scope.userId } },
      select: { agentId: true, cadence: true, channel: true, timezone: true },
    })
    const value = row ?? DEFAULT
    const agentAvailable = !value.agentId || await deps.prisma.agent.findFirst({
      where: { id: value.agentId, ...eligibleAgentWhere(scope.organizationId, scope.teamId, scope.userId) },
      select: { id: true },
    })
    return createApiResponse(NewsletterSubscriberAlertPreferenceSchema.parse({
      ...value, agentUnavailable: !agentAvailable,
      emailUnavailable: !await teamHasEmailSender(deps, scope.organizationId, scope.teamId),
    }))
  })

  app.get(`${path}/agents`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const scope = actor && await context.scopeFor(actor, reply)
    if (!scope) return reply
    const agents = await deps.prisma.agent.findMany({
      where: eligibleAgentWhere(scope.organizationId, scope.teamId, scope.userId),
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, visibility: true },
    })
    return createApiResponse(NewsletterSubscriberAlertAgentsResponseSchema.parse({ agents }))
  })

  app.patch(path, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const body = actor && parseInput(NewsletterSubscriberAlertPreferenceUpdateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!body || !scope) return reply
    if (body.agentId && !await deps.prisma.agent.findFirst({
      where: { id: body.agentId, ...eligibleAgentWhere(scope.organizationId, scope.teamId, scope.userId) },
      select: { id: true },
    })) return sendApiError(reply, 404, 'NEWSLETTER_AGENT_NOT_ALLOWED', 'This agent is unavailable in this team')
    const before = await deps.prisma.newsletterSubscriberAlertPreference.findUnique({
      where: { teamId_userId: { teamId: scope.teamId, userId: scope.userId } },
      select: { agentId: true, cadence: true, channel: true, timezone: true, actorContext: true },
    })
    const changed = !before || before.channel !== body.channel || before.cadence !== body.cadence
      || before.timezone !== body.timezone || before.agentId !== body.agentId
      || !matchesActorAuthorityReference(before.actorContext, actor!)
    const now = new Date()
    const row = await deps.prisma.$transaction(async tx => {
      const capture = await captureSavedActorAuthority(tx, scope, actor!)
      if (capture.decision.status !== 'allowed' || !capture.origin) return null
      return tx.newsletterSubscriberAlertPreference.upsert({
      where: { teamId_userId: { teamId: scope.teamId, userId: scope.userId } },
      create: {
        ...body, organizationId: scope.organizationId, teamId: scope.teamId, userId: scope.userId,
        digestThrough: now, startedAt: now, actorContext: capture.origin,
      },
      update: changed ? { ...body, digestThrough: now, nextDigestAt: null, startedAt: now,
        actorContext: capture.origin } : {},
      select: { agentId: true, cadence: true, channel: true, timezone: true },
      })
    })
    if (!row) return sendApiError(reply, 403, 'NEWSLETTER_AGENT_NOT_ALLOWED', 'This agent is unavailable in this team')
    return createApiResponse(NewsletterSubscriberAlertPreferenceSchema.parse({
      ...row, agentUnavailable: false,
      emailUnavailable: !await teamHasEmailSender(deps, scope.organizationId, scope.teamId),
    }))
  })
}
