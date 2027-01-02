import type { PrismaClient } from '@prisma/client'
import { viewerSatisfiesBasis } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { ChannelDecisionPolicyError, resolveChannelPolicyAuthority } from '@nessie/team-admin'
import { resolveDisclosureViewer } from './disclosure-viewer.js'
import type { RunContext } from './types.js'
import { isWordless } from './working-marker.js'
import { resolveRunTeamId } from '../pa-tools/access.js'

/**
 * Configured policy and saved trigger work with nothing to report post nothing.
 *
 * Background work is told to answer with a bare mark when nothing about it
 * needs to reach anyone (`POLICY_WORK_QUIET_MARK` in `decideChannelActions`) —
 * not with silence, because an empty answer is what a failed provider looks
 * like and the loop asks again. A run acting under a channel policy's
 * authority, or saved non-interactive trigger, whose answer has no letter or
 * digit in it is that mark, so the
 * completion path delivers nothing; a result, a failure or a required action
 * is written in words and posted as ever. Structural on both sides: who the run
 * acts as, and whether the answer says anything at all — never what it means.
 */
export const concludesQuietly = (
  payload: RunExecuteJobPayload, responseText: string, triggerId?: string | null,
): boolean => (payload.actorContext.actionContext.purpose === 'channel.policy'
  || (payload.interactive !== true && Boolean(triggerId))) && isWordless(responseText)

/** Recheck queued policy work before any provider sees its saved input. */
type PolicyInvocation = Pick<RunExecuteJobPayload, 'actorContext' | 'agentId' | 'principalUserId'>
export const revalidateChannelPolicyRun = async <T extends PolicyInvocation>(
  prisma: PrismaClient,
  payload: T,
  context: Pick<RunContext, 'channel' | 'consumedSources'>,
  consumePreparedActor = false,
): Promise<T> => {
  if (payload.actorContext.actionContext.purpose !== 'channel.policy') return payload
  const { actorContext, entitlements } = await resolveChannelPolicyAuthority(prisma, {
    authorizer: payload.actorContext,
    channelId: context.channel.id,
    organizationId: context.channel.organizationId,
    target: { agentId: payload.agentId, principalUserId: payload.principalUserId },
  }, { consumePreparedActor })
  // The attempt refreshes its opaque human receipt on this actor object. The
  // policy resolver parses a copy and returns the current membership role.
  payload.actorContext.actor.roles = actorContext.actor.roles
  const viewer = await resolveDisclosureViewer(
    prisma, payload, context.channel.organizationId,
    resolveRunTeamId({ actorContext: payload.actorContext, channel: context.channel }),
    entitlements,
  )
  if (!viewerSatisfiesBasis(context.consumedSources.list(), viewer)) {
    throw new ChannelDecisionPolicyError('The decision policy authorizer can no longer read its saved context')
  }
  return payload
}
