import { loadWorkflowExecutionActorContext } from '@nessie/team-admin'
import { executeWorkflowV2 } from './workflow-v2.js'
import { createWorkerHumanAuthority, HumanAuthorityDeferredError } from '../run/human-authority.js'
import type { HumanAuthorityAdmission, UoaAssuranceResolver } from '@nessie/runtime'
import { Prisma, type PrismaClient } from '@prisma/client'
import { resolveChannelOwningTeamId } from '@nessie/db'
import {
  collectWorkflowTaintedRefs,
  evaluateWorkflowJmespath,
  isWorkflowJmespathTruthy,
  releaseNextQueuedWorkflowRun,
  withWorkflowOverlapLock,
} from '@nessie/team-admin'
import type { ClassifierModelClient, LedgerIdentityService } from '@nessie/runtime'
import {
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { randomUUID } from 'node:crypto'
import { enqueueQueueJob } from '../queue.js'
import {
  bumpWorkflowRunAttempt,
  ensureWorkflowStepRuns,
  listWorkflowStepRuns,
  loadWorkflowGraph,
  lockPendingWorkflowStep,
  markWorkflowRunStarted,
  markWorkflowStepRunQueued,
  markWorkflowStepRunSkipped,
  markWorkflowStepRunStarted,
  reconcileWorkflowRunGraphSnapshot,
  startWorkflowStepLeaseHeartbeat,
} from '../run/workflows.js'
import {
  executeWorkflowBuiltinTool,
  type WorkflowBuiltinToolRuntimeContext,
} from '../run/tools.js'
import { finishWorkflowStepRun, finishWorkflowRun } from '../run/workflow-step-finish.js'
import { gateWorkflowStepBranch, runWorkflowClassifyStep } from './workflow-classify.js'
import {
  executeWorkflowTransformStep,
} from './workflow-transform.js'

import {
  buildAgentTaskBody,
  buildWorkflowBindingContext,
  buildWorkflowStepSnapshots,
  buildWorkflowWhenDocument,
  resolveBoundValue,
  resolveWorkflowStepInput,
  stripWorkflowDesignerConfig,
  type WorkflowBindingContext,
} from './workflow-bindings.js'

export { buildAgentTaskBody, buildWorkflowBindingContext, resolveWorkflowStepInput }

const parseWorkflowStartedByActorType = (
  value: string,
): 'agent' | 'service' | 'user' => {
  if (value === 'agent' || value === 'service' || value === 'user') {
    return value
  }

  throw new Error(`WORKFLOW_ACTOR_TYPE_INVALID:${value}`)
}

const createWorkflowMailboxMessage = async (
  prisma: Prisma.TransactionClient,
  input: {
    actorId: string
    actorType: 'agent' | 'service' | 'user'
    body: string
    channelId?: string | null
    fromAgentId?: string | null
    organizationId: string
    subject?: string
    threadId?: string
    toAgentId: string
    workflowRunId: string
    workflowStepRunId: string
  },
): Promise<{ id: string }> => {
  const correlationId = `workflow-step:${input.workflowStepRunId}`

  try {
    return await prisma.agentMailboxMessage.create({
      data: {
        organizationId: input.organizationId,
        workflowRunId: input.workflowRunId,
        workflowStepRunId: input.workflowStepRunId,
        actorId: input.actorId,
        actorType: input.actorType,
        fromAgentId: input.fromAgentId ?? undefined,
        toAgentId: input.toAgentId,
        channelId: input.channelId ?? undefined,
        threadId: input.threadId,
        subject: input.subject,
        body: input.body,
        correlationId,
      },
      select: { id: true },
    })
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const existing = await prisma.agentMailboxMessage.findFirst({
        where: {
          organizationId: input.organizationId,
          toAgentId: input.toAgentId,
          correlationId,
        },
        select: { id: true },
      })
      if (existing) {
        return existing
      }
    }
    throw error
  }
}

// W28: the agent_task target check runs INSIDE the mailbox transaction (a
// channel or binding deleted between a pre-check and the insert was a race)
// and fails with one org-generic message — the old per-check error strings
// confirmed or denied the existence of channel, thread and binding ids
// across the org boundary. Locked (FOR UPDATE) inside the tx so a
// concurrent unbind/delete cannot slip between the read and the insert.
const assertWorkflowAgentTaskTargetInTransaction = async (
  tx: Prisma.TransactionClient,
  input: {
    channelId: string
    installationChannelId?: string | null
    organizationId: string
    startedByActorId: string
    startedByActorType: 'agent' | 'service' | 'user'
    teamId: string | null
    threadId?: string
    toAgentId: string
  },
): Promise<void> => {
  // Sequential, in a fixed lock order (channel → binding → thread) so two
  // concurrent runs cannot deadlock against each other.
  const channels = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM channels
    WHERE id = ${input.channelId}::uuid
      AND organization_id = ${input.organizationId}::uuid
      AND system_channel_type IS NULL
      AND dashboard_id IS NULL
      AND deleted_at IS NULL
      AND archived_at IS NULL
      AND type = 'standard'
      ${input.teamId
        ? Prisma.sql`AND COALESCE((SELECT p.team_id FROM projects p WHERE p.id = project_id), team_id) = ${input.teamId}::uuid`
        : Prisma.empty}
      ${input.startedByActorType === 'user'
        ? Prisma.sql`AND (visibility = 'public' OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = channels.id AND cm.user_id = ${input.startedByActorId}::uuid))`
        : input.installationChannelId
          ? Prisma.sql`AND (visibility = 'public' OR channels.id = ${input.installationChannelId}::uuid)`
          : Prisma.sql`AND visibility = 'public'`}
    FOR UPDATE
  `
  const bindings =
    channels.length > 0
      ? await tx.$queryRaw<Array<{ id: string }>>`
          SELECT ab.id FROM agent_bindings ab
          JOIN agents a ON a.id = ab.agent_id AND a.agent_kind = 'shared'
          WHERE ab.agent_id = ${input.toAgentId}::uuid
            AND ab.channel_id = ${input.channelId}::uuid
          FOR UPDATE OF ab
        `
      : []
  const threads =
    channels.length > 0 && input.threadId
      ? await tx.$queryRaw<Array<{ id: string }>>`
          SELECT t.id FROM threads t
          WHERE t.id = ${input.threadId}::uuid
            AND t.channel_id = ${input.channelId}::uuid
          FOR UPDATE OF t
        `
      : input.threadId
        ? []
        : [{ id: '' }]

  if (
    channels.length === 0 ||
    bindings.length === 0 ||
    threads.length === 0
  ) {
    // Org-generic on purpose: which leg failed must not leak whether the
    // referenced channel/thread/binding exists in another organization.
    throw new Error('Agent task target is unavailable for this workflow run.')
  }
}

const validateWorkflowEnvironmentLaunch = async (
  prisma: PrismaClient,
  input: {
    channelId?: string
    installationChannelId?: string | null
    organizationId: string
    startedByActorId: string
    startedByActorType: 'agent' | 'service' | 'user'
    teamId: string | null
    templateId: string
  },
): Promise<{
    template: {
      id: string
      mode: 'container' | 'function' | 'vm'
      provider: 'docker' | 'gcloud'
    }
  }> => {
  const template = await prisma.executionEnvironmentTemplate.findFirst({
    where: {
      id: input.templateId,
      organizationId: input.organizationId,
      enabled: true,
      ...(input.teamId ? { OR: [{ teamId: input.teamId }, { teamId: null }] } : {}),
    },
    select: {
      id: true,
      mode: true,
      provider: true,
    },
  })
  if (!template) {
    throw new Error('WORKFLOW_ENVIRONMENT_TEMPLATE_NOT_FOUND')
  }

  if (input.channelId) {
    const channel = await prisma.channel.findFirst({
      where: {
        id: input.channelId,
        organizationId: input.organizationId,
        deletedAt: null,
        archivedAt: null,
        dashboardId: null,
        systemChannelType: null,
        type: 'standard',
        AND: [
          ...(input.teamId
            ? [{
                OR: [
                  { project: { teamId: input.teamId } },
                  { teamId: input.teamId, project: { teamId: null } },
                  { teamId: input.teamId, projectId: null },
                ],
              }]
            : []),
          input.startedByActorType === 'user'
            ? { OR: [{ visibility: 'public' }, { members: { some: { userId: input.startedByActorId } } }] }
            : input.installationChannelId
              ? { OR: [{ visibility: 'public' }, { id: input.installationChannelId }] }
              : { visibility: 'public' },
        ],
      },
      select: { id: true },
    })
    if (!channel) {
      throw new Error('WORKFLOW_ENVIRONMENT_CHANNEL_NOT_FOUND')
    }
  }

  return { template }
}

type LoadedWorkflowGraph = NonNullable<Awaited<ReturnType<typeof loadWorkflowGraph>>>

// Wraps the run/workflows.js step- and run-finish primitives so every place a
// workflow run can reach a terminal state (a step failure, which always fails
// the run per computeWorkflowStepFinishTransition, or the last step
// completing) also emits the `workflow.run.completed` / `workflow.run.failed`
// system event. Safe to call from multiple sites for the same run: the
// dedupe key in emitWorkflowRunTerminalEvent collapses duplicate enqueues.
const markWorkflowStepRunFinished = async (
  prisma: PrismaClient,
  workflow: LoadedWorkflowGraph,
  input: Parameters<typeof finishWorkflowStepRun>[2],
): ReturnType<typeof finishWorkflowStepRun> => {
  const result = await finishWorkflowStepRun(prisma, workflow, input)
  if (result.applied && !result.continueWorkflow) {
    await releaseWorkflowOverlapSlot(prisma, workflow.installation.id, workflow.run.id)
  }
  return result
}

const markWorkflowRunFinished = async (
  prisma: PrismaClient,
  workflow: LoadedWorkflowGraph,
  input: Parameters<typeof finishWorkflowRun>[2],
): ReturnType<typeof finishWorkflowRun> => {
  const result = await finishWorkflowRun(prisma, workflow, input)
  if (result.applied) await releaseWorkflowOverlapSlot(prisma, workflow.installation.id, workflow.run.id)
  return result
}

// W26: release one withheld pending run and enqueue its execution under the
// overlap lock, so the release cannot race a fresh admission for the same
// slot.
const releaseWorkflowOverlapSlot = async (
  prisma: PrismaClient,
  installationId: string,
  workflowRunId: string,
): Promise<void> => {
  try {
    const released = await withWorkflowOverlapLock(prisma, installationId, async (tx) => {
      const next = await releaseNextQueuedWorkflowRun(tx, installationId)
      if (next) {
        await enqueueQueueJob(tx, {
          idempotencyKey: `workflow-run:start:${next.id}`,
          payload: { actorContext: next.actorContext, workflowRunId: next.id },
          topic: 'workflow.run.execute',
        })
      }
      return next
    })
    if (released) {
      console.info(
        `[worker.workflow-overlap] released queued run ${released.id} after run ${workflowRunId} (installation ${installationId})`,
      )
    }
  } catch (error) {
    // A failed release must not fail the transition that already landed; the
    // withheld run is released by the next terminal transition (or stays
    // pending, diagnosable by its summary).
    console.error('[worker.workflow-overlap] release failed', error)
  }
}

export const executeWorkflowRun = async (
  execution: {
    graphVersion?: 2
    encryption?: import('@nessie/runtime').EncryptionKeyRingInput
    dispatchVersion?: number
    actorContext: AuthorizedActionContext
    /** The decision model `classify` steps ask. Absent when the installation is not on Ledger. */
    classifier?: ClassifierModelClient
    ledgerIdentity: LedgerIdentityService | null
    humanAuthorityAdmission?: HumanAuthorityAdmission
    uoaAssuranceResolver?: UoaAssuranceResolver
    prisma: PrismaClient
    workflowRunId: string
  },
): Promise<void> => {
  const {
    ledgerIdentity,
    prisma,
    workflowRunId,
  } = execution
  if (execution.graphVersion === 2) return executeWorkflowV2(execution)
  const workflow = await loadWorkflowGraph(prisma, workflowRunId)
  if (!workflow) {
    return
  }
  if (workflow.run.status === 'completed' || workflow.run.status === 'failed' || workflow.run.status === 'cancelled') {
    return
  }

  execution = { ...execution, actorContext: await loadWorkflowExecutionActorContext(prisma, workflowRunId) }
  const claimedTenant = execution.actorContext.tenant
  const durableActorType = parseWorkflowStartedByActorType(
    workflow.run.startedByActorType,
  )
  const identityMismatch =
    execution.actorContext.actor.actorId !== workflow.run.startedByActorId
    || execution.actorContext.actor.actorType !== durableActorType
  const scopeMismatch =
    claimedTenant.organizationId !== workflow.run.organizationId
    || Boolean(
      claimedTenant.teamId
      && workflow.installation.teamId
      && claimedTenant.teamId !== workflow.installation.teamId,
    )
    || Boolean(
      claimedTenant.projectId
      && workflow.installation.projectId
      && claimedTenant.projectId !== workflow.installation.projectId,
    )
    || Boolean(
      claimedTenant.channelId
      && workflow.installation.channelId
      && claimedTenant.channelId !== workflow.installation.channelId,
    )
  if (identityMismatch || scopeMismatch) {
    await markWorkflowRunFinished(prisma, workflow, {
      workflowRunId,
      success: false,
      summary: identityMismatch
        ? 'Workflow execution actor does not match its durable origin.'
        : 'Workflow execution scope does not match its durable installation.',
    })
    return
  }

  const actorContext: AuthorizedActionContext = {
    ...execution.actorContext,
    tenant: {
      ...claimedTenant,
      organizationId: parseOrganizationId(workflow.run.organizationId),
      ...(workflow.installation.projectId
        ? { projectId: parseProjectId(workflow.installation.projectId) }
        : {}),
      ...(workflow.installation.teamId
        ? { teamId: parseTeamId(workflow.installation.teamId) }
        : {}),
      ...(workflow.installation.channelId
        ? { channelId: parseChannelId(workflow.installation.channelId) }
        : {}),
    },
    actionContext: {
      ...execution.actorContext.actionContext,
      ...(workflow.installation.channelId
        ? { channelId: parseChannelId(workflow.installation.channelId) }
        : {}),
    },
  }

  const structuralService = actorContext.actor.actorType === 'service'
    && actorContext.actor.actorId === workflow.run.installationId
    && !actorContext.actionContext.effectiveUserId && !actorContext.actionContext.uoaIdentity
  const assertAuthority = structuralService ? async () => undefined
    : createWorkerHumanAuthority(execution, actorContext)
  if (actorContext.actor.actorType === 'service' && !structuralService) {
    throw new HumanAuthorityDeferredError('denied')
  }
  await assertAuthority()
  const materialization = await ensureWorkflowStepRuns(prisma, {
    workflowRunId,
    steps: workflow.graph.steps,
  })

  // Step rows already materialized but their identities disagree with the
  // snapshot: only possible when the backfill migration froze the CURRENT
  // template onto a run suspended mid-flight (its rows came from the OLD
  // template). Treat the template the rows came from as the run's graph and
  // re-pin it, so the continuation does not interleave old and new steps.
  // Pre-snapshot rows executing from the live template (graph_snapshot NULL)
  // take loadWorkflowGraph's fallback and never reach this branch.
  if (materialization.alreadyMaterialized && workflow.installation.pinnedGraphJson == null) {
    const stepRuns = await listWorkflowStepRuns(prisma, workflowRunId)
    const snapshotKeys = workflow.graph.steps.map((step) => step.id)
    const drifted =
      snapshotKeys.length !== stepRuns.length ||
      stepRuns.some((stepRun, index) => stepRun.stepKey !== snapshotKeys[index])
    if (drifted) {
      const materializedGraph = {
        steps: stepRuns.map((stepRun) => ({
          id: stepRun.stepKey,
          input:
            stepRun.input && typeof stepRun.input === 'object' && !Array.isArray(stepRun.input)
              ? (stepRun.input as Record<string, unknown>)
              : {},
          title: stepRun.title,
          type: stepRun.stepType,
        })),
      }
      await reconcileWorkflowRunGraphSnapshot(prisma, {
        graph: materializedGraph,
        workflowRunId,
      })
      workflow.graph = materializedGraph
    }
  }

  if (workflow.run.status === 'pending') {
    await markWorkflowRunStarted(prisma, workflowRunId)
  }
  // W18: every dispatch is a new attempt — a retried step writes state under
  // a different writer identity than the crashed attempt it repeats.
  await bumpWorkflowRunAttempt(prisma, workflowRunId)
  workflow.run.attempt += 1

  while (true) {
    await assertAuthority()
    const stepRuns = await listWorkflowStepRuns(prisma, workflowRunId)
    const runningStep = stepRuns.find((step) => step.status === 'running')
    if (runningStep) {
      return
    }

    const nextStep = stepRuns.find((step) => step.status === 'pending' || step.status === 'blocked')
    if (nextStep?.status === 'blocked') return
    if (!nextStep) {
      await markWorkflowRunFinished(prisma, workflow, {
        workflowRunId,
        success: true,
        summary: 'Workflow run completed.',
      })
      return
    }

    const stepDefinition = workflow.graph.steps[nextStep.sequence]
    if (!stepDefinition) {
      await markWorkflowStepRunFinished(prisma, workflow, {
        workflowRunId,
        stepRunId: nextStep.id,
        success: false,
        summary: 'Workflow step definition missing from template graph.',
      })
      return
    }

    // A step on a classifier's path runs only when that outcome was chosen.
    // Otherwise it is skipped — never failed — and the run continues, as with
    // a falsy `when:`; a step under a skipped classifier is skipped with it.
    const branchGate = gateWorkflowStepBranch(stepDefinition.branch, stepRuns)
    if (branchGate === 'invalid') {
      await markWorkflowStepRunFinished(prisma, workflow, {
        workflowRunId,
        stepRunId: nextStep.id,
        success: false,
        summary: 'Workflow step has an invalid branch, so the path it belongs to is unknown.',
      })
      return
    }
    if (branchGate === 'not_taken') {
      await markWorkflowStepRunSkipped(prisma, {
        stepRunId: nextStep.id,
        summary: 'Skipped: this path was not taken.',
      })
      continue
    }

    const bindingContext = buildWorkflowBindingContext({
      stepSnapshots: buildWorkflowStepSnapshots(stepRuns),
      workflowBindings: workflow.installation.resolvedBindings,
      workflowConfig: workflow.installation.config,
      workflowInput: workflow.run.input,
    })

    // W16: a falsy `when:` guard marks the step skipped — never a failure —
    // and the run continues to the next step. The predicate evaluates off the
    // event loop (plan §5 envelope) against the same redacted document the
    // binding resolver sees.
    if (typeof stepDefinition.when === 'string' && stepDefinition.when.trim()) {
      const evaluated = await evaluateWorkflowJmespath(
        stepDefinition.when,
        buildWorkflowWhenDocument(
          bindingContext as WorkflowBindingContext & { taintedRefs: ReadonlySet<string> },
        ),
      )
      if (!evaluated.ok) {
        await markWorkflowStepRunFinished(prisma, workflow, {
          workflowRunId,
          stepRunId: nextStep.id,
          success: false,
          summary: `Workflow step guard could not be evaluated: ${evaluated.error}`,
        })
        return
      }
      if (!isWorkflowJmespathTruthy(evaluated.value)) {
        await markWorkflowStepRunSkipped(prisma, {
          stepRunId: nextStep.id,
          summary: 'Skipped: when guard evaluated falsy.',
        })
        continue
      }
    }

    let resolvedStepInput: unknown
    try {
      resolvedStepInput = await resolveWorkflowStepInput(
        stepDefinition.input ?? {},
        bindingContext,
      )
    } catch (error) {
      await markWorkflowStepRunFinished(prisma, workflow, {
        workflowRunId,
        stepRunId: nextStep.id,
        success: false,
        summary:
          error instanceof Error
            ? error.message
            : 'Workflow step input binding resolution failed.',
      })
      return
    }

    if (
      !resolvedStepInput ||
      typeof resolvedStepInput !== 'object' ||
      Array.isArray(resolvedStepInput)
    ) {
      await markWorkflowStepRunFinished(prisma, workflow, {
        workflowRunId,
        stepRunId: nextStep.id,
        success: false,
        summary: 'Workflow step input must resolve to an object.',
      })
      return
    }

    const stepInput = resolvedStepInput as Record<string, unknown>
    const runtimeStepType =
      stepDefinition.type === 'tool'
        ? 'tool_call'
        : stepDefinition.type === 'agent'
          ? 'agent_task'
          : stepDefinition.type

    if (runtimeStepType === 'tool_call') {
      const toolName = typeof stepInput['toolName'] === 'string' ? stepInput['toolName'] : ''
      if (!toolName) {
        await markWorkflowStepRunFinished(prisma, workflow, {
          workflowRunId,
          stepRunId: nextStep.id,
          success: false,
          summary: 'Tool call step requires toolName.',
        })
        return
      }

      const toolArgs = Object.fromEntries(
        Object.entries(stripWorkflowDesignerConfig(stepInput)).filter(
          ([key]) => key !== 'toolName',
        ),
      )

      const leaseOwnerId = randomUUID()
      if (!await markWorkflowStepRunStarted(prisma, {
        input: stepInput,
        leaseOwnerId,
        output: {
          input: toolArgs,
          toolName,
        },
        stepRunId: nextStep.id,
      })) return

      const stopLeaseHeartbeat = startWorkflowStepLeaseHeartbeat(prisma, {
        ownerId: leaseOwnerId,
        stepRunId: nextStep.id,
      })

      let toolResult: Awaited<ReturnType<typeof executeWorkflowBuiltinTool>>
      try {
        const toolContext: WorkflowBuiltinToolRuntimeContext = {
          actorContext,
          ledgerIdentity,
          organizationId: workflow.run.organizationId,
          prisma,
          workflowInstallationId: workflow.installation.id,
          workflowRunId,
          workflowStepRunId: nextStep.id,
          installationChannelId: workflow.installation.channelId,
          workflowRunAttempt: workflow.run.attempt,
        }
        toolResult = await executeWorkflowBuiltinTool(toolName, toolArgs, toolContext)
      } catch (error) {
        await markWorkflowStepRunFinished(prisma, workflow, {
          workflowRunId,
          stepRunId: nextStep.id,
          success: false,
          summary:
            error instanceof Error
              ? error.message
              : `Workflow tool call failed: ${toolName}`,
        })
        return
      } finally {
        stopLeaseHeartbeat()
      }

      const finishResult = await markWorkflowStepRunFinished(prisma, workflow, {
        output: {
          result: toolResult.output,
          toolName,
        },
        workflowRunId,
        stepRunId: nextStep.id,
        success: toolResult.success,
        summary: toolResult.summary,
      })

      if (!toolResult.success || finishResult.workflowRunCompleted || !finishResult.continueWorkflow) {
        return
      }

      continue
    }

    if (runtimeStepType === 'agent_task') {
      const toAgentId = typeof stepInput['agentId'] === 'string' ? stepInput['agentId'] : undefined
      const channelId =
        typeof stepInput['channelId'] === 'string'
          ? stepInput['channelId']
          : workflow.installation.channelId
      const threadId = typeof stepInput['threadId'] === 'string' ? stepInput['threadId'] : undefined

      if (!toAgentId || !channelId) {
        await markWorkflowStepRunFinished(prisma, workflow, {
          workflowRunId,
          stepRunId: nextStep.id,
          success: false,
          summary: 'Agent task step requires agentId and channelId.',
        })
        return
      }

      // W28: validation + mailbox insert in one transaction. A throw rolls
      // both back; the step is then finished below (outside the tx) with the
      // org-generic message.
      try {
        await prisma.$transaction(async (tx) => {
          if (!await lockPendingWorkflowStep(tx, workflowRunId, nextStep.id)) return
          const installationTeamId =
            workflow.installation.teamId
            ?? actorContext.tenant.teamId
            ?? (workflow.installation.channelId
              ? await resolveChannelOwningTeamId(tx, {
                  channelId: workflow.installation.channelId,
                  organizationId: workflow.run.organizationId,
                })
              : null)
          await assertWorkflowAgentTaskTargetInTransaction(tx, {
            organizationId: workflow.run.organizationId,
            installationChannelId: workflow.installation.channelId,
            startedByActorId: workflow.run.startedByActorId,
            startedByActorType: parseWorkflowStartedByActorType(workflow.run.startedByActorType),
            teamId: installationTeamId,
            toAgentId,
            channelId,
            threadId,
          })
          const mailboxMessage = await createWorkflowMailboxMessage(tx, {
            actorId: workflow.run.startedByActorId,
            actorType: parseWorkflowStartedByActorType(workflow.run.startedByActorType),
            organizationId: workflow.run.organizationId,
            workflowRunId,
            workflowStepRunId: nextStep.id,
            fromAgentId:
              workflow.run.startedByActorType === 'agent' ? workflow.run.startedByActorId : null,
            toAgentId,
            channelId,
            threadId,
            subject: typeof stepInput['subject'] === 'string' ? stepInput['subject'] : undefined,
            body: buildAgentTaskBody(
              stepInput,
              workflow.run.input,
              collectWorkflowTaintedRefs(workflow.installation.resolvedBindings),
            ),
          })

          await markWorkflowStepRunQueued(tx, {
            input: stepInput,
            workflowRunId,
            workflowStepRunId: nextStep.id,
            output: {
              mailboxMessageId: mailboxMessage.id,
              targetAgentId: toAgentId,
            },
          })
        })
      } catch (error) {
        await markWorkflowStepRunFinished(prisma, workflow, {
          workflowRunId,
          stepRunId: nextStep.id,
          success: false,
          summary: error instanceof Error ? error.message : 'Invalid workflow agent task target.',
        })
        return
      }
      return
    }

    if (runtimeStepType === 'transform') {
      // W17: deterministic reshape, no LLM. The module decides the document
      // (explicit `source`, else the full binding context); the envelope and
      // the W0 redaction live behind the shared evaluator seam.
      const expression =
        typeof stepInput['expression'] === 'string' ? stepInput['expression'] : ''
      if (!expression.trim()) {
        await markWorkflowStepRunFinished(prisma, workflow, {
          workflowRunId,
          stepRunId: nextStep.id,
          success: false,
          summary: 'Transform step requires a non-empty expression.',
        })
        return
      }

      if (!await markWorkflowStepRunStarted(prisma, {
        input: stepInput,
        stepRunId: nextStep.id,
      })) return

      const transform = await executeWorkflowTransformStep({
        expression,
        source: stepInput['source'],
        sourceProvided: 'source' in stepInput && stepInput['source'] !== undefined,
        stepInput,
        stepSnapshots: bindingContext.stepSnapshots,
        taintedRefs:
          bindingContext.taintedRefs ??
          collectWorkflowTaintedRefs(workflow.installation.resolvedBindings),
        workflowBindings: workflow.installation.resolvedBindings,
        workflowConfig: workflow.installation.config,
        workflowInput: workflow.run.input,
      })

      const finishResult = await markWorkflowStepRunFinished(prisma, workflow, {
        output: transform.ok ? { result: transform.value } : undefined,
        workflowRunId,
        stepRunId: nextStep.id,
        success: transform.ok,
        summary: transform.ok
          ? 'Transform step completed.'
          : `Workflow transform could not be evaluated: ${transform.error}`,
      })

      if (!transform.ok || !finishResult.continueWorkflow) {
        return
      }
      continue
    }

    if (runtimeStepType === 'classify') {
      // One typed question for the decision model. Its outcome is what the `branch` gate
      // above reads for every step on one of this classifier's paths.
      const classified = await runWorkflowClassifyStep({
        actorContext,
        classifier: execution.classifier,
        prisma,
        stepInput,
        stepRun: nextStep,
        stepSnapshots: bindingContext.stepSnapshots,
        taintedRefs:
          bindingContext.taintedRefs ??
          collectWorkflowTaintedRefs(workflow.installation.resolvedBindings),
        workflowInput: workflow.run.input,
        workflowRunId,
      })
      if (!classified.ok && classified.lostClaim) return
      const finishResult = await markWorkflowStepRunFinished(prisma, workflow, {
        output: classified.ok ? classified.output : undefined,
        workflowRunId,
        stepRunId: nextStep.id,
        success: classified.ok,
        summary: classified.summary,
      })
      if (!classified.ok || !finishResult.continueWorkflow) {
        return
      }
      continue
    }

    if (runtimeStepType === 'environment_launch') {
      const boundTemplateId = resolveBoundValue(
        workflow.installation.resolvedBindings,
        stepInput['templateBindingKey'],
      )
      const templateId =
        typeof stepInput['templateId'] === 'string'
          ? stepInput['templateId']
          : typeof boundTemplateId === 'string'
            ? boundTemplateId
            : undefined

      if (!templateId) {
        await markWorkflowStepRunFinished(prisma, workflow, {
          workflowRunId,
          stepRunId: nextStep.id,
          success: false,
          summary: 'Environment launch step requires templateId or templateBindingKey.',
        })
        return
      }

      const resolvedChannelId =
        typeof stepInput['channelId'] === 'string'
          ? stepInput['channelId']
          : workflow.installation.channelId

      try {
        const installationTeamId =
          workflow.installation.teamId
          ?? actorContext.tenant.teamId
          ?? (workflow.installation.channelId
            ? await resolveChannelOwningTeamId(prisma, {
                channelId: workflow.installation.channelId,
                organizationId: workflow.run.organizationId,
              })
            : null)
        await validateWorkflowEnvironmentLaunch(prisma, {
          organizationId: workflow.run.organizationId,
          installationChannelId: workflow.installation.channelId,
          startedByActorId: workflow.run.startedByActorId,
          startedByActorType: parseWorkflowStartedByActorType(workflow.run.startedByActorType),
          teamId: installationTeamId,
          templateId,
          channelId: resolvedChannelId ?? undefined,
        })
      } catch (error) {
        await markWorkflowStepRunFinished(prisma, workflow, {
          workflowRunId,
          stepRunId: nextStep.id,
          success: false,
          summary:
            error instanceof Error
              ? error.message
              : 'Invalid workflow environment launch target.',
        })
        return
      }

      const environmentActorContext: AuthorizedActionContext = { ...actorContext,
        actionContext: { ...actorContext.actionContext, requestId: `workflow-environment:${nextStep.id}`,
          correlationId: workflowRunId, purpose: 'workflow.environment.allocate', sessionId: workflowRunId } }


      await prisma.$transaction(async (tx) => {
        if (!await lockPendingWorkflowStep(tx, workflowRunId, nextStep.id)) return
        const created = await tx.executionEnvironmentInstance.create({
          data: {
            templateId,
            organizationId: workflow.run.organizationId,
            projectId: workflow.installation.projectId,
            teamId: workflow.installation.teamId,
            channelId: resolvedChannelId,
            workflowRunId,
            workflowStepRunId: nextStep.id,
            launchedByActorType: workflow.run.startedByActorType,
            launchedByActorId: workflow.run.startedByActorId,
            launchConfig: stepInput as Prisma.InputJsonValue,
          },
          select: { id: true },
        })

        await markWorkflowStepRunQueued(tx, {
          input: stepInput,
          workflowRunId,
          workflowStepRunId: nextStep.id,
          output: {
            environmentInstanceId: created.id,
            status: 'pending',
          },
        })

        await enqueueQueueJob(tx, {
          idempotencyKey: `execution-environment:${created.id}`,
          payload: {
            actorContext: environmentActorContext,
            instanceId: created.id,
          },
          topic: 'execution.environment.allocate',
        })
      })
      return
    }

    await markWorkflowStepRunStarted(prisma, { input: stepInput, stepRunId: nextStep.id })
    await markWorkflowStepRunFinished(prisma, workflow, {
      workflowRunId,
      stepRunId: nextStep.id,
      success: false,
      summary: `Unsupported workflow step type: ${runtimeStepType}`,
    })
    return
  }
}
