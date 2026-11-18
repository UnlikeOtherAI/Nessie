import type { AgentFailureNoticeKey } from '@nessie/schemas'
import {
  isCreditsExhaustedError,
  isRequesterIdentityRefusal,
  providerFailureDetails,
} from '@nessie/runtime'
import { exponentialBackoffMs } from '@nessie/runtime/scheduling'
import { GoalBudgetError } from '@nessie/team-admin'
import { isRootAllowanceExhausted } from './root-allowance-stop.js'
import { GlobalAgentPlacementError } from './execute/global-agent-placement.js'
import { LocalInferenceDispatchError } from './execute/local-inference-dispatch.js'
import { PrivateAgentPlacementError } from './execute/private-agent-placement.js'
import { EmptyProviderResponseError, ProviderOutputLimitError } from './output-finalization.js'
import { CompletionReviewFormatError } from './follow-up-review.js'
import { RunAuthorityUnavailableError } from './run-live-authority.js'
import { WorkIdleError } from './work-idle.js'
import { RunSkillAdmissionError } from './execute/run-skill-error.js'
import { ContextEvidenceCapacityError } from './execute/context-state-store.js'

export type FailoverReason =
  | 'skill_unavailable'
  | 'skill_context_limit'
  | 'skill_parent_policy'
  | 'auth'
  | 'auth_permanent'
  | 'credentials_missing'
  | 'credentials_scope'
  | 'rate_limit'
  | 'credits_exhausted'
  | 'root_allowance_exhausted'
  | 'root_usage_unknown'
  | 'requester_identity'
  | 'identity_authority_unavailable'
  | 'billing'
  | 'billing_configuration'
  | 'provider_connection_unavailable'
  | 'provider_forbidden'
  | 'provider_rejected'
  | 'image_rejected'
  | 'context_overflow'
  | 'timeout'
  | 'overloaded'
  | 'model_not_found'
  | 'content_filter'
  | 'private_agent_placement'
  | 'global_agent_placement'
  | 'format'
  | 'empty_response'
  | 'provider_output_limit'
  | 'transient'
  /** The person's own computer, not a provider: the notice names what to check there. */
  | 'local_inference'
  /** A call or model showed no sign of life for the whole idle limit; the notice names it. */
  | 'work_idle'
  /** Retained tool originals the run still needs exceed its evidence allowance. */
  | 'context_evidence_capacity'
  | 'unknown'

export type RecoveryStrategy =
  | { action: 'retry'; delayMs: number }
  | { action: 'compact_and_retry' }
  | { action: 'fail_run' }
  | { action: 'surface_error' }
  | { action: 'abort' }

export const failureNoticeKeyForReason = (
  reason: FailoverReason,
  context?: {
    rootInputAllowanceDenied?: boolean; localInferenceNotice?: AgentFailureNoticeKey;
  },
): AgentFailureNoticeKey => {
  if (reason === 'local_inference') return context?.localInferenceNotice ?? 'local_inference'
  if (reason === 'root_allowance_exhausted' && context?.rootInputAllowanceDenied) return 'root_input_allowance'
  return reason
}

const IMAGE_CONTENT = /\bimages?\b|image_url|vision|multimodal|multi-modal/

const isContextOverflowMessage = (message: string): boolean =>
  message.includes('context')
  && (message.includes('length') || message.includes('overflow') || message.includes('too long') || message.includes('maximum'))

export const classifyError = (error: unknown): FailoverReason => {
  if (error instanceof RunSkillAdmissionError) return error.notice
  if (isRootAllowanceExhausted(error)) return 'root_allowance_exhausted'
  if (error instanceof WorkIdleError) return 'work_idle'
  if (error instanceof ContextEvidenceCapacityError) return 'context_evidence_capacity'
  // A local host's failure is never a provider's: a server that may just have
  // been restarting gets the transient retries, anything else is surfaced with
  // the notice that names what to check on that computer.
  if (error instanceof LocalInferenceDispatchError) return error.retryable ? 'transient' : 'local_inference'
  if (error instanceof RunAuthorityUnavailableError) return 'identity_authority_unavailable'
  if (error instanceof GoalBudgetError && error.code === 'GOAL_USAGE_UNKNOWN') return 'root_usage_unknown'
  if (error instanceof PrivateAgentPlacementError) return 'private_agent_placement'
  if (error instanceof GlobalAgentPlacementError) return 'global_agent_placement'
  if (error instanceof EmptyProviderResponseError) return 'empty_response'
  if (error instanceof ProviderOutputLimitError) return 'provider_output_limit'
  if (error instanceof CompletionReviewFormatError) return 'format'
  if (!(error instanceof Error)) return 'unknown'

  if (isCreditsExhaustedError(error)) {
    return 'credits_exhausted'
  }
  // Checked before the message patterns: UOA's refusal reads like a provider
  // 403, but it is the person's sign-in that changed, not the model's access.
  if (isRequesterIdentityRefusal(error)) {
    return 'requester_identity'
  }

  const message = error.message.toLowerCase()
  const providerFailure = providerFailureDetails(error)
  // Both spellings: a provider that says "status: 403", and this codebase's own
  // connector format, `<provider> <operation> request failed with HTTP <code>`
  // (connector-invocations.ts). The pattern only understood the first, so an
  // untyped error carrying the second classified purely on its words — and
  // every arm below that reads `status` was dead for exactly the errors the
  // runtime raises most.
  const statusMatch = message.match(/(?:status|http)[:\s]*(\d{3})/)
  const status = providerFailure?.statusCode
    ?? (statusMatch ? parseInt(statusMatch[1]!, 10) : null)

  // Ledger's own no-candidate refusal is distinct from a provider 503. It
  // says nothing about team credits or the specific state of any credential.
  if (status === 503 && providerFailure?.providerCode === 'ledger_upstream_key_unavailable') {
    return 'provider_connection_unavailable'
  }

  // These source-defined Ledger refusals happen before paid provider dispatch.
  // Model retries cannot repair billing credentials, tariff evidence or a
  // missing prepaid cost bound; unrelated service 503s remain retryable.
  if (status === 503 && (
    message.includes('ledger reservation runtime key is unavailable for ')
    || message.includes('ledger reservation runtime keys are misconfigured')
    || message.includes('deepseek paid dispatch requires current verified tariff and bounded text-chat evidence')
    || message.includes('uoa requires a provable prepaid cost bound')
  )) {
    return 'billing_configuration'
  }

  if (
    (message.includes('api key') || message.includes('api_key'))
    && (message.includes('missing') || message.includes('not configured') || message.includes('required'))
  ) {
    return 'credentials_missing'
  }
  if (
    (message.includes('product app key') || message.includes('api key'))
    && message.includes('unsafe')
    && message.includes('scope')
  ) {
    return 'credentials_scope'
  }
  if (status === 401 || message.includes('unauthorized')) {
    if (message.includes('invalid') || message.includes('malformed') || message.includes('revoked')) {
      return 'auth_permanent'
    }
    return 'auth'
  }
  // 403 is authenticated-but-not-permitted, and it had no branch at all: it
  // fell to `unknown`, whose reply says "an unexpected error" and whose
  // recovery is `abort`. A Ledger proxy token that authenticates fine but is
  // not scoped for the configured model answers exactly this way
  // (`<model> is not allowed for <service>`), so every agent in the deployment
  // failed instantly, identically, and with nothing pointing at the model
  // configuration that had just changed. It is terminal, not transient: no
  // amount of retrying widens a credential's scope.
  if (status === 403 || message.includes('forbidden')) {
    return 'provider_forbidden'
  }
  if (status === 429 || message.includes('rate limit') || message.includes('too many requests')) {
    return 'rate_limit'
  }
  // A request refused because of the pictures in it: a model that takes no
  // image input, or an image it would not decode, fetch or accept. Providers
  // answer it as a 400, an oversized one as a 413; OpenRouter says "No
  // endpoints found that support image input" as a 404, which is why this sits
  // above the not-found arm. It is the one rejection a run gets past on its
  // own: the call site strips the images and asks once more
  // (`execute/tool-image-inference.ts`). It is decided before the word-only
  // arms below, because an image refusal that says "quota", "insufficient" or
  // "timed out" was read as billing or a timeout and never got that retry; a
  // context overflow that happens to mention its images stays one, since
  // compaction, not blindness, is what answers it.
  if (
    (status === 400 || status === 413 || (status === 404 && message.includes('support')))
    && IMAGE_CONTENT.test(message)
    && !isContextOverflowMessage(message)
  ) {
    return 'image_rejected'
  }
  if (status === 402 || message.includes('billing') || message.includes('quota') || message.includes('insufficient')) {
    return 'billing'
  }
  if (isContextOverflowMessage(message)) {
    return 'context_overflow'
  }
  if (message.includes('timeout') || message.includes('timed out') || message.includes('etimedout') || message.includes('econnreset')) {
    return 'timeout'
  }
  if (message.includes('model metadata') && message.includes('temporarily unavailable')) {
    return 'transient'
  }
  if (status === 503 || message.includes('overloaded') || message.includes('service unavailable')) {
    return 'overloaded'
  }
  // A 404 from a chat/completions endpoint is never a missing route — the route
  // is the provider's own. It means the configured model is not available to
  // this deployment: withdrawn, renamed, or excluded by an account policy. The
  // pattern below only caught a provider that spelled it out in words, so the
  // real thing — `… request failed with HTTP 404`, e.g. OpenRouter answering
  // "0 endpoints out of 1 requested are available matching your guardrail
  // restrictions and data policy" — landed in `unknown` and was reported as an
  // unexpected error, exactly like the 403 beside it.
  if (status === 404 || (message.includes('model') && message.includes('not found'))) {
    return 'model_not_found'
  }
  if (message.includes('content_filter') || message.includes('content policy') || message.includes('safety')) {
    return 'content_filter'
  }
  if (message.includes('json') && (message.includes('parse') || message.includes('unexpected'))
    || message.includes('model metadata') && message.includes('malformed')) {
    return 'format'
  }
  // 400 is a terminal request rejection only once the message-shaped branches
  // above have had their say. Providers also use HTTP 400 for context length,
  // content-policy refusals and malformed responses; those must keep their own
  // classifications and recoveries (compact_and_retry, rephrase, retry). A 400
  // that none of them explain — wrong model, unsupported parameter, account
  // policy — is the one that names the provider/model configuration and stops.
  if (status === 400) {
    return 'provider_rejected'
  }
  if (status && status >= 500) {
    return 'transient'
  }

  return 'unknown'
}

export type RetryBudget = {
  remaining: number
  total: number
}

export const createRetryBudget = (total: number = 6): RetryBudget => ({
  remaining: total,
  total,
})

export const resolveRecovery = (
  reason: FailoverReason,
  attemptCount: number,
  retryBudget: RetryBudget,
): RecoveryStrategy => {
  if (reason === 'skill_unavailable' || reason === 'skill_context_limit' || reason === 'skill_parent_policy') {
    return { action: 'fail_run' }
  }
  // Ledger's invocation refusal is the commercial-credit authority. It is
  // terminal on this call and must reach normal run failure handling instead
  // of becoming an assistant-shaped synthetic completion.
  if (reason === 'credits_exhausted') {
    return { action: 'fail_run' }
  }
  if (reason === 'root_allowance_exhausted' || reason === 'root_usage_unknown') {
    return { action: 'fail_run' }
  }
  // Only the person can fix a changed sign-in; retrying repeats the refusal,
  // and an answer-shaped apology would hide it from whoever is owed the result.
  if (reason === 'requester_identity') {
    return { action: 'fail_run' }
  }
  if (reason === 'identity_authority_unavailable') {
    return { action: 'fail_run' }
  }
  if (reason === 'billing_configuration' || reason === 'provider_connection_unavailable') {
    return { action: 'fail_run' }
  }
  // Thirty silent minutes are not a blip another attempt would ride out.
  if (reason === 'work_idle') return { action: 'fail_run' }
  // Another attempt archives the same originals into the same allowance.
  if (reason === 'context_evidence_capacity') return { action: 'fail_run' }

  if (retryBudget.remaining <= 0 && reason !== 'context_overflow') {
    return { action: 'surface_error' }
  }

  switch (reason) {
    case 'rate_limit':
      return attemptCount < 3
        ? { action: 'retry', delayMs: exponentialBackoffMs({ attempt: attemptCount, baseMs: 1000, capMs: 30_000 }) }
        : { action: 'surface_error' }

    case 'overloaded':
      return attemptCount < 3
        ? { action: 'retry', delayMs: exponentialBackoffMs({ attempt: attemptCount, baseMs: 5000, capMs: 60_000 }) }
        : { action: 'surface_error' }

    case 'transient':
    case 'timeout':
      return attemptCount < 2
        ? { action: 'retry', delayMs: exponentialBackoffMs({ attempt: attemptCount, baseMs: 2000, capMs: 30_000 }) }
        : { action: 'surface_error' }

    case 'empty_response':
    case 'provider_output_limit':
    case 'local_inference':
      return { action: 'surface_error' }

    case 'format':
      return attemptCount < 1
        ? { action: 'retry', delayMs: 500 }
        : { action: 'surface_error' }

    case 'context_overflow':
      return { action: 'compact_and_retry' }

    case 'credentials_missing':
    case 'credentials_scope':
    case 'auth_permanent':
    case 'auth':
    case 'provider_forbidden':
    case 'provider_rejected':
    // Reached only once the call site has already asked again without images.
    case 'image_rejected':
    case 'billing':
    case 'model_not_found':
    case 'content_filter':
    case 'private_agent_placement':
    case 'global_agent_placement':
      return { action: 'surface_error' }

    default:
      return { action: 'abort' }
  }
}
