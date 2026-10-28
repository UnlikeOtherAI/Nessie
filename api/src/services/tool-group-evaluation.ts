import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import { ToolGroupEvaluationSelectorSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { checkBudget, createInferenceService, recordInferenceUsage, isCreditsExhaustedError, LedgerIdentityError,
  type LedgerIdentityService,
  type LedgerInvocation } from '@nessie/runtime'
import { assertAgentModelSelection } from '@nessie/team-admin'
import { evaluateToolGroupTrial, getToolGroupEvaluationManifest, validateToolGroupTrialSelector,
  type ToolGroupInferenceEvent } from '@nessie/worker/tool-groups'

import { requireToolGroupEvaluationAuthority, toolGroupEvaluationScope,
  ToolGroupEvaluationError } from './tool-group-evaluation-authority.js'
import { claimToolGroupEvaluation, evaluationJson, readToolGroupEvaluation,
  toolGroupEvaluationRecord, writeToolGroupEvaluation } from './tool-group-evaluation-store.js'

export type ToolGroupEvaluationDeps = {
  prisma: PrismaClient
  config: ModelConfig
  ledgerIdentity: LedgerIdentityService | null
  sourceRevision?: string | null
  authorize: Parameters<typeof requireToolGroupEvaluationAuthority>[0]['authorize']
  createInference?: typeof createInferenceService
  recordUsage?: typeof recordInferenceUsage
  validateModel?: typeof assertAgentModelSelection
  budget?: typeof checkBudget
  evaluate?: typeof evaluateToolGroupTrial
}

const authority = (deps: ToolGroupEvaluationDeps, actor: AuthorizedActionContext, spend = false) =>
  requireToolGroupEvaluationAuthority({ ...deps, actor, baseUrl: deps.config.baseUrl, spend })

export const readToolGroupEvaluationManifest = async (
  deps: ToolGroupEvaluationDeps, actor: AuthorizedActionContext,
) => {
  await authority(deps, actor)
  return getToolGroupEvaluationManifest()
}

export const getToolGroupEvaluationResult = async (deps: ToolGroupEvaluationDeps,
  actor: AuthorizedActionContext, trialId: string) => {
  // Normal request authentication refreshes membership; readback also checks the original human and team.
  await authority(deps, actor)
  return toolGroupEvaluationRecord(await readToolGroupEvaluation(deps.prisma, toolGroupEvaluationScope(actor), trialId))
}

/** One durable selector claim, one bounded fixture evaluation, and no retries, fallback or business handlers. */
export const runToolGroupEvaluation = async (deps: ToolGroupEvaluationDeps,
  actor: AuthorizedActionContext, received: unknown) => {
  const selector = ToolGroupEvaluationSelectorSchema.parse(received)
  let trial: ReturnType<typeof validateToolGroupTrialSelector>
  try { trial = validateToolGroupTrialSelector(selector) } catch {
    throw new ToolGroupEvaluationError('EVALUATION_SELECTOR_INVALID', 'Choose an exact selector from the current bank.', 400)
  }
  const admitted = await authority(deps, actor)
  // Read an already claimed result before catalog/budget validation: a later model disable or exhausted budget
  // must not hide its receipt. A started row remains unknown/busy; it never enters inference again.
  const existing = await deps.prisma.toolGroupEvaluationTrial.findFirst({ where: {
    organizationId: admitted.scope.organizationId, teamId: admitted.scope.teamId, trialId: selector.trialId,
  } })
  if (existing) {
    const owned = await readToolGroupEvaluation(deps.prisma, admitted.scope, selector.trialId)
    if (owned.bankHash !== selector.bankHash || owned.caseId !== selector.caseId
      || owned.variantId !== selector.variantId
      || owned.modelPreset !== selector.modelPreset || owned.repeat !== selector.repeat) {
      throw new ToolGroupEvaluationError('EVALUATION_SELECTOR_CONFLICT', 'The stable trial identity names a different selector.', 409)
    }
    return toolGroupEvaluationRecord(owned)
  }
  const spending = await authority(deps, actor, true)
  await (deps.validateModel ?? assertAgentModelSelection)(deps.prisma, {
    config: deps.config, organizationId: admitted.scope.organizationId, teamId: admitted.scope.teamId,
    actingUserId: admitted.scope.createdByUserId, provider: trial.profile.serviceId, model: trial.profile.modelName,
    requestHeaders: spending.headers,
  })
  const budget = await (deps.budget ?? checkBudget)(deps.prisma, actor.tenant, { isHuman: true })
  if (budget.action === 'block') throw new ToolGroupEvaluationError('EVALUATION_BUDGET_BLOCKED', budget.reason, 402)
  const claim = await claimToolGroupEvaluation(deps.prisma, admitted.scope, selector, deps.sourceRevision ?? null)
  if (!claim.claimed) return toolGroupEvaluationRecord(claim.row)

  const journal: ToolGroupInferenceEvent[] = []
  const invocationIds = new Set<string>()
  const usageEventIds = new Set<string>()
  const metering = { status: 'not_recorded' as 'not_recorded' | 'recorded' | 'unknown',
    uncertainty: null as { stage: 'usage'; code: string } | null }
  type FailureStage = 'authority' | 'budget' | 'capabilities' | 'usage' | 'bounds' | 'journal' | 'evaluation'
  const local = { failure: null as { stage: FailureStage; code: string } | null }
  const captureFailure = (stage: FailureStage, error: unknown, fallback: string) => {
    local.failure = { stage, code: error instanceof ToolGroupEvaluationError || error instanceof LedgerIdentityError
      ? error.code : isCreditsExhaustedError(error) ? 'CREDITS_EXHAUSTED' : fallback }
  }
  const uncertainUsage = (code: string) => {
    metering.status = 'unknown'
    metering.uncertainty = { stage: 'usage', code }
  }
  let client: ReturnType<typeof createInferenceService> | undefined
  const settings = getToolGroupEvaluationManifest().settings
  let inferenceCount = 0
  const adapterCapabilities: Array<{ model: string; provider: string;
    toolCallingMode: string; supportsStreaming: boolean }> = []
  const writeUsage = async (invocations: LedgerInvocation[], usage: typeof admitted.usage, interrupted = false) => {
    if (!invocations.length) { uncertainUsage('EVALUATION_USAGE_MISSING'); return }
    for (const invocation of invocations) invocationIds.add(invocation.invocationId)
    try {
      await (deps.recordUsage ?? recordInferenceUsage)(deps.prisma, { attribution: usage,
        invocations: invocations.map(invocation => ({ ...invocation, provider: trial.profile.serviceId, metadata: {
          ...invocation.metadata, connectorProvider: invocation.provider,
          evaluationTrialId: selector.trialId, evaluationBankHash: selector.bankHash,
        } })) })
      const rows = await deps.prisma.tokenLedgerEvent.findMany({ where: {
        organizationId: admitted.scope.organizationId, teamId: admitted.scope.teamId,
        userId: admitted.scope.createdByUserId, provider: trial.profile.serviceId,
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
    const result = await (deps.evaluate ?? evaluateToolGroupTrial)({ selector, executionId: claim.row.id,
      recordEvent: async event => {
        if (event.executionId !== claim.row.id || event.trialId !== selector.trialId) {
          const error = new ToolGroupEvaluationError('EVALUATION_JOURNAL_SCOPE', 'The inference journal has a different claim.', 409)
          captureFailure('journal', error, error.code)
          throw error
        }
        journal.push(event)
        try {
          await writeToolGroupEvaluation(deps.prisma, claim.row, { journal: evaluationJson(journal),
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
        if (inferenceCount > settings.maxTurns
          || inferenceCount * settings.maxOutputTokens > settings.maxTotalOutputTokens
          || request.maxOutputTokens !== settings.maxOutputTokens
          || request.reasoningEffort !== settings.reasoningEffort) {
          const error = new ToolGroupEvaluationError('EVALUATION_INFERENCE_BOUND', 'The fixed inference bound was exceeded.', 400)
          captureFailure('bounds', error, error.code)
          throw error
        }
        let current: Awaited<ReturnType<typeof authority>>
        try { current = await authority(deps, actor, true) } catch (error) {
          captureFailure('authority', error, 'EVALUATION_AUTHORITY_UNSETTLED')
          throw error
        }
        const active = client!
        try {
          const currentBudget = await (deps.budget ?? checkBudget)(deps.prisma, actor.tenant, { isHuman: true })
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
        let response
        try {
          const authorized = { ...request, model: trial.profile.modelName, actorContext: actor,
            requestHeaders: current.headers }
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
          throw error
        }
        await writeUsage(response.invocations, current.usage)
        return response
      },
    })
    const state = metering.status === 'unknown' ? 'unknown' : local.failure
      || ['provider_error', 'model_mismatch', 'provider_output_limit'].includes(result.stop) ? 'failed' : 'completed'
    const failureCode = local.failure?.code ?? (result.stop === 'provider_error'
      ? result.providerFailure?.providerCode ?? 'EVALUATION_PROVIDER_ERROR'
      : metering.status === 'unknown' ? 'EVALUATION_USAGE_UNSETTLED' : state === 'failed' ? result.stop : null)
    await writeToolGroupEvaluation(deps.prisma, claim.row, {
      state, result: evaluationJson({ ...result, stop: local.failure ? 'transport_error' : result.stop,
        probeStop: result.stop, providerFailure: local.failure ? null : result.providerFailure,
        ...(local.failure ? { probeProviderFailure: result.providerFailure } : {}),
        transportFailure: local.failure, usageUncertainty: metering.uncertainty,
        failureStage: local.failure?.stage ?? (result.stop === 'provider_error' ? 'inference'
          : metering.status === 'unknown' ? 'usage' : null), adapterCapabilities }),
      finishedAt: new Date(), meteringStatus: metering.status,
      invocationIds: [...invocationIds], usageEventIds: [...usageEventIds],
      failureCode,
    })
  } catch (error) {
    // If this write also fails, the existing started claim remains the fence. Never erase or reclaim it.
    if (!local.failure) captureFailure('evaluation', error, 'EVALUATION_UNSETTLED')
    await writeToolGroupEvaluation(deps.prisma, claim.row, { state: 'unknown', finishedAt: new Date(),
      result: evaluationJson({ selector, executionId: claim.row.id, stop: 'transport_error',
        transportFailure: local.failure, usageUncertainty: metering.uncertainty, adapterCapabilities }),
      failureCode: local.failure!.code, invocationIds: [...invocationIds], usageEventIds: [...usageEventIds],
      meteringStatus: metering.status })
  } finally { client?.close() }
  return toolGroupEvaluationRecord(await readToolGroupEvaluation(deps.prisma, admitted.scope, selector.trialId))
}
