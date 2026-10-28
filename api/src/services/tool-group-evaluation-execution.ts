import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext, ToolGroupEvaluationSelector } from '@nessie/schemas'
import { checkBudget, createInferenceService, recordInferenceUsage, isCreditsExhaustedError,
  LedgerIdentityError, sanitizeUoaAuthorityFailure,
  type LedgerInvocation, type InferenceRequest, type ProviderProtocolCapture, type ProviderProtocolCaptureEvent, type UoaAuthorityFailure } from '@nessie/runtime'
import { assertAgentModelSelection } from '@nessie/team-admin'
import { evaluateToolGroupTrial, type ToolGroupInferenceEvent } from '@nessie/worker/tool-groups'
import { requireToolGroupEvaluationAuthority, ToolGroupEvaluationError,
  type toolGroupEvaluationScope } from './tool-group-evaluation-authority.js'
import { evaluationJson } from './tool-group-evaluation-store.js'
import type { CampaignPolicyReceipt } from './tool-group-campaign-funding-types.js'
import type { ToolGroupEvaluationDeps } from './tool-group-evaluation.js'

export type EvaluationReceiptWrite = Pick<Prisma.ToolGroupEvaluationTrialUpdateManyMutationInput,
  'state' | 'journal' | 'result' | 'finishedAt' | 'meteringStatus' | 'invocationIds' | 'usageEventIds' | 'failureCode'>
export type EvaluationJournalEvent = ToolGroupInferenceEvent | {
  type: 'inference_attempted' | 'inference_admitted' | 'dispatch_started' | 'usage_recorded' | 'usage_unknown'
  executionId: string; trialId: string; requestId: string; at: string
  fundingPolicy?: Pick<CampaignPolicyReceipt, 'policyId' | 'policyVersion' | 'runId' | 'budgetRunId'>
} | {
  type: 'provider_protocol_capture'; executionId: string; trialId: string; requestId: string
  event: ProviderProtocolCaptureEvent
}
export type EvaluationExecution = {
  selector: ToolGroupEvaluationSelector
  executionId: string
  scope: ReturnType<typeof toolGroupEvaluationScope>
  trial: ReturnType<typeof import('@nessie/worker/tool-groups').validateToolGroupTrialSelector>
  settings: { maxTurns: number; maxOutputTokens: number; maxTotalOutputTokens: number; reasoningEffort: string }
  evaluate: typeof evaluateToolGroupTrial
  persist: (data: EvaluationReceiptWrite) => Promise<void>
  billingRunId: string
  beforeDispatch: (request: InferenceRequest) => Promise<CampaignPolicyReceipt>
  campaignId?: string
}

/** Shared bounded execution; callers must supply an already persisted, permanently held claim. */
export const executeClaimedToolGroupEvaluation = async (deps: ToolGroupEvaluationDeps,
  actor: AuthorizedActionContext, input: EvaluationExecution): Promise<void> => {
  const { selector, executionId, scope, trial, persist } = input
  const authority = (currentActor: AuthorizedActionContext) => requireToolGroupEvaluationAuthority({
    ...deps, actor: currentActor, baseUrl: deps.config.baseUrl, spend: true,
    billingExecution: { runId: input.billingRunId },
  })
  const journal: EvaluationJournalEvent[] = []
  const invocationIds = new Set<string>()
  const usageEventIds = new Set<string>()
  const metering = { status: 'not_recorded' as 'not_recorded' | 'recorded' | 'unknown',
    uncertainty: null as { stage: 'usage'; code: string } | null }
  type FailureStage = 'authority' | 'model' | 'budget' | 'capabilities' | 'usage' | 'bounds' | 'journal' | 'evaluation'
  const local = { failure: null as {
    stage: FailureStage; code: string; authorityFailure?: UoaAuthorityFailure
  } | null }
  const captureFailure = (stage: FailureStage, error: unknown, fallback: string) => {
    const authorityFailure = stage === 'authority'
      ? sanitizeUoaAuthorityFailure((error as { authorityFailure?: unknown } | null)?.authorityFailure) : undefined
    local.failure = { stage, ...(authorityFailure ? { authorityFailure } : {}),
      code: error instanceof ToolGroupEvaluationError || error instanceof LedgerIdentityError
      ? error.code : isCreditsExhaustedError(error) ? 'CREDITS_EXHAUSTED' : fallback }
  }
  const uncertainUsage = (code: string) => {
    metering.status = 'unknown'
    metering.uncertainty = { stage: 'usage', code }
  }
  let client: ReturnType<typeof createInferenceService> | undefined
  const settings = input.settings
  let inferenceCount = 0
  const protocolCapture = { dispatches: 0, events: 0, terminals: 0, complete: 0 }
  const adapterCapabilities: Array<{ model: string; provider: string;
    toolCallingMode: string; supportsStreaming: boolean }> = []
  const boundary = async (type: Exclude<EvaluationJournalEvent['type'],
    'inference_started' | 'inference_finished' | 'provider_protocol_capture'>,
    requestId: string, fundingPolicy?: Pick<CampaignPolicyReceipt, 'policyId' | 'policyVersion' | 'runId' | 'budgetRunId'>) => {
    journal.push({ type, executionId, trialId: selector.trialId, requestId, at: new Date().toISOString(),
      ...(fundingPolicy ? { fundingPolicy } : {}) })
    try { await persist({ journal: evaluationJson(journal) }) } catch (error) {
      captureFailure('journal', error, 'EVALUATION_JOURNAL_UNSETTLED')
      throw error
    }
  }
  const writeUsage = async (invocations: LedgerInvocation[],
    usage: Awaited<ReturnType<typeof requireToolGroupEvaluationAuthority>>['usage'], interrupted = false) => {
    if (!invocations.length) { uncertainUsage('EVALUATION_USAGE_MISSING'); return }
    for (const invocation of invocations) invocationIds.add(invocation.invocationId)
    try {
      await (deps.recordUsage ?? recordInferenceUsage)(deps.prisma, { attribution: usage,
        invocations: invocations.map(invocation => ({ ...invocation, provider: trial.profile.serviceId, metadata: {
          ...invocation.metadata, connectorProvider: invocation.provider,
          evaluationTrialId: selector.trialId, evaluationBankHash: selector.bankHash,
          evaluationAttemptId: executionId, ...(input.campaignId ? { evaluationCampaignId: input.campaignId } : {}),
        } })) })
      const rows = await deps.prisma.tokenLedgerEvent.findMany({ where: {
        organizationId: scope.organizationId, teamId: scope.teamId,
        userId: scope.createdByUserId, provider: trial.profile.serviceId,
        inferenceInvocationId: { in: invocations.map(row => row.invocationId) },
      }, select: { id: true } })
      for (const row of rows) usageEventIds.add(row.id)
      if (rows.length !== invocations.length) throw new Error('Incomplete usage receipts')
      const complete = invocations.every(({ usage: tokens }) => typeof tokens.inputTokens === 'number'
        && Number.isSafeInteger(tokens.inputTokens) && tokens.inputTokens >= 0
        && typeof tokens.outputTokens === 'number' && Number.isSafeInteger(tokens.outputTokens) && tokens.outputTokens >= 0)
      if (interrupted || !complete) uncertainUsage(interrupted ? 'EVALUATION_USAGE_INTERRUPTED' : 'EVALUATION_USAGE_INCOMPLETE')
      else if (metering.status !== 'unknown') metering.status = 'recorded'
    } catch { uncertainUsage('EVALUATION_USAGE_UNSETTLED') }
  }
  try {
    // The preset supplies the compiled dialect too: changing only serviceId would retain DeepSeek on Alibaba/Vercel.
    client = (deps.createInference ?? createInferenceService)({ ...trial.profile,
      apiKey: deps.config.apiKey, baseUrl: deps.config.baseUrl })
    const result = await input.evaluate({ selector, executionId,
      recordEvent: async event => {
        if (event.executionId !== executionId || event.trialId !== selector.trialId) {
          const error = new ToolGroupEvaluationError('EVALUATION_JOURNAL_SCOPE', 'The inference journal has a different claim.', 409)
          captureFailure('journal', error, error.code)
          throw error
        }
        journal.push(event)
        try {
          await persist({ journal: evaluationJson(journal),
            invocationIds: [...invocationIds], usageEventIds: [...usageEventIds], meteringStatus: metering.status })
        } catch (error) { captureFailure('journal', error, 'EVALUATION_JOURNAL_UNSETTLED'); throw error }
      },
      infer: async request => {
        if (metering.status === 'unknown') {
          const error = new ToolGroupEvaluationError('EVALUATION_USAGE_UNSETTLED', 'Prior inference usage is unsettled.', 503)
          captureFailure('usage', error, error.code)
          throw error
        }
        inferenceCount += 1
        if (typeof request.requestId !== 'string' || !request.requestId
          || inferenceCount > settings.maxTurns
          || inferenceCount * settings.maxOutputTokens > settings.maxTotalOutputTokens
          || request.maxOutputTokens !== settings.maxOutputTokens
          || request.reasoningEffort !== settings.reasoningEffort) {
          const error = new ToolGroupEvaluationError('EVALUATION_INFERENCE_BOUND', 'The fixed inference bound was exceeded.', 400)
          captureFailure('bounds', error, error.code)
          throw error
        }
        let current: Awaited<ReturnType<typeof authority>>
        const turnActor: AuthorizedActionContext = { ...actor, tenant: { ...actor.tenant, projectId: undefined },
          actionContext: { ...actor.actionContext,
          requestId: request.requestId!, correlationId: actor.actionContext.requestId } }
        await boundary('inference_attempted', request.requestId!)
        try { current = await authority(turnActor) } catch (error) {
          captureFailure('authority', error, 'EVALUATION_AUTHORITY_UNSETTLED')
          throw error
        }
        const active = client!
        try {
          const currentBudget = await (deps.budget ?? checkBudget)(deps.prisma,
            { ...actor.tenant, projectId: undefined }, { isHuman: true })
          if (currentBudget.action === 'block') {
            throw new ToolGroupEvaluationError('EVALUATION_BUDGET_BLOCKED', currentBudget.reason, 402)
          }
        } catch (error) { captureFailure('budget', error, 'EVALUATION_BUDGET_UNAVAILABLE'); throw error }
        try {
          const { effectiveSnapshot } = await active.getCapabilities(trial.profile.modelName)
          adapterCapabilities.push({ model: effectiveSnapshot.model, provider: effectiveSnapshot.provider,
            toolCallingMode: effectiveSnapshot.toolCallingMode,
            supportsStreaming: effectiveSnapshot.supportsStreaming })
        } catch (error) { captureFailure('capabilities', error, 'EVALUATION_CAPABILITIES_UNAVAILABLE'); throw error }
        try {
          await (deps.validateModel ?? assertAgentModelSelection)(deps.prisma, {
            config: deps.config, organizationId: scope.organizationId, teamId: scope.teamId,
            actingUserId: scope.createdByUserId, provider: trial.profile.serviceId, model: trial.profile.modelName,
            requestHeaders: current.headers,
          })
        } catch (error) { captureFailure('model', error, 'EVALUATION_MODEL_UNAVAILABLE'); throw error }
        let funding: CampaignPolicyReceipt
        try { funding = await input.beforeDispatch(request) } catch (error) {
          captureFailure('usage', error, 'EVALUATION_SPEND_READINESS_UNAVAILABLE')
          throw error
        }
        await boundary('inference_admitted', request.requestId!, { policyId: funding.policyId,
          policyVersion: funding.policyVersion, runId: funding.runId, budgetRunId: funding.budgetRunId })
        await boundary('dispatch_started', request.requestId!)
        protocolCapture.dispatches += 1
        const providerProtocolCapture: ProviderProtocolCapture = {
          scope: 'agent-reliability-synthetic-bank-v1', bankSha256: selector.bankHash,
          toolNames: (request.tools ?? []).map(tool => tool.toolName),
          onEvent: event => {
            protocolCapture.events += 1
            if (event.type === 'terminal') {
              protocolCapture.terminals += 1
              if (event.captureComplete && event.done && event.outcome === 'complete') protocolCapture.complete += 1
            }
            journal.push({ type: 'provider_protocol_capture', executionId, trialId: selector.trialId,
              requestId: request.requestId!, event: structuredClone(event) })
          },
        }
        const persistCapture = async () => {
          try { await persist({ journal: evaluationJson(journal) }) } catch (error) {
            captureFailure('journal', error, 'EVALUATION_PROTOCOL_CAPTURE_UNSETTLED')
            throw error
          }
        }
        let response
        try {
          const authorized = { ...request, model: trial.profile.modelName, actorContext: turnActor,
            requestHeaders: current.headers, providerProtocolCapture }
          if (active.stream) {
            const stream = active.stream(authorized)
            let next = await stream.next()
            while (!next.done) next = await stream.next()
            response = next.value
          } else response = await active.run(authorized)
        } catch (error) {
          const invocation = (error as { invocation?: LedgerInvocation } | null)?.invocation
          // Preserve the original provider error even when its usage receipt is partial or absent.
          await writeUsage(invocation ? [invocation] : [], current.usage, true)
          await boundary('usage_unknown', request.requestId!)
          await persistCapture()
          throw error
        }
        await persistCapture()
        await writeUsage(response.invocations, current.usage)
        await boundary(metering.status === 'recorded' ? 'usage_recorded' : 'usage_unknown', request.requestId!)
        return response
      },
    })
    const providerProtocolCapture = { ...protocolCapture, status: protocolCapture.dispatches > 0
      && protocolCapture.terminals === protocolCapture.dispatches && protocolCapture.complete === protocolCapture.dispatches ? 'complete' : protocolCapture.events ? 'incomplete' : 'not_captured' }
    const state = metering.status === 'unknown' ? 'unknown' : local.failure
      || ['provider_error', 'model_mismatch', 'provider_output_limit'].includes(result.stop) ? 'failed' : 'completed'
    const failureCode = local.failure?.code ?? (result.stop === 'provider_error'
      ? result.providerFailure?.providerCode ?? 'EVALUATION_PROVIDER_ERROR'
      : metering.status === 'unknown' ? 'EVALUATION_USAGE_UNSETTLED' : state === 'failed' ? result.stop : null)
    await persist({
      state, result: evaluationJson({ ...result, stop: local.failure ? 'transport_error' : result.stop,
        probeStop: result.stop, providerFailure: local.failure ? null : result.providerFailure,
        ...(local.failure ? { probeProviderFailure: result.providerFailure } : {}),
        transportFailure: local.failure, usageUncertainty: metering.uncertainty,
        failureStage: local.failure?.stage ?? (result.stop === 'provider_error' ? 'inference'
          : metering.status === 'unknown' ? 'usage' : null), adapterCapabilities, providerProtocolCapture }),
      finishedAt: new Date(), meteringStatus: metering.status,
      invocationIds: [...invocationIds], usageEventIds: [...usageEventIds],
      failureCode,
    })
  } catch (error) {
    // If this write also fails, the existing started claim remains the fence. Never erase or reclaim it.
    if (!local.failure) captureFailure('evaluation', error, 'EVALUATION_UNSETTLED')
    await persist({ state: 'unknown', finishedAt: new Date(),
      result: evaluationJson({ selector, executionId, stop: 'transport_error',
        transportFailure: local.failure, usageUncertainty: metering.uncertainty, adapterCapabilities,
        providerProtocolCapture: { ...protocolCapture, status: 'incomplete' } }),
      failureCode: local.failure!.code, invocationIds: [...invocationIds], usageEventIds: [...usageEventIds],
      meteringStatus: metering.status })
  } finally { client?.close() }
}
