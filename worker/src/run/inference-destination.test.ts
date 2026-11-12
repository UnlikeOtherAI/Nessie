import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { DEFAULT_MODEL_BASE_URLS, type ModelConfig } from '@nessie/config'
import { createOpenAiLikeConnector } from '@nessie/runtime'
import { resolveStageApiKey, resolveStageProviderConfig } from './inference-provider.js'

const config: ModelConfig = {
  provider: 'openai', apiKey: 'deployment-sentinel', backends: [], maxTokens: 2048, temperature: 0.2,
}

const vendorEnvironment = (t: TestContext): void => {
  for (const [name, value] of Object.entries({ OPENAI_API_KEY: 'openai-sentinel', OPENAI_CHAT_API_KEY: 'openai-sentinel',
    DEEPSEEK_API_KEY: 'deepseek-sentinel', KIMI_API_KEY: 'kimi-sentinel' })) {
    const previous = process.env[name]
    process.env[name] = value
    t.after(() => {
      if (previous === undefined) delete process.env[name]
      else process.env[name] = previous
    })
  }
}

test('tenant-controlled origins cannot inherit configured or legacy vendor keys', (t) => {
  vendorEnvironment(t)
  for (const runtimeProvider of ['openai', 'deepseek', 'kimi'] as const) {
    for (const baseUrl of ['https://tenant.example/v1', 'http://api.openai.com/v1',
      'https://api.openai.com:444/v1', 'https://ledger.unlikeotherai.com/v1']) {
      assert.equal(resolveStageApiKey({ baseUrl, modelConfig: { ...config, provider: runtimeProvider },
        runtimeProvider }), '')
    }
    assert.equal(resolveStageApiKey({ modelConfig: { ...config, provider: runtimeProvider }, runtimeProvider }),
      'deployment-sentinel')
    assert.equal(resolveStageApiKey({ baseUrl: DEFAULT_MODEL_BASE_URLS[runtimeProvider],
      modelConfig: { ...config, provider: runtimeProvider, apiKey: undefined }, runtimeProvider }),
    `${runtimeProvider}-sentinel`)
  }
})

test('a custom deployment key cannot follow a different resolved origin or fall back to vendor keys', (t) => {
  vendorEnvironment(t)
  const modelConfig = { ...config, baseUrl: 'https://deployment.example/v1' }
  assert.equal(resolveStageApiKey({ modelConfig, runtimeProvider: 'openai' }), 'deployment-sentinel')
  assert.equal(resolveStageApiKey({ modelConfig, runtimeProvider: 'openai', baseUrl: 'https://tenant.example/v1' }), '')
  assert.equal(resolveStageApiKey({ modelConfig: { ...modelConfig, apiKey: undefined }, runtimeProvider: 'openai' }), '')
})

test('provider-row resolution refuses tenant retargeting before dispatch and preserves deployment precedence', async () => {
  // This fixture models the query result, not PostgreSQL approval or admission.
  const prisma = { $queryRaw: async () => [{ id: 'provider', connectorKind: 'compiled',
    baseUrl: 'https://tenant.example/v1', authSecretRef: 'OPENAI_API_KEY' }] } as unknown as PrismaClient
  const input = { modelConfig: config, organizationId: 'org', providerKey: 'openai',
    requestedModel: 'fixture', routeSource: 'direct' as const }
  const sent: Array<{ url: string; authorization: string | null }> = []
  const dispatch = async (modelConfig: ModelConfig) => {
    const resolved = await resolveStageProviderConfig(prisma, { ...input, modelConfig })
    const connector = createOpenAiLikeConnector('openai', { ...resolved, provider: 'openai' }, {
      pinnedFetchOptions: {
        resolveHost: async () => ['93.184.216.34'],
        fetchImpl: async (url, init) => {
          sent.push({ url: url.toString(), authorization: new Headers(init.headers).get('authorization') })
          return Response.json({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] })
        },
      },
    })
    assert.equal((await connector.invoke({ requestId: 'destination-fixture', model: 'fixture',
      messages: [{ role: 'user', content: 'Synthetic prompt.' }] })).outputText, 'ok')
  }
  await assert.rejects(dispatch(config), /Missing API key/)
  assert.deepEqual(sent, [])
  await dispatch({ ...config, baseUrl: 'https://deployment.example/v1', apiKey: 'custom-sentinel' })
  assert.deepEqual(sent, [{ url: 'https://deployment.example/v1/chat/completions', authorization: 'Bearer custom-sentinel' }])

  const ledger = await resolveStageProviderConfig(prisma, { ...input, modelConfig: {
    ...config, baseUrl: 'https://ledger.unlikeotherai.com/v1', apiKey: 'ledger-sentinel',
  } })
  assert.equal(ledger.baseUrl, 'https://ledger.unlikeotherai.com/v1')
  assert.equal(ledger.apiKey, 'ledger-sentinel')
})
