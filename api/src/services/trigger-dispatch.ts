import { isUntrustedInput } from '@nessie/schemas'
import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { buildAgentActorContext } from '@nessie/team-admin/agent-run-start'
import { triggerReportThreadId } from '@nessie/team-admin/agent-source-conversation'
import { buildTriggerPrompt, isJsonRecord } from '@nessie/runtime'
import {
  captureScheduledLaunchOrigin,
  createSystemAuthoredMessage,
  prepareScheduledAgentTodoTrigger,
} from '@nessie/team-admin'
import {
  HumanAuthorizationOriginSchema,
  UserIdSchema,
  readSentryWebhookSettings, readRepositorySource,
  parseAgentId,
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseRunId,
  parseTaskId,
  parseTeamId,
  parseThreadId,
  triggerVisibilityRevision,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { claimThreadRunOrPend, enqueueRunExecution, lockTriggerLaunchRevision,
  StaleTriggerLaunchError, triggerVisibilityOf } from '@nessie/db'
import { dispatchWorkflowTrigger } from './trigger-dispatch-workflow.js'
import { commitTriggerFire, lockDispatchSlots, recordManualTriggerDispatchFailure } from './trigger-fire-commit.js'
import { manualStartViewer, manualTriggerDedupeNamespace, withoutManualStarts } from './manual-start-visibility.js'
import { TriggerOperationChanged, triggerOperationWhere, triggerRevisionWhere,
  type AdmittedTriggerOperation } from './trigger-operation-scope.js'
import {
  type DispatchTriggerResult,
  isTriggerDeliveryDedupeConflict,
  loadExistingDeliveryRun,
  mapTriggerDeliveryRecord,
  mapTriggerRecord,
  normalizePayload,
  recordTriggerDeliveryFailure,
} from './trigger-shared.js'

export type { DispatchTriggerResult } from './trigger-shared.js'

export const dispatchAgentTrigger = async (
  client: PrismaClient,
  input: {
    transaction?: Prisma.TransactionClient
    actorContext?: AuthorizedActionContext
    operation?: AdmittedTriggerOperation
    dedupeKey?: string
    payload?: unknown
    prompt?: string
    source: string
    triggerId: string
  },
): Promise<DispatchTriggerResult> => {
  const prisma = (input.transaction ?? client) as PrismaClient
  const dispatchTransaction = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
    input.transaction ? work(input.transaction) : client.$transaction(work)
  // Dedupe keys share one per-trigger namespace, and the scheduler's are
  // predictable: `scheduled:<triggerId>:<next run ISO>`. A caller who supplied
  // that exact string could pre-create the delivery for a future occurrence,
  // and the sweep's existing-delivery short-circuit would then skip that run —
  // silently cancelling a schedule from a member-level endpoint. Callers only
  // ever name a key *within* their own route's namespace.
  const viewer = input.source === 'manual' && input.actorContext ? manualStartViewer(input.actorContext) : null
  const dedupeNamespace = viewer ? manualTriggerDedupeNamespace(viewer) : input.source
  const dedupeKey = input.dedupeKey ? `${dedupeNamespace}:${input.dedupeKey}` : undefined
  const admittedWhere = input.operation
    ? triggerOperationWhere(input.operation.scope, triggerRevisionWhere(input.operation.revision), withoutManualStarts)
    : undefined

  const loadTrigger = () =>
    prisma.agentTrigger.findFirst({
      where: admittedWhere ?? { id: input.triggerId, retiredAt: null, ...withoutManualStarts },
      include: {
        agent: {
          select: {
            id: true,
            organizationId: true,
            projectId: true,
            teamId: true,
          },
        },
        workflowInstallation: {
          select: {
            active: true,
            channelId: true,
            id: true,
            organizationId: true,
            projectId: true,
            status: true,
            teamId: true,
          },
        },
      },
    })

  const trigger = await loadTrigger()

  if (!trigger) {
    return { kind: 'rejected', reason: 'trigger_not_found' }
  }
  const provenance = {
    launchRevision: trigger.launchRevision,
    visibilityRevision: triggerVisibilityRevision(trigger.config) ?? null,
  }

  if (!trigger.enabled || trigger.status !== 'active') {
    return { kind: 'rejected', reason: 'trigger_paused' }
  }

  // A ticket trigger has no thread to run in and no payload to run on: its
  // work starts when a person moves a ticket, in that ticket's own thread, as
  // a `ticket.work` run. A hand fire would be an ordinary run in the channel's
  // General thread acting as whoever fired it (docs/standards/ticket-work.md).
  if (isUntrustedInput(trigger.config)) return { kind: 'rejected', reason: 'untrusted_input_not_fireable' }
  if (trigger.type === 'webhook' && readRepositorySource(trigger.config)) {
    return { kind: 'rejected', reason: 'repository_webhook_not_fireable' }
  }
  if (trigger.type === 'webhook' && readSentryWebhookSettings(trigger.config)) {
    return { kind: 'rejected', reason: 'sentry_webhook_not_fireable' }
  }
  if (trigger.type === 'ticket_changed') {
    return { kind: 'rejected', reason: 'ticket_trigger_not_fireable' }
  }
  // A document trigger likewise: it wakes from a saved version, in that
  // document's own thread or its ticket's work thread, never by hand.
  if (trigger.type === 'document_changed') {
    return { kind: 'rejected', reason: 'document_trigger_not_fireable' }
  }
  // An internal event's trigger runs when its event happens, in the thread its
  // event opens, on the payload its source fires (docs/standards/internal-events.md).
  if (trigger.eventName) {
    return { kind: 'rejected', reason: 'internal_event_trigger_not_fireable' }
  }

  if (input.source === 'manual' && dedupeKey) {
    // A legacy key has no selected-team or actor proof. Keep it from starting a
    // second run after the upgrade, without returning its delivery to this caller.
    const refusedReplay = await prisma.agentTriggerDelivery.findFirst({ where: {
      triggerId: trigger.id,
      ...(admittedWhere ? { trigger: admittedWhere } : {}),
      OR: [{ dedupeKey, status: 'failed' }, ...(viewer ? [{ dedupeKey: `manual:${input.dedupeKey}` }] : [])],
    }, select: { id: true } })
    if (refusedReplay) return { kind: 'rejected', reason: 'manual_dispatch_failed' }
  }

  if (trigger.workflowInstallationId) {
    return dispatchWorkflowTrigger(prisma, {
      actorContext: input.actorContext,
      admittedWhere,
      dedupeKey,
      loadTrigger,
      payload: input.payload,
      prompt: input.prompt,
      source: input.source,
      inCallerTransaction: Boolean(input.transaction),
      trigger,
    })
  }

  if (!trigger.agentId || !trigger.agent) {
    return { kind: 'rejected', reason: 'agent_not_bound' }
  }
  const agentId = trigger.agentId
  const agent = trigger.agent

  if (!trigger.targetChannelId || !trigger.targetThreadId) {
    return { kind: 'rejected', reason: 'agent_not_bound' }
  }

  const thread = await prisma.thread.findUnique({
    where: { id: trigger.targetThreadId },
    select: {
      channelId: true,
      channel: {
        select: {
          organizationId: true,
        },
      },
      id: true,
    },
  })
  if (!thread) {
    return { kind: 'rejected', reason: 'agent_not_bound' }
  }
  if (thread.channelId !== trigger.targetChannelId) {
    return { kind: 'rejected', reason: 'agent_not_bound' }
  }

  const binding = await prisma.agentBinding.findFirst({
    where: {
      agentId,
      channelId: trigger.targetChannelId,
    },
    select: { id: true },
  })
  if (!binding) {
    return { kind: 'rejected', reason: 'agent_not_bound' }
  }

  // The target was checked above; the run happens where the trigger reports
  // (D1), read with the trigger, and the delivery records it.
  const threadTarget = {
    channelId: trigger.targetChannelId,
    organizationId: thread.channel.organizationId,
    threadId: triggerReportThreadId(trigger) ?? trigger.targetThreadId,
  }

  if (dedupeKey) {
    const existing = await loadExistingDeliveryRun(prisma, {
      dedupeKey,
      triggerId: input.triggerId,
      triggerWhere: admittedWhere,
    })

    if (existing) {
      if (input.source === 'manual' && existing.delivery.status === 'failed') {
        return { kind: 'rejected', reason: 'manual_dispatch_failed' }
      }
      return {
        kind: 'queued',
        delivery: mapTriggerDeliveryRecord({
          ...existing.delivery,
          run: existing.delivery.run,
        }),
        existing: true,
        runId: existing.runId ? parseRunId(existing.runId) : undefined,
        trigger: mapTriggerRecord(trigger),
      }
    }
  }

  const click = viewer && input.actorContext
    ? captureScheduledLaunchOrigin({ actorContext: input.actorContext, ledgerSigningConfigured: false })
    : undefined
  if (viewer && click?.kind !== 'captured') return { kind: 'rejected', reason: 'trigger_authority_changed' }
  const invokerOrigin = click?.kind === 'captured' ? click.launchOrigin : undefined
  const teamClick = invokerOrigin && triggerVisibilityOf(trigger) === 'team'
  const config = isJsonRecord(trigger.config) ? trigger.config : {}
  const payer = HumanAuthorizationOriginSchema.safeParse(config['authorizerOrigin'])
  const configurator = UserIdSchema.safeParse(config['authorUserId'])
  if (teamClick && (!payer.success || payer.data.organizationId !== invokerOrigin.organizationId
    || payer.data.teamId !== invokerOrigin.teamId)) return { kind: 'rejected', reason: 'trigger_authority_changed' }
  const actorContext = teamClick ? buildAgentActorContext({
    agentId, organizationId: agent.organizationId ?? threadTarget.organizationId,
    projectId: agent.projectId, teamId: agent.teamId ?? invokerOrigin.teamId,
    channelId: threadTarget.channelId, threadId: threadTarget.threadId, source: 'manual',
    ...(payer.success ? { authorizerOrigin: payer.data } : {}),
  }) : input.actorContext ??
    ({
      actor: {
        actorId: agentId,
        actorType: 'agent',
        roles: ['system'],
      },
      actionContext: {
        agentId: parseAgentId(agentId),
        channelId: parseChannelId(threadTarget.channelId),
        requestId: randomUUID(),
        sessionId: undefined,
        threadId: parseThreadId(threadTarget.threadId),
      },
      tenant: {
        organizationId: parseOrganizationId(
          agent.organizationId ?? threadTarget.organizationId,
        ),
        projectId: agent.projectId ? parseProjectId(agent.projectId) : undefined,
        teamId: agent.teamId ? parseTeamId(agent.teamId) : undefined,
      },
    })

  const manualAuthority = invokerOrigin ? {
    invokerOrigin, agentId, ...(configurator.success ? { configuredByUserId: configurator.data } : {}),
    ...(teamClick && payer.success ? { authorizerOrigin: payer.data } : {}),
  } : undefined
  const normalizedPayload = normalizePayload(input.payload)
  const content = buildTriggerPrompt({
    payload: input.payload,
    prompt: input.prompt,
    source: input.source,
    triggerType: trigger.type,
  })
  const scheduledTodo = prepareScheduledAgentTodoTrigger({
    config: trigger.config,
    triggerId: trigger.id,
  })

  try {
    const result = await dispatchTransaction(async (tx) => {
      await lockDispatchSlots(tx, [{ agentId, threadId: threadTarget.threadId }])
      await lockTriggerLaunchRevision(tx, trigger.id, trigger.launchRevision)
      const delivery = await tx.agentTriggerDelivery.create({
        data: {
          ...provenance,
          manualAuthority,
          payload: normalizedPayload,
          dedupeKey,
          runThreadId: threadTarget.threadId,
          source: input.source,
          status: 'pending',
          triggerId: trigger.id,
        },
        include: {
          run: {
            select: { id: true },
          },
        },
      })

      const message = await createSystemAuthoredMessage(tx, {
        content,
        // Follower decision: nobody. A kickoff is hidden from the feed
        // entirely, so there is no conversation here for anyone to follow —
        // the trigger fire replies top-level (see the `replyPlacement` note
        // below), and *that* reply is what a person can join.
        followedByUserIds: [],
        ...(scheduledTodo ? { metadata: scheduledTodo.metadata } : {}),
        // Internal kickoff, not a post a human made — see the matching
        // comment in `worker/src/control/trigger-run.ts`. `system` keeps the
        // row for audit and restart replay while excluding it from the
        // channel feed and later model context; the run still gets this
        // content as its prompt via `payload.messageId`, which ignores role.
        role: 'system',
        threadId: threadTarget.threadId,
      })

      // Same per-(agent, thread) claim as the worker's chat/trigger paths:
      // with a run already in flight the kickoff waits for its own follow-up.
      // The pending row keeps the delivery and its actor context together.
      const claim = await claimThreadRunOrPend(tx, {
        agentId,
        threadId: threadTarget.threadId,
        pending: {
          actorContext,
          channelId: threadTarget.channelId,
          // A trigger fire is automation, never a live human turn.
          interactive: false,
          messageId: message.id,
          triggerId: trigger.id,
          triggerDeliveryId: delivery.id,
          ...(scheduledTodo ? { todoTemplateId: scheduledTodo.todoTemplateId } : {}),
        },
      })

      let run: { id: string } | null = null
      if (claim === 'claimed') {
        run = await tx.run.create({
          data: {
            agentId,
            // A trigger fire is a standalone contribution to the room, not an
            // answer owed to the kickoff. Paired with the `system` message
            // above: threading under a hidden root would drop the reply out
            // of the channel entirely.
            replyPlacement: 'channel',
            status: 'pending',
            threadId: threadTarget.threadId,
            triggerId: trigger.id,
            triggerDeliveryId: delivery.id,
          },
        })

        const task = await tx.task.create({
          data: {
            agentId,
            organizationId: agent.organizationId ?? threadTarget.organizationId,
            purpose: content.slice(0, 200),
            runId: run.id,
            status: 'inbox',
          },
        })

        const queuePayload = {
          actorContext: {
            ...actorContext,
            actionContext: {
              ...actorContext.actionContext,
              agentId: parseAgentId(agentId),
              channelId: parseChannelId(threadTarget.channelId),
              taskId: parseTaskId(task.id),
              threadId: parseThreadId(threadTarget.threadId),
            },
          },
          agentId: parseAgentId(agentId),
          messageId: message.id,
          runId: parseRunId(run.id),
          taskId: parseTaskId(task.id),
          threadId: parseThreadId(threadTarget.threadId),
        }

        await enqueueRunExecution(tx, queuePayload, `run:${run.id}`)
      }

      // The fire itself is durably recorded in both outcomes: claimed (run
      // created above) or pended (pending marker + this delivered delivery;
      // the drain attaches the follow-up run).
      const completedDelivery = await tx.agentTriggerDelivery.update({
        where: { id: delivery.id },
        data: {
          deliveredAt: new Date(),
          status: 'delivered',
        },
        include: {
          run: {
            select: { id: true },
          },
        },
      })

      await commitTriggerFire(tx, trigger.id, admittedWhere)

      return { completedDelivery, run }
    })

    return {
      kind: 'queued',
      delivery: mapTriggerDeliveryRecord(result.completedDelivery),
      existing: false,
      runId: result.run ? parseRunId(result.run.id) : undefined,
      trigger: mapTriggerRecord(trigger),
    }
  } catch (error) {
    if (input.transaction) throw error
    if (error instanceof TriggerOperationChanged) return { kind: 'rejected', reason: 'trigger_not_found' }
    if (error instanceof StaleTriggerLaunchError) {
      return { kind: 'rejected', reason: admittedWhere ? 'trigger_not_found' : 'trigger_paused' }
    }
    if (
      dedupeKey &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      isTriggerDeliveryDedupeConflict(error)
    ) {
      const existing = await loadExistingDeliveryRun(prisma, {
        dedupeKey,
        triggerId: input.triggerId,
        triggerWhere: admittedWhere,
      })

      if (existing) {
        if (input.source === 'manual' && existing.delivery.status === 'failed') {
          return { kind: 'rejected', reason: 'manual_dispatch_failed' }
        }
        const latestTrigger = await loadTrigger()
        if (!latestTrigger) {
          return { kind: 'rejected', reason: 'trigger_not_found' }
        }

        return {
          kind: 'queued',
          delivery: mapTriggerDeliveryRecord({
            ...existing.delivery,
            run: existing.delivery.run,
          }),
          existing: true,
          runId: existing.runId ? parseRunId(existing.runId) : undefined,
          trigger: mapTriggerRecord(latestTrigger),
        }
      }
    }

    if (input.source === 'manual') {
      if (admittedWhere && !await loadTrigger()) return { kind: 'rejected', reason: 'trigger_not_found' }
      return recordManualTriggerDispatchFailure(prisma, {
        ...provenance, manualAuthority, admittedWhere, dedupeKey, error,
        payload: normalizedPayload, runThreadId: threadTarget.threadId, triggerId: trigger.id,
      })
    }
    // sp-webhook: persist a retryable failed delivery so the worker retry poller
    // can re-attempt with backoff, then surface the error to the caller.
    await recordTriggerDeliveryFailure(prisma, {
      ...provenance,
      dedupeKey,
      error,
      payload: normalizedPayload,
      // A connector-recovery retry stays in the conversation this occurrence was given.
      runThreadId: threadTarget.threadId,
      source: input.source,
      triggerId: trigger.id,
    })

    throw error
  }
}
