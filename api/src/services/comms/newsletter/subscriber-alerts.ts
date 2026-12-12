import { buildVisibleAgentWhere } from '@nessie/db'
import { captureSavedActorAuthority } from '@nessie/runtime'
import {
  NewsletterSubscriberAlertAgentsResponseSchema,
  NewsletterSubscriberAlertPreferenceSchema,
  matchesActorAuthorityReference,
  type AuthorizedActionContext,
  type NewsletterSubscriberAlertPreferenceUpdate,
} from '@nessie/schemas'
import { NewsletterError, type NewsletterScope } from '@nessie/team-admin'
import type { Prisma, PrismaClient } from '@prisma/client'

const DEFAULT = { agentId: null, channel: 'off', cadence: 'immediate', timezone: 'Europe/London' } as const

const eligibleAgentWhere = (scope: NewsletterScope): Prisma.AgentWhereInput => ({
  AND: [buildVisibleAgentWhere({ organizationId: scope.organizationId, teamId: scope.teamId,
    userId: scope.userId, uoaMembershipVerified: true }),
  { agentKind: 'shared', executionMode: { not: 'external_mcp' }, visibility: { in: ['private', 'team'] } }],
})

const teamHasEmailSender = async (prisma: PrismaClient, scope: NewsletterScope): Promise<boolean> =>
  Boolean(await prisma.mailboxConnection.findFirst({
    where: { organizationId: scope.organizationId, teamId: scope.teamId, clientsOnly: false, status: 'active',
      credentialSecretCiphertext: { not: null } },
    select: { id: true },
  }))

class SubscriberAlertAgentError extends NewsletterError {
  constructor(override readonly status: 403 | 404) {
    super('NEWSLETTER_AGENT_NOT_ALLOWED', 'This agent is unavailable in this team')
  }
}

const preferenceKey = (scope: NewsletterScope) => ({ teamId_userId: { teamId: scope.teamId, userId: scope.userId } })
const preferenceFields = { agentId: true, cadence: true, channel: true, timezone: true } as const

export const readSubscriberAlertPreference = async (prisma: PrismaClient, scope: NewsletterScope) => {
  const row = await prisma.newsletterSubscriberAlertPreference.findUnique({
    where: preferenceKey(scope), select: preferenceFields,
  })
  const value = row ?? DEFAULT
  const agentAvailable = !value.agentId || await prisma.agent.findFirst({
    where: { id: value.agentId, ...eligibleAgentWhere(scope) }, select: { id: true },
  })
  return NewsletterSubscriberAlertPreferenceSchema.parse({
    ...value, agentUnavailable: !agentAvailable, emailUnavailable: !await teamHasEmailSender(prisma, scope),
  })
}

export const listSubscriberAlertAgents = async (prisma: PrismaClient, scope: NewsletterScope) => {
  const agents = await prisma.agent.findMany({
    where: eligibleAgentWhere(scope), orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, visibility: true },
  })
  return NewsletterSubscriberAlertAgentsResponseSchema.parse({ agents })
}

export const updateSubscriberAlertPreference = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope,
  body: NewsletterSubscriberAlertPreferenceUpdate,
) => {
  if (body.agentId && !await prisma.agent.findFirst({
    where: { id: body.agentId, ...eligibleAgentWhere(scope) }, select: { id: true },
  })) throw new SubscriberAlertAgentError(404)
  const before = await prisma.newsletterSubscriberAlertPreference.findUnique({
    where: preferenceKey(scope), select: { ...preferenceFields, actorContext: true },
  })
  const changed = !before || before.channel !== body.channel || before.cadence !== body.cadence
    || before.timezone !== body.timezone || before.agentId !== body.agentId
    || !matchesActorAuthorityReference(before.actorContext, actor)
  const now = new Date()
  const row = await prisma.$transaction(async tx => {
    const capture = await captureSavedActorAuthority(tx, scope, actor)
    if (capture.decision.status !== 'allowed' || !capture.origin) throw new SubscriberAlertAgentError(403)
    return tx.newsletterSubscriberAlertPreference.upsert({
      where: preferenceKey(scope),
      create: {
        ...body, organizationId: scope.organizationId, teamId: scope.teamId, userId: scope.userId,
        digestThrough: now, startedAt: now, actorContext: capture.origin,
      },
      update: changed ? { ...body, digestThrough: now, nextDigestAt: null, startedAt: now,
        actorContext: capture.origin } : {},
      select: preferenceFields,
    })
  })
  return NewsletterSubscriberAlertPreferenceSchema.parse({
    ...row, agentUnavailable: false, emailUnavailable: !await teamHasEmailSender(prisma, scope),
  })
}
