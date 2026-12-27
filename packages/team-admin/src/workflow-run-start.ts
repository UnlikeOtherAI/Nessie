import { selectedTeamIdOf, workflowInstallationInTeamWhere } from '@nessie/db'
import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import type { AuthorizedActionContext, WorkflowRunExecuteJobPayload } from '@nessie/schemas'

import {
  WORKFLOW_OVERLAP_SKIP_REASON,
  admitWorkflowRunUnderOverlap,
  parseWorkflowConcurrency,
  withWorkflowOverlapLock,
} from './workflow-concurrency.js'
import { resolveInstallationPinnedGraph, resolveInstallationSavedGraph } from './workflow-graph-pin.js'
import { recordManualStartDelivery } from './manual-trigger-delivery.js'
import {
  validateWorkflowRunReferences,
  type WorkflowRunReferenceInput,
} from './workflow-run-references.js'

export type WorkflowRunStartInput = WorkflowRunReferenceInput & {
  input?: Record<string, unknown>
  /** A designer test run: run the saved workflow, not the installed graph. Callers admit workflow admins only. */
  useSavedGraph?: boolean
}

export class WorkflowRunOverlapError extends Error {
  readonly code = 'WORKFLOW_RUN_OVERLAP_SKIPPED'

  constructor() {
    super(
      `Workflow run skipped: the installation's overlap policy is at capacity (${WORKFLOW_OVERLAP_SKIP_REASON})`,
    )
    this.name = 'WorkflowRunOverlapError'
  }
}

export const isManualWorkflowActor = (actor: AuthorizedActionContext): boolean =>
  actor.actor.actorType === 'user' && !actor.actionContext.agentCredentialId && !actor.actionContext.machinePurpose

/**
 * The manual-start action behind both the installation route and PA. The
 * queue row is written in the same transaction as the run, so either surface
 * has the same admission, graph pinning, reference checks, and recovery path.
 */
export const startWorkflowRunForActor = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  installationId: string,
  input: WorkflowRunStartInput,
  manualActionKey?: string,
) => {
  if (manualActionKey !== undefined && !isManualWorkflowActor(actorContext)) return null
  return withWorkflowOverlapLock(prisma, installationId, async (tx) => {
    const installation = await tx.workflowInstallation.findFirst({
      where: {
        id: installationId,
        organizationId: actorContext.tenant.organizationId,
        ...workflowInstallationInTeamWhere(selectedTeamIdOf(actorContext.tenant)),
        active: true,
        status: { in: ['active', 'draft'] },
      },
      select: { concurrency: true, id: true, organizationId: true },
    })
    if (!installation) return null

    await validateWorkflowRunReferences(tx, installation.organizationId, selectedTeamIdOf(actorContext.tenant), input)
    const references = {
      ...(input.parentRunId ? { parentRunId: input.parentRunId } : {}),
      ...(input.planId ? { planId: input.planId } : {}),
      ...(input.planStepId ? { planStepId: input.planStepId } : {}),
      ...(input.triggerId ? { triggerId: input.triggerId } : {}),
      ...(input.triggerDeliveryId ? { triggerDeliveryId: input.triggerDeliveryId } : {}),
    }
    const receipt = manualActionKey !== undefined
      ? await recordManualStartDelivery(tx, actorContext, { workflowInstallationId: installation.id }, {
        kind: 'workflow_start', subjectId: installation.id, actionKey: manualActionKey,
        ...(Object.keys(references).length ? { binding: { requestedReferences: references } } : {}),
      })
      : undefined
    if (receipt?.replay) {
      return tx.workflowRun.findFirstOrThrow({
        where: { installationId: installation.id, triggerDeliveryId: receipt.triggerDeliveryId,
          retriedFromWorkflowRunId: null },
      })
    }
    const admission = await admitWorkflowRunUnderOverlap(tx, {
      concurrency: parseWorkflowConcurrency(installation.concurrency),
      installationId: installation.id,
    })
    if (admission.kind === 'skip') throw new WorkflowRunOverlapError()

    const run = await tx.workflowRun.create({
      data: {
        installationId: installation.id,
        organizationId: installation.organizationId,
        graphSnapshot: input.useSavedGraph
          ? await resolveInstallationSavedGraph(tx, installation.id)
          : await resolveInstallationPinnedGraph(tx, installation.id),
        triggerId: receipt?.triggerId ?? input.triggerId,
        triggerDeliveryId: receipt?.triggerDeliveryId ?? input.triggerDeliveryId,
        parentRunId: receipt ? undefined : input.parentRunId,
        planId: receipt ? undefined : input.planId,
        planStepId: receipt ? undefined : input.planStepId,
        originChannelId: input.originChannelId,
        originThreadId: input.originThreadId,
        originMessageId: input.originMessageId,
        replyRootMessageId: input.replyRootMessageId,
        input: (input.input ?? {}) as Prisma.InputJsonValue,
        ...(admission.kind === 'withhold'
          ? { summary: `${WORKFLOW_OVERLAP_SKIP_REASON}:queued` }
          : {}),
        startedByActorType: actorContext.actor.actorType,
        startedByActorId: actorContext.actor.actorId,
        executionActorContext: actorContext as Prisma.InputJsonValue,
        admissionActorContext: actorContext as Prisma.InputJsonValue,
        executionAdmittedAt: admission.kind === 'admit' ? new Date() : null,
      },
    })

    if (admission.kind === 'admit') {
      const payload: WorkflowRunExecuteJobPayload = { actorContext, workflowRunId: run.id }
      await enqueueQueueJob(tx, {
        idempotencyKey: `workflow-run:start:${run.id}`,
        payload,
        topic: 'workflow.run.execute',
      })
    }
    return run
  })
}
