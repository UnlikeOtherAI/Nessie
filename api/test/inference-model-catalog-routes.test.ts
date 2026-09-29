import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'

import { registerInferenceModelCatalogRoutes } from '../src/routes/inference-model-catalog.js'

const catalogueResponse = () => new Response(JSON.stringify({
  data: [
    {
      id: 'gpt-5-mini',
      kind: 'service',
      service: { id: 'ledger-openai', name: 'OpenAI' },
      endpoints: ['chat/completions'],
    },
    {
      id: 'gpt-5-nano',
      kind: 'service',
      service: { id: 'ledger-openai', name: 'OpenAI' },
      endpoints: ['chat/completions'],
    },
    {
      id: 'claude-haiku',
      kind: 'service',
      service: { id: 'anthropic', name: 'Anthropic' },
      endpoints: ['chat/completions'],
    },
    // Ledger's own Anthropic service: Messages only, never Chat Completions.
    {
      id: 'claude-sonnet-5',
      kind: 'service',
      service: { id: 'anthropic', name: 'Anthropic' },
      endpoints: ['messages', 'messages.stream'],
    },
  ],
}), {
  headers: { 'Content-Type': 'application/json' },
  status: 200,
})

const makePrisma = () => {
  const providers = new Map<string, { id: string; providerKey: string }>()
  const providerCreates: Array<Record<string, unknown>> = []
  const modelUpserts: Array<Record<string, unknown>> = []
  const modelUpdateManys: Array<Record<string, unknown>> = []
  let transactionOptions: unknown
  let nextProvider = 1

  const client = {
    agent: { groupBy: async () => [] },
    inferenceModel: {
      findMany: async () => [],
      updateMany: async (input: Record<string, unknown>) => {
        modelUpdateManys.push(input)
        return { count: 0 }
      },
      upsert: async (input: Record<string, unknown>) => {
        modelUpserts.push(input)
      },
    },
    inferenceProvider: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        providerCreates.push(data)
        const provider = { id: `provider-${nextProvider++}`, providerKey: String(data.providerKey) }
        providers.set(provider.providerKey, provider)
        return provider
      },
      findFirst: async ({ where }: { where: { providerKey: string } }) =>
        providers.get(where.providerKey) ?? null,
    },
  }

  return {
    ...client,
    $transaction: async (
      callback: (transaction: unknown) => Promise<unknown>,
      options: unknown,
    ) => {
      transactionOptions = options
      return callback(client)
    },
    modelUpdateManys,
    modelUpserts,
    providerCreates,
    get transactionOptions() { return transactionOptions },
  }
}

const actorContext = {
  actionContext: { requestId: 'request-1' },
  actor: { actorId: 'owner-1', actorType: 'user' },
  tenant: { organizationId: 'organization-1' },
}

const withCatalogueRoute = async (
  callback: (app: ReturnType<typeof Fastify>, prisma: ReturnType<typeof makePrisma>) => Promise<void>,
): Promise<void> => {
  const originalFetch = globalThis.fetch
  const originalLedgerPublicUrl = process.env.LEDGER_PUBLIC_URL
  globalThis.fetch = (async () => catalogueResponse()) as typeof fetch
  process.env.LEDGER_PUBLIC_URL = 'https://ledger.example'

  const app = Fastify({ logger: false })
  const prisma = makePrisma()
  registerInferenceModelCatalogRoutes(app, {
    config: { apiKey: 'lk_test', baseUrl: 'https://ledger.example/v1/openai' },
    ledgerIdentity: null,
    prisma: prisma as never,
    requireActorContext: () => actorContext as never,
    requireOwner: () => true,
  })

  try {
    await callback(app, prisma)
  } finally {
    await app.close()
    globalThis.fetch = originalFetch
    if (originalLedgerPublicUrl === undefined) delete process.env.LEDGER_PUBLIC_URL
    else process.env.LEDGER_PUBLIC_URL = originalLedgerPublicUrl
  }
}

test('the live catalogue filters provider display names and partial model names before pagination', async () => {
  await withCatalogueRoute(async (app) => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/inference/model-catalog?provider=OPENAI&model=MINI&limit=1',
    })

    assert.equal(response.statusCode, 200)
    const body = response.json() as { data: Array<{ model: string; provider: string }>; meta: { total: number } }
    assert.deepEqual(body.data, [{
      agentCount: 0,
      displayName: 'gpt-5-mini',
      enabled: true,
      hasLocalDecision: false,
      model: 'gpt-5-mini',
      provider: 'ledger-openai',
      providerDisplayName: 'OpenAI',
      requestShape: 'chat-completions',
      requestShapes: ['chat-completions'],
    }])
    assert.equal(body.meta.total, 1)
  })
})

test('a pair Ledger serves only as Anthropic Messages decides itself, and its wire is recorded when its availability is decided', async () => {
  await withCatalogueRoute(async (app, prisma) => {
    const listed = await app.inject({ method: 'GET', url: '/api/inference/model-catalog?model=sonnet' })
    assert.equal(listed.statusCode, 200)
    const [row] = (listed.json() as { data: Array<Record<string, unknown>> }).data
    assert.equal(row?.requestShape, 'anthropic-messages', 'nothing to decide: the one shape Ledger serves')
    assert.deepEqual(row?.requestShapes, ['anthropic-messages'])
    assert.equal(prisma.modelUpserts.length + prisma.modelUpdateManys.length, 0, 'a page read writes nothing')

    // The owner's PATCH is for a pair served both ways; a shape Ledger does
    // not serve this pair on is refused.
    const refused = await app.inject({
      method: 'PATCH',
      url: '/api/inference/model-catalog/request-shape',
      payload: { model: 'claude-sonnet-5', provider: 'anthropic', requestShape: 'chat-completions' },
    })
    assert.equal(refused.statusCode, 400)
    assert.equal((refused.json() as { error: { code: string } }).error.code, 'DEPLOYMENT_MODEL_REQUEST_SHAPE_NOT_SERVED')

    // Switching the pair off is one of the points the catalogue is read at:
    // the row created carries the served wire, and an older row without one
    // is filled in, never overwritten.
    const toggled = await app.inject({
      method: 'PATCH',
      url: '/api/inference/model-catalog',
      payload: { enabled: false, model: 'claude-sonnet-5', provider: 'anthropic' },
    })
    assert.equal(toggled.statusCode, 200)
    const upsert = prisma.modelUpserts[0] as { create: Record<string, unknown>; update: Record<string, unknown> }
    assert.equal(upsert.create.requestShape, 'anthropic_messages')
    assert.equal('requestShape' in upsert.update, false)
    assert.deepEqual(prisma.modelUpdateManys, [{
      data: { requestShape: 'anthropic_messages' },
      where: { model: 'claude-sonnet-5', providerId: 'provider-1', requestShape: null },
    }])
  })
})

test('a pair served on Chat Completions alone records no wire: a run takes it without a row', async () => {
  await withCatalogueRoute(async (app, prisma) => {
    const toggled = await app.inject({
      method: 'PATCH',
      url: '/api/inference/model-catalog',
      payload: { enabled: false, model: 'gpt-5-mini', provider: 'ledger-openai' },
    })
    assert.equal(toggled.statusCode, 200)
    const upsert = prisma.modelUpserts[0] as { create: Record<string, unknown> }
    assert.equal(upsert.create.requestShape, null)
    assert.deepEqual(prisma.modelUpdateManys, [])
  })
})

test('the bulk availability route updates every matching live pair, not one page, in one transaction', async () => {
  await withCatalogueRoute(async (app, prisma) => {
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/inference/model-catalog/bulk',
      payload: { enabled: false, provider: 'openAI' },
    })

    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), { data: { enabled: false, updatedCount: 2 } })
    assert.equal(prisma.modelUpserts.length, 2)
    assert.equal(prisma.providerCreates.length, 1)
    assert.deepEqual(prisma.transactionOptions, { maxWait: 5_000, timeout: 60_000 })
    assert.deepEqual(prisma.providerCreates[0], {
      connectorKind: 'compiled',
      createdByActorId: 'owner-1',
      displayName: 'OpenAI',
      enabled: false,
      healthStatus: 'unknown',
      lifecycleStatus: 'draft',
      organizationId: 'organization-1',
      providerKey: 'ledger-openai',
      supportsModelDiscovery: true,
      updatedByActorId: 'owner-1',
    })
  })
})

test('the bulk availability route treats omitted filters as the complete live catalogue', async () => {
  await withCatalogueRoute(async (app, prisma) => {
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/inference/model-catalog/bulk',
      payload: { enabled: true },
    })

    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), { data: { enabled: true, updatedCount: 4 } })
    assert.equal(prisma.modelUpserts.length, 4)
    assert.equal(prisma.providerCreates.length, 2)
  })
})
