import { consumeBoardResearchLocalAuthority, lockBoardResearchLocalAuthority, prepareBoardResearchLocalAuthority } from './board-research-local-authority.js'
import {
  resolveDisclosureViewer,
  resolveLiveEntitlementDecision,
  viewerSatisfiesBasis,
  type DisclosureViewer,
} from '@nessie/runtime'

import { runLocalInferenceScope } from './private-builtin-choice.js'
import type { ExecutionDependencies, RunContext } from './types.js'

type RecipientAuthorizationInput = {
  ownerUserId: string | null | undefined
  /** The person sending the prompt, when it is not the computer's owner: a teammate on a shared computer. */
  senderUserId?: string | null
  context: Pick<RunContext, 'consumedSources'>
  viewer: DisclosureViewer
}

/** The person whose live turn this run answers, when there is one. */
export const runRequesterUserId = (context: Pick<RunContext, 'originalHumanActor'>): string | null => {
  const actor = context.originalHumanActor
  return (actor?.actor.actorType === 'user' ? actor.actor.actorId : actor?.actionContext.effectiveUserId) ?? null
}

/**
 * A host is a prompt recipient, not merely a route for its agent's output.
 * Keep this source-basis and exact-author check separate from reply disclosure:
 * no destination-implied scope is subtracted for a computer. On a computer
 * shared with the team the asking teammate is the sender: the prompt carries
 * only what they may read (the viewer is theirs), and from private
 * conversations only what they or the computer's owner wrote.
 */
export const localInferenceRecipientIsAuthorized = (
  input: RecipientAuthorizationInput,
): boolean => Boolean(
  input.ownerUserId
  && viewerSatisfiesBasis(input.context.consumedSources.list(), input.viewer)
  && input.context.consumedSources.privateConversationSources().every(
    (source) => source.sourceAuthorUserId !== null && (source.sourceAuthorUserId === input.ownerUserId
      || source.sourceAuthorUserId === input.senderUserId),
  ),
)

/**
 * Resolve the custodian's entitlement afresh for every provider call. The
 * original run proof remains independent of the host and binding editor. A
 * timeout or denial never becomes permission to deliver private input.
 */
export const authorizeLocalInferenceRecipient = async (
  deps: ExecutionDependencies,
  context: RunContext,
): Promise<boolean> => {
  const { ownerUserId } = runLocalInferenceScope(context)
  if (!ownerUserId) return false
  const boardResearch = await prepareBoardResearchLocalAuthority(deps.prisma, context, deps.humanAuthorityAdmission)
  const actor = context.originalHumanActor
  const userId = runRequesterUserId(context)
  const teamId = context.channel.owningTeamId ?? context.channel.teamId
  // Anyone but the owner reaches a person-owned agent's computer only as a
  // teammate on a shared one; the binding resolution beside this check reads
  // the share itself, and both must allow.
  const sender = boardResearch?.sponsorUserId ?? (actor && userId && userId !== ownerUserId
    && !context.agent.systemManaged
    && context.agent.visibility === 'team' ? userId : ownerUserId)
  if (!boardResearch && actor && (userId !== sender || actor.tenant.organizationId !== context.channel.organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== teamId)) return false
  if (actor?.actionContext.uoaIdentity && !deps.humanAuthorityAdmission) return false
  const scope = { organizationId: context.channel.organizationId, teamId, userId: sender,
    uoaIdentity: actor?.actionContext.uoaIdentity }
  const decision = boardResearch ? { status: 'allowed' as const, entitlements: await deps.prisma.$transaction(
    async tx => {
      await lockBoardResearchLocalAuthority(tx, boardResearch, context)
      return consumeBoardResearchLocalAuthority(tx, boardResearch, context)
    }) }
    : deps.humanAuthorityAdmission ? await deps.humanAuthorityAdmission(scope)
    : await resolveLiveEntitlementDecision(deps.prisma, scope)
  if (decision.status !== 'allowed') return false
  const viewer = await resolveDisclosureViewer(
    deps.prisma,
    context.channel.organizationId,
    sender,
    {
      liveEntitlements: decision.entitlements,
      teamId: context.channel.owningTeamId ?? null,
      requiredScopes: context.consumedSources.list(),
    },
  )
  return localInferenceRecipientIsAuthorized({ context, ownerUserId, viewer,
    ...(sender === ownerUserId ? {} : { senderUserId: sender }) })
}
