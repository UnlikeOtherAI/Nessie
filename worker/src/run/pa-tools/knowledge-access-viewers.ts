import { loadSpaceViewer, type SpaceViewer } from '@nessie/knowledge'
import { resolveDisclosureViewer, type DisclosureViewer, type LiveEntitlements } from '@nessie/runtime'
import { resolveRunLiveEntitlements } from '../run-live-authority.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { buildSpaceViewerPrincipal, resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { privateTicketAuthorityFor } from './private-ticket-authority.js'
import { websiteChatAnswerReadGrant } from './knowledge-website-chat-scope.js'
import { reviewedProjectInstructionAgents } from './knowledge-email-reply-audience.js'

export type KnowledgeAccessViewers = {
  disclosureViewer: DisclosureViewer
  viewer: SpaceViewer
  reviewedInstructionAgentIds: ReadonlySet<string>
}

export type KnowledgeReadContext = Pick<BuiltinToolRuntimeContext,
  'prisma' | 'runContext' | 'actorContext' | 'channel' | 'agentId' | 'run'>

export const restrictPrivateTicketKnowledge = (
  viewer: SpaceViewer, disclosureViewer: DisclosureViewer, projectId: string, agentId: string,
): void => {
  const projects = new Set([projectId])
  viewer.projectIds = projects
  viewer.visibleAgentIds = new Set([agentId])
  if (viewer.team) viewer.team = { ...viewer.team, projectIds: projects, agentIds: new Set([agentId]) }
  if (viewer.agent) viewer.agent = { ...viewer.agent, projectIds: projects }
  if (disclosureViewer.kind === 'agent') {
    disclosureViewer.scopes = [...disclosureViewer.scopes.filter(scope => scope.scopeType !== 'project'),
      { scopeType: 'project', scopeId: projectId }]
  }
}

/** One fresh selected-team human proof governs document home, version and reviewed instruction audience. */
export const resolveKnowledgeAccessViewers = async (
  context: KnowledgeReadContext,
  currentEntitlements?: LiveEntitlements,
): Promise<KnowledgeAccessViewers> => {
  const organizationId = String(context.channel.organizationId)
  const effectiveUserId = resolveEffectiveUserId(context)
  if (currentEntitlements && (currentEntitlements.kind === 'denied'
    || currentEntitlements.organizationId !== organizationId || currentEntitlements.userId !== effectiveUserId)) {
    throw new Error('Document authority does not match the captured email owner.')
  }
  const liveEntitlements = currentEntitlements ?? (effectiveUserId
    ? await resolveRunLiveEntitlements(context.prisma, {
        organizationId, userId: effectiveUserId,
        actorContext: context.actorContext,
        uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      }) : undefined)
  const teamId = resolveRunTeamId(context)
  const disclosureViewer = await resolveDisclosureViewer(
    context.prisma, organizationId, effectiveUserId,
    effectiveUserId ? { liveEntitlements, teamId } : { agentId: context.agentId, teamId },
  )
  const viewer = await loadSpaceViewer(
    context.prisma, organizationId, buildSpaceViewerPrincipal(context),
    liveEntitlements ? { liveEntitlements, effectiveUserId, teamId } : { teamId },
  )
  // The transport callback holds this exact PA owner proof; no unrelated ticket authority/network read.
  if (currentEntitlements && !context.runContext?.emailTriggerReply) {
    throw new Error('Prepared document authority is limited to this automatic email reply.')
  }
  const privateWork = currentEntitlements ? null : await privateTicketAuthorityFor(context)
  if (privateWork) restrictPrivateTicketKnowledge(viewer, disclosureViewer, privateWork.projectId, context.agentId)
  // A website visitor's wake reads the folders its channel lists; its fence takes everything else away.
  if (viewer.agent) {
    const answerSpaceIds = await websiteChatAnswerReadGrant(context)
    if (answerSpaceIds.size > 0) viewer.agent = { ...viewer.agent, answerSpaceIds }
  }
  const reviewedInstructionAgentIds = await reviewedProjectInstructionAgents(context, disclosureViewer)
  return { disclosureViewer, viewer, reviewedInstructionAgentIds }
}
