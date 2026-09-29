import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import {
  LedgerIdentityError,
  type LedgerAttribution,
  type LedgerIdentityService,
} from '@nessie/runtime'
import {
  parseOrganizationId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { runInferenceGraph } from './inference.js'
import { createProviderRequestHeadersResolver } from './inference-identity.js'

const ORGANIZATION_ID = '11111111-1111-4111-8111-111111111111'
const TEAM_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = '33333333-3333-4333-8333-333333333333'
const AGENT_ID = '44444444-4444-4444-8444-444444444444'
const RUN_ID = '55555555-5555-4555-8555-555555555555'

const attribution: LedgerAttribution = {
  actorId: USER_ID,
  actorType: 'user',
  agentId: AGENT_ID,
  organizationId: ORGANIZATION_ID,
  requestId: 'request-provider-ledger',
  runId: RUN_ID,
  teamId: TEAM_ID,
  userId: USER_ID,
}

const actorContext: AuthorizedActionContext = {
  actor: {
    actorId: USER_ID,
    actorType: 'user',
    roles: ['member'],
  },
  actionContext: {
    requestId: 'request-provider-ledger',
  },
  tenant: {
    organizationId: parseOrganizationId(ORGANIZATION_ID),
    teamId: parseTeamId(TEAM_ID),
  },
}

const modelConfig: ModelConfig = {
  apiKey: 'ledger-proxy-token',
  backends: [],
  maxTokens: 2048,
  modelName: 'gpt-5-mini',
  provider: 'openai',
  temperature: 0.2,
}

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
    captured = {
      headers: new Headers(init?.headers),
      url: url.toString(),
    }
    const body = [
      'data: {"id":"chatcmpl-1","model":"gpt-5-mini","choices":[{"delta":{"content":"signed"},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl-1","model":"gpt-5-mini","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n',
      'data: [DONE]\n\n',
    ].join('')
    return new Response(body, {
      headers: { 'Content-Type': 'text/event-stream' },
    })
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
      'https://ledger.unlikeotherai.com/v1/openai/chat/completions',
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
  globalThis.fetch = (async () => new Response([
    'data: {"id":"chatcmpl-empty","model":"gpt-5-mini","choices":[{"delta":{"reasoning_content":"checking completed work"},"finish_reason":null}]}\n\n',
    'data: {"id":"chatcmpl-empty","model":"gpt-5-mini","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n',
    'data: [DONE]\n\n',
  ].join(''), { headers: { 'Content-Type': 'text/event-stream' } })) as typeof fetch

  try {
    const result = await runInferenceGraph(prisma, {
      actorContext,
      allowEmptySuccess: true,
      agent: {
        id: AGENT_ID,
        model: 'gpt-5-mini',
        provider: 'openai',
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
    captured = {
      headers: new Headers(init?.headers),
      url: url.toString(),
    }
    const body = [
      'data: {"id":"chatcmpl-1","model":"deepseek-v4-flash","choices":[{"delta":{"content":"bearer"},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl-1","model":"deepseek-v4-flash","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n',
      'data: [DONE]\n\n',
    ].join('')
    return new Response(body, {
      headers: { 'Content-Type': 'text/event-stream' },
    })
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
  globalThis.fetch = (async (url: string | URL) => {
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

// The `anthropic-messages` lane: a pair the organisation put on Anthropic
// Messages (`inference_models.request_shape`) speaks that protocol to Ledger's
// `/v1/:serviceId/messages`, with the cache breakpoints on the wire and the
// catalogue's ceiling as `max_tokens`. Chat Completions is never asked.
test('a pair whose request shape is Anthropic Messages takes Ledger’s messages route with cache breakpoints', async () => {
  const prisma = {
    $queryRaw: async (query: { sql?: string; strings?: string[] }) => {
      const sql = query.sql ?? query.strings?.join('') ?? ''
      // The only local row is the pair's request-shape decision; no provider
      // override exists, so the deployment's Ledger URL stands.
      return sql.includes('request_shape') ? [{ requestShape: 'anthropic-messages' }] : []
    },
  } as unknown as PrismaClient

  const originalFetch = globalThis.fetch
  const captured: Array<{ body: Record<string, unknown>; headers: Headers; url: string }> = []
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const address = url.toString()
    if (address.endsWith('/v1/models')) {
      return new Response(JSON.stringify({ data: [{
        id: 'claude-sonnet-5', kind: 'service', service: { id: 'anthropic', name: 'Anthropic' },
        endpoints: ['messages', 'messages.stream'], max_output_tokens: 64_000,
      }] }), { headers: { 'Content-Type': 'application/json' } })
    }
    captured.push({
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      headers: new Headers(init?.headers),
      url: address,
    })
    return new Response([
      'data: {"type":"message_start","message":{"usage":{"input_tokens":3,"cache_read_input_tokens":120,"output_tokens":0}}}\n\n',
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"claude"}}\n\n',
      'data: {"type":"content_block_stop","index":0}\n\n',
      'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\n',
      'data: {"type":"message_stop"}\n\n',
    ].join(''), { headers: { 'Content-Type': 'text/event-stream' } })
  }) as typeof fetch

  try {
    const result = await runInferenceGraph(prisma, {
      actorContext,
      agent: { id: AGENT_ID, model: 'claude-sonnet-5', provider: 'anthropic', routingProfileId: null },
      baseMessages: [{ content: 'You are Claude via Ledger.', role: 'system' }, { content: 'Hello', role: 'user' }],
      modelConfig: { ...modelConfig, baseUrl: 'https://ledger.unlikeotherai.com/v1/openai' },
      organizationId: ORGANIZATION_ID,
      requestHeadersForProvider: createProviderRequestHeadersResolver({
        attribution,
        ledgerIdentity: { requestHeaders: async () => ({ 'X-Nessie-Context': 'signed' }) },
      }),
    })

    assert.equal(result.status, 'completed')
    assert.equal(result.finalAnswer, 'claude')
    assert.equal(captured.length, 1)
    const [call] = captured
    assert.equal(call?.url, 'https://ledger.unlikeotherai.com/v1/anthropic/messages')
    assert.equal(call?.headers.get('authorization'), 'Bearer ledger-proxy-token')
    assert.equal(call?.headers.get('anthropic-version'), '2023-06-01')
    assert.equal(call?.headers.get('x-nessie-context'), 'signed')
    assert.equal(call?.body.model, 'claude-sonnet-5')
    assert.equal(call?.body.max_tokens, 64_000, 'the catalogue’s advertised ceiling, as Kimi’s lane reads it')
    const system = call?.body.system as Array<{ cache_control?: unknown }>
    assert.deepEqual(system[0]?.cache_control, { type: 'ephemeral' }, 'the anchor is a breakpoint')
    const usage = result.invocations.at(-1)?.usage
    assert.equal(usage?.cacheReadTokens, 120, 'the ledger row will carry the cache reads')
    assert.equal(result.invocations.at(-1)?.provider, 'anthropic')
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
  globalThis.fetch = (async (url: string | URL) => {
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
