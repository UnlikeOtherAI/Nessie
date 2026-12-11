import type { ConsolidationProgress } from '@nessie/memory'
import type { MemoryKind } from '@nessie/schemas'
import { providerFailureDetails } from '@nessie/runtime'
import type { ArmId } from './arms.js'
import type { WriterResponseShape } from './writer-cap-wire.js'

export type AcquisitionProgress = ConsolidationProgress
  | { stage: 'episode'; code: 'missing_episode' | 'episode_order_mismatch'; episodeId: string }
  | { stage: 'source'; code: 'feedback_cutoff' | 'feedback_outside_cutoff'; postedAt: string; cutoff: string }
  | { stage: 'extraction'; code: 'followup_received' | 'followup_missing'; messageCount: number }
  | { stage: 'extraction'; code: 'provider_request_ready' | 'causal_history_mismatch' | 'frozen_failure' }
  | { stage: 'extraction'; code: 'writer_wire'; maxCompletionTokens: number; endpoint: string; model: string;
    reasoningEffort: 'low'; requestHashWithoutCap: string; response: WriterResponseShape }
  | { stage: 'extraction'; code: 'proposal_sources'; candidates: Array<{ kind: MemoryKind | null;
    citesInitialRun: boolean; citesSecondRun: boolean; citesSecondHumanTurn: boolean }> }

export type AcquisitionStep = AcquisitionProgress & { sourceRunId?: string }
export type AcquisitionIssue = {
  stage: AcquisitionProgress['stage']; code: string; httpStatus?: number; providerCode?: string; finishReason?: string
}

const SAFE_PROVIDER_CODES = new Set(['inference_empty_output', 'openai_transport_interrupted',
  'structured_output_failed', 'openai_stream_provider_error',
  'openai_protocol_incomplete_stream', 'openai_protocol_invalid_chunk', 'openai_protocol_malformed_frame',
  'openai_protocol_invalid_tool_call', 'openai_protocol_incomplete_tool_call', 'openai_protocol_invalid_usage'])
const SAFE_FINISH_REASONS = new Set(['stop', 'length', 'tool-call', 'content-filter', 'error', 'other'])
export type AcquisitionTrace = {
  fixtureId: string
  armId: ArmId
  taskId: string
  repeat: number
  steps: AcquisitionStep[]
  issue: AcquisitionIssue | null
}

/** An episode receipt must name the exact scripted history assigned before the run. */
export const missingAcquisitionEpisode = (
  expected: readonly string[], observed: readonly string[],
): AcquisitionProgress | null => {
  if (expected.length === observed.length && expected.every((episodeId, index) => episodeId === observed[index])) {
    return null
  }
  const missing = expected.find(episodeId => !observed.includes(episodeId))
  if (missing) return { stage: 'episode', code: 'missing_episode', episodeId: missing }
  return { stage: 'episode', code: 'episode_order_mismatch',
    episodeId: observed.find((episodeId, index) => episodeId !== expected[index]) ?? expected[0]! }
}

/** Exception details stay private. Only our checkpoints and a structured HTTP status leave the harness. */
export const interruptedAcquisition = (steps: readonly AcquisitionStep[], error: unknown): AcquisitionIssue => {
  const { stage, code } = steps.at(-1) ?? { stage: 'episode', code: 'unverified_episode' }
  const details = stage === 'extraction' ? providerFailureDetails(error) : undefined
  const httpStatus = details?.statusCode
  const providerCode = details?.providerCode
  const invocation = stage === 'extraction' && error instanceof Error && 'invocation' in error ? error.invocation : null
  const finish = invocation && typeof invocation === 'object' && 'finishReason' in invocation
    ? invocation.finishReason : null
  return { stage, code, ...(httpStatus !== undefined && Number.isInteger(httpStatus)
    && httpStatus >= 400 && httpStatus < 600 ? { httpStatus } : {}),
  ...(providerCode && SAFE_PROVIDER_CODES.has(providerCode) ? { providerCode } : {}),
  ...(typeof finish === 'string' && SAFE_FINISH_REASONS.has(finish) ? { finishReason: finish } : {}) }
}

/** The successful save of a fact or episodic memory does not establish learned-document acquisition. */
export const missingAcquisitionDocument = (steps: readonly AcquisitionStep[]): AcquisitionIssue => {
  const blocker = steps.findLast(step => step.stage === 'episode'
    || (step.stage === 'source' && !['checking', 'reading', 'feedback_cutoff'].includes(step.code))
    || (step.stage === 'extraction' && ['no_utility_model', 'no_source_messages', 'invalid_json', 'invalid_schema']
      .includes(step.code))
    || (step.stage === 'admission' && ['candidate_refused', 'documents_disabled'].includes(step.code)))
  if (blocker) return { stage: blocker.stage, code: blocker.code }
  const extraction = steps.findLast(step => step.stage === 'extraction' && step.code === 'complete')
  if (extraction?.stage === 'extraction' && extraction.code === 'complete' && extraction.learnedCandidateCount === 0) {
    return { stage: 'extraction', code: extraction.candidateCount ? 'no_document_candidate' : 'no_candidates' }
  }
  const admission = steps.findLast(step => step.stage === 'admission' && step.code === 'complete')
  if (admission?.stage === 'admission' && admission.learnedCandidateCount === 0) {
    return { stage: 'admission', code: 'no_document_admitted' }
  }
  return { stage: 'save', code: 'document_not_saved' }
}
