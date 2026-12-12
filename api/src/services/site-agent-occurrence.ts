import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { verifySessionOccurrence } from './interactive-session-occurrence.js'
import { SiteAgentError, type loadSiteAgentAuthority } from './site-agent-authority.js'

export const requireSiteOccurrence = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  authority: Awaited<ReturnType<typeof loadSiteAgentAuthority>>, occurrenceId: string,
  instanceId: string, goal: string | null, create: boolean) => {
  const host = actor.actionContext.siteAgentHost

  const human = host ? actor.actionContext.billingOrigin : null
  const responsibleSubject = (human?.uoaIdentity ?? actor.actionContext.uoaIdentity)?.subject
  const responsibleUserId = host ? human?.userId : authority.scope.userId
  if (!responsibleSubject || !responsibleUserId || !await verifySessionOccurrence(prisma, occurrenceId, {
    source: host ? 'site_host' : 'site_member', agentId: authority.installation.agentId,
    teamId: authority.scope.teamId, organizationId: authority.scope.organizationId,
    effectiveActorId: actor.actor.actorId, responsibleSubject, responsibleUserId,
    ...(host ? { standingAuthorizationId: host.authorizationId } : {}),
    scope: [authority.installation.id, authority.scope.sessionId, instanceId,
      host?.authorizationId ?? null, host?.revision ?? null, goal],
  }, create)) throw new SiteAgentError('SITE_AGENT_SCOPE_REQUIRED', 'Start a new site assistance turn.')
}
