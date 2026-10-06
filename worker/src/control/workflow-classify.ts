/**
 * The `classify` step: one typed question for the decision model, whose
 * outcome selects the path a workflow run takes
 * (docs/standards/workflow-classifier.md). A sibling module rather than a case
 * in the executor's type switch (the 500-line cap).
 *
 * The configuration, the question, and how an answer becomes an outcome all
 * come from the one contract in `@nessie/schemas`; this module only decides
 * what the model reads, attributes the call, and turns a failure into a
 * sentence a workflow author can act on. A failure fails the step — there is
 * no other model to fall back to, and a guessed path would run the wrong work.
 */
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import {
  DECISION_QUESTION_MAX_BYTES,
  DecisionInputLimitError,
  LedgerAttributionError,
  LedgerIdentityError,
  attributionFromActorContext,
  type ClassifierModelClient,
  type ClassifierState,
  type LedgerAttribution,
} from '@nessie/runtime'
import {
  WorkflowClassifierAnswerError,
  WorkflowClassifierConfigSchema,
  buildWorkflowClassifierQuestion,
  isWorkflowBranchTaken,
  resolveWorkflowClassifierOutcome,
  type AuthorizedActionContext,
  type WorkflowClassifierResult,
  type WorkflowStepBranch,
} from '@nessie/schemas'
import { redactWorkflowSecretValues, validateWorkflowClassifierInput } from '@nessie/team-admin'

import { markWorkflowStepRunStarted, startWorkflowStepLeaseHeartbeat } from '../run/workflows.js'
import { resolveWorkflowLedgerActorContext } from './workflow-ledger-origin.js'

// A workflow waits for its answer rather than racing a person's reply, so it
// allows the model longer than a conversation does; still far inside the step
// lease.
const WORKFLOW_CLASSIFIER_TIMEOUT_MS = 30_000

const NO_DECISION_MODEL_SUMMARY =
  'This step needs a decision model, which an installation reaches through Ledger. This installation is not connected to Ledger, so the step cannot run.'

/**
 * Whether a step's path was taken. `invalid` is a stored marker that does not
 * parse: the caller fails that step, because running it would run it on every
 * path and skipping it would hide the damage.
 */
export const gateWorkflowStepBranch = (
  branch: WorkflowStepBranch | null | undefined,
  stepRuns: ReadonlyArray<{ output: unknown; status: string; stepKey: string }>,
): 'invalid' | 'not_taken' | 'taken' => {
  if (branch === undefined) return 'taken'
  if (branch === null) return 'invalid'
  const classifier = stepRuns.find((stepRun) => stepRun.stepKey === branch.step)
  return isWorkflowBranchTaken(branch, classifier) ? 'taken' : 'not_taken'
}

/**
 * What the classifier reads: the step's own `source` when it names one,
 * otherwise the run's input and what every finished step left behind. The
 * decision model is an external sink, so nothing leaves before the workflow's
 * secret references are redacted — a persisted step output can still carry
 * one verbatim.
 */
export const buildWorkflowClassifierState = (input: {
  source: unknown
  stepSnapshots: Record<string, { output: unknown; status: string }>
  taintedRefs: ReadonlySet<string>
  workflowInput: unknown
}): ClassifierState => {
  const state = redactWorkflowSecretValues(
    input.source !== undefined
      ? input.source
      : {
          input: input.workflowInput,
          steps: Object.fromEntries(
            Object.entries(input.stepSnapshots)
              .filter(([, snapshot]) => snapshot.status === 'completed')
              .map(([stepKey, snapshot]) => [stepKey, snapshot.output]),
          ),
        },
    input.taintedRefs,
  )
  // The protocol takes text, a record or a list; any other JSON value travels as its text.
  return typeof state === 'string' || (typeof state === 'object' && state !== null)
    ? (state as ClassifierState)
    : JSON.stringify(state)
}

/**
 * Attributed as the workflow's `web_search` step is: the run's starting actor,
 * its organisation and team, the workflow run as the run and the step run as
 * the call, so one step's spend is traceable to the run that caused it.
 */
export const buildWorkflowClassifierUsage = (input: {
  actorContext: AuthorizedActionContext
  stepRunId: string
  workflowRunId: string
}): LedgerAttribution => {
  const { actor, actionContext } = input.actorContext
  const agentId = actionContext.agentId ?? (actor.actorType === 'agent' ? actor.actorId : undefined)
  return {
    ...attributionFromActorContext(input.actorContext, {
      agentId,
      agentKind: agentId ? 'shared' : 'system',
      runId: input.workflowRunId,
    }),
    correlationId: input.workflowRunId,
    requestId: `workflow-classifier:${input.stepRunId}`,
    toolCallId: input.stepRunId,
  }
}

const summarizeOutcome = (result: WorkflowClassifierResult): string => {
  if (result.kind === 'score') return `Classifier scored this ${result.value} out of 100: "${result.label}".`
  if (result.kind === 'yes_no') return `Classifier answered "${result.label}" (${result.value}% likely yes).`
  return result.confident
    ? `Classifier chose "${result.label}" (${result.value}% sure).`
    : `Classifier was not sure: its best option reached ${result.value}%.`
}

export const describeWorkflowClassifierFailure = (error: unknown): string => {
  if (error instanceof DecisionInputLimitError) {
    return `The classifier's source is larger than the decision model accepts (${DECISION_QUESTION_MAX_BYTES / 1000} KB together with the question) — narrow what it reads.`
  }
  if (error instanceof WorkflowClassifierAnswerError) return error.message
  if (error instanceof LedgerAttributionError) {
    // Ledger signs every call as a person in a team. A run nobody started and
    // no trigger lends a creator to has neither to give.
    return 'The decision model could not be asked: Ledger needs the person and team a run acts for, and this run does not name both.'
  }
  if (error instanceof LedgerIdentityError && error.code === 'LEDGER_UOA_IDENTITY_REQUIRED') {
    return 'The decision model could not be asked: the person this call is signed as has no UnlikeOtherAI sign-in that still verifies. They need to sign in through SSO again; if a trigger started this run, create the trigger again afterwards.'
  }
  return error instanceof Error && error.message
    ? `The decision model could not answer: ${error.message}`
    : 'The decision model could not answer.'
}

export type WorkflowClassifyStepResult =
  | { ok: true; output: WorkflowClassifierResult; summary: string }
  | { ok: false; summary: string }

/**
 * Runs one classify step up to, but not including, its terminal transition:
 * the executor finishes the step with this result so the run's terminal
 * events and cards fire from the same place as every other step's.
 */
export const runWorkflowClassifyStep = async (input: {
  actorContext: AuthorizedActionContext
  classifier: ClassifierModelClient | undefined
  prisma: PrismaClient
  stepInput: Record<string, unknown>
  stepRun: { id: string; title: string }
  stepSnapshots: Record<string, { output: unknown; status: string }>
  taintedRefs: ReadonlySet<string>
  workflowInput: unknown
  workflowRunId: string
}): Promise<WorkflowClassifyStepResult> => {
  // The question leaves for the model as well as the source, and a step input written
  // before the secret boundary existed can carry a reference verbatim.
  const stepInput = redactWorkflowSecretValues(input.stepInput, input.taintedRefs) as Record<string, unknown>
  const config = WorkflowClassifierConfigSchema.safeParse(stepInput)
  if (!config.success) {
    // The save-time wording, so a run and the designer name the same problem.
    return {
      ok: false,
      summary: validateWorkflowClassifierInput(input.stepRun.title, stepInput).join(' '),
    }
  }
  if (!input.classifier) return { ok: false, summary: NO_DECISION_MODEL_SUMMARY }
  // A run a trigger fired names nobody; the call is made for the trigger's creator.
  const ledgerActor = await resolveWorkflowLedgerActorContext(input.prisma, {
    actorContext: input.actorContext,
    workflowRunId: input.workflowRunId,
  })
  if (!ledgerActor.ok) return { ok: false, summary: ledgerActor.summary }

  const leaseOwnerId = randomUUID()
  await markWorkflowStepRunStarted(input.prisma, {
    input: stepInput,
    leaseOwnerId,
    stepRunId: input.stepRun.id,
  })
  const stopHeartbeat = startWorkflowStepLeaseHeartbeat(input.prisma, {
    ownerId: leaseOwnerId,
    stepRunId: input.stepRun.id,
  })
  try {
    const answer = await input.classifier.classify({
      question: buildWorkflowClassifierQuestion(config.data),
      state: buildWorkflowClassifierState({
        source: config.data.source,
        stepSnapshots: input.stepSnapshots,
        taintedRefs: input.taintedRefs,
        workflowInput: input.workflowInput,
      }),
      timeoutMs: WORKFLOW_CLASSIFIER_TIMEOUT_MS,
      usage: buildWorkflowClassifierUsage({
        actorContext: ledgerActor.actorContext,
        stepRunId: input.stepRun.id,
        workflowRunId: input.workflowRunId,
      }),
    })
    const output = resolveWorkflowClassifierOutcome(config.data, answer)
    return { ok: true, output, summary: summarizeOutcome(output) }
  } catch (error) {
    return { ok: false, summary: describeWorkflowClassifierFailure(error) }
  } finally {
    stopHeartbeat()
  }
}
