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
  context: Pick<RunContext, 'consumedSources'>
  viewer: DisclosureViewer
}

/**
 * A host is a prompt recipient, not merely a route for its agent's output.
 * Keep this source-basis and exact-author check separate from reply disclosure:
 * no destination-implied scope is subtracted for a computer.
 */
export const localInferenceRecipientIsAuthorized = (
  input: RecipientAuthorizationInput,
): boolean => Boolean(
  input.ownerUserId
  && viewerSatisfiesBasis(input.context.consumedSources.list(), input.viewer)
  && input.context.consumedSources.privateConversationSources().every(
    (source) => source.sourceAuthorUserId === input.ownerUserId,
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
  const actor = context.originalHumanActor
  const userId = actor?.actor.actorType === 'user' ? actor.actor.actorId : actor?.actionContext.effectiveUserId
  const teamId = context.channel.owningTeamId ?? context.channel.teamId
  if (actor && (userId !== ownerUserId || actor.tenant.organizationId !== context.channel.organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== teamId)) return false
  if (actor?.actionContext.uoaIdentity && !deps.humanAuthorityAdmission) return false
  const scope = { organizationId: context.channel.organizationId, teamId, userId: ownerUserId,
    uoaIdentity: actor?.actionContext.uoaIdentity }
  const decision = deps.humanAuthorityAdmission ? await deps.humanAuthorityAdmission(scope)
    : await resolveLiveEntitlementDecision(deps.prisma, scope)
  if (decision.status !== 'allowed') return false
  const viewer = await resolveDisclosureViewer(
    deps.prisma,
    context.channel.organizationId,
    ownerUserId,
    {
      liveEntitlements: decision.entitlements,
      teamId: context.channel.owningTeamId ?? null,
    },
  )
  return localInferenceRecipientIsAuthorized({ context, ownerUserId, viewer })
}
