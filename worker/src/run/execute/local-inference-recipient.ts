import { consumeBoardResearchLocalAuthority, lockBoardResearchLocalAuthority, prepareBoardResearchLocalAuthority } from './board-research-local-authority.js'
import {
  resolveDisclosureViewer,
  resolveLiveEntitlementDecision,
  viewerSatisfiesBasis,
  type DisclosureViewer,
} from '@nessie/runtime'

import { runLocalInferenceScope } from './private-builtin-choice.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * Why a computer may not be sent a prompt. The first three are about who is
 * asking, never about what was read, and each is told to the person as what it
 * is (`localInferenceRecipientError`): a "source permission" notice for a
 * sign-in that could not be confirmed sends them looking for a setting that
 * does not exist.
 */
export type LocalInferenceRecipientRefusal =
  /** The run has no person whose computer this is. */
  | 'no_owner'
  /** The live person is not the one this prompt may be sent as, or UOA refused them. */
  | 'sender_refused'
  /** UOA could not be asked. */
  | 'authority_unavailable'
  /** The run holds a source the person it is sent as may not read. */
  | 'source_unreadable'

export type LocalInferenceRecipientDecision =
  | { allowed: true }
  | { allowed: false; reason: LocalInferenceRecipientRefusal }

type RecipientAuthorizationInput = {
  ownerUserId: string | null | undefined
  context: Pick<RunContext, 'consumedSources'>
  /** Who the prompt is sent as: the computer's owner, or the asking teammate on a shared computer. */
  viewer: DisclosureViewer
}

/**
 * The person whose live turn or configured trigger authority this run acts
 * under, when there is one. Live turns and private triggers carry a user actor
 * or `effectiveUserId`; unattended team-wide triggers carry an agent actor with
 * `authorizerOrigin` and no direct `uoaIdentity`.
 */
export const runRequesterUserId = (context: Pick<RunContext, 'originalHumanActor'>): string | null => {
  const actor = context.originalHumanActor
  if (!actor) return null
  const liveUserId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  const configured = actor.actionContext.authorizerOrigin
  if (configured) {
    return actor.actor.actorType === 'agent' && !liveUserId && !actor.actionContext.uoaIdentity
      ? configured.userId
      : null
  }
  return liveUserId ?? null
}

type ResolvedLocalInferenceRequester = {
  invalid: boolean
  uoaIdentity?: NonNullable<RunContext['originalHumanActor']>['actionContext']['uoaIdentity']
  userId: string | null
}

/**
 * Validate the run's human or configured trigger origin against the channel's
 * tenant, mirroring `preparePersonalInferenceRunAuthority`. Never accepts a
 * dual identity or mismatched organisation/team.
 */
const resolveLocalInferenceRequester = (
  context: Pick<RunContext, 'originalHumanActor'>,
  tenant: { organizationId: string; teamId: string },
): ResolvedLocalInferenceRequester => {
  const actor = context.originalHumanActor
  if (!actor) return { invalid: false, userId: null }
  const effective = actor.actionContext.effectiveUserId ?? null
  const liveUserId = actor.actor.actorType === 'user' ? actor.actor.actorId : effective
  const configured = actor.actionContext.authorizerOrigin
  const actorTenantMatches = actor.tenant.organizationId === tenant.organizationId
    && (actor.tenant.teamId ?? actor.actionContext.teamId) === tenant.teamId
    && !(actor.actor.actorType === 'user' && effective && effective !== liveUserId)
  if (!actorTenantMatches) return { invalid: true, userId: null }
  if (configured) {
    if (actor.actor.actorType !== 'agent' || liveUserId || actor.actionContext.uoaIdentity
      || configured.organizationId !== tenant.organizationId || configured.teamId !== tenant.teamId) {
      return { invalid: true, userId: null }
    }
    return { invalid: false, uoaIdentity: configured.uoaIdentity, userId: configured.userId }
  }
  return { invalid: false, uoaIdentity: actor.actionContext.uoaIdentity, userId: liveUserId }
}

/**
 * A computer runs the model and shows the prompt to nobody, so one rule
 * decides what it may be sent: the person the prompt is sent as can read every
 * source the run holds. That is the whole consumed basis, with nothing
 * subtracted for the destination, and a private conversation counts as its
 * channel, so its every word is covered by that person being in the room.
 * Whose computer it is and who may use it are decided elsewhere (the binding,
 * the team share).
 *
 * Who wrote a private message is not asked here. It used to be: only the
 * sender's or the owner's own words went to a computer, and an unrecorded
 * author refused the request. An agent post that recorded no author is read
 * back as unrecorded, every later reply inherits that, and a Personal
 * Assistant on its person's own computer answered "hey" with the
 * source-permission notice for good. Authors still decide sharing, export and
 * external writes, which have their own gates.
 */
export const localInferenceRecipientRefusal = (
  input: RecipientAuthorizationInput,
): LocalInferenceRecipientRefusal | null => {
  if (!input.ownerUserId) return 'no_owner'
  return viewerSatisfiesBasis(input.context.consumedSources.list(), input.viewer) ? null : 'source_unreadable'
}

const refused = (reason: LocalInferenceRecipientRefusal): LocalInferenceRecipientDecision =>
  ({ allowed: false, reason })

/**
 * Resolve the custodian's entitlement afresh for every provider call. The
 * original run proof remains independent of the host and binding editor. A
 * timeout or denial never becomes permission to deliver private input.
 */
export const authorizeLocalInferenceRecipient = async (
  deps: ExecutionDependencies,
  context: RunContext,
): Promise<LocalInferenceRecipientDecision> => {
  const { ownerUserId } = runLocalInferenceScope(context)
  if (!ownerUserId) return refused('no_owner')
  const boardResearch = await prepareBoardResearchLocalAuthority(deps.prisma, context, deps.humanAuthorityAdmission)
  const actor = context.originalHumanActor
  const teamId = context.channel.owningTeamId ?? context.channel.teamId
  const requester = resolveLocalInferenceRequester(context, {
    organizationId: context.channel.organizationId,
    teamId,
  })
  // Anyone but the owner reaches a person-owned agent's computer only as a
  // teammate on a shared one; the binding resolution beside this check reads
  // the share itself, and both must allow.
  const sender = boardResearch?.sponsorUserId ?? (actor && requester.userId && requester.userId !== ownerUserId
    && !context.agent.systemManaged
    && context.agent.visibility === 'team' ? requester.userId : ownerUserId)
  if (!boardResearch && actor && (requester.invalid || requester.userId !== sender)) return refused('sender_refused')
  if (requester.uoaIdentity && !deps.humanAuthorityAdmission) return refused('authority_unavailable')
  const scope = { organizationId: context.channel.organizationId, teamId, userId: sender,
    ...(requester.uoaIdentity ? { uoaIdentity: requester.uoaIdentity } : {}) }
  const decision = boardResearch ? { status: 'allowed' as const, entitlements: await deps.prisma.$transaction(
    async tx => {
      await lockBoardResearchLocalAuthority(tx, boardResearch, context)
      return consumeBoardResearchLocalAuthority(tx, boardResearch, context)
    }) }
    : deps.humanAuthorityAdmission ? await deps.humanAuthorityAdmission(scope)
    : await resolveLiveEntitlementDecision(deps.prisma, scope)
  if (decision.status !== 'allowed') {
    return refused(decision.status === 'unavailable' ? 'authority_unavailable' : 'sender_refused')
  }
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
  const refusal = localInferenceRecipientRefusal({ context, ownerUserId, viewer })
  return refusal ? refused(refusal) : { allowed: true }
}
