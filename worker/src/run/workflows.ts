import { Prisma, type PrismaClient } from '@prisma/client'
import { withTransaction, type PrismaLike } from './workflow-transaction.js'

type WorkflowStepDefinition = {
  id: string
  input?: Record<string, unknown>
  title?: string
  type: string
  // W16: step-level predicate.
  when?: string
}

type WorkflowGraph = {
  steps: WorkflowStepDefinition[]
}

const normalizeJsonInput = (value: Record<string, unknown> | undefined): Prisma.InputJsonValue =>
  (value ?? {}) as Prisma.InputJsonValue

export const ensureWorkflowStepRuns = async (
  prisma: PrismaLike,
  input: {
    steps: WorkflowGraph['steps']
    workflowRunId: string
  },
): Promise<{ alreadyMaterialized: boolean }> =>
  withTransaction(prisma, async (tx) => {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(
        hashtext(${input.workflowRunId}),
        hashtext('workflow_steps')
      )
    `

    const existing = await tx.workflowStepRun.findMany({
      where: { workflowRunId: input.workflowRunId },
      select: { sequence: true, stepKey: true },
    })
    const existingBySequence = new Set(existing.map((entry) => `${entry.sequence}:${entry.stepKey}`))

    for (const [index, step] of input.steps.entries()) {
      const key = `${index}:${step.id}`
      if (existingBySequence.has(key)) {
        continue
      }

      await tx.workflowStepRun.create({
        data: {
          workflowRunId: input.workflowRunId,
          stepKey: step.id,
          stepType: step.type,
          title: (step.title?.trim() || step.id).slice(0, 120),
          sequence: index,
          status: 'pending',
          input: normalizeJsonInput(step.input),
        },
      })
    }

    return { alreadyMaterialized: existing.length > 0 }
  })

// Repairs a drifted run snapshot in place, under the same advisory lock
// ensureWorkflowStepRuns takes, so a repair cannot interleave with step-row
// creation. Used when a run's frozen graph no longer matches its materialized
// step rows — possible only for runs snapshotted while suspended by the
// backfill migration (pre-snapshot rows executing from the live template have
// graph_snapshot NULL and take the fallback path, never this one).
export const reconcileWorkflowRunGraphSnapshot = async (
  prisma: PrismaLike,
  input: {
    graph: WorkflowGraph
    workflowRunId: string
  },
): Promise<void> =>
  withTransaction(prisma, async (tx) => {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(
        hashtext(${input.workflowRunId}),
        hashtext('workflow_steps')
      )
    `

    const stepRuns = await tx.workflowStepRun.findMany({
      where: { workflowRunId: input.workflowRunId },
      orderBy: { sequence: 'asc' },
      select: { id: true, sequence: true },
    })

    await tx.workflowRun.update({
      where: { id: input.workflowRunId },
      data: { graphSnapshot: input.graph as unknown as Prisma.InputJsonValue },
    })

    // Step rows keep their sequence slots so execution order is untouched;
    // only identity (key/type/title) is re-derived from the drifted template
    // they were actually materialized from.
    for (const stepRun of stepRuns) {
      const step = input.graph.steps[stepRun.sequence]
      if (!step) {
        continue
      }
      await tx.workflowStepRun.update({
        where: { id: stepRun.id },
        data: {
          stepKey: step.id,
          stepType: step.type,
          title: (step.title?.trim() || step.id).slice(0, 120),
        },
      })
    }
  })

export const loadWorkflowGraph = async (
  prisma: PrismaLike,
  workflowRunId: string,
): Promise<{
  graph: WorkflowGraph
  installation: {
    channelId: string | null
    concurrency: unknown
    config: unknown
    id: string
    pinnedGraphJson: unknown
    projectId: string | null
    resolvedBindings: unknown
    teamId: string | null
    workflowTemplateId: string
    workflowTemplateVersion: number
    workflowTemplate: { name?: string | null } | null
  }
  run: {
    attempt: number
    id: string
    installationId: string
    input: unknown
    organizationId: string
    originChannelId: string | null
    originMessageId: string | null
    originThreadId: string | null
    replyRootMessageId: string | null
    startedByActorId: string
    startedByActorType: string
    status: 'cancelled' | 'completed' | 'failed' | 'pending' | 'running'
  }
} | null> => {
  const workflowRun = await prisma.workflowRun.findUnique({
    where: { id: workflowRunId },
    select: {
      attempt: true,
      id: true,
      graphSnapshot: true,
      installationId: true,
      input: true,
      organizationId: true,
      originChannelId: true,
      originMessageId: true,
      originThreadId: true,
      replyRootMessageId: true,
      startedByActorId: true,
      startedByActorType: true,
      status: true,
      installation: {
        select: {
          channelId: true,
          concurrency: true,
          config: true,
          id: true,
          pinnedGraphJson: true,
          projectId: true,
          resolvedBindings: true,
          teamId: true,
          workflowTemplateId: true,
          workflowTemplateVersion: true,
          workflowTemplate: {
            select: {
              graphJson: true,
              name: true,
            },
          },
        },
      },
    },
  })

  if (!workflowRun) {
    return null
  }

  // A run executes the graph snapshot frozen at its creation, so a template
  // edit mid-flight cannot rewrite what it runs. Rows created before snapshots
  // existed (graph_snapshot NULL) fall back to the template's current graph —
  // that is the graph they have been executing against all along.
  const snapshotCandidate = workflowRun.graphSnapshot ?? workflowRun.installation.workflowTemplate.graphJson
  const graphJson =
    snapshotCandidate &&
    typeof snapshotCandidate === 'object' &&
    !Array.isArray(snapshotCandidate)
      ? snapshotCandidate
      : {}

  const rawSteps = (graphJson as Record<string, unknown>)['steps']
  const steps: unknown[] = Array.isArray(rawSteps) ? rawSteps : []
  const graph: WorkflowGraph = {
    steps: steps
      .map((step): WorkflowStepDefinition | null => {
        if (!step || typeof step !== 'object' || Array.isArray(step)) {
          return null
        }
        const record = step as Record<string, unknown>
        if (typeof record['id'] !== 'string' || typeof record['type'] !== 'string') {
          return null
        }
        return {
          id: record['id'],
          type: record['type'],
          title: typeof record['title'] === 'string' ? record['title'] : undefined,
          when: typeof record['when'] === 'string' ? record['when'] : undefined,
          input:
            record['input'] && typeof record['input'] === 'object' && !Array.isArray(record['input'])
              ? (record['input'] as Record<string, unknown>)
              : undefined,
        }
      })
      .filter((step): step is WorkflowStepDefinition => step !== null),
  }

  return {
    graph,
    installation: {
      channelId: workflowRun.installation.channelId,
      concurrency: workflowRun.installation.concurrency,
      config: workflowRun.installation.config,
      id: workflowRun.installation.id,
      pinnedGraphJson: workflowRun.installation.pinnedGraphJson,
      projectId: workflowRun.installation.projectId,
      resolvedBindings: workflowRun.installation.resolvedBindings,
      teamId: workflowRun.installation.teamId,
      workflowTemplateId: workflowRun.installation.workflowTemplateId,
      workflowTemplateVersion: workflowRun.installation.workflowTemplateVersion,
      workflowTemplate: { name: workflowRun.installation.workflowTemplate.name },
    },
    run: {
      attempt: workflowRun.attempt,
      id: workflowRun.id,
      installationId: workflowRun.installationId,
      input: workflowRun.input,
      organizationId: workflowRun.organizationId,
      originChannelId: workflowRun.originChannelId,
      originMessageId: workflowRun.originMessageId,
      originThreadId: workflowRun.originThreadId,
      replyRootMessageId: workflowRun.replyRootMessageId,
      startedByActorId: workflowRun.startedByActorId,
      startedByActorType: workflowRun.startedByActorType,
      status: workflowRun.status,
    },
  }
}

export const listWorkflowStepRuns = async (
  prisma: PrismaLike,
  workflowRunId: string,
) =>
  prisma.workflowStepRun.findMany({
    where: { workflowRunId },
    orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
  })

export const markWorkflowRunStarted = async (
  prisma: PrismaLike,
  workflowRunId: string,
): Promise<void> => {
  await prisma.workflowRun.update({
    where: { id: workflowRunId },
    data: {
      status: 'running',
      startedAt: new Date(),
    },
  })
}

export const markWorkflowRunFinished = async (
  prisma: PrismaLike,
  input: {
    output?: Record<string, unknown>
    success: boolean
    summary?: string
    workflowRunId: string
  },
): Promise<{ applied: boolean }> => {
  // Same non-terminal guard as the step finish: a concurrent cancel wins and
  // the loser reports `applied: false` so its caller emits no terminal event.
  const result = await prisma.workflowRun.updateMany({
    where: {
      id: input.workflowRunId,
      status: { in: ['pending', 'running'] },
    },
    data: {
      status: input.success ? 'completed' : 'failed',
      output: (input.output ?? {}) as Prisma.InputJsonValue,
      summary: input.summary,
      errorMessage: input.success ? null : input.summary,
      finishedAt: new Date(),
    },
  })
  return { applied: result.count > 0 }
}

// W16: a falsy `when:` guard skips the step without touching the run. The
// transition is guarded on a still-pending step so a concurrent
// terminalization (cancel, sibling failure) never has its outcome rewritten.
export const markWorkflowStepRunSkipped = async (
  prisma: PrismaLike,
  input: {
    stepRunId: string
    summary?: string
  },
): Promise<void> => {
  await prisma.workflowStepRun.updateMany({
    where: {
      id: input.stepRunId,
      status: 'pending',
    },
    data: {
      errorMessage: input.summary,
      finishedAt: new Date(),
      status: 'skipped',
    },
  })
}

// W18: every executor dispatch after the first bumps the run's attempt
// counter, so a retried step's state_put writer identity differs from the
// crashed attempt it repeats. Guarded on a non-terminal run so a bump never
// resurrects or follows a terminalized one.
export const bumpWorkflowRunAttempt = async (
  prisma: PrismaLike,
  workflowRunId: string,
): Promise<void> => {
  await prisma.workflowRun.updateMany({
    where: {
      id: workflowRunId,
      status: { in: ['pending', 'running'] },
    },
    data: {
      attempt: { increment: 1 },
    },
  })
}

export {
  attachWorkflowStepRunArtifacts,
  claimWorkflowToolStep,
  computeWorkflowStepFinishTransition,
  heartbeatWorkflowStepLease,
  markWorkflowStepRunFinished,
  markWorkflowStepRunQueued,
  markWorkflowStepRunStarted,
  mergeStepRunOutput,
  WORKFLOW_STEP_LEASE_HEARTBEAT_MS,
  WORKFLOW_STEP_SUSPEND_DEADLINE_MS,
  type WorkflowStepFinishResult,
  type WorkflowStepFinishTransition,
} from './workflow-step-state.js'
