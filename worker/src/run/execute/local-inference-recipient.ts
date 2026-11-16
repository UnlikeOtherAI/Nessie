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
  /** The run holds a source the sender may not read. */
  | 'source_unreadable'
  /** Private conversation material whose author was never recorded. */
  | 'source_unknown_author'
  /** Another person's private words. */
  | 'source_other_author'

export type LocalInferenceRecipientDecision =
  | { allowed: true }
  | { allowed: false; reason: LocalInferenceRecipientRefusal }

type RecipientAuthorizationInput = {
  ownerUserId: string | null | undefined
  /** The person sending the prompt, when it is not the computer's owner: a teammate on a shared computer. */
  senderUserId?: string | null
  context: Pick<RunContext, 'consumedSources' | 'soleReaderUserId'> & { channel: Pick<RunContext['channel'], 'id'> }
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
 *
 * One kind of unknown author is not a refusal: material of the run's own
 * conversation, when that conversation has exactly one reader
 * (`soleReaderUserId`: the database holds it to one member) and that reader is
 * the person the prompt is sent as. Nothing in such a room can reach anyone
 * else, so its unrecorded authorship withholds it from nobody: it is that
 * person's own conversation going to the model they chose for it. The marker
 * is written for every agent post that recorded no author (anything older than
 * source lineage, a watch's or a schedule's post, a recalled home memory) and
 * every later reply inherits it, so refusing it shut a person's own assistant
 * for good after one such post. Everywhere else, and for a source naming any
 * other conversation, unknown stays a refusal, as it does for every share,
 * export and external write.
 */
export const localInferenceRecipientRefusal = (
  input: RecipientAuthorizationInput,
): LocalInferenceRecipientRefusal | null => {
  if (!input.ownerUserId) return 'no_owner'
  if (!viewerSatisfiesBasis(input.context.consumedSources.list(), input.viewer)) return 'source_unreadable'
  const sender = input.senderUserId ?? input.ownerUserId
  const ownConversation = input.context.soleReaderUserId === sender ? input.context.channel.id : null
  for (const source of input.context.consumedSources.privateConversationSources()) {
    if (source.sourceAuthorUserId === null) {
      if (source.sourceChannelId !== ownConversation) return 'source_unknown_author'
    } else if (source.sourceAuthorUserId !== input.ownerUserId && source.sourceAuthorUserId !== input.senderUserId) {
      return 'source_other_author'
    }
  }
  return null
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
  const userId = runRequesterUserId(context)
  const teamId = context.channel.owningTeamId ?? context.channel.teamId
  // Anyone but the owner reaches a person-owned agent's computer only as a
  // teammate on a shared one; the binding resolution beside this check reads
  // the share itself, and both must allow.
  const sender = boardResearch?.sponsorUserId ?? (actor && userId && userId !== ownerUserId
    && !context.agent.systemManaged
    && context.agent.visibility === 'team' ? userId : ownerUserId)
  if (!boardResearch && actor && (userId !== sender || actor.tenant.organizationId !== context.channel.organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== teamId)) return refused('sender_refused')
  if (actor?.actionContext.uoaIdentity && !deps.humanAuthorityAdmission) return refused('authority_unavailable')
  const scope = { organizationId: context.channel.organizationId, teamId, userId: sender,
    uoaIdentity: actor?.actionContext.uoaIdentity }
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
  const refusal = localInferenceRecipientRefusal({ context, ownerUserId, viewer,
    ...(sender === ownerUserId ? {} : { senderUserId: sender }) })
  return refusal ? refused(refusal) : { allowed: true }
}
