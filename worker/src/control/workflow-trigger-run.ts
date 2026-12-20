import { triggerDeliveryDedupeWhere, StaleTriggerLaunchError } from '@nessie/db'
import { admitOpenEventDelivery, type OpenEventPublisher } from './open-event-publisher.js'
import { upsertDelivery } from './trigger-launch-delivery.js'
import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { isJsonRecord } from '@nessie/runtime'
import {
  type AgentTriggerType,
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type AuthorizedActionContext,
  type WorkflowRunExecuteJobPayload,
} from '@nessie/schemas'
import {
  WORKFLOW_OVERLAP_SKIP_REASON,
  admitWorkflowRunUnderOverlap,
  parseWorkflowConcurrency,
  resolveInstallationPinnedGraph,
  withWorkflowOverlapLock,
} from '@nessie/team-admin'
import { enqueueQueueJob } from '../queue.js'
import { recordDeliveryFailure } from './trigger-delivery-retry.js'
import {
  normalizePayload,
  type RetryContext,
  type TriggerFireSkipRecorder,
} from './trigger-run.js'
import { EMAIL_RECEIVED_EVENT_TYPE } from './comms-arrival-triggers.js'

// Workflow-installation triggers fire a WorkflowRun rather than a direct agent
// run, so they are not part of the per-(agent, thread) run serialization in
// trigger-run.ts. Split out of trigger-run.ts to keep both files under the
// 500-line cap; the shared fire-primitives stay there.
export const queueWorkflowTriggerRun = async (
  prisma: PrismaClient,
  input: {
    publisher?: OpenEventPublisher
    dedupeKey?: string
    /** See `TriggerFireSkipRecorder`: only the webhook dispatcher passes one. */
    onSkipped?: TriggerFireSkipRecorder
    payload: unknown
    retry?: RetryContext
    source: string
    trigger: {
      id: string
      launchRevision: string
      type: AgentTriggerType
      workflowInstallation: {
        active: boolean
        channelId: string | null
        id: string
        organizationId: string
        status: 'active' | 'disabled' | 'draft' | 'paused'
        projectId: string | null
        teamId: string | null
      }
    }
  },
): Promise<void> => {
  // Delivery retries bypass event dispatch. A workflow installation has no
  // personal mailbox authority and cannot inherit one from an event payload.
  if (isJsonRecord(input.payload) && input.payload['eventType'] === EMAIL_RECEIVED_EVENT_TYPE) return
  const installation = input.trigger.workflowInstallation
  // W8: `paused` must actually pause. Only an unambiguous active
  // installation fires — one lifecycle read, shared with the API.
  if (installation.status !== 'active' || !installation.active) {
    await input.onSkipped?.('workflow_installation_not_ready')
    return
  }

  const existingDelivery = input.dedupeKey
    ? await prisma.agentTriggerDelivery.findFirst({
        where: {
          ...triggerDeliveryDedupeWhere(input.dedupeKey),
          triggerId: input.trigger.id,
        },
        include: {
          workflowRuns: {
            select: { id: true },
            take: 1,
          },
        },
      })
    : null

  if (existingDelivery?.workflowRuns[0]?.id) {
    return
  }

  const actorContext: AuthorizedActionContext = {
    actor: {
      actorId: installation.id,
      actorType: 'service',
      roles: ['system'],
    },
    actionContext: {
      ...(installation.channelId
        ? { channelId: parseChannelId(installation.channelId) }
        : {}),
      purpose: `trigger:${input.trigger.type}`,
      requestId: randomUUID(),
      correlationId: `trigger:${input.trigger.id}`,
    },
    tenant: {
      organizationId: parseOrganizationId(installation.organizationId),
      projectId: installation.projectId ? parseProjectId(installation.projectId) : undefined,
      teamId: installation.teamId ? parseTeamId(installation.teamId) : undefined,
    },
  }

  const normalizedPayload = normalizePayload(input.payload)
  try {
    // W26: the overlap decision runs under the per-installation advisory
    // lock, so two fires landing together serialize on the active-run count.
    const skipped = await withWorkflowOverlapLock(prisma, installation.id, async (tx) => {
      // Dispatch may have waited behind another fire or an installation edit.
      const [current] = await tx.$queryRaw<{ concurrency: Prisma.JsonValue }[]>`
        SELECT concurrency FROM workflow_installations
        WHERE id = ${installation.id}::uuid AND active AND status = 'active'
          AND organization_id = ${installation.organizationId}::uuid
          AND team_id IS NOT DISTINCT FROM ${installation.teamId}::uuid
          AND project_id IS NOT DISTINCT FROM ${installation.projectId}::uuid
          AND channel_id IS NOT DISTINCT FROM ${installation.channelId}::uuid
        FOR SHARE
      `
      if (!current) return 'workflow_installation_not_ready' as const

      if (!await admitOpenEventDelivery(tx, input)) return 'trigger_paused' as const
      const delivery = await upsertDelivery(tx, {
        publisherJobId: input.publisher?.queueJobId,
        launchRevision: input.trigger.launchRevision,
        dedupeKey: input.dedupeKey,
        payload: normalizedPayload,
        retry: input.retry,
        // A workflow runs in its own threads, not a trigger's conversation.
        runThreadId: null,
        source: input.source,
        triggerId: input.trigger.id,
      })

      const admission = await admitWorkflowRunUnderOverlap(tx, {
        concurrency: parseWorkflowConcurrency(current.concurrency),
        installationId: installation.id,
      })

      if (admission.kind === 'skip') {
        // A silent skip is undiagnosable; the delivery records why nothing ran.
        await tx.agentTriggerDelivery.update({
          where: { id: delivery.id },
          data: {
            errorMessage: WORKFLOW_OVERLAP_SKIP_REASON,
            status: 'skipped_overlap',
          },
        })
        await tx.agentTrigger.update({
          where: { id: input.trigger.id },
          data: {
            lastFiredAt: new Date(),
          },
        })
        return
      }

      const pinnedGraph = await resolveInstallationPinnedGraph(tx, installation.id)

      const workflowRun = await tx.workflowRun.create({
        data: {
          installationId: installation.id,
          organizationId: installation.organizationId,
          // W4: freeze the installed graph this run executes from.
          graphSnapshot: pinnedGraph,
          triggerId: input.trigger.id,
          triggerDeliveryId: delivery.id,
          // W25: trigger fires originate in the installation's channel.
          originChannelId: installation.channelId,
          input: (input.payload && typeof input.payload === 'object' && !Array.isArray(input.payload)
            ? (input.payload as Record<string, unknown>)
            : { payload: input.payload ?? null }) as Prisma.InputJsonValue,
          // W26 `queue`: the run is recorded but withheld — no execute job —
          // until the active run's terminal transition releases the slot.
          ...(admission.kind === 'withhold'
            ? { summary: `${WORKFLOW_OVERLAP_SKIP_REASON}:queued` }
            : {}),
          startedByActorType: actorContext.actor.actorType,
          startedByActorId: actorContext.actor.actorId,
          executionActorContext: actorContext as Prisma.InputJsonValue,
          admissionActorContext: actorContext as Prisma.InputJsonValue,
          executionAdmittedAt: admission.kind === 'admit' ? new Date() : null,
        },
        select: { id: true },
      })

      if (admission.kind === 'admit') {
        const jobPayload: WorkflowRunExecuteJobPayload = {
          actorContext,
          workflowRunId: workflowRun.id,
        }
        await enqueueQueueJob(tx, {
          idempotencyKey: `workflow-run:start:${workflowRun.id}`,
          payload: jobPayload,
          topic: 'workflow.run.execute',
        })
      }

      await tx.agentTriggerDelivery.update({
        where: { id: delivery.id },
        data: {
          deliveredAt: new Date(),
          status: 'delivered',
        },
      })

      await tx.agentTrigger.update({
        where: { id: input.trigger.id },
        data: {
          lastFiredAt: new Date(),
        },
      })
    })
    if (skipped) await input.onSkipped?.(skipped)
  } catch (error) {
    if (error instanceof StaleTriggerLaunchError) {
      await input.onSkipped?.('trigger_paused')
      return
    }
    if (
      input.dedupeKey &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return
    }
    // sp-webhook: persist a retryable failed delivery (outside the rolled-back
    // tx) so the retry poller can re-attempt with backoff.
    await recordDeliveryFailure(prisma, {
      publisherJobId: input.publisher?.queueJobId,
      launchRevision: input.trigger.launchRevision,
      dedupeKey: input.dedupeKey,
      error,
      existingDeliveryId: input.retry?.reuseDeliveryId,
      retryLeaseUntil: input.retry?.retryLeaseUntil,
      payload: normalizedPayload,
      retryCount: input.retry?.retryCount ?? 0,
      source: input.source,
      triggerId: input.trigger.id,
    })
    throw error
  }
}
