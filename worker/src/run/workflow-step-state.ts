import { Prisma } from '@prisma/client'
import { WORKFLOW_STEP_SUSPEND_DEADLINE_MS } from '@nessie/db'

import { withTransaction, type PrismaLike } from './workflow-transaction.js'

export const mergeStepRunOutput = (
  existing: unknown,
  incoming: Record<string, unknown> | undefined,
): Record<string, unknown> => {
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    return {
      ...(existing as Record<string, unknown>),
      ...(incoming ?? {}),
    }
  }
  return incoming ?? {}
}

export type WorkflowStepFinishTransition = {
  continueWorkflow: boolean
  nextRunStatus: 'completed' | 'failed' | 'running'
  nextStepStatus: 'completed' | 'failed'
  workflowRunCompleted: boolean
}

export const computeWorkflowStepFinishTransition = (input: {
  remainingSteps: number
  success: boolean
}): WorkflowStepFinishTransition => {
  const nextStepStatus: 'completed' | 'failed' = input.success ? 'completed' : 'failed'
  const nextRunStatus: 'completed' | 'failed' | 'running' = !input.success
    ? 'failed'
    : input.remainingSteps > 0
      ? 'running'
      : 'completed'

  return {
    continueWorkflow: input.success && input.remainingSteps > 0,
    nextRunStatus,
    nextStepStatus,
    workflowRunCompleted: input.success && input.remainingSteps === 0,
  }
}

// W6 lease discipline: an actively-worked step (tool_call, the only kind the
// executor runs in-process today) is claimed with a lease and heartbeated while
// it works; a crash leaves an expired lease the reaper can reclaim. Suspended
// steps (agent_task, environment_launch) hold NO lease — they are waiting on an
// external continuation — and carry a deadline instead. The reaper sweeps
// either condition; a lease-only sweep would never reclaim the likeliest hangs.
export const WORKFLOW_STEP_LEASE_MS = 120_000
export const WORKFLOW_STEP_LEASE_HEARTBEAT_MS = 30_000
// The suspend deadline is owned by `@nessie/db` beside the mailbox delivery
// marker, which can start a still-pending step.
export { WORKFLOW_STEP_SUSPEND_DEADLINE_MS }

const normalizeTimeoutMs = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : null

// Renews the lease while the step is actively worked; guarded on the owner so a
// reclaimed step's heartbeat cannot steal the lease back from the reaper.
export const heartbeatWorkflowStepLease = async (
  prisma: PrismaLike,
  input: {
    leaseMs?: number
    ownerId: string
    stepRunId: string
  },
): Promise<boolean> => {
  const leaseMs = input.leaseMs ?? WORKFLOW_STEP_LEASE_MS
  const result = await prisma.workflowStepRun.updateMany({
    where: {
      id: input.stepRunId,
      leaseOwnerId: input.ownerId,
      leaseExpiresAt: { gt: new Date() },
      status: 'running',
      workflowRun: { status: 'running' },
    },
    data: { leaseExpiresAt: new Date(Date.now() + leaseMs) },
  })
  return result.count === 1
}

export const markWorkflowStepRunStarted = async (
  prisma: PrismaLike,
  input: {
    input?: Record<string, unknown>
    output?: Record<string, unknown>
    stepRunId: string
  },
): Promise<void> => {
  const now = new Date()
  const timeoutMs = normalizeTimeoutMs(input.input?.['timeoutMs'])
  await prisma.workflowStepRun.update({
    where: { id: input.stepRunId },
    data: {
      status: 'running',
      startedAt: now,
      ...(timeoutMs !== null ? { deadlineAt: new Date(now.getTime() + timeoutMs) } : {}),
      ...(input.input ? { input: input.input as Prisma.InputJsonValue } : {}),
      ...(input.output ? { output: input.output as Prisma.InputJsonValue } : {}),
    },
  })
}

export const claimWorkflowToolStep = async (
  prisma: PrismaLike,
  input: {
    input: Record<string, unknown>
    ownerId: string
    output: Record<string, unknown>
    stepRunId: string
    workflowRunId: string
  },
): Promise<boolean> => {
  const now = new Date()
  const timeoutMs = normalizeTimeoutMs(input.input['timeoutMs'])
  const claimed = await prisma.workflowStepRun.updateMany({
    where: {
      id: input.stepRunId,
      workflowRunId: input.workflowRunId,
      workflowRun: { status: 'running' },
      stepType: { in: ['tool', 'tool_call'] },
      status: 'pending',
      leaseOwnerId: null,
    },
    data: {
      status: 'running',
      startedAt: now,
      leaseOwnerId: input.ownerId,
      leaseExpiresAt: new Date(now.getTime() + WORKFLOW_STEP_LEASE_MS),
      ...(timeoutMs !== null ? { deadlineAt: new Date(now.getTime() + timeoutMs) } : {}),
      input: input.input as Prisma.InputJsonValue,
      output: input.output as Prisma.InputJsonValue,
    },
  })
  return claimed.count === 1
}

export const markWorkflowStepRunQueued = async (
  prisma: PrismaLike,
  input: {
    input?: Record<string, unknown>
    output?: Record<string, unknown>
    workflowRunId?: string | null
    workflowStepRunId?: string | null
  },
): Promise<void> => {
  if (!input.workflowRunId || !input.workflowStepRunId) {
    return
  }

  const workflowRunId = input.workflowRunId
  const workflowStepRunId = input.workflowStepRunId

  await withTransaction(prisma, async (tx) => {
    const now = new Date()
    const existingRun = await tx.workflowRun.findUnique({
      where: { id: workflowRunId },
      select: { startedAt: true },
    })

    const timeoutMs = normalizeTimeoutMs(input.input?.['timeoutMs'])
    await tx.workflowStepRun.update({
      where: { id: workflowStepRunId },
      data: {
        status: 'running',
        startedAt: now,
        // Suspended step: no worker is working it, so any lease is cleared and
        // the reaper watches its deadline instead (default 24h; a step-level
        // timeoutMs overrides).
        leaseOwnerId: null,
        leaseExpiresAt: null,
        deadlineAt: new Date(now.getTime() + (timeoutMs ?? WORKFLOW_STEP_SUSPEND_DEADLINE_MS)),
        ...(input.input ? { input: input.input as Prisma.InputJsonValue } : {}),
        ...(input.output ? { output: input.output as Prisma.InputJsonValue } : {}),
      },
    })
    await tx.workflowRun.update({
      where: { id: workflowRunId },
      data: {
        status: 'running',
        ...(existingRun?.startedAt ? {} : { startedAt: now }),
      },
    })
  })
}

export const attachWorkflowStepRunArtifacts = async (
  prisma: PrismaLike,
  input: {
    output: Record<string, unknown>
    stepRunId: string
  },
): Promise<void> => {
  const existing = await prisma.workflowStepRun.findUnique({
    where: { id: input.stepRunId },
    select: { output: true },
  })

  const nextOutput =
    existing?.output && typeof existing.output === 'object' && !Array.isArray(existing.output)
      ? {
          ...(existing.output as Record<string, unknown>),
          ...input.output,
        }
      : input.output

  await prisma.workflowStepRun.update({
    where: { id: input.stepRunId },
    data: {
      output: nextOutput as Prisma.InputJsonValue,
    },
  })
}

export type WorkflowStepFinishResult = {
  applied: boolean
  continueWorkflow: boolean
  workflowRunCompleted: boolean
}

const NO_OP_STEP_FINISH: WorkflowStepFinishResult = {
  applied: false,
  continueWorkflow: false,
  workflowRunCompleted: false,
}

type WorkflowStepFence =
  | { ownerId: string }
  | { expired: 'deadline' | 'lease'; at: Date }

export const markWorkflowStepRunFinished = async (
  prisma: PrismaLike,
  input: {
    fence?: WorkflowStepFence
    output?: Record<string, unknown>
    stepRunId?: string | null
    success: boolean
    summary?: string
    workflowRunId?: string | null
  },
): Promise<WorkflowStepFinishResult> => {
  if (!input.workflowRunId || !input.stepRunId) {
    return NO_OP_STEP_FINISH
  }
  const workflowRunId = input.workflowRunId
  const stepRunId = input.stepRunId

  return withTransaction(prisma, async (tx) => {
    if (input.fence) {
      // Keep the run-before-step lock order used by terminalization.
      const active = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM workflow_runs
        WHERE id = ${workflowRunId}::uuid AND status IN ('pending', 'running')
        FOR UPDATE
      `
      if (!active.length) return NO_OP_STEP_FINISH

      const now = new Date()
      const fence = input.fence
      const eligibility: Prisma.WorkflowStepRunWhereInput = 'ownerId' in fence
        ? { leaseOwnerId: fence.ownerId, leaseExpiresAt: { gt: now } }
        : fence.expired === 'lease'
          ? { leaseExpiresAt: { equals: fence.at, lte: now } }
          : { deadlineAt: { equals: fence.at, lte: now } }
      const step = await tx.workflowStepRun.updateMany({
        where: { id: stepRunId, workflowRunId, status: 'running', ...eligibility },
        data: { status: 'running' },
      })
      if (step.count === 0) return NO_OP_STEP_FINISH
    }
    const existing = await tx.workflowStepRun.findUnique({
      where: { id: stepRunId, ...(input.fence ? {} : { leaseOwnerId: null }) },
      select: {
        output: true,
        workflowRunId: true,
      },
    })
    if (!existing || existing.workflowRunId !== workflowRunId) {
      return NO_OP_STEP_FINISH
    }

    const mergedOutput = mergeStepRunOutput(existing.output, input.output)

    const remainingBeforeUpdate = await tx.workflowStepRun.count({
      where: {
        workflowRunId,
        id: { not: stepRunId },
        status: {
          in: ['pending', 'running', 'blocked'],
        },
      },
    })

    const transition = computeWorkflowStepFinishTransition({
      remainingSteps: remainingBeforeUpdate,
      success: input.success,
    })

    // Guarded on a non-terminal run status: a cancelled run (or one already
    // terminalized by a sibling step failure) is not resurrected by a late
    // child completion. The step row is left untouched in that case — it was
    // already moved to its final state by whichever transition won.
    const runUpdate = await tx.workflowRun.updateMany({
      where: {
        id: workflowRunId,
        status: { in: ['pending', 'running'] },
      },
      data: {
        status: transition.nextRunStatus,
        summary: input.summary,
        ...(transition.nextRunStatus === 'completed' || transition.nextRunStatus === 'failed'
          ? { finishedAt: new Date() }
          : {}),
      },
    })
    if (runUpdate.count === 0) {
      return NO_OP_STEP_FINISH
    }

    await tx.workflowStepRun.update({
      where: { id: stepRunId },
      data: {
        status: transition.nextStepStatus,
        output: mergedOutput as Prisma.InputJsonValue,
        errorMessage: input.success ? null : input.summary,
        finishedAt: new Date(),
        leaseOwnerId: null,
        leaseExpiresAt: null,
        deadlineAt: null,
      },
    })

    // A failed step terminalizes the run: anything still pending or blocked
    // is never going to execute, so mark it skipped rather than leaving it
    // reading as "still coming".
    if (transition.nextRunStatus === 'failed') {
      await tx.workflowStepRun.updateMany({
        where: {
          workflowRunId,
          status: { in: ['pending', 'blocked'] },
        },
        data: {
          status: 'skipped',
          finishedAt: new Date(),
        },
      })
    }

    return {
      applied: true,
      continueWorkflow: transition.continueWorkflow,
      workflowRunCompleted: transition.workflowRunCompleted,
    }
  })
}
