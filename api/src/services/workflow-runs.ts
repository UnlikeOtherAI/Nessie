import { selectedTeamIdOf, workflowInstallationInTeamWhere } from '@nessie/db'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  loadWorkflowExecutionActorContext,
  WORKFLOW_OVERLAP_SKIP_REASON,
  admitWorkflowRunUnderOverlap,
  collectWorkflowTaintedRefs,
  isManualWorkflowActor,
  parseWorkflowConcurrency,
  redactWorkflowSecretValues,
  recordManualStartDelivery,
  resolveInstallationPinnedGraph,
  startWorkflowRunForActor,
  withWorkflowOverlapLock,
} from '@nessie/team-admin'
import { buildPage, decodeKeysetCursor, resolvePageLimit, type PaginationDirection } from '@nessie/schemas'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { WorkflowRunExecuteJobPayload } from '@nessie/schemas'

import type { WorkflowRunRecord, WorkflowStepRunRecord } from '../contracts/workflows.js'
import { enqueueQueueJob } from '@nessie/db'
import {
  mapWorkflowRun,
  mapWorkflowStepRun,
  type WorkflowListPage,
  type WorkflowRunRow,
} from './workflow-records.js'
import { WorkflowActionError } from './workflow-validation.js'

// The workflow run record itself: the two entrypoints that create one under
// the installation's overlap policy (start, retry) and the two reads. Operator
// interventions on a live run live in workflow-run-controls.ts.

export const createWorkflowRun = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  installationId: string,
  input: {
    input?: Record<string, unknown>
    originChannelId?: string
    originMessageId?: string
    originThreadId?: string
    parentRunId?: string
    planId?: string
    planStepId?: string
    replyRootMessageId?: string
    triggerDeliveryId?: string
    triggerId?: string
    useSavedGraph?: boolean
  },
  manualActionKey?: string,
): Promise<WorkflowRunRecord | null> => {
  const result = await startWorkflowRunForActor(prisma, actorContext, installationId, input, manualActionKey)
  return result ? mapWorkflowRun(result) : null
}

export const listWorkflowRuns = async (
  prisma: PrismaClient,
  organizationId: string,
  input: {
    countOnly?: boolean
    cursor?: string
    direction?: PaginationDirection
    installationId?: string
    // W19: entitlement fragment over the run's installation; undefined means
    // "no additional filter" (owners/admins).
    installationWhere?: Prisma.WorkflowInstallationWhereInput
    limit?: number
    status?: 'cancelled' | 'completed' | 'failed' | 'pending' | 'running'
  },
): Promise<WorkflowListPage<WorkflowRunRecord>> => {
  // List view omits the large `input`/`output` Json blobs; they are only
  // fetched by the single-run GET. The contract still requires them, so the
  // list mapper substitutes empty objects.
  const limit = resolvePageLimit(input.limit)
  const where: Prisma.WorkflowRunWhereInput = {
    organizationId,
    ...(input.installationId ? { installationId: input.installationId } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.installationWhere ? { installation: input.installationWhere } : {}),
  }
  const total = await prisma.workflowRun.count({ where })
  if (input.countOnly) return { data: [], meta: { total, hasMore: false, nextCursor: null, prevCursor: null } }

  const parsed = decodeKeysetCursor(input.cursor)
  const backwards = input.direction === 'backward'
  if (parsed) {
    const existingAnd = where.AND
    where.AND = [
      ...(Array.isArray(existingAnd) ? existingAnd : existingAnd ? [existingAnd] : []),
      {
        OR: [
          { createdAt: { [backwards ? 'gt' : 'lt']: parsed.createdAt } },
          { createdAt: parsed.createdAt, id: { [backwards ? 'gt' : 'lt']: parsed.id } },
        ],
      },
    ]
  }

  const runs = await prisma.workflowRun.findMany({
    where,
    orderBy: backwards
      ? [{ createdAt: 'asc' }, { id: 'asc' }]
      : [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    select: {
      id: true,
      installationId: true,
      organizationId: true,
      triggerId: true,
      triggerDeliveryId: true,
      parentRunId: true,
      retriedFromWorkflowRunId: true,
      originChannelId: true,
      originMessageId: true,
      originThreadId: true,
      replyRootMessageId: true,
      planId: true,
      planStepId: true,
      status: true,
      summary: true,
      errorMessage: true,
      startedByActorType: true,
      startedByActorId: true,
      startedAt: true,
      finishedAt: true,
      createdAt: true,
      updatedAt: true,
    },
  })

  const page = buildPage({ direction: input.direction, hasCursor: Boolean(parsed), limit, rows: runs, total })
  return {
    data: page.data.map((run) => mapWorkflowRun({ ...run, input: {}, output: {} })),
    meta: page.meta,
  }
}

type WorkflowRunStatusValue = 'cancelled' | 'completed' | 'failed' | 'pending' | 'running'
type WorkflowStepRunStatusValue =
  | 'blocked'
  | 'completed'
  | 'failed'
  | 'pending'
  | 'running'
  | 'skipped'

export const isTerminalWorkflowRunStatus = (status: WorkflowRunStatusValue): boolean =>
  status === 'cancelled' || status === 'completed' || status === 'failed'

export const isActiveWorkflowRunStatus = (status: WorkflowRunStatusValue): boolean =>
  status === 'pending' || status === 'running'

export const canRetryWorkflowRun = (status: WorkflowRunStatusValue): boolean =>
  isTerminalWorkflowRunStatus(status)

export const canSkipWorkflowStepRun = (input: {
  runStatus: WorkflowRunStatusValue
  stepStatus: WorkflowStepRunStatusValue
}): boolean =>
  isActiveWorkflowRunStatus(input.runStatus) &&
  (input.stepStatus === 'pending' || input.stepStatus === 'blocked')

export const canBlockWorkflowStepRun = (input: {
  runStatus: WorkflowRunStatusValue
  stepStatus: WorkflowStepRunStatusValue
}): boolean => isActiveWorkflowRunStatus(input.runStatus) && input.stepStatus === 'pending'

export const canUnblockWorkflowStepRun = (input: {
  runStatus: WorkflowRunStatusValue
  stepStatus: WorkflowStepRunStatusValue
}): boolean => isActiveWorkflowRunStatus(input.runStatus) && input.stepStatus === 'blocked'

export const retryWorkflowRun = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  workflowRunId: string,
  input: {
    reason?: string
    recovery?: boolean
    executionActorContext?: AuthorizedActionContext
    manualActionKey?: string
  } = {},
): Promise<WorkflowRunRecord | null> => {
  const manualActionKey = input.recovery ? undefined : input.manualActionKey
  if (manualActionKey !== undefined && !isManualWorkflowActor(actorContext)) return null
  // The overlap lock keys on the installation, so resolve it first (the
  // authoritative re-read happens inside the transaction below).
  const runInstallation = await prisma.workflowRun.findFirst({
    where: {
      id: workflowRunId,
      organizationId: actorContext.tenant.organizationId,
      installation: workflowInstallationInTeamWhere(selectedTeamIdOf(actorContext.tenant)),
    },
    select: { installationId: true },
  })
  if (!runInstallation) {
    return null
  }

  const result = await withWorkflowOverlapLock(prisma, runInstallation.installationId, async (tx) => {
    const existing = await tx.workflowRun.findFirst({
      where: {
        id: workflowRunId,
        organizationId: actorContext.tenant.organizationId,
        installation: workflowInstallationInTeamWhere(selectedTeamIdOf(actorContext.tenant)),
      },
      select: {
        id: true,
        status: true,
        input: true,
        installationId: true,
        originChannelId: true,
        graphSnapshot: true,
        parentRunId: true,
        planId: true,
        planStepId: true,
        originMessageId: true,
        originThreadId: true,
        replyRootMessageId: true,
        startedByActorId: true,
        startedByActorType: true,
        triggerDeliveryId: true,
        triggerId: true,
      },
    })
    if (!existing) {
      return null
    }
    if (input.recovery) {
      if (await tx.workflowStepRun.count({ where: { workflowRunId: existing.id } })) {
        throw new WorkflowActionError('WORKFLOW_RUN_NOT_TERMINAL',
          'Automatic identity recovery cannot replay a workflow that already executed steps')
      }
      // Automatic repair of the old operator/start-identity defect is itself
      // idempotent under the same installation lock as every other admission.
      const recovered = await tx.workflowRun.findFirst({
        where: { retriedFromWorkflowRunId: existing.id },
        orderBy: { createdAt: 'asc' },
      })
      if (recovered) return recovered
    }
    if (!canRetryWorkflowRun(existing.status)) {
      throw new WorkflowActionError(
        'WORKFLOW_RUN_NOT_TERMINAL',
        'Only terminal workflow runs can be retried',
      )
    }

    const installation = await tx.workflowInstallation.findFirst({
      where: {
        id: existing.installationId,
        organizationId: actorContext.tenant.organizationId,
        ...workflowInstallationInTeamWhere(selectedTeamIdOf(actorContext.tenant)),
        active: true,
        status: { in: ['active', 'draft'] },
      },
      select: { concurrency: true, id: true, organizationId: true },
    })
    if (!installation) {
      throw new WorkflowActionError(
        'WORKFLOW_INSTALLATION_INACTIVE',
        'Workflow installation is inactive and cannot accept retries',
      )
    }

    const receipt = manualActionKey !== undefined
      ? await recordManualStartDelivery(tx, actorContext, { workflowInstallationId: installation.id }, {
        kind: 'workflow_retry', subjectId: existing.id, actionKey: manualActionKey,
      })
      : undefined
    if (receipt?.replay) {
      return tx.workflowRun.findFirstOrThrow({
        where: { installationId: installation.id, triggerDeliveryId: receipt.triggerDeliveryId,
          retriedFromWorkflowRunId: existing.id },
      })
    }

    // W26: a retry is a new run and takes the same overlap admission as any
    // other entrypoint.
    const admission = await admitWorkflowRunUnderOverlap(tx, {
      concurrency: parseWorkflowConcurrency(installation.concurrency),
      installationId: installation.id,
    })
    if (admission.kind === 'skip') {
      throw new WorkflowActionError(
        'WORKFLOW_RUN_OVERLAP_SKIPPED',
        `Workflow run retry skipped: the installation's overlap policy is at capacity (${WORKFLOW_OVERLAP_SKIP_REASON})`,
      )
    }

    const summary = input.reason?.trim() || `Retry of workflow run ${existing.id}`
    const executionContext = await loadWorkflowExecutionActorContext(tx, existing.id)
    const recoveredContext = input.recovery ? input.executionActorContext : undefined
    if (recoveredContext && (recoveredContext.actor.actorId !== executionContext.actor.actorId
      || recoveredContext.actor.actorType !== executionContext.actor.actorType
      || recoveredContext.tenant.organizationId !== executionContext.tenant.organizationId)) {
      throw new WorkflowActionError('WORKFLOW_RUN_NOT_TERMINAL', 'Recovery cannot substitute workflow execution authority')
    }

    const run = await tx.workflowRun.create({
      data: {
        installationId: installation.id,
        organizationId: installation.organizationId,
        triggerId: receipt?.triggerId ?? existing.triggerId,
        triggerDeliveryId: receipt?.triggerDeliveryId ?? existing.triggerDeliveryId,
        retriedFromWorkflowRunId: existing.id,
        parentRunId: receipt ? null : existing.parentRunId,
        planId: receipt ? null : existing.planId,
        planStepId: receipt ? null : existing.planStepId,
        // W25: a retry answers the same origin as the run it replaces.
        originChannelId: existing.originChannelId,
        originThreadId: existing.originThreadId,
        originMessageId: existing.originMessageId,
        replyRootMessageId: existing.replyRootMessageId,
        // A retry runs what that run ran. For an ordinary run that is the
        // installed graph; for a designer test run it is the graph under test.
        graphSnapshot: existing.graphSnapshot
          ? existing.graphSnapshot as Prisma.InputJsonValue
          : await resolveInstallationPinnedGraph(tx, installation.id),
        input: (existing.input ?? {}) as Prisma.InputJsonValue,
        summary: admission.kind === 'withhold'
          ? `${WORKFLOW_OVERLAP_SKIP_REASON}:queued`
          : summary,
        // W27: the retry must not rewrite history — the run keeps its
        // original starter; the retrying actor is recorded alongside.
        startedByActorType: existing.startedByActorType,
        startedByActorId: existing.startedByActorId,
        executionActorContext: (recoveredContext ?? executionContext) as Prisma.InputJsonValue,
        admissionActorContext: actorContext as Prisma.InputJsonValue,
        executionAdmittedAt: admission.kind === 'admit' ? new Date() : null,
        retriedByActorType: actorContext.actor.actorType,
        retriedByActorId: actorContext.actor.actorId,
        retriedAt: new Date(),
      },
    })

    if (admission.kind === 'admit') {
      const payload: WorkflowRunExecuteJobPayload = {
        actorContext: recoveredContext ?? executionContext,
        workflowRunId: run.id,
      }
      await enqueueQueueJob(tx, {
        idempotencyKey: `workflow-run:start:${run.id}`,
        payload,
        topic: 'workflow.run.execute',
      })
    }

    return run
  })

  return result ? mapWorkflowRun(result) : null
}

export const getWorkflowRun = async (
  prisma: PrismaClient,
  organizationId: string,
  workflowRunId: string,
): Promise<{ run: WorkflowRunRecord; steps: WorkflowStepRunRecord[] } | null> => {
  const run = await prisma.workflowRun.findFirst({
    where: {
      id: workflowRunId,
      organizationId,
    },
    include: {
      installation: {
        select: {
          resolvedBindings: true,
          workflowTemplate: { select: { bindingSchema: true } },
        },
      },
    },
  })
  if (!run) {
    return null
  }

  const steps = await prisma.workflowStepRun.findMany({
    where: {
      workflowRunId,
    },
    include: {
      environmentInstance: {
        select: { id: true },
      },
    },
    orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
  })

  // W0 sinks 1+4: run JSON and persisted step artifacts (the §5 sample the
  // designer/replay reads) are redacted server-side. The boundary is the
  // response mapper, not the admin, so pre-boundary rows that already hold a
  // ref in `WorkflowStepRun.input` are covered too.
  const taintedRefs = collectWorkflowTaintedRefs(run.installation.resolvedBindings)
  const redactedRun: WorkflowRunRow = {
    ...run,
    input: redactWorkflowSecretValues(run.input, taintedRefs),
    output: redactWorkflowSecretValues(run.output, taintedRefs),
  }

  return {
    run: mapWorkflowRun(redactedRun),
    steps: steps.map((step) =>
      mapWorkflowStepRun({
        ...step,
        input: redactWorkflowSecretValues(step.input, taintedRefs),
        output: redactWorkflowSecretValues(step.output, taintedRefs),
      }),
    ),
  }
}
