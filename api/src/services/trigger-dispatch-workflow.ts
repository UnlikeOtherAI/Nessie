import { randomUUID } from 'node:crypto'
import { isWorkflowInstallationRunnable } from './workflow-templates.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  triggerVisibilityRevision,
  type AgentTriggerType,
  type AuthorizedActionContext,
  type WorkflowRunExecuteJobPayload,
} from '@nessie/schemas'
import { admitWorkflowRunUnderOverlap, parseWorkflowConcurrency, withWorkflowOverlapLock,
  WORKFLOW_OVERLAP_SKIP_REASON, resolveInstallationPinnedGraph } from '@nessie/team-admin'
import { enqueueQueueJob, lockTriggerLaunchRevision, StaleTriggerLaunchError } from '@nessie/db'
import { commitTriggerFire, recordManualTriggerDispatchFailure } from './trigger-fire-commit.js'
import { TriggerOperationChanged } from './trigger-operation-scope.js'
import {
  type DispatchTriggerResult,
  isTriggerDeliveryDedupeConflict,
  loadExistingDeliveryRun,
  mapTriggerDeliveryRecord,
  mapTriggerRecord,
  normalizePayload,
} from './trigger-shared.js'

export const dispatchWorkflowTrigger = async (
  prisma: PrismaClient,
  input: {
    actorContext?: AuthorizedActionContext
    admittedWhere?: Prisma.AgentTriggerWhereInput | undefined
    dedupeKey?: string
    inCallerTransaction: boolean
    loadTrigger: () => Promise<
      Awaited<ReturnType<PrismaClient['agentTrigger']['findUnique']>>
    >
    payload?: unknown
    prompt?: string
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
        projectId: string | null
        status: 'active' | 'disabled' | 'draft' | 'paused'
        teamId: string | null
      } | null
    } & Parameters<typeof mapTriggerRecord>[0]
  },
): Promise<DispatchTriggerResult> => {
  const installation = input.trigger.workflowInstallation
  // W8: `paused` must actually pause. Anything but an unambiguous active
  // installation refuses to fire, through the same predicate the API uses —
  // the check was inlined here, so the two could disagree.
  if (!installation || !isWorkflowInstallationRunnable(installation)) {
    return { kind: 'rejected', reason: 'workflow_installation_not_ready' }
  }

  if (input.dedupeKey) {
    const existing = await loadExistingDeliveryRun(prisma, {
      dedupeKey: input.dedupeKey,
      triggerId: input.trigger.id,
      triggerWhere: input.admittedWhere,
    })
    if (input.source === 'manual' && existing?.delivery.status === 'failed') {
      return { kind: 'rejected', reason: 'manual_dispatch_failed' }
    }
    if (!existing && await prisma.agentTriggerDelivery.findFirst({
      where: { triggerId: input.trigger.id, dedupeKey: input.dedupeKey, status: 'skipped_overlap',
        ...(input.admittedWhere ? { trigger: input.admittedWhere } : {}) },
      select: { id: true },
    })) return { kind: 'rejected', reason: 'skipped_overlap' }
    if (existing?.workflowRunId) {
      return {
        kind: 'queued',
        delivery: mapTriggerDeliveryRecord({
          ...existing.delivery,
          run: existing.delivery.run,
        }),
        existing: true,
        trigger: mapTriggerRecord(input.trigger),
        workflowRunId: existing.workflowRunId,
      }
    }
  }

  const actorContext =
    input.actorContext ??
    ({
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
        sessionId: undefined,
      },
      tenant: {
        organizationId: parseOrganizationId(installation.organizationId),
        projectId: installation.projectId ? parseProjectId(installation.projectId) : undefined,
        teamId: installation.teamId ? parseTeamId(installation.teamId) : undefined,
      },
    })

  const normalizedPayload = normalizePayload(input.payload)
  const provenance = { launchRevision: input.trigger.launchRevision,
    visibilityRevision: triggerVisibilityRevision(input.trigger.config) ?? null }

  try {
    const result = await withWorkflowOverlapLock(prisma, installation.id, async (tx) => {
      await lockTriggerLaunchRevision(tx, input.trigger.id, input.trigger.launchRevision)
      const delivery = await tx.agentTriggerDelivery.create({
        data: {
          ...provenance,
          payload: normalizedPayload,
          dedupeKey: input.dedupeKey,
          source: input.source,
          status: 'pending',
          triggerId: input.trigger.id,
        },
        include: {
          run: {
            select: { id: true },
          },
        },
      })

      const current = await tx.workflowInstallation.findUnique({
        where: { id: installation.id }, select: { concurrency: true },
      })
      const admission = await admitWorkflowRunUnderOverlap(tx, {
        concurrency: parseWorkflowConcurrency(current?.concurrency), installationId: installation.id,
      })
      if (admission.kind === 'skip') {
        await tx.agentTriggerDelivery.update({ where: { id: delivery.id },
          data: { status: 'skipped_overlap', errorMessage: WORKFLOW_OVERLAP_SKIP_REASON } })
        await commitTriggerFire(tx, input.trigger.id, input.admittedWhere)
        return null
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
          ...(admission.kind === 'withhold' ? { summary: `${WORKFLOW_OVERLAP_SKIP_REASON}:queued` } : {}),
          startedByActorType: actorContext.actor.actorType,
          startedByActorId: actorContext.actor.actorId,
          executionActorContext: actorContext as Prisma.InputJsonValue,
          admissionActorContext: actorContext as Prisma.InputJsonValue,
          executionAdmittedAt: admission.kind === 'admit' ? new Date() : null,
        },
      })

      const jobPayload: WorkflowRunExecuteJobPayload = {
        actorContext,
        workflowRunId: workflowRun.id,
      }
      if (admission.kind === 'admit') await enqueueQueueJob(tx, {
        idempotencyKey: `workflow-run:start:${workflowRun.id}`,
        payload: jobPayload,
        topic: 'workflow.run.execute',
      })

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

      await commitTriggerFire(tx, input.trigger.id, input.admittedWhere)

      return { completedDelivery, workflowRun }
    })

    if (!result) return { kind: 'rejected', reason: 'skipped_overlap' }
    return {
      kind: 'queued',
      delivery: mapTriggerDeliveryRecord(result.completedDelivery),
      existing: false,
      trigger: mapTriggerRecord(input.trigger),
      workflowRunId: result.workflowRun.id,
    }
  } catch (error) {
    if (input.inCallerTransaction) throw error
    if (error instanceof TriggerOperationChanged) return { kind: 'rejected', reason: 'trigger_not_found' }
    if (error instanceof StaleTriggerLaunchError) {
      return { kind: 'rejected', reason: input.admittedWhere ? 'trigger_not_found' : 'trigger_paused' }
    }
    if (
      input.dedupeKey &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      isTriggerDeliveryDedupeConflict(error)
    ) {
      const existing = await loadExistingDeliveryRun(prisma, {
        dedupeKey: input.dedupeKey,
        triggerId: input.trigger.id,
        triggerWhere: input.admittedWhere,
      })
      if (input.source === 'manual' && existing?.delivery.status === 'failed') {
        return { kind: 'rejected', reason: 'manual_dispatch_failed' }
      }
      if (!existing && await prisma.agentTriggerDelivery.findFirst({
        where: { triggerId: input.trigger.id, dedupeKey: input.dedupeKey, status: 'skipped_overlap',
          ...(input.admittedWhere ? { trigger: input.admittedWhere } : {}) },
        select: { id: true },
      })) return { kind: 'rejected', reason: 'skipped_overlap' }
      if (existing?.workflowRunId) {
        const latestTrigger = await input.loadTrigger()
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
          trigger: mapTriggerRecord(latestTrigger),
          workflowRunId: existing.workflowRunId,
        }
      }
    }

    if (input.source === 'manual') {
      if (input.admittedWhere && !await input.loadTrigger()) return { kind: 'rejected', reason: 'trigger_not_found' }
      return recordManualTriggerDispatchFailure(prisma, {
        ...provenance, admittedWhere: input.admittedWhere, dedupeKey: input.dedupeKey, error,
        // A workflow runs in its own threads, not a trigger's conversation.
        payload: normalizedPayload, runThreadId: null, triggerId: input.trigger.id,
      })
    }
    throw error
  }
}
