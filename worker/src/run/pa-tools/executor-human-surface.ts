import { parseAgentId, parseUserId, type AuthorizedActionContext } from '@nessie/schemas'
import { prepareDerivedActorHumanAuthority } from '@nessie/runtime'
import { runDelegatesToRequestingPerson } from '../delegated-identity.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { requireActingUserId } from './access.js'

/**
 * The surface an executor tool may act on: a run that delegates to the person
 * it is talking to, in that person's own private room.
 *
 * It used to be keyed on `agentKind === 'personal_assistant'` plus the PA's own
 * channel type. That is the defect `runDelegatesToRequestingPerson` was written
 * to remove — the Agent Designer is `agentKind: 'shared'` and delegates just as
 * completely inside its own home DM, so keying on the kind made the whole
 * executor estate invisible to it with no failing check anywhere.
 *
 * The predicate replaces the kind test, NOT the equality test below it. Both
 * arms of the predicate are surface-keyed, so a shared channel and a
 * non-delegating agent are still refused; `originatingUserId === actingUserId`
 * is what additionally refuses an unattended run, which has no requester to act
 * as and must never reconstruct one.
 */
export const requireDelegatedExecutorSurface = async (
  context: BuiltinToolRuntimeContext,
): Promise<AuthorizedActionContext> => {
  const userId = requireActingUserId(context)
  const runContext = context.runContext
  if (
    !runContext
    || !runDelegatesToRequestingPerson({
      agentKind: runContext.agent.agentKind,
      dmKey: runContext.channel.dmKey,
      organizationId: runContext.channel.organizationId,
      systemChannelType: runContext.channel.systemChannelType,
      systemSlug: runContext.agent.systemSlug,
    })
    || context.run.originatingUserId !== userId
  ) {
    throw new Error(
      'Executor management is available only in the requesting user’s own private '
      + 'conversation with an assistant that acts with their authority.',
    )
  }
  const actor: AuthorizedActionContext = {
    ...context.actorContext,
    actor: { actorId: parseUserId(userId), actorType: 'user' },
    actionContext: {
      ...context.actorContext.actionContext,
      agentId: parseAgentId(context.agentId),
      effectiveUserId: parseUserId(userId),
    },
  }
  if (!actor.actionContext.uoaIdentity) return actor
  const prepared = await prepareDerivedActorHumanAuthority(context.actorContext, actor)
  if (!prepared.actorContext) throw new Error('Current computer management authority is unavailable.')
  return prepared.actorContext
}
