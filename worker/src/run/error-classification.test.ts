import { userMessageForFailureReason } from './failure-notice-test-copy.js'
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  classifyError,
  resolveRecovery,
} from './error-classification.js'
import { ProviderInvocationError } from '@nessie/runtime'
import { GoalBudgetError } from '@nessie/team-admin'

test('typed shared-root cap and unknown usage never become generic provider failures', () => {
  for (const code of ['GOAL_BUDGET_EXHAUSTED', 'GOAL_TOOL_LIMIT', 'GOAL_WALL_LIMIT']) {
    const reason = classifyError(new GoalBudgetError(code, 'The shared goal execution allowance is exhausted'))
    assert.equal(reason, 'root_allowance_exhausted')
    assert.deepEqual(resolveRecovery(reason, 0, { remaining: 0, total: 6 }), { action: 'fail_run' })
    assert.match(userMessageForFailureReason(reason), /execution allowance/)
  }
  const unknown = classifyError(new GoalBudgetError('GOAL_USAGE_UNKNOWN', 'Unknown execution usage'))
  assert.equal(unknown, 'root_usage_unknown')
  assert.deepEqual(resolveRecovery(unknown, 0, { remaining: 0, total: 6 }), { action: 'fail_run' })
})
import { EmptyProviderResponseError, ProviderOutputLimitError } from './output-finalization.js'

test('an exhausted empty-provider recovery is terminal', () => {
  const error = new EmptyProviderResponseError()
  assert.equal(classifyError(error), 'empty_response')
  assert.deepEqual(resolveRecovery('empty_response', 0, { remaining: 6, total: 6 }), {
    action: 'surface_error',
  })
})

test('a repeated provider output limit remains distinct from an empty response', () => {
  const error = new ProviderOutputLimitError()
  assert.equal(classifyError(error), 'provider_output_limit')
  assert.deepEqual(resolveRecovery('provider_output_limit', 0, { remaining: 6, total: 6 }), {
    action: 'surface_error',
  })
})

test('Kimi metadata availability is retryable while malformed metadata is a format failure', () => {
  assert.equal(classifyError(new Error('Kimi model metadata is temporarily unavailable')), 'transient')
  assert.deepEqual(resolveRecovery('transient', 0, { remaining: 2, total: 2 }), {
    action: 'retry', delayMs: 2_000,
  })
  assert.equal(classifyError(new Error('Kimi model metadata response is malformed')), 'format')
  assert.equal(classifyError(new Error('Kimi configured model was not found in model metadata')), 'model_not_found')
})

test('missing model credentials tell the user how to resolve the problem', () => {
  const error = new Error('Missing API key for provider kimi')

  assert.equal(classifyError(error), 'credentials_missing')
  assert.equal(
    userMessageForFailureReason(classifyError(error)),
    'No API key is configured for the model provider. Ask a team owner or admin to add the provider credential, then try again.',
  )
  assert.deepEqual(
    resolveRecovery(classifyError(error), 0, { remaining: 6, total: 6 }),
    {
      action: 'surface_error',
    },
  )
})

test('known Ledger billing configuration refusals stop without retrying or blaming the provider', () => {
  for (const detail of [
    'Ledger reservation runtime key is unavailable for nessie',
    'Ledger reservation runtime keys are misconfigured',
    'DeepSeek paid dispatch requires current verified tariff and bounded text-chat evidence',
    'UOA requires a provable prepaid cost bound',
  ]) {
    const message = `deepseek chat request failed with HTTP 503: ${detail}`
    for (const error of [new Error(message), providerFailure(message, 503)]) {
      assert.equal(classifyError(error), 'billing_configuration')
      for (const remaining of [6, 0]) {
        assert.deepEqual(resolveRecovery(classifyError(error), 0, { remaining, total: 6 }), {
          action: 'fail_run',
        })
      }
      assert.match(userMessageForFailureReason(classifyError(error)), /service administrator to repair/)
      assert.doesNotMatch(userMessageForFailureReason(classifyError(error)), /overloaded|provider account/)
    }
  }
  assert.equal(classifyError(new Error('deepseek chat request failed with HTTP 503: Service unavailable')), 'overloaded')
  assert.equal(classifyError(new Error('deepseek chat request failed with HTTP 503: UOA reservation is unavailable')), 'overloaded')
  assert.equal(classifyError(new Error('deepseek chat request failed with HTTP 503: DeepSeek tariff service unavailable')), 'overloaded')
  assert.equal(classifyError(new Error('deepseek chat request failed with HTTP 503: UOA prepaid service unavailable')), 'overloaded')
})

test('typed Ledger no-key refusal is terminal and does not blame customer credits or provider load', () => {
  const error = new ProviderInvocationError(
    'openai-compatible chat request failed with HTTP 503',
    {
      invocationId: 'invocation-no-key', latencyMs: 1, model: 'deepseek-v4-flash',
      operationType: 'chat', provider: 'openai-compatible', requestId: 'request-no-key', usage: {},
    },
    undefined,
    { providerCode: 'ledger_upstream_key_unavailable', statusCode: 503 },
  )
  const reason = classifyError(error)
  assert.equal(reason, 'provider_connection_unavailable')
  assert.deepEqual(resolveRecovery(reason, 0, { remaining: 6, total: 6 }), { action: 'fail_run' })
  assert.deepEqual(resolveRecovery(reason, 0, { remaining: 0, total: 6 }), { action: 'fail_run' })
  assert.match(userMessageForFailureReason(reason), /provider connection.*service administrator/)
  assert.doesNotMatch(userMessageForFailureReason(reason), /overloaded|team.*credits|expired/i)
  assert.equal(classifyError(providerFailure('openai-compatible chat request failed with HTTP 503', 503)), 'overloaded')
  assert.equal(resolveRecovery('overloaded', 0, { remaining: 6, total: 6 }).action, 'retry')
})

test('rejected model credentials give a safe, actionable error', () => {
  const error = new Error('Provider responded with status 401: invalid API key')

  assert.equal(classifyError(error), 'auth_permanent')
  assert.equal(
    userMessageForFailureReason(classifyError(error)),
    'The model provider rejected its API key. Ask a team owner or admin to update the provider credential, then try again.',
  )
})

test('an unsafe provider scope tells the user which configuration must change', () => {
  const error = new Error(
    'openai model error 403: {"error":{"message":"Product app key has an unsafe wildcard scope for kimi"}}',
  )

  assert.equal(classifyError(error), 'credentials_scope')
  assert.deepEqual(
    resolveRecovery(classifyError(error), 0, { remaining: 6, total: 6 }),
    {
      action: 'surface_error',
    },
  )
})

test('a typed Ledger 402 is exhausted credits, never a generic billing error', () => {
  const error = new ProviderInvocationError(
    'openai-compatible chat request failed with HTTP 402',
    {
      finishReason: 'error',
      invocationId: 'invocation-402',
      latencyMs: 1,
      model: 'ledger-model',
      operationType: 'chat',
      provider: 'openai-compatible',
      requestId: 'request-402',
      usage: {},
    },
    undefined,
    { creditRefusal: 'ledger', providerCode: 'budget_exceeded', statusCode: 402 },
  )

  assert.equal(classifyError(error), 'credits_exhausted')
  assert.equal(
    userMessageForFailureReason(classifyError(error)),
    'Your organisation has run out of credits. Please top up so we can continue responding.',
  )
  assert.deepEqual(
    resolveRecovery(classifyError(error), 0, { remaining: 0, total: 6 }),
    { action: 'fail_run' },
  )
})

test('UOA funding activation is distinct from exhaustion and cannot be repaired by model retries', () => {
  const error = new ProviderInvocationError('synthetic funding activation hold', {
    finishReason: 'error', invocationId: 'funding-hold', latencyMs: 1, model: 'ledger-model',
    operationType: 'chat', provider: 'openai-compatible', requestId: 'funding-hold', usage: {},
  }, undefined, { statusCode: 409, providerCode: 'BILLING_PRODUCT_USAGE_FUNDING_NOT_ACCEPTED' })
  assert.equal(classifyError(error), 'usage_funding_required')
  assert.deepEqual(resolveRecovery(classifyError(error), 0, { remaining: 6, total: 6 }), { action: 'fail_run' })
  assert.match(userMessageForFailureReason(classifyError(error)), /not yet enabled/)
  assert.doesNotMatch(userMessageForFailureReason(classifyError(error)), /run out|payment failed/)
})

test('a direct provider 402 remains a provider billing error', () => {
  const error = new ProviderInvocationError(
    'openai chat request failed with HTTP 402',
    {
      finishReason: 'error',
      invocationId: 'invocation-provider-402',
      latencyMs: 1,
      model: 'provider-model',
      operationType: 'chat',
      provider: 'openai',
      requestId: 'request-provider-402',
      usage: {},
    },
    undefined,
    { statusCode: 402 },
  )

  assert.equal(classifyError(error), 'billing')
})

test('a Ledger 403 is a permission refusal, not an unexpected error', () => {
  // The real one, from production on 2026-09-05: the proxy token authenticates
  // fine (`GET /v1/models` answered 200 in the same second) but its openrouter
  // scope does not list the model the deployment had just been pointed at, so
  // Ledger answers `meta/muse-spark-1.3-contributor is not allowed for
  // openrouter`. 403 had no branch, so this reached `unknown` — "an unexpected
  // error", recovery `abort` — and every agent in the deployment failed
  // identically with nothing naming the model configuration.
  const error = new ProviderInvocationError(
    'openai-compatible chat request failed with HTTP 403',
    {
      finishReason: 'error',
      invocationId: 'invocation-403',
      latencyMs: 1,
      model: 'meta/muse-spark-1.3-contributor',
      operationType: 'chat',
      provider: 'openai-compatible',
      requestId: 'request-403',
      usage: {},
    },
    undefined,
    { statusCode: 403 },
  )

  assert.equal(classifyError(error), 'provider_forbidden')
  assert.match(
    userMessageForFailureReason(classifyError(error)),
    /not permitted to use the configured model/,
  )
  // Terminal: no amount of retrying widens a credential's scope.
  assert.deepEqual(
    resolveRecovery(classifyError(error), 0, { remaining: 6, total: 6 }),
    {
      action: 'surface_error',
    },
  )
})

test('403 stays distinct from 401 — permitted is not the same question as authenticated', () => {
  const forbidden = new Error('provider request failed with HTTP 403')
  const unauthorized = new Error('provider request failed with HTTP 401')

  assert.equal(classifyError(forbidden), 'provider_forbidden')
  assert.equal(classifyError(unauthorized), 'auth')
  assert.notEqual(
    userMessageForFailureReason('provider_forbidden'),
    userMessageForFailureReason('auth'),
  )
})

test('a provider 404 is a model-availability failure, not an unexpected error', () => {
  // Production, 2026-09-05 21:08 UTC. With the token scope and the account's
  // age gate both cleared, OpenRouter answered 404: "0 endpoints out of 1
  // requested are available matching your guardrail restrictions and data
  // policy … Paid model training violation (account settings)". The route
  // exists — it is the provider's own — so a 404 here can only mean the
  // configured model is not available to this deployment. It reached `unknown`
  // and was reported as an unexpected error, exactly like the 403 before it.
  const error = new ProviderInvocationError(
    'openai-compatible chat request failed with HTTP 404',
    {
      finishReason: 'error',
      invocationId: 'invocation-404',
      latencyMs: 1,
      model: 'meta/muse-spark-1.3-contributor',
      operationType: 'chat',
      provider: 'openai-compatible',
      requestId: 'request-404',
      usage: {},
    },
    undefined,
    { statusCode: 404 },
  )

  assert.equal(classifyError(error), 'model_not_found')
  assert.match(
    userMessageForFailureReason(classifyError(error)),
    /configured model was not found/,
  )
  assert.deepEqual(
    resolveRecovery(classifyError(error), 0, { remaining: 6, total: 6 }),
    {
      action: 'surface_error',
    },
  )
})

test('a provider 400 is a terminal request rejection, not an unexpected error', () => {
  // Production, 2026-09-09 onwards. A ChatGPT Codex personal subscription
  // answered every run with HTTP 400; without its own branch the failure fell
  // through to `unknown`, whose "unexpected error" reply sent the owner to
  // worker logs that contained no explanation.
  const error = new ProviderInvocationError(
    'codex-subscription chat request failed with HTTP 400: Invalid model: gpt-5-codex',
    {
      finishReason: 'error',
      invocationId: 'invocation-400',
      latencyMs: 1,
      model: 'gpt-5-codex',
      operationType: 'chat',
      provider: 'codex-subscription',
      requestId: 'request-400',
      usage: {},
    },
    undefined,
    { statusCode: 400 },
  )

  assert.equal(classifyError(error), 'provider_rejected')
  const genericMessage = userMessageForFailureReason(classifyError(error))
  assert.match(genericMessage, /model configuration/)

  const contextualMessage = userMessageForFailureReason(classifyError(error), {
    model: 'gpt-5-codex',
    provider: 'subscription/openai_codex',
  })
  assert.match(contextualMessage, /subscription\/openai_codex/)
  assert.match(contextualMessage, /gpt-5-codex/)
  assert.match(contextualMessage, /model configuration/)

  const recovery = resolveRecovery(classifyError(error), 0, { remaining: 6, total: 6 })
  assert.equal(recovery.action, 'surface_error')
})

test('a 400 that explains context length still classifies as context_overflow', () => {
  const error = new ProviderInvocationError(
    'openai chat request failed with HTTP 400: maximum context length exceeded',
    {
      finishReason: 'error',
      invocationId: 'invocation-400-context',
      latencyMs: 1,
      model: 'gpt-4',
      operationType: 'chat',
      provider: 'openai',
      requestId: 'request-400-context',
      usage: {},
    },
    undefined,
    { statusCode: 400 },
  )

  assert.equal(classifyError(error), 'context_overflow')
  assert.deepEqual(
    resolveRecovery(classifyError(error), 0, { remaining: 0, total: 6 }),
    { action: 'compact_and_retry' },
  )
})

test('a 400 that explains a content-policy refusal still classifies as content_filter', () => {
  const error = new ProviderInvocationError(
    'openai chat request failed with HTTP 400: blocked by content policy',
    {
      finishReason: 'error',
      invocationId: 'invocation-400-content',
      latencyMs: 1,
      model: 'gpt-4',
      operationType: 'chat',
      provider: 'openai',
      requestId: 'request-400-content',
      usage: {},
    },
    undefined,
    { statusCode: 400 },
  )

  assert.equal(classifyError(error), 'content_filter')
  assert.match(
    userMessageForFailureReason(classifyError(error)),
    /rephrasing/,
  )
})

test('a 400 with no explanatory message classifies as provider_rejected', () => {
  const error = new ProviderInvocationError(
    'openai chat request failed with HTTP 400: invalid parameter',
    {
      finishReason: 'error',
      invocationId: 'invocation-400-plain',
      latencyMs: 1,
      model: 'gpt-4',
      operationType: 'chat',
      provider: 'openai',
      requestId: 'request-400-plain',
      usage: {},
    },
    undefined,
    { statusCode: 400 },
  )

  assert.equal(classifyError(error), 'provider_rejected')
})

const providerFailure = (message: string, statusCode: number) => new ProviderInvocationError(
  message,
  {
    finishReason: 'error',
    invocationId: `invocation-${statusCode}-image`,
    latencyMs: 1,
    model: 'meta/muse-spark-1.3-contributor',
    operationType: 'chat',
    provider: 'openai-compatible',
    requestId: `request-${statusCode}-image`,
    usage: {},
  },
  undefined,
  { statusCode },
)

test('a request refused because of its images is its own reason, which the call site gets past', () => {
  for (const message of [
    'openai-compatible chat request failed with HTTP 400: {"error":{"message":"This model does not support image input"}}',
    'openai-compatible chat request failed with HTTP 400: Invalid image_url: could not decode base64 data',
    'openai chat request failed with HTTP 400: Invalid content type. image_url is only supported by certain models.',
    // OpenRouter's wording, which it answers as a 404.
    'openai-compatible chat request failed with HTTP 404: No endpoints found that support image input',
    // Words the billing and timeout arms read, on an image refusal.
    'openai-compatible chat request failed with HTTP 400: image quota exceeded for this request',
    'openai-compatible chat request failed with HTTP 400: insufficient image resolution',
    'openai-compatible chat request failed with HTTP 400: timed out while fetching image_url',
    // An oversized image payload.
    'openai-compatible chat request failed with HTTP 413: image too large',
  ]) {
    const status = Number(/HTTP (\d{3})/.exec(message)![1])
    assert.equal(classifyError(providerFailure(message, status)), 'image_rejected', message)
  }
  // Once the call site has asked again without images, it is a configuration answer.
  const recovery = resolveRecovery('image_rejected', 0, { remaining: 6, total: 6 })
  assert.equal(recovery.action, 'surface_error')
  assert.match(
    userMessageForFailureReason('image_rejected', { model: 'meta/muse-spark-1.3-contributor' }),
    /rejected the images in this request .*meta\/muse-spark-1\.3-contributor.*model configuration/,
  )
})

test('other 400s and 404s keep their own reasons', () => {
  assert.equal(classifyError(providerFailure('openai chat request failed with HTTP 400: invalid parameter', 400)), 'provider_rejected')
  assert.equal(classifyError(providerFailure('openai-compatible chat request failed with HTTP 404', 404)), 'model_not_found')
  assert.equal(
    classifyError(providerFailure('openai chat request failed with HTTP 400: maximum context length exceeded, including images', 400)),
    'context_overflow',
  )
})

test('next-input allowance failure gives a safe, non-retry explanation', () => {
  const notice = userMessageForFailureReason('root_allowance_exhausted', { rootInputAllowanceDenied: true })
  assert.match(notice, /next request cannot fit within this task's remaining token allowance/)
  assert.match(notice, /Retrying will not increase/)
  assert.doesNotMatch(notice, /Please try again|rootRun|invocation/)
})
import { LocalInferenceDispatchError } from './execute/local-inference-dispatch.js'

test('a local host\'s failure is surfaced with the sentence naming that computer, or retried when the server may have been restarting', () => {
  const stuck = new LocalInferenceDispatchError('endpoint_protocol_error')
  assert.equal(classifyError(stuck), 'local_inference')
  assert.deepEqual(resolveRecovery('local_inference', 0, { remaining: 6, total: 6 }), {
    action: 'surface_error',
  })
  assert.equal(stuck.notice, 'local_endpoint_protocol')
  assert.match(userMessageForFailureReason('local_inference', { localInferenceNotice: stuck.notice }), /could not read/)
  assert.match(userMessageForFailureReason('local_inference'), /local model on your computer/)
  const restarting = new LocalInferenceDispatchError('endpoint_unavailable')
  assert.equal(classifyError(restarting), 'transient')
  assert.equal(resolveRecovery('transient', 0, { remaining: 6, total: 6 }).action, 'retry')
  assert.equal(new LocalInferenceDispatchError('endpoint_model_changed').notice, 'local_configuration')
  assert.equal(new LocalInferenceDispatchError('something_else').notice, 'local_inference')
})
