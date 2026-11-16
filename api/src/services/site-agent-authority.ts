import { requestUoaReadOf } from './request-uoa-read.js'
import type { PrismaClient } from '@prisma/client'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import {
  attributionFromActorContext, completeLedgerAttribution,
  type LedgerIdentityService,
} from '@nessie/runtime'

import type { SiteAgentPilotConfig } from './site-agent-pilot-config.js'
import { authorizeUoaRequest } from './uoa-request-authorization.js'
import { hasActiveUserSession } from './refresh-session-management.js'
import { isAuthSessionRevoked } from './auth-session-registry.js'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { loadSiteAgentHostAuthority } from './site-agent-host-authority.js'

import { SiteAgentError } from './site-agent-error.js'
export { SiteAgentError, type SiteAgentErrorCode } from './site-agent-error.js'

export const siteAgentUsage = (actor: AuthorizedActionContext, agentId: string) => completeLedgerAttribution(
  attributionFromActorContext(actor, { systemComponent: 'site-agent-pilot', agentId }),
)

export const requireSiteAgentScope = (actor: AuthorizedActionContext) => {
  const { teamId } = actor.tenant
  const host = actor.actionContext.siteAgentHost
  if (host && actor.actor.actorType === 'agent' && teamId && actor.actionContext.sessionId
    && !actor.actionContext.effectiveUserId && !actor.actionContext.uoaIdentity && actor.actionContext.billingOrigin) {
    return { organizationId: actor.tenant.organizationId, teamId, userId: null, tokenVersion: null,
      sessionId: actor.actionContext.sessionId, externalSubjectRef: host.externalSubjectRef }
  }
  const { sessionId, uoaIdentity } = actor.actionContext
  if (actor.actor.actorType !== 'user' || !teamId || !sessionId || !uoaIdentity
    || uoaIdentity.tokenVersion === null || actor.actionContext.agentCredentialId
    || actor.actionContext.billingOrigin || (actor.actionContext.effectiveUserId
      && actor.actionContext.effectiveUserId !== actor.actor.actorId)) {
    throw new SiteAgentError('SITE_AGENT_SCOPE_REQUIRED', 'Sign in to a linked team to use the site agent.')
  }
  return { organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
    sessionId, tokenVersion: uoaIdentity.tokenVersion, externalSubjectRef: null }
}

export const loadSiteAgentAuthority = async (input: {
  prisma: PrismaClient; actor: AuthorizedActionContext; pilot: SiteAgentPilotConfig | null
  ledgerIdentity: LedgerIdentityService | null; ledgerRouted: boolean
  uoaReadScope?: import('@nessie/runtime').UoaOrgMeRequestScope
  humanAuthority?: HumanAuthorityAdmission
  authorize?: typeof authorizeUoaRequest
}) => {
  const { prisma, actor, pilot, ledgerIdentity } = input
  const scope = requireSiteAgentScope(actor)
  if (!pilot || !ledgerIdentity || !input.ledgerRouted) {
    throw new SiteAgentError('SITE_AGENT_UNAVAILABLE', 'Team-billed site assistance is unavailable.')
  }
  if (actor.actionContext.siteAgentHost) {
    const installation = await loadSiteAgentHostAuthority({ ...input,
      installationId: pilot.installationId, origin: pilot.origin })
    const usage = siteAgentUsage(actor, installation.agentId)
    await ledgerIdentity.requestHeaders(usage, { requireUoaIdentity: true })
    return { installation, scope, usage, canTeach: false }
  }
  if (!scope.userId) throw new SiteAgentError('SITE_AGENT_SCOPE_REQUIRED', 'Session unavailable.')
  if (!(await hasActiveUserSession(prisma, scope.userId, scope.sessionId))
    || await isAuthSessionRevoked(prisma, scope.sessionId)) {
    throw new SiteAgentError('SITE_AGENT_SCOPE_REQUIRED', 'This sign-in session has ended.')
  }
  const [installation, team] = await Promise.all([
    prisma.siteAgentInstallation.findFirst({ where: {
      id: pilot.installationId, frontendOrigin: pilot.origin, deletedAt: null,
      state: 'draft', agent: { deletedAt: null },
    }, select: { id: true, publicId: true, organizationId: true, teamId: true, agentId: true,
      conversationEnabled: true } }),
    prisma.team.findFirst({ where: { id: scope.teamId, systemManaged: false,
      project: { organizationId: scope.organizationId } },
    select: { externalTeamId: true, externalOrgId: true, project: { select: { organization: {
      select: { externalOrgId: true },
    } } } } }),
  ])
  const identity = actor.actionContext.uoaIdentity!
  if (!installation || !team?.externalTeamId || !team.project.organization.externalOrgId
    || team.externalTeamId !== identity.teamId
    || team.externalOrgId !== identity.organizationId
    || team.project.organization.externalOrgId !== identity.organizationId) {
    throw new SiteAgentError('SITE_AGENT_SCOPE_REQUIRED', 'The selected team is no longer available.')
  }
  const live = await (input.authorize ?? authorizeUoaRequest)(identity.organizationId, identity,
    { assuranceResolver: input.humanAuthority?.assuranceResolver,
      uoaReadScope: input.uoaReadScope ?? requestUoaReadOf(actor) })
  if (live.status === 'unavailable') {
    throw new SiteAgentError('SITE_AGENT_UNAVAILABLE', 'Team access could not be verified. Please retry.')
  }
  if (live.status !== 'allowed' || !live.externalTeamIds?.includes(identity.teamId)) {
    throw new SiteAgentError('SITE_AGENT_SCOPE_REQUIRED', 'The selected team is no longer available.')
  }
  const usage = siteAgentUsage(actor, installation.agentId)
  // UOA re-resolves this exact human/team; sharing its issuer grants no spend authority.
  await ledgerIdentity.requestHeaders(usage, { requireUoaIdentity: true })
  const canTeach = installation.organizationId === scope.organizationId
    && installation.teamId === scope.teamId && isAdminRole(live.role)
  return { installation, scope, usage, canTeach }
}
