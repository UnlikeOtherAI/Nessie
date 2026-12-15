import assert from 'node:assert/strict'
import test from 'node:test'

import {
  assertLedgerAgentModelSelection,
  findLedgerModelInputTokenLimit,
  findLedgerModelOutputTokenCap,
  ledgerAgentModelCatalogRequestHeaders,
  LedgerAgentModelCatalogError,
  listLedgerAgentModels,
  listLedgerModelServicePrices,
} from '@nessie/team-admin'

const catalogConfig = {
  apiKey: 'lk_nessie_test',
  baseUrl: 'https://ledger.example/v1/openai',
}

const ledgerPublicUrl = 'https://ledger.example'

const response = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
    status,
  })

test('creates the signed Nessie and UOA headers required for a Ledger model listing', async () => {
  let received: unknown
  const headers = await ledgerAgentModelCatalogRequestHeaders({
    actorContext: {
      actor: { actorId: 'user_1', actorType: 'user' },
      actionContext: { requestId: 'request_1' },
      tenant: { organizationId: 'org_1', projectId: 'project_1', teamId: 'team_1' },
    } as never,
    ledgerIdentity: {
      requestHeaders: async (attribution, options) => {
        received = { attribution, options }
        return {
          'X-Nessie-Context': 'signed-nessie-context',
          'X-UOA-Delegation': 'signed-uoa-delegation',
        }
      },
    },
  })

  assert.deepEqual(headers, {
    'X-Nessie-Context': 'signed-nessie-context',
    'X-UOA-Delegation': 'signed-uoa-delegation',
  })
  assert.deepEqual(received, {
    attribution: {
      actorId: 'user_1',
      actorType: 'user',
      agentId: null,
      agentKind: null,
      channelId: null,
      correlationId: null,
      organizationId: 'org_1',
      projectId: 'project_1',
      requestId: 'request_1',
      runId: null,
      sessionId: null,
      systemComponent: 'agent-model-catalog',
      taskId: null,
      teamId: 'team_1',
      threadId: null,
      userId: 'user_1',
    },
    options: { requireUoaIdentity: true },
  })
})

test('lists on the Ledger API key alone when no signer is configured', async () => {
  const headers = await ledgerAgentModelCatalogRequestHeaders({
    actorContext: {
      actor: { actorId: 'user_1', actorType: 'user' },
      actionContext: { requestId: 'request_1' },
      tenant: { organizationId: 'org_1', projectId: 'project_1', teamId: 'team_1' },
    } as never,
    ledgerIdentity: null,
  })

  assert.deepEqual(headers, {})

  let authorization: string | null | undefined
  const models = await listLedgerAgentModels({
    config: catalogConfig,
    fetchImpl: async (_input, init) => {
      authorization = new Headers(init?.headers).get('authorization')
      return response({
        data: [
          {
            id: 'deepseek-v4-flash',
            kind: 'service',
            service: { id: 'deepseek', name: 'DeepSeek' },
            endpoints: ['chat/completions'],
          },
        ],
      })
    },
    ledgerPublicUrl,
    requestHeaders: headers,
  })

  assert.equal(authorization, 'Bearer lk_nessie_test')
  assert.deepEqual(models.map((option) => option.model), ['deepseek-v4-flash'])
})

test('lists only models whose agent endpoint the token grants', async () => {
  let requestedUrl: string | undefined
  let authorization: string | null | undefined
  let nessieContext: string | null | undefined
  let uoaDelegation: string | null | undefined
  const models = await listLedgerAgentModels({
    config: catalogConfig,
    fetchImpl: async (input, init) => {
      requestedUrl = input.toString()
      authorization = new Headers(init?.headers).get('authorization')
      nessieContext = new Headers(init?.headers).get('x-nessie-context')
      uoaDelegation = new Headers(init?.headers).get('x-uoa-delegation')
      return response({
        object: 'list',
        data: [
          {
            id: 'gpt-5-mini',
            kind: 'service',
            display_name: 'GPT-5 mini',
            description: 'Fast chat model.',
            service: { id: 'openai', name: 'OpenAI' },
            endpoints: ['chat/completions', 'responses', 'embeddings'],
          },
          {
            // OpenAI agent turns are Responses calls; chat alone cannot carry them.
            id: 'gpt-chat-only',
            kind: 'service',
            service: { id: 'openai', name: 'OpenAI' },
            endpoints: ['chat/completions'],
          },
          {
            id: 'mistral-embed',
            kind: 'service',
            service: { id: 'mistral', name: 'Mistral' },
            endpoints: ['embeddings'],
          },
          {
            id: 'claude-chat-only',
            kind: 'service',
            service: { id: 'anthropic', name: 'Anthropic' },
            endpoints: ['chat/completions'],
          },
          {
            id: 'claude-sonnet',
            kind: 'service',
            service: { id: 'anthropic', name: 'Anthropic' },
            endpoints: ['messages'],
          },
          {
            id: 'team-fusion',
            kind: 'fusion',
            display_name: 'Team Fusion',
            path: '/v1/chat/completions',
          },
          {
            id: 'mistral-large',
            kind: 'service',
            service: { id: 'mistral', name: 'Mistral' },
            endpoints: ['chat/completions'],
          },
        ],
      })
    },
    ledgerPublicUrl,
    requestHeaders: {
      authorization: 'untrusted-value',
      'X-Nessie-Context': 'signed-nessie-context',
      'X-UOA-Delegation': 'signed-uoa-delegation',
    },
  })

  assert.equal(requestedUrl, 'https://ledger.example/v1/models')
  assert.equal(authorization, 'Bearer lk_nessie_test')
  assert.equal(nessieContext, 'signed-nessie-context')
  assert.equal(uoaDelegation, 'signed-uoa-delegation')
  assert.deepEqual(models, [
    {
      displayName: 'claude-sonnet',
      model: 'claude-sonnet',
      provider: 'anthropic',
      providerDisplayName: 'Anthropic',
    },
    {
      displayName: 'mistral-large',
      model: 'mistral-large',
      provider: 'mistral',
      providerDisplayName: 'Mistral',
    },
    {
      description: 'Fast chat model.',
      displayName: 'GPT-5 mini',
      model: 'gpt-5-mini',
      provider: 'openai',
      providerDisplayName: 'OpenAI',
    },
  ])
})

// The prices Ledger publishes in the same listing become the default estimate
// (docs/token-ledger-spec.md §4). Only what a token ledger can multiply is
// kept: per-token US dollar rates on a direct service model. Anything else —
// a request-priced model, another currency, no rate at all, a malformed block —
// stays unknown, because a price nobody published must not turn into $0.
test('reads the per-token US dollar prices Ledger publishes for direct service models', async () => {
  const pricing = (overrides: Record<string, unknown> = {}) => ({
    basis: 'per 1M tokens',
    cached_input_price: 0.025,
    currency: 'USD',
    input_price: 0.25,
    output_price: 2,
    pricing_mode: 'fixed',
    unit: 'tokens',
    ...overrides,
  })
  const prices = await listLedgerModelServicePrices({
    config: catalogConfig,
    ledgerPublicUrl,
    fetchImpl: async () => response({ data: [
      { id: 'gpt-5-mini', kind: 'service', service: { id: 'openai', name: 'OpenAI' }, endpoints: ['chat/completions'], pricing: pricing() },
      { id: 'mistral-embed', kind: 'service', service: { id: 'mistral', name: 'Mistral' }, endpoints: ['embeddings'], pricing: pricing({ cached_input_price: null, output_price: null, input_price: 0.1 }) },
      { id: 'image-model', kind: 'service', service: { id: 'openai', name: 'OpenAI' }, pricing: pricing({ unit: 'images' }) },
      { id: 'euro-model', kind: 'service', service: { id: 'mistral', name: 'Mistral' }, pricing: pricing({ currency: 'EUR' }) },
      { id: 'unpriced', kind: 'service', service: { id: 'openai', name: 'OpenAI' }, pricing: pricing({ input_price: null, output_price: null }) },
      { id: 'malformed', kind: 'service', service: { id: 'openai', name: 'OpenAI' }, pricing: pricing({ input_price: 'cheap' }) },
      { id: 'team-fusion', kind: 'fusion', pricing: null },
      { id: 'no-pricing', kind: 'service', service: { id: 'openai', name: 'OpenAI' } },
    ] }),
  })

  assert.deepEqual(prices, [
    { cachedInputPerMillion: 0.025, inputPerMillion: 0.25, model: 'gpt-5-mini', outputPerMillion: 2, provider: 'openai' },
    { cachedInputPerMillion: null, inputPerMillion: 0.1, model: 'mistral-embed', outputPerMillion: null, provider: 'mistral' },
  ])
})

test('returns an advertised output ceiling only for the selected direct model', async () => {
  const cap = await findLedgerModelOutputTokenCap({
    config: catalogConfig,
    ledgerPublicUrl,
    model: 'gemini-3.5-flash',
    provider: 'gemini',
    fetchImpl: async () => response({ data: [
      { id: 'gemini-3.5-flash', kind: 'service', service: { id: 'gemini', name: 'Gemini' }, max_output_tokens: 8192 },
      { id: 'gemini-3.5-flash', kind: 'service', service: { id: 'other', name: 'Other' }, max_output_tokens: 1234 },
      { id: 'malformed', kind: 'service', service: { id: 'gemini', name: 'Gemini' }, max_output_tokens: '8192' },
      { id: 'oversized', kind: 'service', service: { id: 'gemini', name: 'Gemini' }, max_output_tokens: 2_147_483_648 },
    ] }),
  })
  assert.equal(cap, 8192)
  const absent = await findLedgerModelOutputTokenCap({
    config: catalogConfig,
    ledgerPublicUrl,
    model: 'gemini-unknown',
    provider: 'gemini',
    fetchImpl: async () => response({ data: [] }),
  })
  assert.equal(absent, undefined)
  for (const model of ['malformed', 'oversized']) {
    assert.equal(await findLedgerModelOutputTokenCap({
      config: catalogConfig, ledgerPublicUrl, model, provider: 'gemini',
      fetchImpl: async () => response({ data: [{ id: model, kind: 'service', service: { id: 'gemini', name: 'Gemini' }, max_output_tokens: model === 'malformed' ? '8192' : 2_147_483_648 }] }),
    }), undefined)
  }
})

test('returns an advertised input limit only when it is a usable number', async () => {
  const limitFor = (value: unknown, provider = 'gemini') => findLedgerModelInputTokenLimit({
    config: catalogConfig, ledgerPublicUrl, model: 'gemini-3.5-flash', provider,
    fetchImpl: async () => response({ data: [
      { id: 'gemini-3.5-flash', kind: 'service', service: { id: 'gemini', name: 'Gemini' }, max_input_tokens: value },
    ] }),
  })
  assert.equal(await limitFor(1_048_576), 1_048_576)
  assert.equal(await limitFor(1_048_576, 'other'), undefined)
  for (const value of [undefined, null, '1048576', 0, -1, 2.5, 2_147_483_648]) {
    assert.equal(await limitFor(value), undefined, String(value))
  }
})

test('rejects a selected model that is not currently granted to the Ledger key', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => response({
    data: [
      {
        id: 'gpt-5-mini',
        kind: 'service',
        service: { id: 'openai', name: 'OpenAI' },
        endpoints: ['chat/completions'],
      },
    ],
  })) as typeof fetch

  try {
    await assert.rejects(
      assertLedgerAgentModelSelection({
        config: catalogConfig,
        ledgerPublicUrl,
        model: 'gpt-5',
        provider: 'openai',
      }),
      (error: unknown) =>
        error instanceof LedgerAgentModelCatalogError
        && error.code === 'LEDGER_AGENT_MODEL_NOT_AVAILABLE',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('fails closed when the configured model URL is not Ledger', async () => {
  await assert.rejects(
    listLedgerAgentModels({
      config: {
        ...catalogConfig,
        baseUrl: 'https://api.openai.com/v1',
      },
      ledgerPublicUrl,
    }),
    (error: unknown) =>
      error instanceof LedgerAgentModelCatalogError
      && error.code === 'LEDGER_MODEL_CATALOG_UNCONFIGURED',
  )
})
