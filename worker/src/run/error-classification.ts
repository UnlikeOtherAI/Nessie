import {
  CREDITS_EXHAUSTED_USER_MESSAGE,
  isCreditsExhaustedError,
  isRequesterIdentityRefusal,
  providerFailureDetails,
} from '@nessie/runtime'
import { exponentialBackoffMs } from '@nessie/runtime/scheduling'
import { GoalBudgetError } from '@nessie/team-admin'
import { isRootAllowanceExhausted, ROOT_ALLOWANCE_NOTICE, ROOT_INPUT_ALLOWANCE_NOTICE } from './root-allowance-stop.js'
import { GlobalAgentPlacementError } from './execute/global-agent-placement.js'
import { LocalInferenceDispatchError } from './execute/local-inference-dispatch.js'
import { PrivateAgentPlacementError } from './execute/private-agent-placement.js'
import { EmptyProviderResponseError, ProviderOutputLimitError } from './output-finalization.js'
import { CompletionReviewFormatError } from './follow-up-review.js'
import { RunAuthorityUnavailableError } from './run-live-authority.js'

export type FailoverReason =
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
  | 'unknown'

export type RecoveryStrategy =
  | { action: 'retry'; delayMs: number }
  | { action: 'compact_and_retry' }
  | { action: 'fail_run' }
  | { action: 'surface_error'; userMessage: string }
  | { action: 'abort' }

export const userMessageForFailureReason = (
  reason: FailoverReason,
  context?: { provider?: string; model?: string; rootInputAllowanceDenied?: boolean; localInferenceNotice?: string },
): string => {
  switch (reason) {
    case 'local_inference':
      return context?.localInferenceNotice ?? new LocalInferenceDispatchError('local_inference').notice
    case 'credentials_missing':
      return 'No API key is configured for the model provider. Ask a team owner or admin to add the provider credential, then try again.'
    case 'credentials_scope':
      return 'The team AI service credential is not permitted to use the configured model. Ask a team owner or admin to update its allowed model scope, then try again.'
    case 'auth_permanent':
      return 'The model provider rejected its API key. Ask a team owner or admin to update the provider credential, then try again.'
    case 'auth':
      return 'The model provider could not authenticate this request. Ask a team owner or admin to verify the provider credential, then try again.'
    case 'provider_forbidden':
      return 'The model provider refused this request: the deployment\'s credential is not permitted to use the configured model. Ask a team owner or admin to check the configured model against what the credential allows, then try again.'
    case 'provider_rejected':
      return `The model provider${context?.provider ? ` (${context.provider})` : ''} rejected this request for the configured model${context?.model ? ` \`${context.model}\`` : ''}. Ask a team owner or admin to check the model configuration.`
    case 'image_rejected':
      return `The model provider${context?.provider ? ` (${context.provider})` : ''} rejected the images in this request for the configured model${context?.model ? ` \`${context.model}\`` : ''}. Ask a team owner or admin to check the model configuration.`
    case 'rate_limit':
      return 'The model provider is rate limited. Please try again shortly.'
    case 'credits_exhausted':
      return CREDITS_EXHAUSTED_USER_MESSAGE
    case 'root_allowance_exhausted':
      return context?.rootInputAllowanceDenied ? ROOT_INPUT_ALLOWANCE_NOTICE : ROOT_ALLOWANCE_NOTICE
    case 'root_usage_unknown':
      return 'Execution usage for this work could not be confirmed. Further work is blocked until that usage is reconciled.'
    case 'requester_identity':
      return 'I can\'t act for you right now because your sign-in has changed. Sign in again, then ask me again.'
    case 'identity_authority_unavailable':
      return 'I couldn\'t confirm your access right now. Please try again shortly.'
    case 'billing':
      return 'The model provider reported a billing or quota problem. Ask a team owner or admin to review the provider account, then try again.'
    case 'billing_configuration':
      return 'The AI service cannot authorize usage because its billing configuration needs repair. Ask the service administrator to repair it, then try again.'
    case 'provider_connection_unavailable':
      return 'The configured model service has no usable provider connection. Ask a service administrator to check the provider connection and account, then try again.'
    case 'context_overflow':
      return 'This conversation is too long for the configured model. Start a new conversation or ask a shorter follow-up.'
    case 'timeout':
    case 'transient':
      return 'The model provider is temporarily unavailable. Please try again shortly.'
    case 'overloaded':
      return 'The model provider is overloaded. Please try again in a few minutes.'
    case 'model_not_found':
      return 'The configured model was not found. Ask a team owner or admin to check the model configuration.'
    case 'content_filter':
      return 'The model provider blocked this request under its content policy. Try rephrasing it.'
    case 'private_agent_placement':
      return 'This private agent can only run in its private home conversation.'
    case 'global_agent_placement':
      return 'This built-in agent can only run in your private conversation with it.'
    case 'format':
      return 'The model provider returned an invalid response. Please try again.'
    case 'empty_response':
      return 'The model provider returned no final answer. Please try again.'
    case 'provider_output_limit':
      return 'The model provider reached its response limit before finishing. Please try again with a narrower request.'
    case 'unknown':
      return 'I could not complete that request because the assistant service encountered an unexpected error. Please try again; if it keeps happening, ask a team owner or admin to check the worker logs.'
  }
}

const IMAGE_CONTENT = /\bimages?\b|image_url|vision|multimodal|multi-modal/

const isContextOverflowMessage = (message: string): boolean =>
  message.includes('context')
  && (message.includes('length') || message.includes('overflow') || message.includes('too long') || message.includes('maximum'))

export const classifyError = (error: unknown): FailoverReason => {
  if (isRootAllowanceExhausted(error)) return 'root_allowance_exhausted'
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

  if (retryBudget.remaining <= 0 && reason !== 'context_overflow') {
    return { action: 'surface_error', userMessage: 'Too many retries. Please try again later.' }
  }

  switch (reason) {
    case 'rate_limit':
      return attemptCount < 3
        ? { action: 'retry', delayMs: exponentialBackoffMs({ attempt: attemptCount, baseMs: 1000, capMs: 30_000 }) }
        : { action: 'surface_error', userMessage: userMessageForFailureReason(reason) }

    case 'overloaded':
      return attemptCount < 3
        ? { action: 'retry', delayMs: exponentialBackoffMs({ attempt: attemptCount, baseMs: 5000, capMs: 60_000 }) }
        : { action: 'surface_error', userMessage: userMessageForFailureReason(reason) }

    case 'transient':
    case 'timeout':
      return attemptCount < 2
        ? { action: 'retry', delayMs: exponentialBackoffMs({ attempt: attemptCount, baseMs: 2000, capMs: 30_000 }) }
        : { action: 'surface_error', userMessage: userMessageForFailureReason(reason) }

    case 'empty_response':
    case 'provider_output_limit':
    case 'local_inference':
      return { action: 'surface_error', userMessage: userMessageForFailureReason(reason) }

    case 'format':
      return attemptCount < 1
        ? { action: 'retry', delayMs: 500 }
        : { action: 'surface_error', userMessage: userMessageForFailureReason(reason) }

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
      return { action: 'surface_error', userMessage: userMessageForFailureReason(reason) }

    default:
      return { action: 'abort' }
  }
}
