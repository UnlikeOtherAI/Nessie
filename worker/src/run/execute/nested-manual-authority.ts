import { withTransaction } from '../workflow-transaction.js'
import { Prisma } from '@prisma/client'
import { occurrenceThreadSql } from '@nessie/team-admin/agent-source-conversation'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import {
  createWorkerHumanAuthority, HumanAuthorityDeferredError, type WorkerHumanAuthorityDeps,
} from '../human-authority.js'
import { manualInvokerIsCurrent } from './manual-trigger-invoker.js'
import { assertConversationVoiceAuthority } from './conversation-voice-authority.js'
import { assertNestedSponsoredAuthority } from './nested-sponsored-authority.js'

import { prepareNestedEventPublishers } from './nested-event-publishers.js'
import { admitSharedPresence, clearPresenceSource } from './shared-presence-authority.js'

export const assertContributingRunAuthority = async (deps: WorkerHumanAuthorityDeps, runId: string,
  options: { onVoiceHandoff?: () => void; mode?: 'execution' | 'reply_claim' } = {}): Promise<void> => {
  const publishers = await prepareNestedEventPublishers(deps, runId)
  if (publishers) await withTransaction(deps.prisma, publishers)
  if (await assertConversationVoiceAuthority(deps, runId)) options.onVoiceHandoff?.()
  await assertNestedSponsoredAuthority(deps, runId, options.mode)
  // The root run is in the thread its occurrence was given (D1), not wherever the rule reports now.
  const occurrenceThread = occurrenceThreadSql({ runThreadId: Prisma.sql`r.thread_id`,
    deliveryRunThreadId: Prisma.sql`d.run_thread_id`, triggerTargetThreadId: Prisma.sql`rule.target_thread_id` })
  const roots = await deps.prisma.$queryRaw<Array<{
    receipt: unknown; authority: unknown; agentId: string | null; channelId: string | null
    organizationId: string | null; triggerId: string | null; current: boolean
  }>>`SELECT d.manual_authority AS receipt, r.authorization_origin AS authority, r.agent_id AS "agentId",
      c.id AS "channelId", c.organization_id AS "organizationId", d.trigger_id AS "triggerId",
      (proof.verified AND proof.nested_lineage IS NOT NULL AND launch_run_contributors_current(candidate.id) AND (d.id IS NULL OR
        (rule.agent_id = r.agent_id AND rule.target_channel_id = c.id AND ${occurrenceThread}))) AS current
    FROM runs candidate LEFT JOIN independent_run_admission_receipts proof ON proof.run_id = candidate.id
    LEFT JOIN agent_trigger_deliveries d ON d.id = ANY(proof.trigger_delivery_ids)
      AND d.source = 'manual' AND (d.history_audience IS NULL OR d.history_audience = 'team')
    LEFT JOIN agent_triggers rule ON rule.id = d.trigger_id
    LEFT JOIN runs r ON r.trigger_delivery_id = d.id AND r.trigger_id = d.trigger_id
    LEFT JOIN threads thread ON thread.id = r.thread_id
    LEFT JOIN channels c ON c.id = thread.channel_id
    WHERE candidate.id = ${runId}::uuid
      AND (proof.nested_lineage IS NOT NULL OR nested_run_requires_occurrence(candidate.id))`
  for (const root of roots) {
    if (!root.current) throw new HumanAuthorityDeferredError('denied')
    if (!root.triggerId) continue
    const parsed = AuthorizedActionContextSchema.safeParse(root.authority)
    if (!root.agentId || !root.channelId || !root.organizationId || !parsed.success) {
      throw new HumanAuthorityDeferredError('denied')
    }
    const actor = parsed.data
    if (actor.actor.actorType !== 'agent' || actor.actor.actorId !== root.agentId
      || actor.tenant.organizationId !== root.organizationId || actor.actionContext.purpose !== 'manual'
      || actor.actionContext.effectiveUserId || actor.actionContext.uoaIdentity || !actor.actionContext.authorizerOrigin
      || !await manualInvokerIsCurrent(deps.prisma, root.receipt, {
        agentId: root.agentId, triggerId: root.triggerId, channelId: root.channelId,
        organizationId: root.organizationId,
        teamId: actor.tenant.teamId, authorizerOrigin: actor.actionContext.authorizerOrigin,
      }, deps.humanAuthorityAdmission)) throw new HumanAuthorityDeferredError('denied')
    await createWorkerHumanAuthority(deps, actor)()
  }
}

export const createNestedRunAuthority = (
  deps: WorkerHumanAuthorityDeps, actor: AuthorizedActionContext, runId: string, onVoiceHandoff?: () => void,
) => {
  const assertActor = createWorkerHumanAuthority(deps, actor)
  return async () => {
    await assertContributingRunAuthority(deps, runId, { onVoiceHandoff })
    return assertActor()
  }
}

/** An owner's room placement authorizes an ordinary chat reply only. */
export const createConversationRunAuthority = (
  deps: WorkerHumanAuthorityDeps, actor: AuthorizedActionContext, runId: string, onVoiceHandoff?: () => void,
) => {
  if (actor.actor.actorType !== 'user' || !actor.actionContext.effectiveUserId
    || actor.actionContext.effectiveUserId === actor.actor.actorId) {
    return createNestedRunAuthority(deps, actor, runId, onVoiceHandoff)
  }
  return async () => {
    try {
      await assertContributingRunAuthority(deps, runId, { onVoiceHandoff })
      return await admitSharedPresence(deps, actor, runId)
    } catch (error) {
      clearPresenceSource(actor)
      throw error
    }
  }
}
