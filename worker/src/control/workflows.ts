import type { LedgerIdentityService } from '@nessie/runtime'
import { captureWorkerFault } from '../instrument.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { collectWorkflowTaintedRefs, evaluateWorkflowJmespath, isWorkflowJmespathTruthy } from '@nessie/team-admin'
import {
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { enqueueQueueJob } from '../queue.js'
import {
  bumpWorkflowRunAttempt,
  ensureWorkflowStepRuns,
  listWorkflowStepRuns,
  loadWorkflowGraph,
  markWorkflowRunStarted,
  markWorkflowStepRunQueued,
  markWorkflowStepRunSkipped,
  markWorkflowStepRunStarted,
  reconcileWorkflowRunGraphSnapshot,
} from '../run/workflows.js'
import { executeWorkflowTransformStep } from './workflow-transform.js'

import {
  buildAgentTaskBody,
  buildWorkflowBindingContext,
  buildWorkflowStepSnapshots,
  buildWorkflowWhenDocument,
  resolveBoundValue,
  resolveWorkflowStepInput,
  type WorkflowBindingContext,
} from './workflow-bindings.js'
import {
  assertWorkflowAgentTaskTargetInTransaction,
  buildWorkflowExecutionActorContext,
  createWorkflowMailboxMessage,
  parseWorkflowStartedByActorType,
  validateWorkflowEnvironmentLaunch,
  WorkflowTargetUnavailableError,
} from './workflow-step-targets.js'
import { markWorkflowRunFinished, markWorkflowStepRunFinished } from './workflow-terminalization.js'
import { dispatchWorkflowToolStep } from './workflow-tool-dispatch.js'

export { buildAgentTaskBody, buildWorkflowBindingContext, resolveWorkflowStepInput } from './workflow-bindings.js'

export const executeWorkflowRun = async (
  execution: {
    actorContext: AuthorizedActionContext
    ledgerIdentity: LedgerIdentityService | null
    prisma: PrismaClient
    workflowRunId: string
  },
): Promise<void> => {
  const {
    ledgerIdentity,
    prisma,
    workflowRunId,
  } = execution
  const workflow = await loadWorkflowGraph(prisma, workflowRunId)
  if (!workflow) {
    return
  }
  if (workflow.run.status === 'completed' || workflow.run.status === 'failed' || workflow.run.status === 'cancelled') {
    return
  }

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
    const stepRuns = await listWorkflowStepRuns(prisma, workflowRunId)
    const runningStep = stepRuns.find((step) => step.status === 'running')
    if (runningStep) {
      return
    }

    const nextStep = stepRuns.find((step) => step.status === 'pending')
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
      const continueWorkflow = await dispatchWorkflowToolStep(prisma, workflow, {
        actorContext, ledgerIdentity, stepInput, stepRunId: nextStep.id,
      })
      if (!continueWorkflow) return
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
      let mailboxMessage: { id: string }
      try {
        mailboxMessage = await prisma.$transaction(async (tx) => {
          await assertWorkflowAgentTaskTargetInTransaction(tx, {
            organizationId: workflow.run.organizationId,
            toAgentId,
            channelId,
            threadId,
          })
          return createWorkflowMailboxMessage(tx, {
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
        })
      } catch (error) {
        if (!(error instanceof WorkflowTargetUnavailableError)) {
          captureWorkerFault(error, 'workflow', 'step_enqueue_failed')
          throw error
        }
        await markWorkflowStepRunFinished(prisma, workflow, {
          workflowRunId,
          stepRunId: nextStep.id,
          success: false,
          summary: error instanceof Error ? error.message : 'Invalid workflow agent task target.',
        })
        return
      }

      await markWorkflowStepRunQueued(prisma, {
        input: stepInput,
        workflowRunId,
        workflowStepRunId: nextStep.id,
        output: {
          mailboxMessageId: mailboxMessage.id,
          targetAgentId: toAgentId,
        },
      })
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

      await markWorkflowStepRunStarted(prisma, {
        input: stepInput,
        stepRunId: nextStep.id,
      })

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


      const actorContext = buildWorkflowExecutionActorContext({
        channelId: resolvedChannelId,
        organizationId: workflow.run.organizationId,
        projectId: workflow.installation.projectId,
        stepRunId: nextStep.id,
        teamId: workflow.installation.teamId,
        workflowRunId,
        workflowStartedByActorId: workflow.run.startedByActorId,
        workflowStartedByActorType: workflow.run.startedByActorType,
      })

      try {
        await prisma.$transaction(async (tx) => {
          await validateWorkflowEnvironmentLaunch(tx, {
            organizationId: workflow.run.organizationId, templateId, channelId: resolvedChannelId ?? undefined,
          })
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
              actorContext,
              instanceId: created.id,
            },
            topic: 'execution.environment.allocate',
          })
        })
      } catch (error) {
        if (!(error instanceof WorkflowTargetUnavailableError)) {
          captureWorkerFault(error, 'workflow', 'environment_step_dispatch_failed')
          throw error
        }
        await markWorkflowStepRunFinished(prisma, workflow, {
          workflowRunId, stepRunId: nextStep.id, success: false, summary: error.message,
        })
      }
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
