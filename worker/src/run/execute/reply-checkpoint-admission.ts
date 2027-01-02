import { admitNarrativeInvestigations } from './narrative-investigation.js'
import { blockInvestigationMap, investigationsForRun } from './context-investigations.js'
import type { PrismaClient } from '@prisma/client'
import {
  assertRunAdmission, channelInTeamWhere, hasClaimedExpiredWait,
  IndependentRunAdmissionError, runHasCurrentStartOccurrence,
} from '@nessie/db'
import { HumanAuthorityDeferredError } from '../human-authority.js'
import { prepareReplyReader, withReplyContributors } from './reply-contributor-authority.js'
import {
  ChannelDecisionPolicyError, GoalBudgetError, inheritRunContextFields,
  lockRootAccountingScopeInTransaction, pinnedRunCloudModelFields, resumeOrdinaryRootPause,
} from '@nessie/team-admin'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { admitContextPredecessor } from './context-predecessor-admission.js'
import { loadRunCheckpointForRun } from './checkpoint.js'
import { resolveDisclosureViewer } from './disclosure-viewer.js'
import { authorizeContextSources } from './context-source-authority.js'
import { readContextView, ContextDurabilityError } from './context-state-store.js'
import { RunSkillAdmissionError } from './run-skill-error.js'
import { admitRunSkills } from './run-skill-admission.js'
import { runContextScope } from './context-assignment.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { resolveRunLiveEntitlements, isTemporaryRunAuthorityFailure } from '../run-live-authority.js'

/** A live reply resumes the exact claimed predecessor before funding or setup can spend. */
export const admitReplyCheckpoint = async (deps: ExecutionDependencies,
  payload: RunExecuteJobPayload, context: RunContext): Promise<void> => {
  if (!payload.interactive || payload.actorContext.actor.actorType !== 'user'
    || context.run.continuationOfRunId || context.run.restartOfRunId
    || context.run.delegationInvocationId || context.run.ticketWorkId) return
  const userId = payload.actorContext.actionContext.effectiveUserId ?? payload.actorContext.actor.actorId
  const entitlements = await resolveRunLiveEntitlements(deps.prisma, {
    organizationId: context.channel.organizationId, userId,
    actorContext: payload.actorContext,
    uoaIdentity: payload.actorContext.actionContext.uoaIdentity,
  })
  const viewer = await resolveDisclosureViewer(deps.prisma, payload, context.channel.organizationId,
    context.channel.owningTeamId ?? context.channel.teamId, entitlements)
  if (viewer.kind === 'denied') return
  const prepareReader = prepareReplyReader(context.assertHumanAuthority)
  let candidate: string | undefined
  const result = await withReplyContributors(deps, payload.actorContext, context.run.id, async (tx, check) => {
    const staged = { ...context, assertHumanAuthority: prepareReader }
    const admitted = await tx.run.findUniqueOrThrow({ where: { id: context.run.id }, select: {
      status: true, triggerId: true, triggerDeliveryId: true, ticketWorkId: true,
      resumedFromAgentCard: { select: { responseMessageId: true } },
    } })
    // A fresh delivery of the card's own answer must never adopt a prior note or working context.
    if (admitted.status !== 'pending' || admitted.ticketWorkId || !admitted.triggerDeliveryId
      || admitted.resumedFromAgentCard?.responseMessageId === payload.messageId) {
      return null
    }
    const checkpoint = await loadRunCheckpointForRun(tx as PrismaClient, {
      agentId: context.agent.id, principalUserId: context.run.principalUserId ?? null,
      authorizeInvestigations: receipts => admitNarrativeInvestigations(deps, payload, staged, receipts),
      resumer: viewer, rootMessageId: context.replyRootMessageId ?? null,
      runId: context.run.id, threadId: context.run.threadId, ordinaryReplyOnly: true,
    })
    if (!checkpoint) return null
    if (candidate && candidate !== checkpoint.id) throw new ContextDurabilityError('Reply checkpoint changed')
    candidate = checkpoint.id
    const scope = runContextScope(payload, context)
    const source = await tx.run.findFirstOrThrow({ where: { id: checkpoint.sourceRunId,
      agentId: context.agent.id, principalUserId: context.run.principalUserId ?? null,
      threadId: context.run.threadId, replyRootMessageId: context.replyRootMessageId ?? null,
      thread: { channel: channelInTeamWhere(scope.team, null) },
    } })
    if (source.id === context.run.id) throw new ContextDurabilityError('A reply cannot resume itself')
    const rootRunId = source.goalBudgetRootRunId ?? source.delegationRootRunId ?? source.id
    const root = await tx.run.findFirstOrThrow({ where: { id: rootRunId,
      thread: { channel: channelInTeamWhere(scope.team, null) } },
      select: { id: true, goalOwnerKind: true, goalOwnerId: true, ticketWorkId: true } })
    // A chat delivery cannot assume a ticket's trigger or assignment on redelivery.
    if (root.ticketWorkId || source.ticketWorkId) throw new ContextDurabilityError('Ticket work requires its own wake')
    if (root.goalOwnerKind || root.goalOwnerId || context.run.goalBudgetRootRunId
      && context.run.goalBudgetRootRunId !== rootRunId) {
      throw new ContextDurabilityError('Reply checkpoint requires its original ordinary technical root')
    }
    if (source.goalOwnerKind || source.goalOwnerId) {
      throw new ContextDurabilityError('A Goal checkpoint requires its explicit owner resume')
    }
    const view = await readContextView(tx as PrismaClient, source.id)
    if (!view) throw new ContextDurabilityError('Reply predecessor has no readable context')
    await prepareReader()
    await admitContextPredecessor({ prisma: tx as PrismaClient, sourceRunId: source.id,
      successorRunId: context.run.id, scope, view, pendingClaim: true })
    // Freeze the reply's own catalogue in the claim transaction. A lost or
    // refused claim discards it. The executor reuses the winning snapshot.
    await admitRunSkills(tx as PrismaClient, staged, view)
    try {
      // The note may cite sources no longer attached to a working block.
      blockInvestigationMap(view, view.manifest.blocks)
      await admitNarrativeInvestigations(deps, payload, staged, investigationsForRun(view))
      await authorizeContextSources(deps, payload, staged, view.sourceReceipts)
    } catch (error) {
      if (isTemporaryRunAuthorityFailure(error)) throw error
      throw new ContextDurabilityError('Reply predecessor sources are no longer readable')
    }
    // A live reply owns a delivery. Only a separate Continue run inherits the trigger.
    const inherited = { ...inheritRunContextFields(source, source.id), continuationOfRunId: source.id,
      triggerId: admitted.triggerId }
    const updated = await tx.run.updateMany({ where: { id: context.run.id,
      triggerId: admitted.triggerId, triggerDeliveryId: admitted.triggerDeliveryId, ticketWorkId: null,
      continuationOfRunId: null, status: 'pending' }, data: inherited })
    if (updated.count !== 1) {
      const current = await tx.run.findUniqueOrThrow({ where: { id: context.run.id } })
      if (current.continuationOfRunId !== source.id || current.goalBudgetRootRunId !== rootRunId
        || current.triggerId !== admitted.triggerId || current.triggerDeliveryId !== admitted.triggerDeliveryId) {
        throw new ContextDurabilityError('Reply predecessor binding lost its admission race')
      }
    }
    // The reply was admitted as a fresh chat. Bind the predecessor and retain both
    // deliveries before committing the claim, without opening another queue permit.
    await assertRunAdmission(tx, payload, undefined, null)
    if (!await runHasCurrentStartOccurrence(tx, context.run.id)) throw new IndependentRunAdmissionError()
    await check()
    // Stop writes the parked run, which can be a continuation of an active
    // budget root. Lock both in stable order before accepting either one.
    await lockRootAccountingScopeInTransaction(tx, root)
    const locked = await tx.$queryRaw<{ id: string; failed: boolean; eligible: boolean }[]>`
      SELECT id, status = 'failed' AS failed, cancel_requested_at IS NULL AND status <> 'cancelled'
        AND goal_owner_kind IS NULL AND goal_owner_id IS NULL AND ticket_work_id IS NULL
        AND (pause_requested_at IS NULL OR ${checkpoint.reason === 'paused'}) AS eligible
      FROM runs WHERE id IN (${rootRunId}::uuid, ${source.id}::uuid)
      ORDER BY id FOR UPDATE`
    if (locked.length !== (rootRunId === source.id ? 1 : 2) || !locked.every(row => row.eligible)) {
      throw new ContextDurabilityError('The original work stopped or has a separate pause')
    }
    for (const row of locked) {
      if (row.failed && !await hasClaimedExpiredWait(tx, row.id, context.run.id)) {
        throw new ContextDurabilityError('This failure has no expired wait claimed by the reply')
      }
    }
    if (checkpoint.reason === 'paused') await resumeOrdinaryRootPause(tx, rootRunId, source.id)
    return { fields: inherited, staged }
  }).catch(async error => {
    // A refused predecessor rolls back with the tentative claim. The original
    // reply still has to pass the worker's own start check before inference.
    // The ordinary executor reports unavailable required skills on the fresh
    // run. A catalogue refusal must not consume the earlier note.
    if (error instanceof ContextDurabilityError || error instanceof RunSkillAdmissionError) return null
    if ((error instanceof IndependentRunAdmissionError || error instanceof ChannelDecisionPolicyError
      || error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'denied'
      || error instanceof GoalBudgetError && error.code === 'ROOT_STOPPED')
      && await runHasCurrentStartOccurrence(deps.prisma, context.run.id)) return null
    throw error
  })
  if (result) {
    const { fields, staged } = result
    Object.assign(context.run, fields)
    context.investigationCitations = staged.investigationCitations
    context.inheritedInvestigationReceipts = staged.inheritedInvestigationReceipts
    // loadRunContext ran before the reply acquired its predecessor. Apply the
    // same existing cloud-route projection before funding or provider setup.
    Object.assign(context.agent, pinnedRunCloudModelFields(fields))
    // Pickup saw only this reply. Refresh the live actor with the full set of
    // room participants and voice restrictions before funding or streaming.
    await context.assertHumanAuthority?.()
  }
}
