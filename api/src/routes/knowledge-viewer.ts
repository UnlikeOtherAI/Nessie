import { listVisibleAgentIdsForUser, type VisibleAgentWhereInput } from '@nessie/db'
import { loadSpaceViewer, type SpaceViewer, type SpaceViewerPrincipal } from '@nessie/knowledge'
import { resolveLiveEntitlements, resolveDisclosureViewer, liveEntitlementsMatchReader,
  type LiveEntitlements, type KnowledgeUserReadFacts } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { enterKnowledgeInferenceActorContext } from '../services/knowledge-inference-origin.js'
import { requestUoaReadOf } from '../services/request-uoa-read.js'
import type { KnowledgeRouteDeps } from './knowledge-base-access.js'

/** The shared space and version viewer, prepared from the request's exact proof and optional facts. */
export const createKnowledgeViewerReader = (deps: Pick<KnowledgeRouteDeps,
  'prisma' | 'resolveLiveEntitlements' | 'resolveDisclosureViewer' | 'uoaReadDeps'>) => {
  const { prisma } = deps
  const resolveLive = deps.resolveLiveEntitlements ?? resolveLiveEntitlements
  const resolveViewer = deps.resolveDisclosureViewer ?? resolveDisclosureViewer
  // Build the live organization proof once, then reuse it for the document
  // basis and ordinary space entitlement. UOA remains the authority for both.
  const buildViewer = async (actorContext: AuthorizedActionContext,
    verified?: LiveEntitlements, userReadFacts?: KnowledgeUserReadFacts): Promise<SpaceViewer> => {
    enterKnowledgeInferenceActorContext(actorContext)
    const { actorType, actorId } = actorContext.actor
    const principal: SpaceViewerPrincipal =
      actorType === 'user' || actorType === 'agent'
        ? { actorType, actorId }
        : { actorType: 'service', actorId }
    // The selected team bounds every space this viewer reads or writes.
    const teamId = actorContext.tenant.teamId ?? null
    if (actorType === 'service') {
      return loadSpaceViewer(prisma, actorContext.tenant.organizationId, principal, { teamId })
    }
    const userId = actorContext.actionContext.effectiveUserId
      ?? (actorType === 'user' ? actorId : null)
    const liveEntitlements = verified ?? (userId
      ? await resolveLive(prisma, {
          organizationId: actorContext.tenant.organizationId,
          userId,
          uoaIdentity: actorContext.actionContext.uoaIdentity,
          uoaReadScope: requestUoaReadOf(actorContext),
        }, deps.uoaReadDeps)
      : undefined)
    // Both projections use exactly the same visible-agent predicate. Resolve
    // its facts once for this call; neither projection becomes an authority.
    const visibleScope: VisibleAgentWhereInput = { organizationId: actorContext.tenant.organizationId,
      teamId, userId: userId ?? '', uoaMembershipVerified: liveEntitlements?.kind === 'uoa' }
    const visibleAgentIds = !userReadFacts && actorType === 'user' && userId && liveEntitlements
      && liveEntitlementsMatchReader(liveEntitlements, actorContext.tenant.organizationId, userId, teamId)
      ? await listVisibleAgentIdsForUser(prisma, visibleScope) : undefined
    const disclosureViewer = await resolveViewer(
      prisma,
      actorContext.tenant.organizationId,
      userId,
      {
        ...(verified ? {} : { sourceActor: actorContext }),
        ...(actorType === 'agent' ? { agentId: actorId } : {}),
        ...(liveEntitlements ? { liveEntitlements } : {
          uoaIdentity: actorContext.actionContext.uoaIdentity,
        }),
        teamId, userReadFacts,
        ...(visibleAgentIds ? { visibleAgents: { scope: visibleScope, ids: visibleAgentIds } } : {}),
      },
    )
    const viewer = await loadSpaceViewer(
      prisma,
      actorContext.tenant.organizationId,
      principal,
      liveEntitlements ? { liveEntitlements, effectiveUserId: userId, teamId, userReadFacts,
        ...(visibleAgentIds ? { visibleAgents: { scope: visibleScope, ids: visibleAgentIds } } : {}) } : { teamId },
    )
    return { ...viewer, disclosureViewer }
  }

  return buildViewer
}
