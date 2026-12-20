import {
  prepareRunExecutorBindingAuthority, bindChatExecutors, bindChatReminderExecutors,
  carryForwardExecutorBindings, publishExecutorLeaseChanges,
} from '@nessie/executor-manage'
import { QueueRetryAfterError } from '@nessie/runtime'
import { HumanAuthorityDeferredError } from '../human-authority.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import { buildExecutorToolset, type ExecutorToolset } from '../executor-toolset.js'
import { resolveRunTeamId } from '../pa-tools/access.js'
import { enrichCodingSessionStartTask } from './session-corrections.js'
import { checkTicketDelivery } from '../ticket-work-merged-pr.js'
import { publishedReviewerPolicy } from '../ticket-work-delivery.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { attachRunT3Tools } from './run-t3-tools.js'

type HostOutput = Parameters<typeof buildExecutorToolset>[1]['hostOutput']

/**
 * The run's executor bindings and the toolset over them, at run setup
 * (docs/executor-protocol/overview.md → "Binding"). Two doors, never both:
 *
 * - A ticket's work is bound by its standing policy, afresh at every wake,
 *   never by a lease: at the start of setup (`prepareTicketWorkRun`), before
 *   any tool is resolved, so a standing run is offered less.
 * - A person's live private chat binds their agent's available machines here;
 *   its self-reminder can rebind those same machines after rechecking access.
 *   Other interactive turns can carry an existing conversation lease, immediately
 *   before the toolset reads the run's bindings. A refusal is an outcome — the carry
 *   runs for every agent's every turn, so an unexpected failure in it (a lost
 *   connection) must not sink an ordinary one either: the run goes on with
 *   whatever bindings it already has, and no reach facts are told.
 */
export const prepareRunExecutorToolset = async (
  deps: ExecutionDependencies,
  input: {
    context: RunContext
    hostOutput: HostOutput
    payload: RunExecuteJobPayload
    /** Whether a steer the run takes is waiting; a coding-session wait gives way to one. */
    steeringWaiting?: (() => Promise<boolean>) | undefined
    ticketWork: { projectId?: string | null; workId: string } | null
    toolPolicy: Record<string, boolean> | null
  },
): Promise<ExecutorToolset> => {
  const { context, payload } = input
  const chatBound = !input.ticketWork
    && await (async () => {
      const request = { job: payload, runId: context.run.id, humanAuthorityAdmission: deps.humanAuthorityAdmission }
      return await bindChatExecutors(deps.prisma, request) || await bindChatReminderExecutors(deps.prisma, request)
    })()
      .catch((error: unknown) => {
        if (error instanceof QueueRetryAfterError) throw error
        console.warn('[worker] chat executor binding failed for run', context.run.id, error)
        return false
      })
  const lease = chatBound
    ? { kind: 'already_bound' as const, lease: null }
    : input.ticketWork
    ? undefined
    : await carryForwardExecutorBindings(deps.prisma, { job: payload, runId: context.run.id,
      humanAuthorityAdmission: deps.humanAuthorityAdmission })
      .catch((error: unknown) => {
        if (error instanceof QueueRetryAfterError) throw error
        console.warn('[worker] executor lease carry failed for run', context.run.id, error)
        return undefined
      })
  context.executorLease = lease
  if (lease?.kind === 'carried') {
    // The carry moved the idle window the holder's composer shows. Only
    // the holder's own job carries, so the job's actor is the recipient.
    await publishExecutorLeaseChanges(deps.realtimeTransport, [{
      actorUserId: payload.actorContext.actor.actorId,
      id: lease.lease.id,
      organizationId: context.channel.organizationId,
      threadId: payload.threadId,
    }]).catch((error: unknown) => {
      console.warn('[worker] could not publish the executor lease notice for run', context.run.id, error)
    })
  }
  const computerAuthority = await prepareRunExecutorBindingAuthority(deps.prisma,
    { runId: context.run.id, actorContext: payload.actorContext }, deps.humanAuthorityAdmission)
  if (computerAuthority.status !== 'allowed') throw new HumanAuthorityDeferredError(computerAuthority.status)
  const { atRestEncryptionKeyRing, humanAuthorityAdmission, personalInferenceConfig } = deps
  const publicUrl = personalInferenceConfig?.api.publicUrl
  const toolset = await buildExecutorToolset(deps.prisma, {
    actorContext: computerAuthority.actorContext,
    agentId: context.agent.id,
    agentToolPolicy: input.toolPolicy,
    encryptionSecret: deps.executorCommandEncryptionSecret,
    enrichStartTask: (task) => enrichCodingSessionStartTask(
      deps.searchConfig?.pool,
      {
        agentId: context.agent.id,
        channelId: context.channel.id,
        includeTeamScope: !input.ticketWork,
        organizationId: context.channel.organizationId,
        projectId: input.ticketWork?.projectId ?? context.channel.projectId ?? null,
        requesterUserId: payload.actorContext.actionContext.effectiveUserId ?? null,
        runId: context.run.id,
        sessionId: context.run.threadId,
        teamId: resolveRunTeamId({ actorContext: payload.actorContext, channel: context.channel }),
      },
      task,
      deps.prisma,
      context.consumedSources,
    ),
    hostOutput: input.hostOutput,
    organizationId: context.channel.organizationId,
    runId: context.run.id,
    ...(input.steeringWaiting ? { steeringWaiting: input.steeringWaiting } : {}),
    ticketWork: context.ticketWorkMachine?.coding?.map(scope => ({
      ...scope, reviewer: publishedReviewerPolicy(context.coreDocuments ?? []),
    })) ?? null,
    ...(input.ticketWork && input.toolPolicy?.ticket_move === true && atRestEncryptionKeyRing && humanAuthorityAdmission
      ? { completeTicketWork: (scope, sessionId, decision, body) =>
          checkTicketDelivery(deps.prisma, scope, sessionId, decision, body, {
            actor: payload.actorContext, encryption: atRestEncryptionKeyRing,
            humanAuthority: humanAuthorityAdmission, ...(publicUrl ? { publicUrl } : {}),
          }).catch(() => {
            console.warn('[worker] Could not confirm ticket work completion', scope.workId)
            return { success: false, output: 'GitHub delivery could not be verified. Keep the ticket in Review and check back.' }
          }) }
      : {}),
  })
  // Standing ticket work keeps its existing exact session allowlist.
  return input.ticketWork ? toolset : attachRunT3Tools(deps, context, payload.actorContext, toolset)
}
