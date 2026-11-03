import { randomUUID } from 'node:crypto'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { checkBudget, type DecisionModelClient } from '@nessie/runtime'
import { SiteAgentProcedureInputSchema,
  type AuthorizedActionContext, type SiteAgentProcedureInput } from '@nessie/schemas'

import { loadSiteAgentAuthority, SiteAgentError } from './site-agent-authority.js'
import type { SiteAgentChatDeps } from './site-agent-chat.js'
import {
  consumeSiteAgentQuota, lockSiteAgentSession, requireSiteAgentObservation,
  requireSiteAgentRoute, siteAgentSnapshotHash,
} from './site-agent-observations.js'
import { reviewSiteAgentProcedure, type SiteAgentProcedureReviewDeps } from './site-agent-procedure-review.js'
import { hasActiveUserSession } from './refresh-session-management.js'
import { isAuthSessionRevoked } from './auth-session-registry.js'
import { lockUserSessions } from './user-session-lock.js'

/** Privacy review is mandatory, and neither its raw candidate nor page text is durable. */
export const publishSiteAgentProcedure = async (
  deps: SiteAgentChatDeps & Pick<SiteAgentProcedureReviewDeps, 'onReviewDecision'>
    & { decisionClient?: DecisionModelClient },
  actor: AuthorizedActionContext,
  received: SiteAgentProcedureInput,
) => {
  const parsed = SiteAgentProcedureInputSchema.safeParse(received)
  if (!parsed.success) throw new SiteAgentError('SITE_AGENT_PAGE_CHANGED', 'Read the complete current page again.')
  const input = structuredClone(parsed.data)
  const authority = await loadSiteAgentAuthority({ ...deps, actor })
  if (!authority.canTeach) {
    throw new SiteAgentError('SITE_AGENT_TEACHER_REQUIRED', 'Only this product’s team administrators may teach it.')
  }
  if (!deps.decisionClient || !deps.modelClient) {
    return { status: 'refused' as const, reason: 'review_unavailable' }
  }
  const budget = await checkBudget(deps.prisma, actor.tenant, { isHuman: true })
  if (budget.action === 'block') throw new SiteAgentError('SITE_AGENT_RATE_LIMIT', budget.reason)
  const fence = { installationId: authority.installation.id, scope: authority.scope,
    observationId: input.observationId, pageEpoch: input.pageEpoch, instanceId: input.page.instanceId }
  const observation = await requireSiteAgentObservation(deps.prisma, fence)
  if (input.page.epoch !== input.pageEpoch
    || siteAgentSnapshotHash(input.page, input.context) !== observation.snapshotHash) {
    throw new SiteAgentError('SITE_AGENT_PAGE_CHANGED', 'Read the current page again before teaching.')
  }
  if (input.page.capabilityStatus !== 'ready'
    || observation.capabilityFingerprint !== input.page.capabilityFingerprint) {
    return { status: 'refused' as const, reason: 'capability_index_unavailable' }
  }
  await deps.prisma.$transaction(async (tx) => {
    await lockSiteAgentSession(tx, authority.scope.sessionId)
    await requireSiteAgentObservation(tx, fence)
    await consumeSiteAgentQuota(tx, { installationId: authority.installation.id, sessionId: authority.scope.sessionId })
  })
  const review = await reviewSiteAgentProcedure({
    decisionClient: deps.decisionClient, modelClient: deps.modelClient, onReviewDecision: deps.onReviewDecision,
  }, {
    candidate: input.candidate,
    page: { epoch: observation.pageEpoch, routeTemplate: observation.routeTemplate,
      toolNames: observation.toolNames, evidence: { title: input.page.title, text: input.page.text,
        tools: input.page.tools, capabilities: input.page.capabilities, context: input.context } },
    usage: authority.usage,
  })
  if (review.status !== 'approved') return review
  requireSiteAgentRoute(review.procedure.routeTemplate)
  if (review.procedure.routeTemplate !== observation.routeTemplate) {
    return { status: 'refused' as const, reason: 'invalid_route' }
  }
  const current = await loadSiteAgentAuthority({ ...deps, actor })
  if (!authority.scope.userId || !current.canTeach) throw new SiteAgentError('SITE_AGENT_TEACHER_REQUIRED', 'Teaching permission changed.')
  const humanUserId = authority.scope.userId
  return deps.prisma.$transaction(async (tx) => {
    await lockUserSessions(tx, humanUserId)
    await lockSiteAgentSession(tx, authority.scope.sessionId)
    if (!(await hasActiveUserSession(tx, humanUserId, authority.scope.sessionId))
      || await isAuthSessionRevoked(tx, authority.scope.sessionId)) {
      throw new SiteAgentError('SITE_AGENT_SCOPE_REQUIRED', 'This sign-in session has ended.')
    }
    await requireSiteAgentObservation(tx, fence)
    const installation = await tx.siteAgentInstallation.findFirst({ where: {
      id: authority.installation.id, organizationId: authority.scope.organizationId,
      teamId: authority.scope.teamId, deletedAt: null, state: 'draft', agent: { deletedAt: null },
    }, select: { id: true } })
    if (!installation) throw new SiteAgentError('SITE_AGENT_TEACHER_REQUIRED', 'Teaching permission changed.')
    const existing = await tx.siteAgentProcedure.findUnique({ where: { sourceObservationId: observation.id } })
    if (existing) return existing.routeTemplate === review.procedure.routeTemplate
      && existing.capabilityFingerprint === observation.capabilityFingerprint
      && existing.text === review.procedure.text
      ? { status: 'saved' as const } : { status: 'refused' as const, reason: 'procedure_conflict' }
    const procedure = await tx.siteAgentProcedure.create({ data: {
      id: randomUUID(), installationId: installation.id, sourceObservationId: observation.id,
      routeTemplate: review.procedure.routeTemplate, text: review.procedure.text,
      capabilityFingerprint: observation.capabilityFingerprint,
    } })
    await writeAuditEntryInTransaction(tx, {
      organizationId: authority.scope.organizationId, teamId: authority.scope.teamId,
      actorType: 'user', actorId: humanUserId, action: 'site_agent.procedure_published',
      resourceType: 'site_agent_procedure', resourceId: procedure.id, outcome: 'success',
      requestId: actor.actionContext.requestId,
      metadata: { installationId: installation.id, anonymized: review.anonymized },
    })
    return { status: 'saved' as const }
  })
}
