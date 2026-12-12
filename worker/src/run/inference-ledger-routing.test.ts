import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  LedgerIdentityError,
  type LedgerAttribution,
  type LedgerIdentityService,
} from '@nessie/runtime'
import { runInferenceGraph } from './inference.js'
import { createProviderRequestHeadersResolver } from './inference-identity.js'

import {
  AGENT_ID, ORGANIZATION_ID, actorContext, attribution, ledgerInferenceCatalogResponse, ledgerInferenceSse, modelConfig,
} from './inference-ledger.fixture.js'
import { beforeEach as beforeInferenceTest } from 'node:test'
import { routeInferenceTo } from './inference-transport.fixture.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(routeInferenceTo(() => globalThis.fetch))

test('provider-record Ledger URL signs complete identity after route resolution', async () => {
  let queryCount = 0
  const prisma = {
    $queryRaw: async () => {
      queryCount += 1
      return queryCount === 1
        ? [{
            authSecretRef: 'DIRECT_PROVIDER_SECRET',
            baseUrl: 'https://ledger.unlikeotherai.com/v1',
            connectorKind: 'compiled',
            id: '66666666-6666-4666-8666-666666666666',
          }]
        : [{ id: '77777777-7777-4777-8777-777777777777' }]
    },
  } as unknown as PrismaClient

  let signedAttribution: LedgerAttribution | undefined
  let signedOptions: { requireUoaIdentity?: boolean } | undefined
  const identity = {
    requestHeaders: async (
      input: LedgerAttribution,
      options?: { requireUoaIdentity?: boolean },
    ) => {
      signedAttribution = input
      signedOptions = options
      return {
        'X-Nessie-Context': 'signed-user-team-agent-run',
        'X-UOA-Delegation': 'delegated-sso-user',
      }
    },
  } satisfies LedgerIdentityService
  const requestHeadersForProvider = createProviderRequestHeadersResolver({
    attribution,
    ledgerIdentity: identity,
  })

  const originalFetch = globalThis.fetch
  let captured: { headers: Headers; url: string } | undefined
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const catalogue = ledgerInferenceCatalogResponse(url, init)
    if (catalogue) return catalogue
    captured = {
      headers: new Headers(init?.headers),
      url: url.toString(),
    }
    // OpenAI's Ledger service answers agent turns over Responses.
    return new Response([
      { type: 'response.output_text.delta', delta: 'signed' },
      { type: 'response.completed', response: { status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'signed' }] }],
        usage: { input_tokens: 1, output_tokens: 1 } } },
    ].map((event) => `data: ${JSON.stringify(event)}

`).join(''), { headers: { 'Content-Type': 'text/event-stream' } })
  }) as typeof fetch

  try {
    const result = await runInferenceGraph(prisma, {
      actorContext,
      agent: {
        id: AGENT_ID,
        model: 'gpt-5-mini',
        provider: 'openai',
        routingProfileId: null,
      },
      baseMessages: [{ content: 'Hello', role: 'user' }],
      modelConfig,
      organizationId: ORGANIZATION_ID,
      requestHeadersForProvider,
    })

    assert.equal(result.status, 'completed')
    assert.equal(result.finalAnswer, 'signed')
    assert.deepEqual(signedAttribution, attribution)
    assert.deepEqual(signedOptions, { requireUoaIdentity: true })
    assert.equal(
      captured?.url,
      'https://ledger.unlikeotherai.com/v1/openai/responses',
    )
    assert.equal(
      captured?.headers.get('authorization'),
      'Bearer ledger-proxy-token',
    )
    assert.equal(
      captured?.headers.get('x-nessie-context'),
      'signed-user-team-agent-run',
    )
    assert.equal(
      captured?.headers.get('x-uoa-delegation'),
      'delegated-sso-user',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('a reasoning-only OpenAI-compatible stream preserves its stop reason as an empty success', async () => {
  // Any chat/completions service; OpenAI's own service speaks Responses.
  let queryCount = 0
  const prisma = {
    $queryRaw: async () => {
      queryCount += 1
      return queryCount === 1
        ? [{
            authSecretRef: 'DIRECT_PROVIDER_SECRET',
            baseUrl: 'https://ledger.unlikeotherai.com/v1',
            connectorKind: 'compiled',
            id: '66666666-6666-4666-8666-666666666666',
          }]
        : [{ id: '77777777-7777-4777-8777-777777777777' }]
    },
  } as unknown as PrismaClient
  const originalFetch = globalThis.fetch
  const reasoning: string[] = []
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const catalogue = ledgerInferenceCatalogResponse(url, init)
    if (catalogue) return catalogue
    return new Response([
    'data: {"id":"chatcmpl-empty","model":"mistral-large","choices":[{"delta":{"reasoning_content":"checking completed work"},"finish_reason":null}]}\n\n',
    'data: {"id":"chatcmpl-empty","model":"mistral-large","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n',
    'data: [DONE]\n\n',
  ].join(''), { headers: { 'Content-Type': 'text/event-stream' } })
  }) as typeof fetch

  try {
    const result = await runInferenceGraph(prisma, {
      actorContext,
      allowEmptySuccess: true,
      agent: {
        id: AGENT_ID,
        model: 'mistral-large',
        provider: 'mistral',
        routingProfileId: null,
      },
      baseMessages: [{ content: 'Hello', role: 'user' }],
      modelConfig,
      onVisibleReasoningDelta: async (text) => { reasoning.push(text) },
      organizationId: ORGANIZATION_ID,
    })

    assert.equal(result.status, 'completed')
    assert.equal(result.finalAnswer, '')
    assert.equal(result.invocations[0]?.finishReason, 'stop')
    assert.equal(result.invocations[0]?.metadata?.responseEmpty, true)
    assert.equal(result.invocations[0]?.metadata?.visibleReasoning, true)
    assert.deepEqual(reasoning, ['checking completed work'])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('a deployment with no signer dispatches its Ledger route on the bearer alone', async () => {
  // No organization provider record: the deployment-wide Ledger URL is the route.
  const prisma = {
    $queryRaw: async () => [],
  } as unknown as PrismaClient

  const requestHeadersForProvider = createProviderRequestHeadersResolver({
    attribution,
    ledgerIdentity: null,
  })

  const originalFetch = globalThis.fetch
  let captured: { headers: Headers; url: string } | undefined
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const catalogue = ledgerInferenceCatalogResponse(url, init)
    if (catalogue) return catalogue
    captured = {
      headers: new Headers(init?.headers),
      url: url.toString(),
    }
    return ledgerInferenceSse('deepseek-v4-flash', 'bearer')
  }) as typeof fetch

  try {
    const result = await runInferenceGraph(prisma, {
      actorContext,
      agent: {
        id: AGENT_ID,
        model: 'deepseek-v4-flash',
        provider: 'deepseek',
        routingProfileId: null,
      },
      baseMessages: [{ content: 'Hello', role: 'user' }],
      modelConfig: {
        ...modelConfig,
        apiKey: 'lk_personal_token',
        baseUrl: 'https://ledger.unlikeotherai.com/v1/deepseek',
        provider: 'deepseek',
      },
      organizationId: ORGANIZATION_ID,
      requestHeadersForProvider,
    })

    assert.equal(result.status, 'completed')
    assert.equal(result.finalAnswer, 'bearer')
    assert.equal(
      captured?.url,
      'https://ledger.unlikeotherai.com/v1/deepseek/chat/completions',
    )
    assert.equal(
      captured?.headers.get('authorization'),
      'Bearer lk_personal_token',
    )
    // Ledger enforces whatever this token requires; Nessie invents no identity.
    assert.equal(captured?.headers.get('x-nessie-context'), null)
    assert.equal(captured?.headers.get('x-uoa-delegation'), null)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('direct provider routes do not require or receive Ledger identity', async () => {
  const resolveHeaders = createProviderRequestHeadersResolver({
    attribution,
    ledgerIdentity: null,
  })

  assert.equal(
    await resolveHeaders({
      apiKey: 'direct-provider-key',
      baseUrl: 'https://api.openai.com/v1',
      connectorKind: 'compiled',
      model: 'gpt-5-mini',
      providerKey: 'openai',
    }),
    undefined,
  )
})

test('a Ledger catalog service without a compiled connector uses its chat-completions route', async () => {
  let queryCount = 0
  const prisma = {
    $queryRaw: async () => {
      queryCount += 1
      return queryCount === 1
        ? [{
            authSecretRef: null,
            baseUrl: 'https://ledger.unlikeotherai.com/v1/openai',
            connectorKind: 'compiled',
            id: '66666666-6666-4666-8666-666666666666',
          }]
        : []
    },
  } as unknown as PrismaClient

  const originalFetch = globalThis.fetch
  let requestedUrl: string | undefined
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const catalogue = ledgerInferenceCatalogResponse(url, init)
    if (catalogue) return catalogue
    requestedUrl = url.toString()
    return new Response([
      'data: {"id":"chatcmpl-1","model":"mistral-large","choices":[{"delta":{"content":"routed"},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl-1","model":"mistral-large","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n',
      'data: [DONE]\n\n',
    ].join(''), {
      headers: { 'Content-Type': 'text/event-stream' },
    })
  }) as typeof fetch

  try {
    const result = await runInferenceGraph(prisma, {
      actorContext,
      agent: {
        id: AGENT_ID,
        model: 'mistral-large',
        provider: 'mistral',
        routingProfileId: null,
      },
      baseMessages: [{ content: 'Hello', role: 'user' }],
      modelConfig,
      organizationId: ORGANIZATION_ID,
      requestHeadersForProvider: createProviderRequestHeadersResolver({
        attribution,
        ledgerIdentity: {
          requestHeaders: async () => ({
            'X-Nessie-Context': 'signed-user-team-agent-run',
          }),
        },
      }),
    })

    assert.equal(result.status, 'completed')
    assert.equal(result.finalAnswer, 'routed')
    assert.equal(
      requestedUrl,
      'https://ledger.unlikeotherai.com/v1/mistral/chat/completions',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

// The composition that matters most for a signing deployment: an organization
// provider record introduces the Ledger route (so the URL is only known after
// route resolution) AND the originating user has no linked UOA identity. Signing
// must fail closed — the request must never reach the wire on the bearer alone,
// because falling back there is exactly the downgrade the split forbids.
test('a signing deployment fails closed on an org-routed Ledger call with no UOA identity', async () => {
  let queryCount = 0
  const prisma = {
    $queryRaw: async () => {
      queryCount += 1
      return queryCount === 1
        ? [{
            authSecretRef: 'DIRECT_PROVIDER_SECRET',
            baseUrl: 'https://ledger.unlikeotherai.com/v1',
            connectorKind: 'compiled',
            id: '66666666-6666-4666-8666-666666666666',
          }]
        : [{ id: '77777777-7777-4777-8777-777777777777' }]
    },
  } as unknown as PrismaClient

  const identity = {
    requestHeaders: async () => {
      throw new LedgerIdentityError(
        'LEDGER_UOA_IDENTITY_REQUIRED',
        'Ledger requires a linked UnlikeOtherAI SSO identity for the originating user.',
      )
    },
  } satisfies LedgerIdentityService

  const originalFetch = globalThis.fetch
  let dispatched = false
  globalThis.fetch = (async () => {
    dispatched = true
    return new Response('{}', { headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch

  try {
    await assert.rejects(
      runInferenceGraph(prisma, {
        actorContext,
        agent: {
          id: AGENT_ID,
          model: 'gpt-5-mini',
          provider: 'openai',
          routingProfileId: null,
        },
        baseMessages: [{ content: 'Hello', role: 'user' }],
        modelConfig,
        organizationId: ORGANIZATION_ID,
        requestHeadersForProvider: createProviderRequestHeadersResolver({
          attribution,
          ledgerIdentity: identity,
        }),
      }),
      // The stage keeps the message and marks it as the person's to fix (F4).
      (error: Error & { requesterIdentityRefused?: true }) =>
        /linked UnlikeOtherAI SSO identity/.test(error.message) && error.requesterIdentityRefused === true,
    )

    assert.equal(dispatched, false, 'must not reach the wire unsigned')
  } finally {
    globalThis.fetch = originalFetch
  }
})

// The deployment default itself can sit on a Ledger service Nessie compiles no
// adapter for. `model.serviceId` names the `/v1/:serviceId` segment, so the
// default route addresses that service rather than the compiled provider name.
// The live case this exists for: Meta's `muse-spark-1.3` is carried by Ledger's
// `openrouter` service (the native `meta` service stops at 1.2), so the model id
// is vendor-qualified and the segment is `openrouter`.
test('a configured service id routes the deployment default to that Ledger service', async () => {
  const prisma = {
    $queryRaw: async () => [],
  } as unknown as PrismaClient

  const originalFetch = globalThis.fetch
  let requestedUrl: string | undefined
  let requestedModel: string | undefined
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const catalogue = ledgerInferenceCatalogResponse(url, init)
    if (catalogue) return catalogue
    requestedUrl = url.toString()
    requestedModel = JSON.parse(String(init?.body ?? '{}')).model
    return new Response([
      'data: {"id":"chatcmpl-1","model":"meta/muse-spark-1.3","choices":[{"delta":{"content":"muse"},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl-1","model":"meta/muse-spark-1.3","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n',
      'data: [DONE]\n\n',
    ].join(''), {
      headers: { 'Content-Type': 'text/event-stream' },
    })
  }) as typeof fetch

  try {
    const result = await runInferenceGraph(prisma, {
      actorContext,
      // No agent selection: the deployment default is what is under test.
      agent: {
        id: AGENT_ID,
        model: null,
        provider: null,
        routingProfileId: null,
      },
      baseMessages: [{ content: 'Hello', role: 'user' }],
      modelConfig: {
        ...modelConfig,
        baseUrl: 'https://ledger.unlikeotherai.com/v1/openai',
        modelName: 'meta/muse-spark-1.3',
        serviceId: 'openrouter',
      },
      organizationId: ORGANIZATION_ID,
      requestHeadersForProvider: createProviderRequestHeadersResolver({
        attribution,
        ledgerIdentity: {
          requestHeaders: async () => ({
            'X-Nessie-Context': 'signed-user-team-agent-run',
          }),
        },
      }),
    })

    assert.equal(result.status, 'completed')
    assert.equal(result.finalAnswer, 'muse')
    // The base URL's own `/v1/openai` segment is rewritten to the service id.
    assert.equal(
      requestedUrl,
      'https://ledger.unlikeotherai.com/v1/openrouter/chat/completions',
    )
    assert.equal(requestedModel, 'meta/muse-spark-1.3')
  } finally {
    globalThis.fetch = originalFetch
  }
})

// An agent's explicit selection still outranks the configured service id.
test('an explicit agent provider still wins over the configured service id', async () => {
  const prisma = {
    $queryRaw: async () => [],
  } as unknown as PrismaClient

  const originalFetch = globalThis.fetch
  let requestedUrl: string | undefined
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const catalogue = ledgerInferenceCatalogResponse(url, init)
    if (catalogue) return catalogue
    requestedUrl = url.toString()
    return new Response([
      'data: {"id":"c","model":"mistral-large","choices":[{"delta":{"content":"x"},"finish_reason":null}]}\n\n',
      'data: {"id":"c","model":"mistral-large","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n',
      'data: [DONE]\n\n',
    ].join(''), { headers: { 'Content-Type': 'text/event-stream' } })
  }) as typeof fetch

  try {
    await runInferenceGraph(prisma, {
      actorContext,
      agent: {
        id: AGENT_ID,
        model: 'mistral-large',
        provider: 'mistral',
        routingProfileId: null,
      },
      baseMessages: [{ content: 'Hello', role: 'user' }],
      modelConfig: {
        ...modelConfig,
        baseUrl: 'https://ledger.unlikeotherai.com/v1/openai',
        serviceId: 'openrouter',
      },
      organizationId: ORGANIZATION_ID,
      requestHeadersForProvider: createProviderRequestHeadersResolver({
        attribution,
        ledgerIdentity: {
          requestHeaders: async () => ({
            'X-Nessie-Context': 'signed-user-team-agent-run',
          }),
        },
      }),
    })

    assert.equal(
      requestedUrl,
      'https://ledger.unlikeotherai.com/v1/mistral/chat/completions',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})
