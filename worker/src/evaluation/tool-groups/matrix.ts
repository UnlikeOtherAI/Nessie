import type { ToolGroupEvaluationResult, ToolGroupTransportFailure } from './outcome.js'
import { selectToolGroupTrials, validateToolGroupTrialSelector, type ToolGroupTrialSelector } from './manifest.js'

export type ToolGroupMatrixClaim = { status: 'claimed'; claimId: string }
  | { status: 'completed'; result: ToolGroupEvaluationResult }
  | { status: 'unknown' }

/** A journal implementation must claim atomically and persist before resolving. No lease reclaim is implied. */
export type ToolGroupMatrixJournal = {
  claim: (selector: ToolGroupTrialSelector) => Promise<ToolGroupMatrixClaim>
  complete: (input: { claimId: string; result: ToolGroupEvaluationResult }) => Promise<void>
  markUnknown: (input: { claimId: string; trialId: string;
    reason: 'adapter_error' | 'receipt_mismatch' | 'unknown_stop' }) => Promise<void>
}
/** Only the normal authenticated product transport implements this; the driver never receives credentials. */
export type ToolGroupMatrixAdapter = {
  execute: (selector: ToolGroupTrialSelector) => Promise<ToolGroupEvaluationResult>
}
export type ToolGroupMatrixBatchResult = {
  mode: 'PLAN_ONLY' | 'EXECUTED'
  planned: ToolGroupTrialSelector[]
  /** Selectors outside this bounded plan, not the number of accepted or successful trials. */
  remaining: number
  /** Planned selectors without a terminal journal result, including an unresolved held attempt. */
  uncompletedPlanned: number
  completed: Array<{ trialId: string; stop: ToolGroupEvaluationResult['stop']; replayed: boolean }>
  held: { trialId: string; reason: 'unknown_acceptance' | 'adapter_error' | 'receipt_mismatch'
    | 'provider_error' | 'model_mismatch' | 'provider_output_limit' | 'transport_error' | 'unknown_stop'
    transportFailure?: ToolGroupTransportFailure } | null
  taskExecution: 'NOT_RUN'
  fullWorkerLoop: 'NOT_RUN'
  realHandlerExecution: 'NOT_RUN'
}

const resultIdentityMatches = (selector: ToolGroupTrialSelector, result: ToolGroupEvaluationResult): boolean => {
  try {
    validateToolGroupTrialSelector(result.selector)
    return Object.keys(selector).every(key => selector[key as keyof ToolGroupTrialSelector]
      === result.selector[key as keyof ToolGroupTrialSelector])
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(result.executionId)
  } catch { return false }
}
const knownStops = new Set(['final_answer', 'operation_selected', 'worker_handoff', 'turn_limit',
  'provider_error', 'model_mismatch', 'provider_output_limit', 'transport_error'])
const failureIsValid = (failure: ToolGroupTransportFailure): boolean => !!failure
  && ['authority', 'budget', 'capabilities', 'usage', 'bounds', 'journal', 'evaluation'].includes(failure.stage)
  && typeof failure.code === 'string' && failure.code.length > 0

const resultMatches = (selector: ToolGroupTrialSelector, result: ToolGroupEvaluationResult): boolean => {
  try {
    if (!resultIdentityMatches(selector, result)) return false
    if (result.transportFailure != null && !failureIsValid(result.transportFailure)) return false
    if (result.usageUncertainty != null && (result.usageUncertainty.stage !== 'usage'
      || !failureIsValid(result.usageUncertainty))) return false
    if (result.stop === 'transport_error') return failureIsValid(result.transportFailure)
    const trial = validateToolGroupTrialSelector(result.selector)
    return result.caseId === trial.caseId && result.variantId === trial.variantId
      && result.capabilityId === trial.capabilityId && result.language === trial.language
      && result.configuredModel === trial.profile.modelName && result.configuredService === trial.profile.serviceId
      && result.caseBankHash === trial.caseBankHash && result.catalogueHash === trial.catalogueHash
      && result.fixtureSetup.hash === trial.fixtureSetup.hash
      && result.fixtureSetup.version === trial.fixtureSetup.version
      && JSON.stringify(result.fixtureSetup.content) === JSON.stringify(trial.fixtureSetup.content)
      && result.taskExecution === 'NOT_RUN' && result.fullWorkerLoop === 'NOT_RUN'
      && result.realHandlerExecution === 'NOT_RUN'
  } catch { return false }
}

/** Default is plan only. Execution is sequential, bounded and never retries an unresolved or failed trial. */
export const runToolGroupEvaluationBatch = async (input: {
  selectors?: readonly ToolGroupTrialSelector[]
  limit?: number
  execute?: boolean
  adapter?: ToolGroupMatrixAdapter
  journal?: ToolGroupMatrixJournal
} = {}): Promise<ToolGroupMatrixBatchResult> => {
  const selectors = input.selectors ?? selectToolGroupTrials()
  const limit = input.limit ?? 1
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 936) {
    throw new Error('Batch limit must be between 1 and 936.')
  }
  const seen = new Set<string>()
  for (const selector of selectors) {
    validateToolGroupTrialSelector(selector)
    if (seen.has(selector.trialId)) throw new Error('A matrix batch cannot contain duplicate trial IDs.')
    seen.add(selector.trialId)
  }
  const planned = selectors.slice(0, limit).map(selector => ({ ...selector }))
  const output: ToolGroupMatrixBatchResult = { mode: input.execute ? 'EXECUTED' : 'PLAN_ONLY', planned,
    remaining: Math.max(0, selectors.length - planned.length), uncompletedPlanned: planned.length,
    completed: [], held: null,
    taskExecution: 'NOT_RUN', fullWorkerLoop: 'NOT_RUN', realHandlerExecution: 'NOT_RUN' }
  if (!input.execute) return output
  const { adapter, journal } = input
  if (!adapter || !journal) throw new Error('Execution requires an authorized adapter and durable claim journal.')
  for (const selector of planned) {
    const claim = await journal.claim(selector)
    if (claim.status === 'unknown') {
      output.held = { trialId: selector.trialId, reason: 'unknown_acceptance' }
      break
    }
    let result: ToolGroupEvaluationResult
    if (claim.status === 'completed') result = claim.result
    else {
      try { result = await adapter.execute(selector) } catch {
        await journal.markUnknown({ claimId: claim.claimId, trialId: selector.trialId, reason: 'adapter_error' })
        output.held = { trialId: selector.trialId, reason: 'adapter_error' }
        break
      }
    }
    const unknownStop = resultIdentityMatches(selector, result) && !knownStops.has(result.stop)
    if (unknownStop || !resultMatches(selector, result)) {
      const reason = unknownStop ? 'unknown_stop' : 'receipt_mismatch'
      if (claim.status === 'claimed') {
        await journal.markUnknown({ claimId: claim.claimId, trialId: selector.trialId, reason })
      }
      output.held = { trialId: selector.trialId, reason }
      break
    }
    if (claim.status === 'claimed') await journal.complete({ claimId: claim.claimId, result })
    output.completed.push({ trialId: selector.trialId, stop: result.stop, replayed: claim.status === 'completed' })
    output.uncompletedPlanned = planned.length - output.completed.length
    if (result.stop === 'transport_error' || result.transportFailure || result.usageUncertainty) {
      output.held = { trialId: selector.trialId, reason: 'transport_error',
        transportFailure: result.transportFailure ?? result.usageUncertainty ?? undefined }
      break
    }
    if (['provider_error', 'model_mismatch', 'provider_output_limit'].includes(result.stop)) {
      const reason = result.stop as 'provider_error' | 'model_mismatch' | 'provider_output_limit'
      output.held = { trialId: selector.trialId, reason }
      break
    }
  }
  return output
}
