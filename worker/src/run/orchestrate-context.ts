import {
  consumeActorHumanAuthority, partitionByDisclosure, resolveDisclosureViewer, selectFollowingAgentIds,
  originalHumanAuthorId, type BasisScopeRow,
} from '@nessie/runtime'
import type { OrchestrateDecideJobPayload } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { resolveChannelOwningTeamId } from '@nessie/db'
import { describeAttachments, loadMessageAttachments } from './message-attachments.js'
import { engagementIdFor } from './orchestrate-candidates.js'
import {
  createWorkerHumanAuthority, HumanAuthorityDeferredError, type WorkerHumanAuthorityDeps,
} from './human-authority.js'

/**
 * Whose eyes a decision window is read through: the triggering person's live
 * visibility, or the delegating agent's when a turn was written for someone.
 * Shared by the engagement judgement and the one-on-one judgement, so the two
 * windows cannot disagree about what exists.
 */
export const resolveDecisionViewer = async (
  deps: WorkerHumanAuthorityDeps,
  actorContext: OrchestrateDecideJobPayload['actorContext'],
  channel: { id: string; organizationId: string },
  basis: readonly BasisScopeRow[],
) => {
  const { prisma } = deps
  const userId = actorContext.actionContext.effectiveUserId
    ?? (actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : undefined)
  const teamId = await resolveChannelOwningTeamId(prisma, {
    channelId: channel.id, organizationId: channel.organizationId,
  })
  if (userId) {
    // A membership list can span teams with different roles. The captured
    // authority belongs to exactly one of them, including for an org admin.
    const capturedTeam = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
    if (actorContext.tenant.organizationId !== channel.organizationId
      || (teamId ? capturedTeam !== teamId : !!actorContext.actionContext.uoaIdentity)) {
      throw new HumanAuthorityDeferredError('denied')
    }
    // Queue JSON loses its receipt. Even a legacy payload without an identity
    // must go through admission, which can distinguish UOA from local users.
    const carried = await consumeActorHumanAuthority(prisma, actorContext)
    if (carried.status === 'expired') await createWorkerHumanAuthority(deps, actorContext)()
    else if (carried.status !== 'allowed') throw new HumanAuthorityDeferredError(carried.status)
  }
  const viewer = await resolveDisclosureViewer(prisma, channel.organizationId, userId, {
    agentId: actorContext.actor.actorType === 'agent'
      ? actorContext.actor.actorId
      : actorContext.actionContext.agentId,
    teamId,
    uoaIdentity: actorContext.actionContext.uoaIdentity,
    sourceActor: actorContext, requiredScopes: basis,
  })
  if (userId && viewer.kind === 'denied') throw new HumanAuthorityDeferredError('denied')
  return viewer
}

/**
 * A message can be nothing but a photo. Naming its files gives a judgement
 * something to read — without an inventory line an image-only post looks like
 * an empty message and nobody answers it.
 */
export const loadAttachmentAnnotator = async (
  prisma: PrismaClient,
  organizationId: string,
  messageIds: string[],
): Promise<(content: string, messageId: string) => string> => {
  const attachments = await loadMessageAttachments(prisma, organizationId, messageIds)
  return (content, messageId) => {
    const note = describeAttachments(attachments.get(messageId) ?? [])
    if (!note) return content
    return content.trim() ? `${content}\n${note}` : note
  }
}

/** Loads the decision window once, under the triggering person's live visibility. */
export const loadOrchestrationContext = async (
  deps: WorkerHumanAuthorityDeps,
  payload: OrchestrateDecideJobPayload,
  channel: { organizationId: string; visibility?: string },
  replyRootContextId?: string,
  policyDecision = false,
  triggerCreatedAt?: Date,
) => {
  const { actorContext, channelAgents, content, messageId, role, threadId } = payload
  // Exclude the trigger by identity: another turn can arrive before this job runs.
  // Public policy outcomes must not depend on restricted turns displacing
  // visible ones from the bounded history.
  const policyHistory = policyDecision ? { basisScopes: { none: {} } } : {}
  const recentDbMessages = await deps.prisma.message.findMany({
    where: {
      threadId, role: { not: 'system' },
      ...policyHistory,
      ...(triggerCreatedAt ? { createdAt: { lte: triggerCreatedAt } } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 6,
    include: {
      agent: { select: { name: true } },
      basisScopes: { select: { scopeType: true, scopeId: true } },
      disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
    },
  })

  // The window the *run* reads is disclosure-filtered (`prompt.ts`); this one
  // was not, so the engagement judgement for one person's message could be
  // formed over another person's restricted exchange. It decides only whether
  // and where to reply, but a judgement is still a reading, and the two
  // windows disagreeing about what exists is its own defect. Withheld turns
  // are dropped rather than placeheld: there is no reader here to show a
  // placeholder to.
  const viewer = await resolveDecisionViewer(deps, actorContext, {
    id: payload.channelId, organizationId: channel.organizationId,
  }, recentDbMessages.flatMap(message => message.basisScopes ?? []))
  const visible = partitionByDisclosure(recentDbMessages, viewer).visible
  const recentOrdered = visible.reverse()
  const annotate = await loadAttachmentAnnotator(
    deps.prisma,
    channel.organizationId,
    [...recentOrdered.map((m) => m.id), messageId],
  )

  const recentMessages = recentOrdered
    .filter((message) => message.id !== messageId)
    .map((m) => ({
      role: m.role,
      content: annotate(m.content, m.id),
      agentName: m.agent?.name ?? undefined,
    }))

  // Thread-following remains local to the reply thread when one is active.
  const triggerIsHuman = role === 'user'
  let followingAgentIds: string[] = []
  if (triggerIsHuman) {
    const candidateAgentIds = channelAgents.map((agent) => agent.id)
    const authored = await deps.prisma.message.findMany({
      where: {
        threadId,
        role: 'assistant',
        agentId: { in: candidateAgentIds },
        // A restricted reply's existence and author must not affect public
        // policy results, just as its content must stay out of the window.
        ...policyHistory,
        ...(replyRootContextId
          ? { OR: [{ rootMessageId: replyRootContextId }, { id: replyRootContextId }] }
          : {}),
      },
      distinct: ['agentId', 'onBehalfOfUserId'],
      select: { agentId: true, onBehalfOfUserId: true },
    })
    followingAgentIds = selectFollowingAgentIds(
      channelAgents.map(engagementIdFor),
      authored.flatMap((message) => {
        if (!message.agentId) return []
        const candidate = channelAgents.find(
          (agent) =>
            agent.id === message.agentId
            && (agent.principalUserId ?? null) === message.onBehalfOfUserId,
        )
        return candidate ? [engagementIdFor(candidate)] : []
      }),
    )
  }

  const nonPublic = channel.visibility !== 'public'
  // A classifier outcome is derived from these sources even if the run begins
  // after the original context window has scrolled away. Policy prose has no
  // retained source authorship, so its private origin remains explicitly unknown.
  const disclosureSources = policyDecision ? [
    ...(nonPublic ? [{ sourceAuthorUserId: null, sourceChannelId: payload.channelId }] : []),
    ...recentOrdered.flatMap((message) => [
      ...(message.disclosureSources ?? []),
      ...(nonPublic && originalHumanAuthorId(message) ? [{
        sourceAuthorUserId: originalHumanAuthorId(message), sourceChannelId: payload.channelId,
      }] : []),
    ]),
  ] : []
  const basisScopes = policyDecision && nonPublic
    ? [{ scopeType: 'channel' as const, scopeId: payload.channelId }] : []
  return { content: annotate(content, messageId), recentMessages, followingAgentIds, basisScopes, disclosureSources }
}
